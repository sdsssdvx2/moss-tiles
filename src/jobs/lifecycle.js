// Evaluates every strategy's lifecycle stage and emits events on transitions.
import { evaluateStage, applySupersession, mergeGates, STAGES } from '../core/lifecycle.js';
import { liveKillSwitch } from '../core/live-policy.js';
import { computeMetrics } from '../core/metrics.js';
import { createState } from '../core/engine.js';
import { DAY, isKrxBusinessDay, kstAt, kstDayT } from '../core/calendar.js';
import { getRuns, lifecycleAll, lifecycleStmt, backtests, equityPoints, eventStmt, kvSetStmt, fillsOf, runUpsertStmt } from '../db/store.js';
import { allStrategies } from '../strategies/index.js';
import { advanceRun } from './paper.js';
import { INITIAL_CASH } from '../config.js';
import { decideAll, paperRiskMatched, markFirstCandidateSelections } from '../core/decision.js';
import { candidateById } from '../strategies/candidates.js';
import { criteriaChange } from '../core/criteria.js';
import { nextFollow } from '../core/follow.js';
import { linkMembers } from '../core/members.js';

/** 모의 기록의 연 환산 흔들림(변동성). 공격 장부의 배수 계산에 쓴다. 자료가 5개 미만이면 null. */
export function annualVol(pts, market, tf) {
  const r = [];
  for (let i = 1; i < (pts?.length || 0); i++) if (pts[i - 1].equity > 0) r.push(pts[i].equity / pts[i - 1].equity - 1);
  if (r.length < 5) return null;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
  const ppy = tf === '1h' ? 24 * 365 : market === 'krx' ? 252 : 365;
  return Math.round(sd * Math.sqrt(ppy) * 10000) / 10000;
}

export function gatesFrom(env) {
  try { return mergeGates(env.GATES_JSON ? JSON.parse(env.GATES_JSON) : {}); } catch { return mergeGates({}); }
}

/** Pick the backtest evidence for the gate: local heavy runner first, worker re-run as fallback. */
export function btEvidence(rows, id, strategy = null) {
  if (strategy?.noBacktest) return null; // e.g. AI 단독: no historical AI judgments exist, so any backtest would be an empty no-op
  const local = rows.find((r) => r.strategy_id === id && r.kind === 'wf');
  if (local) return local.summary;
  const w = rows.find((r) => r.strategy_id === id && r.kind === 'worker');
  if (w) return { holdout: w.summary.oos, years: (w.summary.full.days || 0) / 365.25, totalTrades: w.summary.full.trades, trials: 1, source: 'worker' };
  return null;
}

/** Replay the whole paper ledger from scratch with the backtest engine; fills must match 100%. */
export async function signalAgreement(env, kv, strategy, run) {
  if (!run || run.last_t == null) return { matched: 0, total: 0 };
  const replay = { ...run, state: (strategy.createState || createState)(INITIAL_CASH), last_t: null };
  const res = await advanceRun(env, kv, strategy, replay, run.last_t, 2000);
  const stored = (await fillsOf(env.DB, run.id, 0, 100000)).sort((a, b) => a.t - b.t || a.seq - b.seq);
  const key = (f) => `${f.t}|${f.sym}|${f.side}|${Math.round(f.qty * 1e6)}|${Number(f.price).toPrecision(10)}`;
  // B06: multiset match — each replayed fill can satisfy at most one stored fill
  const want = new Map();
  for (const f of res.fills) want.set(key(f), (want.get(key(f)) || 0) + 1);
  const matched = stored.filter((f) => { const k = key(f), n = want.get(k) || 0; if (!n) return false; want.set(k, n - 1); return true; }).length;
  const total = Math.max(stored.length, res.fills.length);
  return { matched: total === 0 ? 0 : matched, total, checkedT: run.last_t };
}

/**
 * 지금 정한 것이 이미 지난 시가에 산 것으로 적히지 않는가. ready 다음 봉에서 판단하고 그다음 봉 시가에 사므로, 그 시가가 아직 안 지났어야 한다.
 */
