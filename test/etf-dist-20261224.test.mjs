// 2026-12-24 #F-035 3: 모의 장부에 ETF 분배금. 숫자는 모두 지어낸 것.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DIST_FROM, distNet, mergeDist, heldBefore } from '../src/core/dist.js';
import { distTask, DIST_SYMS, DIST_EVERY, DIST_RETRY } from '../src/jobs/dist.js';
import { advanceRun } from '../src/jobs/paper.js';
import { signalAgreement } from '../src/jobs/lifecycle.js';
import { createState } from '../src/core/engine.js';
import { runBacktest } from '../src/core/backtest.js';
import { nextKrxBusinessDay, prevKrxBusinessDay, dayT } from '../src/core/calendar.js';
import { candleStmts, fillStmts, kvAll } from '../src/db/store.js';
import { eventRoute, parseSettings } from '../src/core/notify-schedule.js';
import { makeD1 } from './helpers.mjs';

const DAY = 86400, S = '153130';
const days = (from, n) => { const out = [from]; while (out.length < n) out.push(nextKrxBusinessDay(out[out.length - 1])); return out; };
const D = days(dayT('20270104'), 14); // 1/4 월 ~
const row = (rec, paid, amt) => ({ payment_ymd: rec, actual_ymd: paid, distribution: amt, distribute_rt_pct: 0.2 });
// 살 봉·팔 봉을 정해 둔 전략: buy 봉 끝에 주문 → 다음 봉 시가에 삼
const book = (buy, sell = Infinity) => ({ id: 'x_v1', family: 'x', version: 1, name: 'x', market: 'krx', timeframe: '1d', universe: [S], benchSym: S, params: {}, lookback: 1,
  risk: { maxPositionWeight: 1, minCash: 0, rebalanceBand: 0 }, decide: (c) => (c.t === buy ? { targets: { [S]: 0.5 } } : c.t === sell ? { targets: { [S]: 0 } } : null) });
async function setup(px = 100_000) {
  const DB = makeD1();
  await DB.batch(candleStmts(DB, 'krx', '1d', S, D.map((t) => ({ t, o: px, h: px, l: px, c: px, v: 1 })), 'krx'));
  return DB;
}
const go = (DB, kv, s, run, toT, n = 100) => advanceRun({ DB }, kv, s, run, toT, n);
const fresh = (mode = 'paper') => ({ id: `x_v1:${mode}`, strategy_id: 'x_v1', mode, state: createState(10_000_000), start_after: D[0] - 1, last_t: null });

test('세금 15.4%를 원 단위로 버림', () => {
  assert.deepEqual(distNet(23, 272), { gross: 6256, tax: 963, net: 5293 });
  assert.deepEqual(distNet(1, 3), { gross: 3, tax: 0, net: 3 });
});

test('받은 자료 합치기: 분배락일은 앞 거래일, 시작 전·이상한 값은 안 씀, 늦게 알면 다음 봉, 지난 줄은 안 고침', () => {
  const rec = '20270115', paid = '20270118';
  let r = mergeDist([], S, [row(rec, paid, 200), row('20261215', '20261217', 272), row(rec, 'x', 1), { ...row('20270215', '20270216', 90_000), distribute_rt_pct: 80 }], D[2]);
  assert.deepEqual(r.items, [{ sym: S, rec: dayT(rec), ex: prevKrxBusinessDay(dayT(rec)), pay: dayT(paid), amt: 200 }]);
  assert.equal(mergeDist(r.items, S, [row(rec, paid, 200)], D[3]).changed, false);
  assert.equal(mergeDist(r.items, S, [row(rec, paid, 210)], D[3]).items[0].amt, 210, '지급 전이면 고친 값을 씀');
  assert.equal(mergeDist(r.items, S, [row(rec, paid, 210)], dayT(paid)).items[0].amt, 200, '지급 봉이 지났으면 그대로');
  const late = mergeDist([], S, [row(rec, paid, 200)], dayT(paid) + DAY).items[0];
  assert.equal(late.pay, dayT(paid) + 2 * DAY, '이미 준비된 봉 뒤로');
  // 1월 4일 기준 분배금(분배락 12월 30일)은 시작 전
  assert.equal(mergeDist([], S, [row('20270104', '20270105', 50)], D[0]).items.length, 0);
  assert.equal(DIST_FROM, D[0]);
});

