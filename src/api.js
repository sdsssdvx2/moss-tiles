// JSON builders for the dashboard and the signal export.
import { allStrategies, strategyById, trialsFor } from './strategies/index.js';
import { getRuns, lifecycleAll, downsample, kvAll, kvSetStmt } from './db/store.js';
import { mergeRisk } from './core/risk.js';
import { DEFAULT_COSTS } from './core/costs.js';
import { symName } from './config.js';
import { DAY, krxSessionOpen } from './core/calendar.js';
import { gatesFrom, btEvidence } from './jobs/lifecycle.js';
import { universeFor } from './jobs/paper.js';
import { aiConfigured, aiLabel, crossRecordOnly } from './jobs/ai.js';
import { FEEDS, newsEvery } from './data/feeds.js';
import { realProgress } from './jobs/real-progress.js';
import { DIST_FROM, DIST_TAX } from './core/dist.js';
import { marketSignalsView } from './jobs/market-signals.js';
import { membersView } from './core/members.js';
import { criteriaView } from './core/criteria.js';
import { familySignalDetail, isFamilyBook } from './strategies/family.js';
import { familyRows, followHistory } from './jobs/family-view.js';
import { learnLines } from './jobs/learn-view.js';
import { withNextCheck } from './core/decision.js';
import { labGlance, labChanges, GLANCE_KEYS, SECURITY_SQL } from './jobs/glance.js';

const r4 = (x) => Math.round(x * 10000) / 10000;

function positionsOf(state) {
  if (state.kind === 'futures') {
    if (!state.pos) return [];
    const px = state.lastPx[state.pos.sym] || state.pos.entry;
    const upnl = state.pos.side * (px - state.pos.entry) * state.pos.qty;
    return [{ sym: state.pos.sym, name: `${symName(state.pos.sym)} ${state.pos.side > 0 ? '롱' : '숏'} ${state.pos.lev}배(시뮬)`, qty: state.pos.qty, value: Math.round(state.pos.margin + upnl), weight: r4((state.pos.margin + upnl) / state.equity), pnlPct: r4(upnl / state.pos.margin), stop: state.pos.stop, liq: state.pos.liq }];
  }
  return Object.entries(state.pos || {}).map(([sym, p]) => {
    const px = state.lastPx[sym] || 0;
    const value = p.qty * px;
    return { sym, name: symName(sym), qty: p.qty, price: px, value: Math.round(value), weight: r4(state.equity > 0 ? value / state.equity : 0), pnlPct: r4(p.cost > 0 ? value / p.cost - 1 : 0) };
  }).sort((a, b) => b.value - a.value);
}

// kv keys the overview needs (everything else in kv — cursors, backfill state, research trials — is skipped).
const OVERVIEW_KV = ['family:members', 'family:follow', 'research:trials', 'candidates:released', 'candidates:status', 'criteria:log', 'ai:scorecard', 'ai:cross', 'ai:last', 'ai:models', 'decision:current', 'decision:log', 'paper:weekly', 'ai:consistency', 'research:leverage', 'variants', 'crypto:universe', 'sleeve:aggressive:stopped', 'ready:krx:1d', 'ready:crypto:1d', 'ready:crypto:1h', 'cov:krx:1d', 'cov:crypto:1d', 'cov:crypto:1h', 'research:lastImport', 'research:lastError', 'research:checkedAt'];
const OVERVIEW_KV_ALL = [...new Set([...OVERVIEW_KV, ...GLANCE_KEYS])]; // 2026-12-22: 맨 위 '지금 상태·할 일' 판정에 쓰는 열쇠를 더함
const parseKv = (rows) => { const o = {}; for (const r of rows) { try { o[r.k] = JSON.parse(r.v); } catch { o[r.k] = r.v; } } return o; };
const btFromRow = (r) => ({ ...r, summary: JSON.parse(r.summary) });

// ---------- 2026-12-22: 화면 캐시를 만들 때마다(하루 약 86번) 도는 질의 — 같은 결과를 덜 읽고 낸다 ----------
/**
 * 출처별 최근 3일 건수. 예전(WHERE t >= ? GROUP BY source)은 feed_items 30일치 전체를 훑었다(기본 키가 source로 시작해서).
 * 출처 이름을 기본 키로 하나씩 건너뛰며 찾고, 출처마다 (source, t) 범위만 센다. 최근 것이 없는 출처(n = 0)는 feedCounts()가 뺀다.
 */
