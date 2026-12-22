#!/usr/bin/env node
// 가벼운 기계학습 vs 지금 규칙: 한 번만 하는 비교. 규칙은 backtest/ML-PREREG-20261223.md 에 먼저 고정했다.
//   node backtest/ml/compare.mjs --dev     # 앞 구간만: 6가지를 시간 순서대로 시험하고 모델마다 하나 고름
//   node backtest/ml/compare.mjs --final   # 보존 구간을 한 번만 엶(두 번째부터 거부)
// 읽는 것: 공개 시세(네이버 일봉)뿐. 주문·운영 DB·운영 전략 목록·주간 연구 장부는 건드리지 않는다.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBacktest } from '../../src/core/backtest.js';
import { computeMetrics, chainSegments, riskMatched, sharpe } from '../../src/core/metrics.js';
import { deflatedSharpe, periodReturns } from '../../src/core/stats.js';
import { mergeCosts, stressCosts } from '../../src/core/costs.js';
import { evaluateStage, GATE_DEFAULTS } from '../../src/core/lifecycle.js';
import { PRINCIPLES } from '../../src/core/principles.js';
import { DAY, dayT, ymd } from '../../src/core/calendar.js';
import { krxMeta } from '../../src/config.js';
import { fetchNaverDaily } from '../../src/data/krx.js';
import { STRATEGIES, byId, trialsFor } from '../../src/strategies/index.js';
import { spliceProxy, labTrialsCount, ledgerTrials, triedCandidates, orphanTrials } from '../run.mjs';
import { MODELS, ML_TRIALS, EQ, BOND, samples, mlStrategy } from './models.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULTS = join(HERE, '..', 'results');
export const FILES = {
  dev: join(RESULTS, 'ml-compare-20261223-dev.json'), final: join(RESULTS, 'ml-compare-20261223.json'),
  report: join(RESULTS, 'ml-compare-20261223-ko.md'), used: join(HERE, 'holdout-used.json'), baseline: join(HERE, 'baseline-20261219.json'),
};
export const RULES = ['etf_trend_v1', 'etf_voltarget_v1'];
export const HOLD = 'krx_bh_v1';
export const HOLDOUT_TO = dayT('2026-12-18');
const WARM = 262, PPY = 252;

const cut = (series, toT) => Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.filter((b) => b.t <= toT)]));
const hashOf = (series) => createHash('sha256').update(JSON.stringify(Object.keys(series).sort().map((k) => [k, series[k].map((b) => [b.t, b.o, b.h, b.l, b.c])]))).digest('hex').slice(0, 16);
const std = (a) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, a.length - 1)); };
const perPeriodSharpe = (points) => { const r = periodReturns(points), sd = std(r); return sd > 0 ? r.reduce((a, b) => a + b, 0) / r.length / sd : 0; };
const small = (m) => ({ totalReturn: m.totalReturn, cagr: m.cagr, mdd: m.mdd, sharpe: m.sharpe, trades: m.trades, exposure: m.exposure });

export function holdoutStart() { return JSON.parse(readFileSync(join(HERE, '..', 'holdout.json'), 'utf8'))['krx:1d:278530']; }

/** run.mjs evaluateStrategy 와 같은 크기의 구간 나누기(앞에서 배우고 바로 다음 기간에 시험, 학습 구간은 늘어남). */
export function foldsOf(tl) {
  const devLen = tl.length - WARM;
  const train = Math.max(120, Math.min(PPY * 3, Math.floor(devLen * 0.5))), test = Math.max(60, Math.min(PPY, Math.floor(devLen * 0.2)));
  const out = [];
  for (let s = WARM + train; s < tl.length; s += test) out.push({ trainTo: tl[s - 1], from: tl[s], to: tl[Math.min(tl.length - 1, s + test - 1)] });
  return out;
}
function runFolds(folds, series, strategyOf) {
  const runs = folds.map((f, k) => runBacktest({ strategy: strategyOf(f, k), series, meta: krxMeta, fromT: f.from, toT: f.to }));
  return stitch(runs);
}
function stitch(runs) {
  const points = chainSegments(runs.map((r) => r.points), 10_000_000), fills = runs.flatMap((r) => r.fills);
  return { runs, points, fills, metrics: computeMetrics(points, fills, { market: 'krx', tf: '1d' }) };
}