test('장부: 분배락 전날 가진 수량만큼 지급일에 받음 · 체결에는 안 들어감 · 다시 돌려도 같음', async () => {
  const DB = await setup(), kv = { 'krx:dist': { items: [{ sym: S, rec: D[6], ex: D[5], pay: D[8], amt: 250 }] } };
  const s = book(D[1]), run = fresh();
  const r = await go(DB, kv, s, run, D[7]);
  const qty = run.state.pos[S].qty, before = run.state.cash;
  assert.ok(qty > 0); assert.equal(run.state.dist, undefined);
  const r2 = await go(DB, kv, s, run, D[13]);
  const { net, tax } = distNet(qty, 250);
  assert.equal(run.state.cash, before + net);
  assert.deepEqual(run.state.dist, { net, tax, n: 1, last: D[8] });
  assert.equal(r2.fills.length, 0);
  assert.deepEqual(r2.events.map((e) => [e.kind, e.t]), [['dist', D[8]]]);
  await DB.batch(fillStmts(DB, run.id, r.fills));
  const a = await signalAgreement({ DB }, kv, s, run);
  assert.deepEqual([a.matched, a.total], [1, 1]);
  const again = fresh(); await go(DB, kv, s, again, D[13]);
  assert.deepEqual(again.state, run.state, '한 번에 돌리나 나눠 돌리나 같음');
});

test('분배락일에 산 것은 못 받고, 분배락 뒤 지급 전에 판 것은 받음', async () => {
  const kv = { 'krx:dist': { items: [{ sym: S, rec: D[6], ex: D[5], pay: D[8], amt: 250 }] } };
  const late = fresh(); await go(await setup(), kv, book(D[4]), late, D[13]); // D[4] 끝에 정해 D[5](분배락일) 시가에 삼
  assert.ok(late.state.pos[S].qty > 0); assert.equal(late.state.dist, undefined);
  const sold = fresh(); await go(await setup(), kv, book(D[1], D[4]), sold, D[13]); // 분배락일 시가에 팖
  assert.equal(sold.state.pos[S], undefined); assert.equal(sold.state.dist.n, 1);
  assert.equal(heldBefore(sold.state, S, D[5]) > 0, true);
});

test('과거 검증과 워커 재검증(bt)에는 안 들어감', async () => {
  const kv = { 'krx:dist': { items: [{ sym: S, rec: D[6], ex: D[5], pay: D[8], amt: 250 }] } };
  const bt = fresh('bt'); await go(await setup(), kv, book(D[1]), bt, D[13]);
  assert.equal(bt.state.dist, undefined); assert.equal(bt.state.hold, undefined);
  const r = runBacktest({ strategy: book(D[1]), series: { [S]: D.map((t) => ({ t, o: 1e5, h: 1e5, l: 1e5, c: 1e5, v: 1 })) } });
  assert.equal(r.state.dist, undefined);
});

test('받기: 종목마다 하루 한 번, 실패하면 장부 줄은 그대로 두고 3시간 뒤 다시 · 알림은 안 감', async () => {
  const DB = makeD1(), now = 1_800_000_000, kv = { 'ready:krx:1d': D[3] };
  const asked = [];
  const ok = async (u) => { asked.push(u.match(/(\d{6})\.json$/)[1]); return { ok: true, text: async () => JSON.stringify({ code: asked.at(-1), distributions: { recent: asked.at(-1) === S ? [row('20270115', '20270118', 200)] : [] } }) }; };
  for (let i = 0; i < DIST_SYMS.length; i++) assert.equal(await distTask({ DB }, kv, now + i, { fetcher: ok }), true);
  assert.deepEqual([...asked].sort(), [...DIST_SYMS].sort());
  assert.equal(await distTask({ DB }, kv, now + 100, { fetcher: ok }), false);
  assert.equal((await kvAll(DB))['krx:dist'].items.length, 1);
  const later = now + DIST_EVERY + 50;
  await distTask({ DB }, kv, later, { fetcher: async () => ({ ok: false, status: 403 }) });
  assert.equal(kv['krx:dist'].items.length, 1);
  const bad = Object.entries(kv['krx:dist'].at).find(([, t]) => t === later - DIST_EVERY + DIST_RETRY);
  assert.ok(bad);
  assert.match(DB.raw.prepare("SELECT err FROM data_health WHERE source = 'dist:etfro'").get().err, /ETFRO_HTTP_403/);
  assert.equal(await distTask({ DB }, {}, now, { fetcher: ok }), false, '시세 준비 전에는 안 받음');
  for (const style of ['simple', 'detail']) assert.equal(eventRoute('dist', { nowSec: now, settings: parseSettings({ style }) }), 'drop');
});