export const FEED_COUNTS_SQL = `WITH RECURSIVE s(source) AS (
  SELECT MIN(source) FROM feed_items
  UNION ALL SELECT (SELECT MIN(f.source) FROM feed_items f WHERE f.source > s.source) FROM s WHERE s.source IS NOT NULL)
SELECT s.source, (SELECT COUNT(*) FROM feed_items f WHERE f.source = s.source AND f.t >= ?1) AS n, (SELECT MAX(f.t) FROM feed_items f WHERE f.source = s.source) AS last
FROM s WHERE s.source IS NOT NULL ORDER BY s.source`;
export const feedCounts = (rows) => rows.filter((r) => r.n > 0);

/** 최근 모의 체결 60건. 먼저 최근 RECENT_FILL_DAYS일만 읽고, 60건이 안 차면 기간 없이 다시 읽는다(시각 순 60건이라 차면 답이 같음). */
export const RECENT_FILLS = 60;
export const RECENT_FILL_DAYS = 14;
const PAPER_RUNS = "run_id IN (SELECT id FROM runs WHERE mode = 'paper')"; // run_id LIKE '%:paper'는 기본 키를 못 써서 재검증 장부 체결까지 다 훑었다
export const RECENT_FILLS_SQL = `SELECT run_id, t, sym, side, qty, price, fee, tax, pnl, reason FROM fills WHERE ${PAPER_RUNS} AND t >= ? ORDER BY t DESC, seq DESC, run_id LIMIT ${RECENT_FILLS}`;
export const enoughFills = async (db, rows) => (rows.length >= RECENT_FILLS ? rows : (await db.prepare(RECENT_FILLS_SQL).bind(0).all()).results);
export const REBALANCES_SQL = `SELECT run_id, COUNT(DISTINCT t) AS n FROM fills WHERE ${PAPER_RUNS} GROUP BY run_id`;

/** 1시간 장부 하나의 하루 한 점(UTC 자정). 날짜를 만들어 기본 키(run_id, t)로 한 줄씩 찾는다. */
const HOURLY_CURVE_SQL = `WITH RECURSIVE d(t) AS (
  SELECT (MIN(t) + 86399) / 86400 * 86400 FROM equity WHERE run_id = ?1
  UNION ALL SELECT t + 86400 FROM d WHERE t + 86400 <= (SELECT MAX(t) FROM equity WHERE run_id = ?1))
SELECT e.run_id, e.t, e.equity, e.bench, e.invested FROM d CROSS JOIN equity e ON e.run_id = ?1 AND e.t = d.t`;

/**
 * Dashboard JSON. Two D1 round trips (one batch for everything + one for the equity curves);
 * no backtest curves (the dashboard does not draw them), only the kv keys it shows.
 */
/**
 * 모의 장부 평가액 곡선(하루 한 점). 2026-11-25 #F-014: 예전 쿼리(run_id LIKE '%:paper')는 기본 키를 못 써서 평가액 표 전체
 * (재검증 장부 포함, 11-25 2,793행)를 훑었다 → 모의 장부 id 목록으로 기본 키(run_id, t)를 따라 읽는다(같은 행, 같은 순서).
 * 모의 장부가 아닌 평가액 행·runs에 없는 ':paper' 행(운영 11-25 0행 — 평가액은 장부가 있을 때만 쓰이고 지울 때 같이 지움)은 원래도 화면에 안 쓰임.
 * 2026-12-22: 1시간 장부(hourlyIds)는 하루 24줄을 다 읽고 한 줄만 썼다 → 첫날~마지막 날의 자정(UTC)만 기본 키로 콕 집어 읽는다(같은 줄, 같은 순서).
 */