/** 1~3단계. series 에 보존 구간 봉이 하나라도 있으면 멈춘다. */
export function runDev(series, hoFrom) {
  if (Object.values(series).some((v) => v.some((b) => b.t >= hoFrom))) throw new Error('앞 구간 단계에 보존 구간 자료가 들어왔음');
  const tl = series[EQ[0]].map((b) => b.t), folds = foldsOf(tl);
  if (!folds.length) throw new Error('앞 구간 자료 부족');
  const models = {};
  for (const [id, m] of Object.entries(MODELS)) {
    const tried = m.grid.map((hp) => ({ hp, ...runFolds(folds, series, (f) => mlStrategy(id, m.fit(samples(series, f.trainTo), hp))) }));
    let best = 0;
    tried.forEach((r, i) => { if (r.metrics.sharpe > tried[best].metrics.sharpe) best = i; });
    // 구간마다 그 앞 구간들의 시험 성적만으로 고른 값(첫 구간은 가장 단순한 것)
    const picks = folds.map((_, k) => {
      if (!k) return 0;
      const sc = tried.map((r) => sharpe(chainSegments(r.runs.slice(0, k).map((x) => x.points)).map((p) => p.equity), PPY));
      return sc.reduce((b, v, i) => (v > sc[b] ? i : b), 0);
    });
    models[id] = {
      chosen: m.grid[best], perPeriodSharpe: tried.map((r) => perPeriodSharpe(r.points)),
      trials: tried.map((r) => ({ hp: r.hp, ...small(r.metrics), byFold: r.runs.map((x) => x.metrics.sharpe) })),
      honest: { picks: picks.map((i) => m.grid[i]), ...small(stitch(picks.map((i, k) => tried[i].runs[k])).metrics) },
      trades: tried[best].metrics.trades,
    };
  }
  return {
    prereg: 'backtest/ML-PREREG-20261223.md', dataHash: hashOf(series), devFrom: ymd(tl[0]), devTo: ymd(tl[tl.length - 1]), holdoutFrom: ymd(hoFrom),
    folds: folds.map((f) => ({ trainTo: ymd(f.trainTo), from: ymd(f.from), to: ymd(f.to), samples: samples(series, f.trainTo).length })),
    totalTrials: ML_TRIALS, models,
    rules: Object.fromEntries([...RULES, HOLD].map((id) => [id, small(runFolds(folds, series, () => byId[id]).metrics)])),
  };
}

/** 날짜를 짝지은 묶음 재추출(원형, 21거래일): 모델 샤프가 규칙 샤프보다 높은 비율. */
export function pairedBootstrap(a, b, { block = 21, n = 2000, seed = 20261223 } = {}) {
  let s = seed >>> 0; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const ra = periodReturns(a), rb = periodReturns(b), len = ra.length;
  if (len !== rb.length || !len) throw new Error('날짜가 맞지 않음');
  const sr = (r, ix) => { let m = 0, q = 0; for (const i of ix) { m += r[i]; q += r[i] ** 2; } m /= len; return m / Math.sqrt(Math.max(1e-18, q / len - m * m)); };
  let win = 0; const ds = [];
  for (let k = 0; k < n; k++) {
    const ix = [];
    while (ix.length < len) { const st = Math.floor(rnd() * len); for (let j = 0; j < block && ix.length < len; j++) ix.push((st + j) % len); }
    const d = (sr(ra, ix) - sr(rb, ix)) * Math.sqrt(PPY);
    ds.push(d); if (d > 0) win++;
  }
  ds.sort((x, y) => x - y);
  return { winShare: win / n, lo90: ds[Math.floor(n * 0.05)], hi90: ds[Math.floor(n * 0.95)] };
}

export function runRule(id, series, hoFrom) {
  const r = runBacktest({ strategy: byId[id], series, meta: krxMeta, fromT: hoFrom });
  const idx = id === HOLD ? [series[EQ[0]]] : EQ.map((s) => series[s]);
  r.metrics.riskMatched = riskMatched(r.points, idx, series[BOND]);
  return r;
}
/** 열기 전 확인: 같은 자료인지. 문제 목록을 돌려준다(비어 있으면 통과). */
export function precheck(series, rules, ref) {
  const bad = [];
  for (const s of [...EQ, BOND]) if (series[s].at(-1)?.t !== HOLDOUT_TO) bad.push(`${s} 마지막 날 ${series[s].length ? ymd(series[s].at(-1).t) : '없음'}`);
  for (const [id, r] of Object.entries(rules)) {
    const want = ref.strategies[id].holdout, got = r.metrics;
    if (Math.abs(got.totalReturn - want.totalReturn) > 0.005 || Math.abs(got.sharpe - want.sharpe) > 0.02) bad.push(`${id} 재현 안 됨: 수익 ${got.totalReturn} vs ${want.totalReturn}, 샤프 ${got.sharpe} vs ${want.sharpe}`);
  }
  return bad;
}