export function followTimely(ready, now) {
  if (!Number.isFinite(ready)) return false;
  const next = (t) => { do t += DAY; while (!isKrxBusinessDay(t)); return t; };
  return now < kstAt(next(next(kstDayT(ready))), 9, 0);
}
/**
 * 2026-12-23 #F-031: 가족 계좌가 따를 전략을 정하고(core/follow.js), 처음 한 번 가족 계좌를 연구실 전략과 잇는다.
 * 결정 저장과 같은 batch에 들어간다. FAMILY_FOLLOW=off면 아무것도 안 함. 실제 돈·주문과 무관.
 */
export async function followStmts(env, kv, facts, now, usedIds = new Set()) {
  if (String(env.FAMILY_FOLLOW || 'on') === 'off') return [];
  if (!followTimely(kv['ready:krx:1d'], now)) return [];
  // 이 틱이 시작된 뒤 화면에서 가족 설정을 바꿨으면 덮어쓰지 않고 다음 평가로 미룬다
  const raw = (await env.DB.prepare("SELECT v FROM kv WHERE k = 'family:members'").first())?.v ?? null;
  if (JSON.stringify(raw ? JSON.parse(raw) : null) !== JSON.stringify(kv['family:members'] ?? null)) return [];
  const out = [];
  const { follow, seg } = nextFollow(kv['family:follow'] || null, facts, { now, from: kv['ready:krx:1d'] });
  if (seg) {
    kv['family:follow'] = follow;
    out.push(kvSetStmt(env.DB, 'family:follow', follow));
    out.push(eventStmt(env.DB, { t: now, kind: 'stage', strategy_id: null, message: `👪 가족 계좌가 따르는 전략: ${seg.name || '없음(현금)'} — ${seg.why}` }));
  }
  const link = linkMembers(kv['family:members'], now, usedIds);
  if (link) {
    kv['family:members'] = link.state;
    out.push(kvSetStmt(env.DB, 'family:members', link.state));
    out.push(eventStmt(env.DB, { t: now, kind: 'stage', strategy_id: null, message: `👪 가족 설정 변경: ${link.entry.text}` }));
  }
  return out;
}