export async function paperCurves(db, runIds, hourlyIds = []) {
  const curves = {};
  const hourly = new Set(hourlyIds);
  const all = [...new Set(runIds)].sort(), ids = all.filter((id) => !hourly.has(id));
  const stmts = all.filter((id) => hourly.has(id)).map((id) => db.prepare(HOURLY_CURVE_SQL).bind(id));
  for (let i = 0; i < ids.length; i += 90) { // D1 바인딩 변수 100개 제한
    const part = ids.slice(i, i + 90);
    stmts.push(db.prepare(`SELECT run_id, t, equity, bench, invested FROM equity WHERE run_id IN (${part.map(() => '?').join(',')}) AND (t % 86400) = 0 ORDER BY run_id, t`).bind(...part));
  }
  if (!stmts.length) return curves;
  for (const { results } of await db.batch(stmts)) for (const p of results) (curves[p.run_id] ||= []).push(p);
  for (const id of hourly) curves[id]?.sort((a, b) => a.t - b.t);
  return curves;
}

export async function overview(env, now = Math.floor(Date.now() / 1000)) {
  const db = env.DB;
  const kvIn = OVERVIEW_KV_ALL.map(() => '?').join(',');
  const [rRuns, rLc, rBt, rKv, rFills, rHealth, rEvents, rAlloc, rFeeds, rAi, rFg, rReb, rSec] = await db.batch([
    db.prepare("SELECT id, strategy_id, mode, state, start_after, last_t FROM runs WHERE mode = 'paper'"),
    db.prepare('SELECT strategy_id, stage, label, summary, checks, paper_since, promoted_t FROM lifecycle'),
    db.prepare("SELECT strategy_id, kind, source, summary FROM backtests WHERE kind IN ('wf', 'worker')"),
    db.prepare(`SELECT k, v FROM kv WHERE k IN (${kvIn}) OR (k >= 'mkt:' AND k < 'mkt;')`).bind(...OVERVIEW_KV_ALL),
    db.prepare(RECENT_FILLS_SQL).bind(now - RECENT_FILL_DAYS * DAY),
    db.prepare('SELECT * FROM data_health ORDER BY source'),
    db.prepare('SELECT t, kind, strategy_id, message FROM events ORDER BY id DESC LIMIT 40'),
    db.prepare('SELECT t, weights, notes FROM allocations ORDER BY t DESC LIMIT 12'),
    db.prepare(FEED_COUNTS_SQL).bind(now - 3 * DAY),
    db.prepare("SELECT t, model, ok, note FROM ai_audit WHERE note IS NULL OR note NOT LIKE 'qa;%' ORDER BY id DESC LIMIT 5"),
    db.prepare("SELECT t, payload FROM feed_items WHERE source = 'fear_greed' ORDER BY t DESC LIMIT 1"),
    db.prepare(REBALANCES_SQL),
    db.prepare(SECURITY_SQL),
  ]);
  const rebal = Object.fromEntries(rReb.results.map((r) => [r.run_id, r.n]));
  const runs = rRuns.results.map((r) => ({ ...r, state: JSON.parse(r.state) }));
  const lc = Object.fromEntries(rLc.results.map((r) => [r.strategy_id, { ...r, checks: JSON.parse(r.checks) }]));
  const bts = rBt.results.map(btFromRow);
  const kv = parseKv(rKv.results);
  const fills = await enoughFills(db, rFills.results);
  const byRun = Object.fromEntries(runs.map((r) => [r.id, r]));
  const gates = gatesFrom(env);
  // Equity curves for every paper run in ONE batch. Daily points are stored at UTC midnight (KST date
  // label), so `t % 86400 = 0` keeps every daily point and one point per day for hourly runs.
  const ALL = allStrategies(kv);
  const curves = runs.length ? await paperCurves(db, runs.map((r) => r.id), ALL.filter((s) => s.timeframe === '1h').map((s) => `${s.id}:paper`)) : {};
  const strategies = [];
  for (const s of ALL) {
    const run = byRun[`${s.id}:paper`];
    const l = lc[s.id];
    let curve = [];
    if (run) curve = downsample(curves[run.id] || [], 120).map((p) => ({ t: p.t, e: Math.round(p.equity), b: Math.round(p.bench) }));
    const fresh = run ? freshStats(curves[run.id] || [], run.state, rebal[run.id] || 0) : null;
    const st = run?.state;
    const bt = btEvidence(bts, s.id, s);
    const risk = mergeRisk(s.risk);
    strategies.push({
      id: s.id, name: s.name, market: s.market, timeframe: s.timeframe, description: s.description, family: s.family, version: s.version,
      cadence: s.cadence, sleeve: s.sleeve || null, researchOnly: !!s.researchOnly, simulationOnly: !!s.simulationOnly, benchmarkOnly: !!s.benchmarkOnly, overlayOf: s.overlayOf || null, profile: s.profile || null,
      closed: !!s.closed, memberKey: s.memberKey || null, legacyFamily: !!s.legacyFamily, follows: s.follows, book: s.book || null, growthCandidate: !!s.growthCandidate, dynamicLeverage: !!s.dynamicLeverage,
      trials: trialsFor(s, ALL), generated: !!s.generated, variantOf: s.variantOf || null,
      stage: l?.stage || (s.benchmarkOnly ? 'benchmark' : 'backtest'), label: l?.label || (s.benchmarkOnly ? '기준선' : '백테스트 중'),
      summary: l?.summary || '첫 평가를 기다리는 중', checks: l?.checks || [], paperSince: l?.paper_since || null, promotedT: l?.promoted_t || null,
      paper: st ? {
        equity: Math.round(st.equity), initial: st.initialCash, ret: r4(st.equity / st.initialCash - 1), bench: Math.round(st.bench), benchRet: r4(st.bench / st.initialCash - 1),
        cash: Math.round(st.cash), dd: r4(st.peak > 0 ? 1 - st.equity / st.peak : 0), fills: st.fills, halted: !!st.halted, haltReason: st.haltReason,
        mdd: maxDrop(curves[run.id] || [], st), startT: st.startT, lastT: run.last_t, startAfter: run.start_after, fees: Math.round((st.fees || 0) + (st.taxes || 0)), liquidations: st.liquidations || 0,
      } : null,
      curve, fresh, positions: st ? positionsOf(st) : [], leverageCompare: s.leverageCompare || (s.id === 'btc_perp_sim_v1' ? 2 : null), ruleGroup: /^btc_perp_(sim|lev\d+|voltarget)_v1$/.test(s.id) ? 'btc_perp_trend' : null, // #F-023: 같은 BTC 선물 추세 판단의 배율만 다른 계좌 묶음 aiSolo: !!s.aiSolo, noBacktest: !!s.noBacktest,
      pending: (st?.kind === 'futures' ? (st.pending ? [st.pending] : []) : st?.pending || []).map((o) => ({ sym: o.sym, side: o.side, qty: o.qty, reason: o.reason })),
      recent: fills.filter((f) => f.run_id === `${s.id}:paper`).slice(0, 8).map(({ run_id, ...f }) => ({ ...f, name: symName(f.sym) })),
      bt: bt ? { holdout: bt.holdout || null, holdout2x: bt.holdout2x || null, wf: bt.wf || null, years: bt.years, dsr: bt.dsr, trials: bt.trials, totalTrades: bt.totalTrades, source: bt.source || 'local', range: bt.range || null, labTrials: bt.labTrials ?? null, dsrLab: bt.dsrLab ?? null, luckSharpe: bt.luckSharpe ?? null } : null,
      risk: { maxPositionWeight: risk.maxPositionWeight, minCash: risk.minCash, dailyLossLimit: risk.dailyLossLimit, weeklyLossLimit: risk.weeklyLossLimit, maxDrawdownHalt: risk.maxDrawdownHalt },
      universe: universeFor(s, kv).map((x) => ({ sym: x, name: symName(x) })),
    });
  }
  const familyToday = await familyTodayView(db, ALL);
  const health = rHealth.results, events = rEvents.results, alloc = rAlloc.results;
  const cov = (m, tf) => { const c = kv[`cov:${m}:${tf}`] || {}; const v = Object.values(c); return { symbols: v.length, from: v.length ? Math.min(...v.map((x) => x.min)) : null, to: v.length ? Math.max(...v.map((x) => x.max)) : null }; };
  const sl = strategies.filter((x) => x.sleeve === 'aggressive' && x.paper);
  const slInit = sl.reduce((a, x) => a + x.paper.initial, 0), slEq = sl.reduce((a, x) => a + x.paper.equity, 0);
  const labBt = bts.map((r) => r.summary).filter((x) => x?.labTrials).sort((a, b) => (b.generatedAt || 0) - (a.generatedAt || 0))[0];
  // 2026-12-22: 첫 화면 맨 위 세 칸(지금 상태·오늘 바뀐 것·할 일). 읽기만 함 — 이미 읽은 장부·기록으로 만든다.
  const books = strategies.map((s) => ({ id: s.id, name: s.name, label: s.profile, family: !!s.memberKey, linked: s.follows !== undefined, bench: s.benchmarkOnly, closed: s.closed, timeframe: s.timeframe, state: byRun[`${s.id}:paper`]?.state })).filter((b) => b.state && !b.closed);
  const glance = {
    ...labGlance({ kv, healthRows: health, security: rSec.results, halted: books.filter((b) => b.family && b.state.halted).map((b) => b.label), now }),
    changes: labChanges({ books, fills: fills.map((f) => ({ ...f, name: symName(f.sym) })), decision: kv['decision:current'] || null, decisionLog: kv['decision:log'] || [], now }),
  };
  return {
    now, glance, paperOnly: true, liveOrders: false, version: '2.2.0',
    honesty: {
      freshFrom: Math.min(...runs.map((r) => r.state?.startT).filter(Boolean)) || null,
      labTrials: labBt?.labTrials ?? null, luckSharpe: labBt?.luckSharpe ?? null,
      note: '과거 검증(보존 구간 포함)은 설계자가 이미 지나간 시기라 완전히 처음 보는 자료가 아님. 모의 기록만 진짜 처음 보는 자료.',
    },
    decision: withNextCheck(kv['decision:current'] || null, now), // #F-022: '다음 점검'은 보여 주는 시각 기준
    members: membersView(kv['family:members']),
    familyNow: familyRows(ALL.filter((s) => isFamilyBook(s) && !s.closed).map((s) => ({ book: s, state: byRun[`${s.id}:paper`]?.state })), kv['family:follow'] || null, now), // 2026-12-23: 사람마다 지금 얼마·산 것·왜·다음
    learn: learnLines(kv),
    realProgress: realProgress(kv['decision:current']), // 2026-12-24 #F-034: 실제 돈 조건 중 어디까지 왔나
    news: (() => { const h = health.find((x) => x.source === 'feed:news_kr'); return { at: h?.last_ok || null, failing: !!h && (h.last_err || 0) > (h.last_ok || 0), everyH: newsEvery(now) / 3600 }; })(),
    followHistory: followHistory(kv['family:follow'] || null).slice(0, 10),
    familyToday, // 2026-11-27 #F-016: 가족 장부 규칙의 마지막 종가 기준 판정(조건별 숫자). 실패하면 null
    criteria: (() => { const c = criteriaView(gates); return { version: c.version, hash: c.hash, goal: c.goal, plain: c.plain, history: c.history, log: [...(kv['criteria:log'] || [])].reverse().slice(0, 20) }; })(),
    aiScorecard: kv['ai:scorecard'] ? (({ scored, ...x }) => x)(kv['ai:scorecard']) : null,
    aiCross: kv['ai:cross'] && kv['ai:cross'].at > now - 2 * 86400 && String(env.AI_CROSS_MODEL) !== 'off' ? { n: kv['ai:cross'].n, signAgree: kv['ai:cross'].signAgree, model: kv['ai:cross'].model, at: kv['ai:cross'].at, record: crossRecordOnly(env) } : null,
    aiLast: kv['ai:last'] || null, // 2026-12-29 #F-050: 지금 점수를 낸 모델(못 받았으면 쉬는 중)
    aiModels: Array.isArray(kv['ai:models']) ? kv['ai:models'].slice(-6) : [],
    ask: { ai: aiConfigured(env) },
    decisionLog: (kv['decision:log'] || []).slice(-15).reverse(),
    weeklyScorecard: (kv['paper:weekly'] || []).slice(-6), // 주간 성과표(최근 6주, 화면 표시용)
    aiCompare: aiCompare(strategies, curves, byRun),
    aiConsistency: Number(env.AI_SAMPLES ?? 2) !== 1 && kv['ai:consistency'] && kv['ai:consistency'].at > now - 2 * 86400 ? { // 두 번 묻기를 끄면(AI_SAMPLES=1) 옛 숫자를 지금 것처럼 보이지 않게
      n: kv['ai:consistency'].n, meanAbsDiff: kv['ai:consistency'].meanAbsDiff, signAgree: kv['ai:consistency'].signAgree, vetoAgree: kv['ai:consistency'].vetoAgree, at: kv['ai:consistency'].at } : null,
    leverage: kv['research:leverage'] || null,
    sleeve: { ret: slInit ? slEq / slInit - 1 : null, stopped: kv['sleeve:aggressive:stopped'] || null, ...(gates.live.sleeves?.aggressive || {}) },
    market: { krxOpen: krxSessionOpen(now) },
    strategies,
    allocation: alloc.map((a) => ({ t: a.t, weights: JSON.parse(a.weights), notes: JSON.parse(a.notes) })),
    data: {
      ready: { krx: kv['ready:krx:1d'] || null, crypto1d: kv['ready:crypto:1d'] || null, crypto1h: kv['ready:crypto:1h'] || null },
      coverage: { krx: cov('krx', '1d'), crypto1d: cov('crypto', '1d'), crypto1h: cov('crypto', '1h') },
      universe: (kv['crypto:universe'] || []).map((s) => ({ sym: s, name: symName(s) })),
      sources: { krxKey: !!env.KRX_AUTH_KEY, dataGoKr: !!env.DATA_GO_KR_KEY, naver: String(env.ALLOW_UNOFFICIAL_NAVER ?? 'true') !== 'false', telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID), newsVeto: env.NEWS_VETO_PROVIDER || 'none', ai: aiLabel(env) },
      feeds: FEEDS.map((f) => ({ id: f.id, name: f.name, enabled: !f.needs || !!env[f.needs], needs: f.needs })),
      feedCounts: feedCounts(rFeeds.results),
      aiAudit: rAi.results,
      research: { url: !!env.RESEARCH_URL, last: kv['research:lastImport'] || null, error: kv['research:lastError'] || null, checkedAt: kv['research:checkedAt'] || null },
      health,
    },
    marketSignals: await marketSignalsView(env, kv, now, { fg: rFg.results[0] || null }),
    events,
    assumptions: { krxCommission: DEFAULT_COSTS.krx.commission, krxSellTaxStock: DEFAULT_COSTS.krx.sellTaxStock, krxSellTaxEtf: DEFAULT_COSTS.krx.sellTaxEtf, dist: { from: DIST_FROM, tax: DIST_TAX, ok: health.find((x) => x.source === 'dist:etfro')?.last_ok || null }, etfTaxNote: 'ETF 매도세는 출처마다 설명이 달라 "면제(0%)"로 가정함. 설정으로 바꿀 수 있음.', upbitFee: DEFAULT_COSTS.crypto.commission, upbitMinOrder: DEFAULT_COSTS.crypto.minOrderKrw, slippage: { krx: DEFAULT_COSTS.krx.slippage, crypto: DEFAULT_COSTS.crypto.slippage } },
    gates,
  };
}

