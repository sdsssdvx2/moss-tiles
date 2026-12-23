// 가족 장부(따르기): 연구실에서 과거 검증을 통과한 전략 하나를 그대로 따라 사고, 사람마다 정한 한도를 덧씌운다 (2026-12-23 #F-031).
// 가상 돈만, 주문 기능 없음. 무엇을 따를지는 core/follow.js가 정하고(kv 'family:follow'), 여기서는 그 기록대로 움직이기만 한다.
//   - 전략의 비중을 그대로 쓰되 단기채권(현금 대용) 몫은 사지 않고 현금으로 둔다: 상한이 '현금 아닌 돈'의 상한이라서.
//   - 투자 상한·종목 상한을 넘으면 엔진의 applyRisk가 줄인다. 1주가 안 되면 사지 않는다(억지로 올리지 않음).
//   - 전략이 비중을 다시 정하는 날: 가진 종목의 목표가 0.5주에 못 미치면 모두 팔고, 상한을 넘은 만큼은 주수를 올림해 판다
//     (엔진은 파는 수량도 내림하므로, 그대로 두면 1주짜리 계좌는 비중을 영영 못 줄인다).
//   - 손실 한도로 쉰 뒤에는 새 시작으로 본다(지난 기억을 지움).
//   - 따르는 전략이 바뀌면 그 다음 봉에 새 전략의 첫 봉처럼 판단하고, 새 전략에 없는 종목은 판다.
import { createState } from '../core/engine.js';
import { CASH_LIKE } from '../config.js';
import { segIndexAt } from '../core/follow.js';
import { applyRisk } from '../core/risk.js';

/** 1주 단위 계좌에서 줄여야 할 만큼 실제로 줄도록 목표를 고친다. 사는 쪽은 건드리지 않는다. */
export function trimForLots(ctx, targets, risk, reasons = {}) {
  const { targets: capped, notes } = applyRisk(targets, { weights: ctx.weights, blockBuys: false, dailyRet: 0 }, risk);
  for (const [s, n] of Object.entries(notes)) reasons[s] = [reasons[s], n].filter(Boolean).join(' · '); // 상한 때문에 줄였다는 까닭을 남김
  const out = { ...capped };
  for (const [s, w] of Object.entries(capped)) {
    const q = ctx.positions[s] || 0, px = ctx.last(s)?.c;
    if (!(q > 0) || !(px > 0) || !(w > 0)) continue;
    const want = (w * ctx.equity) / px;
    if (want < 0.5) { out[s] = 0; continue; }
    const over = targets[s] > w + 1e-9 && (ctx.weights[s] || 0) > w + 1e-9; // 상한 때문에 줄어든 목표보다 더 들고 있음
    if (over) { const keep = Math.floor(want + 1e-9); out[s] = keep > 0 ? ((keep - 1e-6) * px) / ctx.equity : 0; }
  }
  return out;
}
const held = (ctx) => Object.keys(ctx.positions).filter((s) => (ctx.positions[s] || 0) > 0);

/**
 * @param book { id, who, cash, prof, profileLabel }  prof = PRINCIPLES.memberProfiles의 한 줄
 * @param segs 따르기 기록(kv 'family:follow'.segs)
 * @param byId 연구실 전략 { id: 전략 } (가족 장부 제외)
 */