/** 4~5단계 판정. 관문은 기존 evaluateStage·GATE_DEFAULTS 그대로. */
export function judgeModel(id, series, hoFrom, dev, rules, labTrials) {
  const m = MODELS[id], d = dev.models[id];
  const strategy = mlStrategy(id, m.fit(samples(series, hoFrom - DAY), d.chosen)); // 앞 구간 전체로 한 번 학습하고 얼림
  const run = (costs) => runBacktest({ strategy, series, meta: krxMeta, fromT: hoFrom, costs });
  const ho = run(), ho2 = run(stressCosts(mergeCosts('krx')));
  ho.metrics.riskMatched = riskMatched(ho.points, EQ.map((s) => series[s]), series[BOND]);
  const ret = periodReturns(ho.points), spread = std(Object.values(dev.models).flatMap((x) => x.perPeriodSharpe));
  const dsr = deflatedSharpe(ret, ML_TRIALS, Math.max(spread, 1 / Math.sqrt(ret.length)));
  const dsrLab = deflatedSharpe(ret, labTrials);
  const tl = series[EQ[0]].map((b) => b.t);
  const bt = { holdout: ho.metrics, holdout2x: ho2.metrics, totalTrades: d.trades + ho.metrics.trades, years: (tl.at(-1) - tl[WARM]) / DAY / 365.25, dsr, trials: ML_TRIALS };
  const gate = evaluateStage({ strategy: { ...strategy, researchOnly: false }, bt, paper: null, kill: null, gates: GATE_DEFAULTS });
  const checks = gate.checks.map((c) => ({ ok: c.ok, text: c.text }));
  checks.push({ ok: dsrLab >= PRINCIPLES.select.minLabDsr, text: `연구실 전체 시도 ${labTrials}번을 감안한 실력 확률 ${Math.round(dsrLab * 100)}% (≥ ${PRINCIPLES.select.minLabDsr * 100}%)` });
  for (const r of RULES) checks.push({ ok: ho.metrics.sharpe > rules[r].metrics.sharpe, text: `샤프 ${ho.metrics.sharpe.toFixed(2)} > ${byId[r].name} ${rules[r].metrics.sharpe.toFixed(2)}` });
  const beforeLuck = checks.every((c) => c.ok);
  const boot = Object.fromEntries(RULES.map((r) => [r, pairedBootstrap(ho.points, rules[r].points)]));
  for (const r of RULES) checks.push({ ok: boot[r].winShare >= 0.9, text: `다시 뽑아도 ${byId[r].name}보다 샤프가 높은 비율 ${Math.round(boot[r].winShare * 100)}% (≥ 90%)` });
  const pass = checks.every((c) => c.ok);
  return { chosen: d.chosen, holdout: ho.metrics, holdout2x: small(ho2.metrics), dsr, dsrLab, gateStage: gate.stage, checks, boot,
    verdict: pass ? '나아짐' : beforeLuck ? '나아지지 않음(앞섰지만 증거 부족)' : '나아지지 않음' };
}

export function runFinal(series, hoFrom, dev, rules, labTrials) {
  const models = Object.fromEntries(Object.keys(MODELS).map((id) => [id, judgeModel(id, series, hoFrom, dev, rules, labTrials)]));
  return {
    prereg: dev.prereg, holdoutFrom: ymd(hoFrom), holdoutTo: ymd(series[EQ[0]].at(-1).t), totalTrials: ML_TRIALS, labTrials, models,
    rules: Object.fromEntries(Object.entries(rules).map(([id, r]) => [id, { ...r.metrics, dsr: deflatedSharpe(periodReturns(r.points), trialsFor(byId[id]) + ledgerTrials(byId[id].family)) }])),
    verdict: Object.values(models).some((m) => m.verdict === '나아짐') ? '나아짐' : '나아지지 않음',
  };
}