/**
 * 가족 장부 규칙(familySignal)을 마지막 일봉 종가로 돌린 결과 — 화면의 '오늘 판단 근거'.
 * 장부가 거래할 때 쓰는 것과 같은 함수·같은 길이(70개)의 종가. 종목은 가족 장부의 universe에서 가져온다.
 * 읽는 행: 종목당 70개(PK 순서). 실패하면 null(화면은 '불러오는 중'으로).
 * recent: 가족 장부마다 최근 가상 체결 40건(PK 순서, 2026-12-25부터 첫 화면의 사고판 기록에도 씀). 화면 전체의 최근 체결 60건은 다른 장부 체결에 밀려 가족 주문이 빠질 수 있어서 따로 읽는다.
 */
export async function familyTodayView(db, strategies) {
  try {
    const books = strategies.filter((s) => isFamilyBook(s) && !s.closed);
    const fam = books[0];
    if (!fam) return null;
    const syms = [...new Set(fam.universe || [])];
    const rows = await db.batch([
      ...syms.map((sym) => db.prepare("SELECT t, c FROM candles WHERE market = 'krx' AND tf = '1d' AND sym = ? ORDER BY t DESC LIMIT 70").bind(sym)),
      ...books.map((b) => db.prepare('SELECT t, sym, side, qty, price, reason FROM fills WHERE run_id = ? ORDER BY t DESC, seq DESC LIMIT 40').bind(`${b.id}:paper`)),
    ]);
    return {
      recent: Object.fromEntries(books.map((b, i) => [b.id, rows[syms.length + i].results.map((f) => ({ ...f, name: symName(f.sym) }))])),
      syms: syms.map((sym, i) => {
        const r = rows[i].results.slice().reverse();
        const closes = r.map((x) => x.c);
        return { sym, name: symName(sym), t: r.length ? r[r.length - 1].t : null, close: closes.length ? closes[closes.length - 1] : null, ...familySignalDetail(closes) };
      }),
    };
  } catch {
    return null;
  }
}