export async function lifecycleTask(env, kv, now, { only = null } = {}) {
  const gates = gatesFrom(env);
  const prev = await lifecycleAll(env.DB);
  const runs = Object.fromEntries((await getRuns(env.DB)).map((r) => [r.id, r]));
  const bts = await backtests(env.DB);
  const rows = [];
  const stmts = [];
  const killed = new Set();
  let replays = 0; // at most one signal-agreement replay per invocation (CPU budget)
  const facts = []; // automatic decision inputs (full pass only)
  for (const s of allStrategies(kv)) {
    const p = prev[s.id];
    const run = runs[`${s.id}:paper`];
    if (only && !only.includes(s.id) && p) { rows.push({ ...p, id: s.id, btSharpe: btEvidence(bts, s.id, s)?.holdout?.sharpe }); continue; }
    if (s.closed) {
      // 구성원 설정 변경으로 종료된 가족 장부: 더 평가하지 않고 기록만 남긴다
      rows.push({ id: s.id, strategy_id: s.id, family: s.family, version: s.version, stage: 'retired', label: '종료(구성원 변경)', summary: '가족 구성원 설정이 바뀌어 종료된 장부예요. 기록은 그대로 남아요.', checks: [], paper_since: p?.paper_since ?? null, promoted_t: null, closed: true });
      continue;
    }
    const bt = btEvidence(bts, s.id, s);
    let paperSince = Math.max(p?.paper_since || 0, run?.state?.epochT || 0) || null;
    let paper = null;
    if (run && run.last_t != null) {
      const pts = await equityPoints(env.DB, run.id, paperSince || 0);
      const fills = (await fillsOf(env.DB, run.id, paperSince || 0, 5000)).reverse();
      const m = computeMetrics(pts, fills, { market: s.market, tf: s.timeframe });
      paper = { ...m, bars: pts.length, decisions: pts.length, rebalances: new Set(fills.map((f) => f.t)).size, halted: run.state.halted, haltReason: run.state.haltReason };
      Object.defineProperty(paper, '_pts', { value: pts, enumerable: false });
      if (s.timeframe === '1h') paper.days = Math.round((pts.length ? pts[pts.length - 1].t - pts[0].t : 0) / DAY);
      // signal agreement: only for strategies that can be promoted
      if (!s.benchmarkOnly && (!s.researchOnly || s.replayCheck) && !s.external) {
        const ak = `agree:${s.id}`;
        let a = kv[ak];
        if (!a || a.checkedT !== run.last_t) {
          const bars = run.state.bars || 0;
          // replay whenever the ledger moved (stale agreement no longer counts); one replay per invocation for CPU
          // 가족 계좌 둘은 같은 회차에 나아가므로(2026-12-27) 둘째 몫을 하나 더 준다(그러지 않으면 어머니 쪽 검사가 하루씩 밀림)
          if (replays < (s.replayCheck ? 2 : 1) && bars <= 160) {
            replays++;
            a = { ...(await signalAgreement(env, kv, s, run)), at: now };
            // 따르는 가족 장부(replayCheck)는 등급이 없으니, 어긋나기 시작한 날 기록 탭에 한 줄 남긴다
            if (s.replayCheck && a.matched !== a.total && !(kv[ak] && kv[ak].matched !== kv[ak].total)) stmts.push(eventStmt(env.DB, { t: now, kind: 'stage', strategy_id: s.id, message: `🩺 ${s.name}: 다시 돌린 기록과 체결이 어긋남 ${a.matched}/${a.total}` }));
            kv[ak] = a; stmts.push(kvSetStmt(env.DB, ak, a));
          }
        }
        // B05: only an agreement checked up to the CURRENT last_t counts (stale success must not promote)
        paper.agreement = a && a.checkedT === run.last_t ? a : null;
      } else if (s.external) paper.agreement = run.state.agreement || null; // reported by the external engine
    }
    let kill = null;
    if (p?.stage === 'live_candidate' && run) {
      const pts = await equityPoints(env.DB, run.id, p.promoted_t || 0);
      const fl = (await fillsOf(env.DB, run.id, p.promoted_t || 0, 2000)).reverse();
      kill = liveKillSwitch(pts, fl, { market: s.market, backtestMdd: bt?.holdout?.mdd }, gates.live.kill);
    }
    const ev = evaluateStage({ strategy: s, bt, paper, kill, gates });
    let promoted = p?.promoted_t || null;
    if (ev.stage === 'live_candidate' && p?.stage !== 'live_candidate') {
      promoted = run?.last_t || now;
      stmts.push(eventStmt(env.DB, { t: now, kind: 'promote', strategy_id: s.id, message: `${s.name}: '운영 점검 통과(실력 증명 아님)' 단계 도달 — 모의 장부가 백테스트대로 돌아가는 것만 확인됨. 자동 주문은 하지 않습니다.` }));
      stmts.push(env.DB.prepare("INSERT INTO live_budgets (strategy_id, frac, budget_krw, step, status, note, updated_at) VALUES (?, 0, ?, 0, 'eligible', ?, ?) ON CONFLICT(strategy_id) DO UPDATE SET status = 'eligible', budget_krw = excluded.budget_krw, updated_at = excluded.updated_at")
        .bind(s.id, gates.live.budgetKrw[s.market], '미래 실거래 모듈용 예산 기록(현재 주문 기능 없음)', now));
    }
    if (kill?.kill) {
      paperSince = run?.last_t || now; promoted = null;
      stmts.push(eventStmt(env.DB, { t: now, kind: 'kill', strategy_id: s.id, message: `⛔ ${s.name}: ${kill.reason} → '운영 점검 통과' 해제, 모의 검증 다시 시작` }));
      stmts.push(env.DB.prepare("UPDATE live_budgets SET status = 'killed', updated_at = ? WHERE strategy_id = ?").bind(now, s.id));
    } else if (ev.stage !== 'live_candidate') promoted = null;
    if (kill?.kill) killed.add(s.id);
    rows.push({ id: s.id, strategy_id: s.id, family: s.family, version: s.version, stage: ev.stage, label: ev.label, summary: ev.summary, checks: ev.checks, paper_since: paperSince, promoted_t: promoted, btSharpe: bt?.holdout?.sharpe });
    if (!only) {
      facts.push({ id: s.id, name: s.name, market: s.market, cadence: s.cadence, benchmarkOnly: !!s.benchmarkOnly, researchOnly: !!s.researchOnly, simulationOnly: !!s.simulationOnly,
        sleeve: s.sleeve || null, noBacktest: !!s.noBacktest, external: !!s.external, overlay: !!(s.overlayOf || s.usesSignals), memberBook: !!s.memberBook, ownStage: ev.stage, prevStage: p?.stage || null,
        def: s.generated ? { id: s.id, base: s.variantOf, version: s.version, params: s.params, trials: s.priorTrials || 0 } : null, candidate: !!s.candidate, stage: ev.stage, growthCandidate: !!s.growthCandidate, dynamicLeverage: !!s.dynamicLeverage,
        bt: bt ? { dsrLab: bt.dsrLab ?? null, sharpe: bt.holdout?.sharpe ?? null, mdd: bt.holdout?.mdd ?? null } : null,
        paper: paper ? { startT: run.state.startT || null, days: paper.days, rebalances: paper.rebalances, ret: paper.totalReturn, rmRet: paperRiskMatched(paper._pts), mdd: paper.mdd, halted: !!paper.halted, vol: annualVol(paper._pts, s.market, s.timeframe) } : null });
    }
  }
  // 공격형 슬롯: total sleeve loss -30% -> stop every sleeve strategy permanently (no auto refill).
  const sleeveCfg = gates.live.sleeves?.aggressive;
  const sleeveRuns = allStrategies(kv).filter((s) => s.sleeve === 'aggressive').map((s) => runs[`${s.id}:paper`]).filter(Boolean);
  if (sleeveCfg && sleeveRuns.length) {
    const init = sleeveRuns.reduce((a, r) => a + r.state.initialCash, 0);
    const eqNow = sleeveRuns.reduce((a, r) => a + r.state.equity, 0);
    const loss = 1 - eqNow / init;
    if (loss >= sleeveCfg.maxTotalLoss && !kv['sleeve:aggressive:stopped']) {
      const reason = `공격형 슬롯 전체 손실 ${Math.round(loss * 1000) / 10}% (한도 ${Math.round(sleeveCfg.maxTotalLoss * 100)}%) → 슬롯 전체 정지. 자동으로 다시 채우지 않음(고위험 슬롯은 원칙상 기본 제외)`;
      kv['sleeve:aggressive:stopped'] = reason;
      stmts.push(kvSetStmt(env.DB, 'sleeve:aggressive:stopped', reason));
      stmts.push(eventStmt(env.DB, { t: now, kind: 'halt', strategy_id: null, message: `⛔ ${reason}` }));
      for (const r of sleeveRuns) {
        if (r.state.kind === 'futures') { if (r.state.pos) r.state.pending = { action: 'close', reason: '공격형 슬롯 정지' }; }
        else r.state.pending = Object.keys(r.state.pos).map((sym) => ({ sym, side: 'SELL', all: true, qty: r.state.pos[sym].qty, reason: '위험 관리: 공격형 슬롯 전체 손실 한도 → 전량 매도' }));
        r.state.halted = true; r.state.haltReason = reason; r.state.haltBars = -1e12;
        stmts.push(runUpsertStmt(env.DB, r));
      }
    }
    for (const row of rows) if (kv['sleeve:aggressive:stopped'] && allStrategies(kv).find((x) => x.id === row.id)?.sleeve === 'aggressive') {
      row.stage = 'halted'; row.label = STAGES.halted.label; row.summary = kv['sleeve:aggressive:stopped'];
    }
  }
  applySupersession(rows);
  // Stage-change events are decided on the FINAL stage (after supersession / sleeve stop). Comparing the stored
  // stage with the pre-supersession stage re-announced "새 버전으로 대체됨 → 모의 검증 중" on every full pass.
  for (const r of rows) {
    const p = prev[r.id];
    if (!p || (p.stage === r.stage && p.label === r.label) || r.stage === 'live_candidate' || killed.has(r.id)) continue;
    const name = allStrategies(kv).find((x) => x.id === r.id)?.name || r.id;
    stmts.push(eventStmt(env.DB, { t: now, kind: 'stage', strategy_id: r.id, message: `${name}: ${p.label || STAGES[p.stage]?.label || p.stage} → ${r.label}` }));
  }
  // Automatic decision (which strategy / leverage / when to rest) by the pre-registered principles; changes are logged.
  if (!only) {
    // final stages (after supersession / sleeve stop) feed the decision
    for (const f of facts) { const r = rows.find((x) => x.id === f.id); if (r) f.stage = r.stage; }
    // 기준 버전·지문: 값이 달라졌으면 변경 이력에 전·후를 남긴다(다음 평가부터 적용, 지난 결정 기록은 그대로)
    const cc = criteriaChange(kv['criteria:current'] || null, gates, now);
    if (cc.entry) {
      const clog = [...(kv['criteria:log'] || []), cc.entry].slice(-40);
      kv['criteria:log'] = clog; kv['criteria:current'] = cc.current;
      stmts.push(kvSetStmt(env.DB, 'criteria:current', cc.current), kvSetStmt(env.DB, 'criteria:log', clog));
      if (cc.entry.from) stmts.push(eventStmt(env.DB, { t: now, kind: 'decision', strategy_id: null, message: `📐 판단 기준이 바뀌었어요: ${cc.entry.text} (이번 평가부터 적용, 지난 기록은 그대로)` }));
    }
    const d = decideAll(facts, { now, prev: kv['decision:current'] || null, criteria: cc.current });
    // 공개된 사전 등록 후보가 처음 선발되면 '🧪 새 후보 <id> 선발' (주간 결론에도 한 줄 — tick.js weeklyDecisionTask)
    const fc = markFirstCandidateSelections(d.changes, kv['candidates:firstSelected'], (id) => !!candidateById[id], now);
    d.changes = fc.changes;
    if (fc.fresh.length) { kv['candidates:firstSelected'] = fc.firstSelected; stmts.push(kvSetStmt(env.DB, 'candidates:firstSelected', fc.firstSelected)); }
    const log = [...(kv['decision:log'] || []), ...d.changes].slice(-40);
    kv['decision:current'] = d; kv['decision:log'] = log;
    stmts.push(kvSetStmt(env.DB, 'decision:current', d), kvSetStmt(env.DB, 'decision:log', log));
    stmts.push(...await followStmts(env, kv, facts, now, new Set(Object.values(runs).map((r) => r.strategy_id))));
    for (const c of d.changes) stmts.push(eventStmt(env.DB, { t: now, kind: 'decision', strategy_id: c.id, message: `🤖 자동 결정: ${c.text}` }));
  }
  for (const r of rows) stmts.push(lifecycleStmt(env.DB, r));
  stmts.push(kvSetStmt(env.DB, 'lc:at', now));
  if (!only) stmts.push(kvSetStmt(env.DB, 'lc:fullAt', now)); // full-pass time: tick.js lifecyclePlan
  await env.DB.batch(stmts);
  kv['lc:at'] = now;
  if (!only) kv['lc:fullAt'] = now;
  return rows;
}
