// ETF 분배금(2026-12-24 #F-035): 모의 장부는 그날 종가로 돌아 분배락일에 값만 내려가고 받은 돈이 없었다. 여기서 받은 돈을 넣는다.
// 순수 계산만. 받을 수량은 분배락일 전 마지막 봉이 끝났을 때 가진 수량, 돈은 실제 지급일 봉에 현금으로 들어온다.
// 과거 검증에는 쓰지 않는다: 네이버의 옛 ETF 시세는 분배금만큼 이미 낮춰 고친 값이라 두 번 세게 된다.
import { DAY, dayT, isKrxBusinessDay, prevKrxBusinessDay } from './calendar.js';

/** 이 날(분배락일)부터 센다. 그 전 분배금은 소급하지 않는다(이미 쌓인 기록은 그대로). */
export const DIST_FROM = Date.UTC(2027, 0, 4) / 1000;
/** 원천징수 15.4%. 실제 과세표준은 분배금보다 작을 때가 있어, 실제보다 적게 받는 쪽이다. */
export const DIST_TAX = 0.154;
const HOLD_KEEP = 60 * DAY;

/** 1주당 amt원을 qty주 가졌을 때 { gross, tax, net }(원). */
export function distNet(qty, amt) {
  const gross = Math.floor(Number((qty * amt).toPrecision(12)));
  const tax = Math.floor(Number((gross * DIST_TAX).toPrecision(12)));
  return { gross, tax, net: gross - tax };
}

const isYmd = (s) => /^20\d{6}$/.test(String(s));
const lastOpen = (t) => (isKrxBusinessDay(t) ? t : prevKrxBusinessDay(t));
const SAME = 10 * DAY; // 분배는 잦아야 한 달에 한 번 → 기준일이 이보다 가까우면 같은 분배금(기준일이 정정된 것)
/** 출처 한 줄이 쓸 만한 모양인가(터무니없는 값, 기준일보다 앞서거나 60일 넘게 뒤인 지급일은 안 씀. 실제로는 2~7일 뒤). */
export const distRowOk = (r) => isYmd(r?.payment_ymd) && isYmd(r?.actual_ymd) && dayT(r.actual_ymd) >= dayT(r.payment_ymd) && dayT(r.actual_ymd) - dayT(r.payment_ymd) <= 60 * DAY && Number(r?.distribution) > 0 && Number(r?.distribute_rt_pct) < 20;
/**
 * 받은 자료(ETFro JSON의 distributions.recent)를 장부 기록에 합친다. 새 목록과 바뀌었는지를 돌려준다.
 * ready = 지금 준비된 마지막 국내 봉. 지급 봉은 늘 ready보다 뒤라서 이미 지난 봉의 장부는 바뀌지 않는다.
 * - 지급 봉이 지난 줄: 다시 돌렸을 때 똑같아야 하므로 출처가 달라져도 고치지 않고, 같은 분배금을 또 넣지도 않는다.
 * - 아직 안 준 줄: 이번에 받은 목록으로 갈아 끼운다(기준일·금액 정정, 취소). 받은 목록이 그때까지 닿지 않으면 그대로 둔다.
 */
export function mergeDist(items, sym, recent, ready) {
  const old = items || [], good = (recent || []).filter(distRowOk);
  if (!good.length) return { items: old, changed: false };
  const oldest = Math.min(...good.map((r) => dayT(r.payment_ymd)));
  const mine = old.filter((x) => x.sym === sym), paid = mine.filter((x) => x.pay <= ready), open = mine.filter((x) => x.pay > ready);
  const next = open.filter((x) => x.rec < oldest);
  for (const r of good) {
    const rec = dayT(r.payment_ymd), pay = dayT(r.actual_ymd), ex = prevKrxBusinessDay(lastOpen(rec));
    if (ex < DIST_FROM || pay < ex || [...paid, ...next].some((x) => Math.abs(x.rec - rec) < SAME)) continue;
    next.push({ sym, rec, ex, pay: Math.max(pay, ready + DAY), amt: Number(r.distribution) });
  }
  next.sort((a, b) => a.rec - b.rec);
  const changed = JSON.stringify(next) !== JSON.stringify(open);
  return changed ? { items: [...old.filter((x) => x.sym !== sym), ...paid, ...next], changed } : { items: old, changed };
}

/** 봉이 끝날 때 가진 수량을 바뀐 때만 적는다. 오래된 줄은 하나만 남기고 지운다. */
export function noteHoldings(state, t) {
  const q = Object.fromEntries(Object.entries(state.pos).filter(([, p]) => p.qty > 0).map(([s, p]) => [s, p.qty]).sort(([a], [b]) => (a < b ? -1 : 1)));
  const log = state.hold || (state.hold = []);
  if (!log.length || JSON.stringify(log[log.length - 1].q) !== JSON.stringify(q)) log.push({ t, q });
  while (log.length > 1 && log[1].t < t - HOLD_KEEP) log.shift();
}

/** 분배락일 전 마지막 봉이 끝났을 때 가진 수량. 그때 기록이 없으면 0. */
export function heldBefore(state, sym, ex) {
  let q = 0;
  for (const h of state.hold || []) { if (h.t >= ex) break; q = h.q[sym] || 0; }
  return q;
}

/**
 * 봉 t에 들어오는 분배금을 현금에 더한다. prevT = 바로 앞 봉.
 * 비교 기준선(그냥 들고 있기)도 같은 날 같은 세금으로 받은 것으로 친다 — 장부만 받으면 후보가 거저 유리해진다.
 */
export function payDist(state, prevT, t, dist, events, nameOf = (s) => s, benchSym = null) {
  if (prevT == null) return;
  for (const d of dist) {
    if (!(d.pay > prevT && d.pay <= t)) continue;
    if (d.sym === benchSym && state.benchStart != null && state.startT < d.ex && state.lastPx[benchSym] > 0) state.benchDist = (state.benchDist || 1) * (1 + (d.amt * (1 - DIST_TAX)) / state.lastPx[benchSym]);
    const qty = heldBefore(state, d.sym, d.ex);
    if (!(qty > 0)) continue;
    const { net, tax } = distNet(qty, d.amt);
    if (net <= 0) continue;
    state.cash += net;
    state.dist = { net: (state.dist?.net || 0) + net, tax: (state.dist?.tax || 0) + tax, n: (state.dist?.n || 0) + 1, last: t };
    events.push({ t, kind: 'dist', sym: d.sym, message: `${nameOf(d.sym)} 분배금 ${net.toLocaleString('ko-KR')}원 받음(${qty}주 × ${d.amt}원에서 세금 ${tax.toLocaleString('ko-KR')}원 뺌)` });
  }
}