/**
 * 처음 보는 자료(모의 장부 시작 이후) 요약. 같은 투자비율 기준 = 장부의 평균 투자 비율만큼만 기준 지수를 들고
 * 나머지는 현금(0%)인 고정 비율(일별 근사). 짧은 기간이라 실력 판단 근거가 아님(화면에도 그렇게 표시).
 */
export function freshStats(points, state, rebalances = 0) {
  if (!state) return null;
  const init = state.initialCash || 1;
  const pts = points || [];
  const exp = pts.length ? pts.reduce((a, p) => a + (p.equity > 0 ? Math.min(1, (p.invested || 0) / p.equity) : 0), 0) / pts.length : 0;
  let rm = 1;
  for (let i = 1; i < pts.length; i++) if (pts[i - 1].bench > 0) rm *= 1 + exp * (pts[i].bench / pts[i - 1].bench - 1);
  if (pts.length && pts[0].bench > 0) rm *= 1 + exp * (pts[0].bench / init - 1);
  return { from: state.startT || null, days: pts.length, ret: r4(state.equity / init - 1), benchRet: r4(state.bench / init - 1), rmRet: r4(rm - 1), exposure: r4(exp), rebalances };
}

/** 시작한 뒤 가장 높았던 때에서 가장 많이 내려간 폭(0~1). 하루 한 점 기록과 지금 상태로 잰다. */
export function maxDrop(points, state) {
  let peak = state?.initialCash || 0, mdd = 0;
  for (const p of points) { peak = Math.max(peak, p.equity); if (peak > 0) mdd = Math.max(mdd, 1 - p.equity / peak); }
  if (state?.peak > 0) mdd = Math.max(mdd, 1 - state.equity / state.peak);
  return r4(mdd);
}