test('기준일 정정·취소: 두 번 주지 않고, 준 뒤에는 안 바뀜, 짧게 온 목록은 그대로 둠', () => {
  const R = dayT('20270125');
  const a = mergeDist([], S, [row('20270129', '20270203', 100)], R).items;
  assert.equal(a.length, 1);
  const b = mergeDist(a, S, [row('20270128', '20270203', 100)], R).items;
  assert.deepEqual(b.map((x) => x.rec), [dayT('20270128')]); // 옛 줄은 빠지고 하나만
  assert.equal(mergeDist(a, S, [], R).items, a);
  assert.deepEqual(mergeDist(a, S, [row('20261230', '20270105', 100), row('20260130', '20260203', 90)], R).items, []); // 취소됨
  const after = dayT('20270204');
  assert.deepEqual(mergeDist(a, S, [row('20270128', '20270203', 120)], after).items, a); // 이미 줌
  assert.equal(mergeDist(a, S, [row('20270129', '20270203', 100), row('20270226', '20270304', 80)], after).items.length, 2);
  assert.equal(mergeDist([], S, [row('20270103', '20270106', 100), row('20270131', '20270203', 5)], dayT('20270104')).items[0].ex, prevKrxBusinessDay(dayT('20270129'))); // 기준일이 일요일
});

test('비교 기준선도 분배금을 받음: 계속 들고 있던 만큼만, 세금 뺀 값', async () => {
  const DB = await setup(), s = book(D[0]), run = fresh();
  const kv = { 'krx:dist': { v: 1, at: {}, items: [{ sym: S, rec: D[5], ex: D[4], pay: D[7], amt: 1000 }] } };
  const { points } = await go(DB, kv, s, run, D.at(-1));
  assert.equal(points.find((p) => p.t === D[6]).bench, 10_000_000);
  assert.equal(points.find((p) => p.t === D[7]).bench, 10_084_600); // 1,000원 × 0.846 / 100,000원
  assert.equal(points.at(-1).bench, 10_084_600);
});

test('출처의 칸 이름이 바뀌면 조용히 넘기지 않고 오류로 남김', async () => {
  const DB = await setup(), kv = { 'ready:krx:1d': D[0] };
  await distTask({ DB }, kv, 1_800_000_000, { fetcher: async (u) => new Response(JSON.stringify({ code: u.match(/etf\/(\w+)\.json/)[1], distributions: { recent: [{ pay: '20270103' }] } })) });
  const h = DB.raw.prepare("SELECT * FROM data_health WHERE source='dist:etfro'").get();
  assert.match(h.err, /ETFRO_SHAPE/);
});

test('지급일 오타: 연도가 틀린 줄은 안 쓰고, 한 달 틀린 줄은 출처가 고치면 따라감', () => {
  const R = dayT('20270210');
  assert.equal(mergeDist([], S, [row('20270215', '20280217', 100), row('20270115', '20270119', 90)], R).items.some((x) => x.rec === dayT('20270215')), false);
  assert.equal(mergeDist([], S, [row('20270215', '20270210', 100)], R).items.length, 0);
  const a = mergeDist([], S, [row('20270215', '20270315', 100)], R).items;
  assert.equal(a[0].pay, dayT('20270315'));
  assert.equal(mergeDist(a, S, [row('20270215', '20270217', 100)], R + DAY).items[0].pay, dayT('20270217'));
});