const pc = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(1)}%`;
const line = (name, m) => `| ${name} | ${pc(m.totalReturn)} | ${pc(m.cagr)} | ${(m.mdd * 100).toFixed(1)}% | ${m.sharpe.toFixed(2)} |`;
export function reportKo(dev, fin) {
  const L = ['# 가벼운 기계학습 vs 지금 규칙', '', '가상 돈(모의) 연구이고 투자 조언이 아닙니다. 규칙은 `backtest/ML-PREREG-20261223.md`에 먼저 고정했습니다.', ''];
  if (fin) {
    L.push(`## 결론: ${fin.verdict}`, '', `보존 구간 ${fin.holdoutFrom} ~ ${fin.holdoutTo}, 비용을 뺀 값`, '', '| 이름 | 수익 | 연수익 | 최대 낙폭 | 샤프 |', '|---|---|---|---|---|');
    for (const [id, m] of Object.entries(fin.models)) L.push(line(`${MODELS[id].name} (${JSON.stringify(m.chosen)})`, m.holdout), line(`└ 위험을 맞춘 기준선(지수 ${Math.round(m.holdout.riskMatched.weight * 100)}%, 비용 안 뺌)`, m.holdout.riskMatched));
    for (const id of [...RULES, HOLD]) L.push(line(byId[id].name, fin.rules[id]));
    for (const [id, m] of Object.entries(fin.models)) L.push('', `### ${MODELS[id].name}: ${m.verdict}`, '', ...m.checks.map((c) => `- ${c.ok ? '통과' : '**미달**'}: ${c.text}`));
    L.push('');
  }
  L.push('## 앞 구간에서 시도한 것 전부', '', `${dev.folds[0].from} ~ ${dev.devTo}, 시험 기간 ${dev.folds.length}개를 이어 붙인 값(비용 뺌). 고르는 데 썼으므로 부풀려져 있습니다.`, '', '| 이름 | 수익 | 연수익 | 최대 낙폭 | 샤프 |', '|---|---|---|---|---|');
  for (const [id, m] of Object.entries(dev.models)) {
    for (const t of m.trials) L.push(line(`${MODELS[id].name} ${JSON.stringify(t.hp)}${JSON.stringify(t.hp) === JSON.stringify(m.chosen) ? ' ← 고름' : ''}`, t));
    L.push(line(`${MODELS[id].name}, 그때그때 앞 성적만 보고 고름`, m.honest));
  }
  for (const id of [...RULES, HOLD]) L.push(line(byId[id].name, dev.rules[id]));
  return L.join('\n') + '\n';
}

async function load() {
  const get = async (code) => (await fetchNaverDaily(fetch, code, 6000)).filter((b) => b.t <= HOLDOUT_TO);
  const [tr, k200, us, bond] = [await get('278530'), await get('069500'), await get('379800'), await get(BOND)];
  return { [EQ[0]]: spliceProxy(tr, k200), [EQ[1]]: us, [BOND]: bond };
}

async function main() {
  const mode = process.argv[2], hoFrom = holdoutStart();
  if (!['--dev', '--final'].includes(mode)) throw new Error('쓰는 법: --dev 다음에 --final');
  if (mode === '--final') {
    if (existsSync(FILES.used)) throw new Error('보존 구간은 이미 한 번 열었음(holdout-used.json). 다시 열지 않음');
    if (!existsSync(FILES.dev)) throw new Error('--dev 를 먼저 돌리고 결과를 커밋해야 함');
  }
  if (mode === '--dev' && existsSync(FILES.used)) throw new Error('보존 구간을 연 뒤에는 다시 고르지 않음');
  const all = await load();
  const devSeries = cut(all, hoFrom - DAY);
  if (mode === '--dev') {
    const dev = runDev(devSeries, hoFrom);
    writeFileSync(FILES.dev, JSON.stringify(dev, null, 1) + '\n');
    writeFileSync(FILES.report, reportKo(dev, null));
    console.log(reportKo(dev, null));
    return;
  }
  const dev = JSON.parse(readFileSync(FILES.dev, 'utf8'));
  if (hashOf(devSeries) !== dev.dataHash) throw new Error('앞 구간 자료가 --dev 때와 다름. 보존 구간을 열지 않음');
  const rules = Object.fromEntries([...RULES, HOLD].map((id) => [id, runRule(id, all, hoFrom)]));
  const bad = precheck(all, rules, JSON.parse(readFileSync(FILES.baseline, 'utf8')));
  if (bad.length) throw new Error(`열기 전 확인 실패(모델은 열지 않음): ${bad.join(' / ')}`);
  const ledger = JSON.parse(readFileSync(join(HERE, '..', 'candidates.json'), 'utf8'));
  const labTrials = labTrialsCount([...STRATEGIES, ...triedCandidates(ledger)]) + orphanTrials(ledger) + ML_TRIALS;
  writeFileSync(FILES.used, JSON.stringify({ openedAt: new Date().toISOString(), dataHash: hashOf(all), chosen: Object.fromEntries(Object.entries(dev.models).map(([k, v]) => [k, v.chosen])) }, null, 1) + '\n');
  const fin = runFinal(all, hoFrom, dev, rules, labTrials);
  writeFileSync(FILES.final, JSON.stringify(fin, null, 1) + '\n');
  writeFileSync(FILES.report, reportKo(dev, fin));
  console.log(reportKo(dev, fin));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch((e) => { console.error(e.message); process.exit(1); });