/** AI 공정 비교: 같은 시장의 규칙 / 규칙+AI 비중 / 규칙+뉴스 거부권 / AI 단독 장부를 "모두 기록이 있는 공통 기간"에서 비교. */
export const AI_GROUPS = [
  { market: 'krx', label: 'ETF (A 규칙 기준)', ids: ['etf_trend_v1', 'etf_trend_ai_v1', 'etf_trend_veto_v1', 'ai_solo_etf_v1'] },
  { market: 'crypto', label: '비트·이더 (C 규칙 기준)', ids: ['crypto_trend_v1', 'crypto_trend_ai_v1', 'crypto_trend_veto_v1', 'ai_solo_crypto_v1'] },
  // 2026-12-29 #F-050: 따로 묶음 — 위 묶음에 넣으면 '모두 기록이 있는 기간'이 새 장부 시작일로 짧아진다
  { market: 'krx', label: 'AI 모델 견줌: ETF (같은 뉴스·시세, 지금 모델과 바꾸기 전 모델. 시작한 날이 달라 참고만)', ids: ['etf_trend_ai_v1', 'etf_trend_aiprev_v1'] },
  { market: 'crypto', label: 'AI 모델 견줌: 비트·이더 (같은 뉴스·시세, 지금 모델과 바꾸기 전 모델. 시작한 날이 달라 참고만)', ids: ['crypto_trend_ai_v1', 'crypto_trend_aiprev_v1'] },
];
export function aiCompare(strategies, curves, byRun) {
  return AI_GROUPS.map((g) => {
    const rows = g.ids.map((id) => ({ id, s: strategies.find((x) => x.id === id), c: curves[`${id}:paper`] || [] })).filter((x) => x.s && x.c.length);
    if (!rows.length) return { ...g, from: null, rows: [] };
    const from = Math.max(...rows.map((x) => x.c[0].t));
    return { ...g, from, rows: rows.map((x) => {
      const c = x.c.filter((p) => p.t >= from);
      if (!c.length) return { id: x.id, name: x.s.name, days: 0 };
      let peak = -Infinity, mdd = 0;
      for (const p of c) { peak = Math.max(peak, p.equity); mdd = Math.max(mdd, 1 - p.equity / peak); }
      return { id: x.id, name: x.s.name, days: c.length, ret: r4(c[c.length - 1].equity / c[0].equity - 1), mdd: r4(mdd), fills: byRun[`${x.id}:paper`]?.state?.fills ?? 0 };
    }) };
  });
}

