// 가족 계좌를 사람마다 한 덩어리로: 지금 얼마 · 산 것 · 왜 · 다음에 할 일 (2026-12-23 #F-030 6, #F-031 5).
// 첫 화면(glance)·[가족] 탭·봇의 하루 한 줄이 모두 여기서 만든 글을 쓴다. 읽기만 하고, 이미 저장된 장부 상태만 본다.
// 두 사람 금액을 한 숫자로 더하지 않는다 — '110만 원 그대로'로만 보여 무엇인지 알 수 없었다(사용자 12-23).
import { symName } from '../config.js';
import { currentSeg } from '../core/follow.js';
import { kstDayT, kstAt, isKrxBusinessDay, nextKrxBusinessDay } from '../core/calendar.js';

/** 전략을 주식 모르는 사람 말로. 없으면 이름만. */
export const FOLLOW_PLAIN = Object.freeze({
  etf_voltarget_v1: '많이 흔들리는 ETF는 조금, 덜 흔들리는 ETF는 많이 사는 규칙. 한 달에 한 번, 매달 첫 거래일에 다시 맞춰요',
});
export const plainStrategy = (n) => String(n || '').replace(/^([A-Z]\d?\.|후보:)\s*/, '').replace(/\s*\(.*\)$/, '');
const won = (x) => `${Math.round(x).toLocaleString('ko-KR')}원`;
const man = (x) => `${(x / 10000).toLocaleString('ko-KR')}만 원`;
const bar = (t) => { const d = new Date(t * 1000); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
const kday = (t) => bar(t + 9 * 3600);

/** 비중을 다시 정하는 때(전략마다). 모르는 전략이면 날짜를 지어내지 않는다. */
const FOLLOW_EVERY = Object.freeze({ etf_voltarget_v1: 'month' });
const WD = '일월화수목금토';
export const dayWord = (t) => `${bar(t)}(${WD[new Date(t * 1000).getUTCDay()]})`;
/** 마지막으로 본 봉 lastT 뒤에 비중을 다시 정하는 날(다음 달 첫 거래일)과, 그 결과로 사고파는 날(그다음 거래일). */
export function nextRebalance(id, lastT) {
  if (FOLLOW_EVERY[id] !== 'month' || !Number.isFinite(lastT)) return null;
  const d = new Date(lastT * 1000), first = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
  const decide = isKrxBusinessDay(first) ? first : nextKrxBusinessDay(first);
  return { decide, trade: nextKrxBusinessDay(decide) };
}

/** 계좌 하나. book = 전략 객체(isFamilyBook), state = 모의 장부 상태(없으면 아직 시작 전). */
export function familyRow(book, state, follow, now = null) {
  const seg = book.follows !== undefined ? currentSeg(follow) : null;
  const linked = book.follows !== undefined;
  const cash0 = state?.initialCash ?? book.initialCash;
  const row = { id: book.id, label: book.profile, budget: cash0, budgetText: man(cash0), linked, equity: null, diff: 0, held: [], bought: '', why: '', next: '', orders: [], note: '',
    follow: linked ? { id: seg?.id || null, name: seg?.id ? plainStrategy(seg.name) : null, plain: FOLLOW_PLAIN[seg?.id] || null, since: seg?.at ?? null, sinceText: seg ? kday(seg.at) : null, why: seg?.why || null } : null };
  const followWhy = !linked ? '' : seg?.id ? `연구실에서 과거 검증을 통과한 '${row.follow.name}'을 따라요` : '과거 검증을 통과한 전략이 없어 현금으로 기다려요';
  if (!state || state.lastT == null) return { ...row, equity: cash0, bought: '아직 산 것 없음', why: followWhy, next: '방금 새로 시작했어요. 다음 거래일 장이 끝나면 처음 고르고, 그다음 거래일 아침 값으로 사요' };
  row.equity = Math.round(state.equity);
  row.diff = Math.round(state.equity - state.initialCash);
  row.held = Object.entries(state.pos || {}).filter(([, p]) => (p?.qty || 0) > 0).map(([sym, p]) => ({ sym, name: symName(sym), qty: p.qty, value: Math.round(p.qty * (state.lastPx?.[sym] || 0)) })).sort((a, b) => b.value - a.value);
  const pend = Array.isArray(state.pending) ? state.pending : [];
  row.bought = row.held.length ? row.held.map((h) => `${h.name} ${h.qty}주(${won(h.value)})`).join(' · ') : state.fills ? '지금 들고 있는 것 없음' : '아직 산 것 없음';
  row.orders = pend.map((o) => `${symName(o.sym)} ${o.qty}주 ${o.side === 'BUY' ? '사요' : '팔아요'}`);
  // 2026-12-25 #F-046 5: 언제 사고파는지 날짜로. 주문은 마지막으로 본 거래일의 다음 거래일 아침 값으로 체결된다(시세는 하루 늦게 들어온다).
  if (pend.length && now != null) {
    const d = nextKrxBusinessDay(state.lastT);
    row.order = { day: d, dayText: dayWord(d), waiting: now >= kstAt(d, 9) };
  }
  const re = linked && seg?.id && !state.halted && now != null ? nextRebalance(seg.id, state.lastT) : null;
  if (re) row.rebalance = { decide: re.decide, trade: re.trade, decideText: dayWord(re.decide), tradeText: dayWord(re.trade), waiting: re.decide <= kstDayT(now) };
  if (pend.length) row.next = `다음 거래일 아침에 ${row.orders.join(', ')}`;
  if (state.dist?.net > 0) row.note = `받은 분배금 ${won(state.dist.net)}(세금 뺀 값)`;
  if (state.halted) { row.why = `정해 둔 손실 한도에 닿아 모두 팔고 쉬는 중이에요`; if (!pend.length) row.next = '20거래일 쉰 뒤 저절로 다시 시작해요'; return row; }
  row.why = followWhy;
  // 전략이 사라고 했는데 1주 값이 그 몫보다 비싸 못 산 것: 숫자로 말한다
  const tooBig = linked && seg?.id ? Object.entries(state.lastTargets?.targets || {}).filter(([sym, w]) => w > 0 && !state.pos?.[sym] && !pend.some((o) => o.sym === sym) && state.lastPx?.[sym] > w * state.equity) : [];
  const got = new Set([...row.held.filter((h) => !pend.some((o) => o.sym === h.sym && o.side === 'SELL' && (o.all || o.qty >= h.qty))).map((h) => h.sym), ...pend.filter((o) => o.side === 'BUY').map((o) => o.sym)]).size;
  if (tooBig.length && got) row.note = [`금액이 작아 사실상 ${got}종목이에요: ${tooBig.map(([sym, w]) => `${symName(sym)} 1주 ${won(state.lastPx[sym])}인데 이 계좌 몫은 ${won(w * state.equity)}`).join(', ')}`, row.note].filter(Boolean).join(' · ');
  if (linked && seg?.id && !row.held.length && !pend.length) {
    const miss = tooBig
      .map(([sym, w]) => `${symName(sym)} 1주 ${won(state.lastPx[sym])} > 쓸 수 있는 돈 ${won(w * state.equity)}`);
    row.why = miss.length ? `1주 값이 이 계좌 몫보다 비싸 못 샀어요: ${miss.join(', ')}` : `${followWhy}. 아직 사라는 신호가 없었어요`;
  }
  return row;
}

/** 지금의 가족 계좌 전부. books = [{ book, state }] */
export const familyRows = (books, follow, now = null) => books.map(({ book, state }) => familyRow(book, state, follow, now));

/** 따르는 전략이 바뀐 기록(새것부터) — 화면의 '언제 바뀌었는지' 줄. */
export function followHistory(follow) {
  return [...(follow?.segs || [])].reverse().map((s) => ({ at: s.at, day: kday(s.at), name: s.id ? plainStrategy(s.name) : '없음(현금)', why: s.why }));
}
/** 봇·첫 화면용 한 줄: '본인 10만 원 → 99,980원 · KODEX … 1주' */
export function familyLine(r) {
  const move = r.diff === 0 ? '' : ` (${r.diff > 0 ? '+' : '−'}${won(Math.abs(r.diff))})`;
  return `${r.label}: 가짜 돈 ${r.budgetText}으로 시작 → 지금 ${won(r.equity)}${move} · ${r.held.length ? `산 것: ${r.bought}` : r.bought}`;
}