export function makeFollowBook({ id, who, cash, prof }, segs, byId) {
  const used = segs.map((s) => byId[s.id]).filter(Boolean);
  const cur = byId[segs[segs.length - 1]?.id] || null;
  const risky = (s) => s.universe.filter((x) => !CASH_LIKE.has(x));
  const risk = { maxPositionWeight: prof.maxAsset, minCash: 1 - prof.maxTotal, dailyLossLimit: 0.02, weeklyLossLimit: 0.04, maxDrawdownHalt: prof.drawdown, haltCooldownBars: 20, rebalanceBand: 0.03 };
  return {
    id, family: id.replace(/_v\d+$/, ''), version: 1, cadence: 'slow', priorTrials: 0, researchOnly: true, noBacktest: true,
    noBacktestNote: '연구실 전략을 따라 사는 가족 장부 → 과거 검증은 따르는 전략 쪽에서 하고, 여기는 가짜 돈 기록만 쌓아요',
    profile: who, initialCash: cash, follows: cur ? { id: cur.id, name: cur.name } : null,
    name: `가족 장부(${who}): ${Math.round(cash / 10000).toLocaleString('ko-KR')}만 원${cur ? '' : ' (현금 대기)'}`,
    market: 'krx', timeframe: '1d', benchSym: '278530', params: {}, grid: null,
    // 지난 줄의 종목·필요 기간까지 합쳐야 처음부터 다시 돌려도 같은 체결이 나온다
    universe: [...new Set(['278530', ...used.flatMap((s) => s.universe)])],
    /** 준비 표시를 잴 종목: 아직 안 지난 봉에 효력 있는 줄들의 종목 + 지금 가진 것·주문 중인 것. 이미 그만둔 전략의 종목은 기다리지 않는다. */
    readyUniverse(run) {
      const last = Math.max(run?.last_t ?? -Infinity, run?.start_after ?? -Infinity);
      const from = run && Number.isFinite(last) ? Math.max(0, segIndexAt(segs, last + 1)) : Math.max(0, segs.length - 1);
      const st = run?.state || {};
      return [...new Set(['278530', ...segs.slice(from).flatMap((s) => byId[s.id]?.universe || []), ...Object.keys(st.pos || {}), ...(Array.isArray(st.pending) ? st.pending : []).map((o) => o.sym)])];
    },
    lookback: Math.max(75, ...used.map((s) => s.lookback || 100)),
    risk, replayCheck: true, // 선발 대상은 아니지만 재생 일치는 검사한다(jobs/lifecycle.js)
    createState: () => createState(cash),
    description: `연구실에서 과거 검증을 통과한 전략을 따라 가짜 돈으로 사고파는 ${who} 장부. ${cur ? `지금은 '${cur.name}'을 따름.` : '지금은 통과한 전략이 없어 현금.'} 가상 ${cash.toLocaleString('ko-KR')}원, 투자 상한 ${Math.round(prof.maxTotal * 100)}%(나머지 현금), 한 종목 최대 ${Math.round(prof.maxAsset * 100)}%, 가장 많았을 때보다 ${Math.round(prof.drawdown * 100)}% 줄면 전부 팔고 20거래일 쉼.`,
    decide(ctx) {
      const k = segIndexAt(segs, ctx.t);
      if (k < 0) return null;
      const seg = segs[k];
      const same = ctx.mem.seg === k && ctx.mem.last === ctx.barIndex - 1; // 건너뛴 봉이 있으면(쉬었으면) 새 시작
      const mem = { ...(same ? ctx.mem : { seg: k, start: ctx.barIndex, m: {} }), last: ctx.barIndex };
      const base = seg.id ? byId[seg.id] : null;
      const own = held(ctx);
      if (!base) {
        if (seg.id || !own.length) return { mem }; // 전략 정의를 못 찾으면 가진 것 유지(그만두는 줄이 붙으면 판다)
        return { targets: {}, reasons: Object.fromEntries(own.map((s) => [s, '따르던 전략이 끝나서 정리'])), mem };
      }
      const d = base.decide({ ...ctx, params: base.params, universe: base.universe, benchSym: base.benchSym, mem: mem.m || {}, barIndex: ctx.barIndex - mem.start });
      if (d?.mem) mem.m = d.mem;
      const allow = new Set(risky(base));
      const stray = own.filter((s) => !allow.has(s)); // 지난 전략에서 산 것이 남았으면(시세가 없어 못 판 경우 포함) 계속 판다
      if (!d?.targets) {
        if (!same && own.length) return { targets: {}, reasons: Object.fromEntries(own.map((s) => [s, '따르는 전략이 바뀌어서 정리'])), mem };
        if (!stray.length) return { mem };
        return { targets: Object.fromEntries(own.filter((s) => allow.has(s)).map((s) => [s, ctx.weights[s] || 0])), reasons: Object.fromEntries(stray.map((s) => [s, '따르던 전략이 바뀌어서 정리'])), mem };
      }
      const targets = {}, reasons = {};
      for (const [s, w] of Object.entries(d.targets)) if (!CASH_LIKE.has(s)) targets[s] = w;
      for (const s of new Set([...Object.keys(targets), ...own])) reasons[s] = d.reasons?.[s] || (stray.includes(s) ? '따르던 전략이 바뀌어서 정리' : '따르는 전략의 비중에 맞춤');
      return { targets: trimForLots(ctx, targets, risk, reasons), reasons, mem };
    },
  };
}