/** Read-only export of latest target positions for a FUTURE external executor (e.g. Oracle VM). */
export async function exportSignals(env) {
  const [runs, lc, kv] = await Promise.all([getRuns(env.DB), lifecycleAll(env.DB), kvAll(env.DB)]);
  const out = [];
  for (const r of runs.filter((x) => x.mode === 'paper')) {
    const s = strategyById(kv, r.strategy_id);
    if (!s) continue;
    out.push({
      strategy_id: s.id, market: s.market, timeframe: s.timeframe, stage: lc[s.id]?.stage || null,
      eligibleForLive: lc[s.id]?.stage === 'live_candidate' && !s.researchOnly && !s.benchmarkOnly && !s.simulationOnly && !s.growthCandidate && !s.closed,
      asOf: r.last_t, targets: r.state.lastTargets || null,
      pendingPaperOrders: (Array.isArray(r.state.pending) ? r.state.pending : []).map((o) => ({ sym: o.sym, side: o.side, qty: o.qty })),
    });
  }
  const g = kv['mkt:guard'];
  const marketRisk = g ? { asOf: g.at, changedAt: g.changedAt, coins: g.coins, altHold: g.altHold, damp: g.damp, frozen: g.frozen, note: 'Risk signals only. coins[sym].level: close = no new buys + exit-only, block = no new buys, half = new buys x0.5; altHold = no new alt buys; damp.factor scales new crypto buys (0 = hold). Aggressive sleeve exits close/block coins.' } : null;
  return { generatedAt: Math.floor(Date.now() / 1000), note: 'Read-only paper signals. This service never places orders.', marketRisk, strategies: out };
}

// ---------- cached overview (kv 'overview:cache') ----------
// The data only changes on the 10-minute cron tick, so the dashboard is served from a cached JSON
// string (no parse/rebuild = ~no CPU). The tick refreshes it when it was a light tick; otherwise it
// marks 'overview:dirty' and the next request rebuilds it (60 s TTL while dirty, 15 min hard max).
export const CACHE_TTL_DIRTY = 60;
export const CACHE_MAX_AGE = 15 * 60;
const CACHE_MAX_BYTES = 1_500_000; // D1 row limit is ~2 MB

export function cacheFresh({ cacheAt, dirtyAt, now }) {
  if (!cacheAt) return false;
  const age = now - cacheAt;
  if (age < 0 || age >= CACHE_MAX_AGE) return false;
  if (age < CACHE_TTL_DIRTY) return true;
  return !(dirtyAt && dirtyAt > cacheAt);
}

export async function buildOverviewCache(env, now = Math.floor(Date.now() / 1000)) {
  const o = await overview(env, now);
  o.cachedAt = now;
  const text = JSON.stringify(o);
  if (text.length < CACHE_MAX_BYTES) {
    await env.DB.prepare("INSERT INTO kv (k, v, updated_at) VALUES ('overview:cache', ?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at").bind(text, now).run();
  }
  return text;
}

/** Returns { text, hit }. `text` is the JSON string to send as-is. */
export async function overviewCached(env, now = Math.floor(Date.now() / 1000)) {
  const { results } = await env.DB.prepare("SELECT k, v, updated_at FROM kv WHERE k IN ('overview:cache', 'overview:dirty')").all();
  const c = results.find((r) => r.k === 'overview:cache');
  const d = results.find((r) => r.k === 'overview:dirty');
  if (c && cacheFresh({ cacheAt: c.updated_at, dirtyAt: d ? Number(d.v) : 0, now })) return { text: c.v, hit: true };
  return { text: await buildOverviewCache(env, now), hit: false };
}
export const markOverviewDirty = (env, now = Math.floor(Date.now() / 1000)) => kvSetStmt(env.DB, 'overview:dirty', now).run();
export const dropOverviewCache = (env) => env.DB.prepare("DELETE FROM kv WHERE k = 'overview:cache'").run();
