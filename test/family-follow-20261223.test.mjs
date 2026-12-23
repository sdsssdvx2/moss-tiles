// 2026-12-23 #F-031·#F-030: 가족 계좌가 연구실 전략을 따르고, 옛 규칙 장부·시도 수·재생 일치는 그대로인지.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { makeD1, makeBars } from './helpers.mjs';
import { nextFollow, segIndexAt, followable, REPICK_DAYS } from '../src/core/follow.js';
import { trimForLots, makeFollowBook } from '../src/strategies/family-follow.js';
import { allStrategies, activeStrategies, byId, STRATEGIES } from '../src/strategies/index.js';
import { isFamilyBook, familySelfV1 } from '../src/strategies/family.js';
import { linkMembers, applyMemberOp, membersView, defaultMembers } from '../src/core/members.js';
import { paperTask, readyFor } from '../src/jobs/paper.js';
import { signalAgreement, followStmts, followTimely } from '../src/jobs/lifecycle.js';
import { getRuns, kvAll, kvSetStmt } from '../src/db/store.js';
import { dailyBriefText } from '../src/jobs/notify.js';
import { eventRoute, parseSettings } from '../src/core/notify-schedule.js';
import { buildScorecard } from '../src/core/scorecard.js';
import { overview } from '../src/api.js';
import { ledgerSummary } from '../src/jobs/ask.js';
import { familyRow } from '../src/jobs/family-view.js';
import { firstSunday, learnLines } from '../src/jobs/learn-view.js';
import { dashboardHtml } from '../src/ui/dashboard.js';
import { labTrialsCount } from '../backtest/run.mjs';

const DAY = 86400, E = 'etf_voltarget_v1';
const fact = (id, o = {}) => ({ id, name: id, market: 'krx', stage: 'paper', bt: { dsrLab: 0.3 }, ...o });
const seg = (from, id) => ({ from, id, name: id, why: 'x', at: from });

test('고르기: 국내·검증 통과만, 실력 확률 순, 빠질 것은 다 빠짐', () => {
  const bad = ['benchmarkOnly', 'researchOnly', 'simulationOnly', 'sleeve', 'growthCandidate', 'noBacktest', 'external', 'overlay', 'memberBook'];
  for (const k of bad) assert.equal(followable(fact('x', { [k]: k === 'sleeve' ? 'aggressive' : true })), false, k);
  assert.equal(followable(fact('x', { market: 'crypto' })), false);
  assert.equal(followable(fact('x', { stage: 'bt_failed' })), false);
  assert.equal(followable(fact('x', { bt: null })), false);
  const { seg: s } = nextFollow(null, [fact('b', { bt: { dsrLab: 0.5 } }), fact('a', { bt: { dsrLab: 0.5 } }), fact('c', { bt: { dsrLab: 0.9 }, researchOnly: true }), fact('d', { bt: { dsrLab: 0.2 } })], { now: 100, from: 10 });
  assert.equal(s.id, 'a');
  assert.equal(nextFollow(null, [], { now: 100, from: 10 }).seg.id, null);
  assert.equal(nextFollow(null, [fact('a')], { now: 100, from: undefined }).seg, null);
});

test('갈아타지 않음 · 그만두는 때 · 28일 · 정지는 부분 평가에서 난 것도', () => {
  const f0 = nextFollow(null, [fact('a')], { now: 0, from: 1 }).follow;
  const better = fact('z', { bt: { dsrLab: 0.99 } });
  for (const o of [{}, { stage: 'backtest' }, { stage: 'retired', ownStage: 'paper' }, { stage: 'live_candidate' }]) assert.equal(nextFollow(f0, [fact('a', o), better], { now: 9, from: 2 }).seg, null, JSON.stringify(o));
  for (const o of [{ stage: 'bt_failed' }, { stage: 'halted' }, { prevStage: 'halted' }, { stage: 'retired', ownStage: 'bt_failed' }, { researchOnly: true }]) assert.equal(nextFollow(f0, [fact('a', o), better], { now: 9, from: 2 }).seg.id, 'z', JSON.stringify(o));
  const gone = nextFollow(f0, [], { now: 9, from: 2 }).follow;
  assert.equal(gone.segs.length, 2); assert.equal(gone.segs[1].id, null); assert.deepEqual(gone.segs[0], f0.segs[0]);
  assert.equal(nextFollow(gone, [fact('a')], { now: 9 + REPICK_DAYS * DAY - 1, from: 3 }).seg, null);
  assert.equal(nextFollow(gone, [fact('a')], { now: 9 + REPICK_DAYS * DAY, from: 3 }).seg.id, 'a');
  assert.equal(segIndexAt(gone.segs, 1), -1); assert.equal(segIndexAt(gone.segs, 2), 0); assert.equal(segIndexAt(gone.segs, 3), 1);
});

test('잇기: 옛 장부는 규칙·id 그대로 연구용으로 계속 돌고, 새 장부는 같은 금액 · 시도 수·선발 대상은 그대로', () => {
  assert.equal(allStrategies({}).filter(isFamilyBook).length, 2);
  const { state } = linkMembers(null, 1000);
  assert.equal(linkMembers(state, 2000), null);
  assert.equal(linkMembers(null, 1000, new Set(['family_self_v2'])).state.members[0].books[1].id, 'family_self_v3');
  const kv = { 'family:members': state, 'family:follow': { v: 1, segs: [seg(5, E)] } };
  const all = activeStrategies(kv), get = (id) => all.find((s) => s.id === id);
  assert.deepEqual(all.filter(isFamilyBook).map((s) => [s.id, s.initialCash, s.follows.id]), [['family_self_v2', 100_000, E], ['family_mother_v2', 1_000_000, E]]);
  const old = get('family_self_v1');
  assert.equal(old.decide, familySelfV1.decide); assert.deepEqual(old.risk, familySelfV1.risk); assert.equal(old.closed, false);
  assert.match(old.name, /^옛 PC 봇 규칙/); assert.equal(old.researchOnly, true); assert.equal(isFamilyBook(old), false);
  assert.deepEqual(get('family_mother_v2').risk, { maxPositionWeight: 0.20, minCash: 0.75, dailyLossLimit: 0.02, weeklyLossLimit: 0.04, maxDrawdownHalt: 0.04, haltCooldownBars: 20, rebalanceBand: 0.03 });
  assert.equal(get('family_self_v2').noBacktest && get('family_self_v2').researchOnly, true);
  assert.equal(labTrialsCount(STRATEGIES), labTrialsCount(STRATEGIES.filter((s) => !/^family_\w+_v2$/.test(s.id))));
  assert.ok(!STRATEGIES.some((s) => s.follows !== undefined));
  assert.deepEqual(membersView(state).members.map((m) => m.bookId), ['family_self_v2', 'family_mother_v2']);
  assert.equal(membersView(state).past.length, 0); assert.equal(membersView(state).legacy.length, 2);
  // 이은 뒤 금액을 바꾸면 새 장부도 따르는 장부, 바꾸기 전 장부는 종료
  const st2 = applyMemberOp(state, { type: 'update', key: 'self', budgetKrw: 200_000 }, 3000).state;
  const kv2 = { ...kv, 'family:members': st2 };
  assert.deepEqual(activeStrategies(kv2).filter(isFamilyBook).map((s) => s.id), ['family_self_v3', 'family_mother_v2']);
  assert.ok(activeStrategies(kv2).some((s) => s.id === 'family_self_v1'));
});

test('1주 단위: 0.5주에 못 미치면 팔고, 상한을 넘은 만큼은 올림해 판다. 사는 쪽은 그대로', () => {
  const risk = { maxPositionWeight: 0.35, minCash: 0.65 };
  const ctx = (q, px) => ({ positions: { A: q }, weights: { A: (q * px) / 100_000 }, equity: 100_000, last: () => ({ c: px }) });
  assert.equal(trimForLots(ctx(1, 22_000), { A: 0.05 }, risk).A, 0);
  assert.equal(trimForLots(ctx(1, 22_000), { A: 0.20 }, risk).A, 0.20); // 0.9주 → 들고 있음
  assert.equal(trimForLots(ctx(1, 40_000), { A: 0.60 }, risk).A, 0); // 40% > 상한 35%
  const t = trimForLots(ctx(4, 10_000), { A: 0.60 }, risk).A; // 40% > 35% → 3주만
  assert.equal(Math.floor(Math.abs((t * 100_000) / 10_000 - 4) + 1e-9), 1);
  assert.equal(trimForLots(ctx(0, 22_000), { A: 0.05 }, risk).A, 0.05);
});

const T0 = '2026-08-03';
async function lab() {
  const DB = makeD1(); const env = { DB, MARKET_SIGNALS_ENABLED: 'false' };
  const px = { 278530: 9000, 379800: 7000, 153130: 11000 }; const bars = {};
  for (const [i, sym] of Object.keys(px).entries()) {
    bars[sym] = makeBars({ start: T0, n: 170, p0: px[sym], vol: sym === '153130' ? 0.0003 : 0.012, seed: 11 + i, skipNonKrx: true });
    const ins = DB.raw.prepare("INSERT INTO candles (market, tf, sym, t, o, h, l, c, v, src) VALUES ('krx','1d',?,?,?,?,?,?,1,'test')");
    for (const b of bars[sym]) ins.run(sym, b.t, b.o, b.h, b.l, b.c);
  }
  return { DB, env, T: bars['278530'].map((b) => b.t) };
}
const step = async (env, kv, ready, ids) => { kv['ready:krx:1d'] = ready; for (let i = 0; i < 40; i++) { const c = await paperTask(env, kv, ready + DAY, { maxSteps: 20, strategies: activeStrategies(kv).filter((s) => ids.includes(s.id)) }); if (!c.length) break; } };

test('운영 흐름: 옛 장부가 쌓은 기록 그대로 · 새 장부는 이은 다음 봉에 판단하고 사며 · 전략이 E → 현금 → 추세로 바뀌어도 재생이 100% 같음', async () => {
  const { DB, env, T } = await lab();
  const kv = {}; const ids = ['family_self_v1', 'family_mother_v1', 'family_self_v2', 'family_mother_v2', E];
  await step(env, kv, T[80], ids); await step(env, kv, T[90], ids);
  // 옛 장부의 기록 전체(체결·평가·상태)를 '잇지 않은 연구실'과 견준다
  const snap = (db) => JSON.stringify([db.raw.prepare("SELECT * FROM fills WHERE run_id LIKE 'family_%_v1:paper' ORDER BY run_id, t, seq").all(), db.raw.prepare("SELECT * FROM equity WHERE run_id LIKE 'family_%_v1:paper' ORDER BY run_id, t").all(), db.raw.prepare("SELECT id, state, start_after, last_t FROM runs WHERE id LIKE 'family_%_v1:paper' ORDER BY id").all()]);
  const ctl = await lab(); const kc = {}; for (const i of [80, 90, 92, 110]) await step(ctl.env, kc, T[i], ids);
  kv['family:members'] = linkMembers(null, T[90] + DAY).state;
  kv['family:follow'] = { v: 1, segs: [seg(T[90], E)] };
  await step(env, kv, T[90], ids); await step(env, kv, T[92], ids);
  const f1 = DB.raw.prepare("SELECT run_id, t, sym, side FROM fills WHERE run_id = 'family_mother_v2:paper' ORDER BY t, seq").all();
  assert.ok(f1.length > 0 && f1.every((f) => f.t === T[92] && f.side === 'BUY' && f.sym !== '153130'), JSON.stringify(f1)); // T91에 판단, T92 시가. 단기채권은 안 삼
  await step(env, kv, T[110], ids);
  assert.ok(snap(DB) === snap(ctl.DB) && DB.raw.prepare("SELECT COUNT(*) n FROM fills WHERE run_id = 'family_self_v1:paper'").get().n > 0, '옛 장부 기록이 달라짐');
  assert.equal(DB.raw.prepare("SELECT last_t FROM runs WHERE id = 'family_self_v1:paper'").get().last_t, T[110]); // 옛 장부도 계속 돎
  kv['family:follow'].segs.push(seg(T[110], null)); await step(env, kv, T[115], ids);
  let run = (await getRuns(DB)).find((r) => r.id === 'family_mother_v2:paper');
  assert.deepEqual(run.state.pos, {});
  kv['family:follow'].segs.push(seg(T[115], 'krx_etf_ma_v1')); await step(env, kv, T[140], ids);
  kv['family:follow'].segs.push(seg(T[140], E)); await step(env, kv, T[165], ids);
  for (const id of ['family_mother_v2', 'family_self_v2', 'family_mother_v1', E]) {
    run = (await getRuns(DB)).find((r) => r.id === `${id}:paper`);
    const a = await signalAgreement(env, kv, allStrategies(kv).find((s) => s.id === id), run);
    assert.equal(a.matched, a.total, `${id} ${a.matched}/${a.total}`);
    if (id === 'family_mother_v2') assert.ok(a.total >= 5);
  }
});

test('쉰 뒤에는 새 시작: 월간 전략도 다음 달까지 기다리지 않고 바로 다시 판단', () => {
  const b = makeFollowBook({ id: 'family_x_v2', who: 'x', cash: 1e6, prof: { maxTotal: 0.25, maxAsset: 0.2, drawdown: 0.04 } }, [seg(0, E)], byId);
  const closes = Array.from({ length: 70 }, (_, i) => 10000 * (1 + 0.01 * (i % 2)));
  const ctx = (barIndex, mem) => ({ t: Date.UTC(2026, 9, 15) / 1000, barIndex, mem, positions: {}, weights: {}, equity: 1e6, closes: () => closes, last: () => ({ c: 10000 }) });
  const d0 = b.decide(ctx(0, {})); assert.ok(d0.targets);
  const d1 = b.decide(ctx(1, d0.mem)); assert.ok(!d1.targets);
  assert.ok(b.decide(ctx(22, d1.mem)).targets);
});

test('준비 표시: 이미 그만둔 후보 전략의 종목은 기다리지 않고, 아직 안 지난 봉의 줄과 가진 종목은 기다림', () => {
  const lab2 = { c: { id: 'c', name: 'c', universe: ['174350'], lookback: 10, params: {}, decide: () => null }, [E]: byId[E] };
  const b = makeFollowBook({ id: 'family_x_v2', who: 'x', cash: 1e6, prof: { maxTotal: 0.25, maxAsset: 0.2, drawdown: 0.04 } }, [seg(10, 'c'), seg(20, E)], lab2);
  const kv = { 'ready:krx:1d': 30, 'krx:cur': { 174350: 15 }, 'bf:krx:174350': 1 };
  const R = (last_t, pos = {}) => ({ last_t, state: { pos, pending: [] } });
  assert.equal(readyFor({ ...b }, kv, R(25)), 30);
  assert.equal(readyFor({ ...b }, kv, R(12)), 15);
  assert.equal(readyFor({ ...b }, kv, R(25, { 174350: { qty: 1 } })), 15);
});

test('전체 평가의 잇기: 화면에서 방금 바꾼 가족 설정을 덮어쓰지 않고, 시세가 밀렸으면 미루고, off면 안 함', async () => {
  const DB = makeD1(); const fri = Date.UTC(2026, 11, 18) / 1000; const now = fri + 3 * DAY; // 월 09:00 KST
  const kv = { 'ready:krx:1d': fri };
  assert.equal(followTimely(fri, now), true); assert.equal(followTimely(fri - 7 * DAY, now), false); assert.equal(followTimely(undefined, now), false);
  assert.deepEqual(await followStmts({ DB, FAMILY_FOLLOW: 'off' }, { ...kv }, [fact(E)], now), []);
  await kvSetStmt(DB, 'family:members', applyMemberOp(null, { type: 'update', key: 'self', budgetKrw: 200_000 }, now).state).run();
  assert.deepEqual(await followStmts({ DB }, { ...kv }, [fact(E)], now), []);
  const k2 = await kvAll(DB); k2['ready:krx:1d'] = fri;
  await DB.batch(await followStmts({ DB }, k2, [fact(E)], now));
  const s = await kvAll(DB);
  assert.equal(s['family:follow'].segs[0].id, E); assert.equal(s['family:follow'].segs[0].from, fri);
  assert.equal(s['family:members'].members[0].books.at(-1).budgetKrw, 200_000);
  assert.deepEqual(await followStmts({ DB }, { ...s, 'ready:krx:1d': fri }, [fact(E)], now), []);
});

async function linkedDb() {
  const { DB, env, T } = await lab(); const kv = {}; const ids = ['family_self_v1', 'family_mother_v1', 'family_self_v2', 'family_mother_v2'];
  await step(env, kv, T[80], ids); await step(env, kv, T[90], ids);
  kv['family:members'] = linkMembers(null, T[90]).state; kv['family:follow'] = { v: 1, segs: [{ ...seg(T[90], E), name: byId[E].name, why: '까닭' }], dropped: {} };
  await step(env, kv, T[90], ids); await step(env, kv, T[95], ids);
  for (const k of ['family:members', 'family:follow']) await kvSetStmt(DB, k, kv[k]).run();
  return { DB, env, kv, now: T[95] + DAY };
}

test('봇·성과표·알림·답: 사람마다 한 줄, 110만 합계 없음, 옛 장부는 가족으로 안 셈', async () => {
  const { DB, env, kv, now } = await linkedDb();
  const t = await dailyBriefText(env, now);
  assert.match(t, /💰 본인: 가짜 돈 10만 원으로 시작 → 지금 [\d,]+원/); assert.match(t, /💰 어머니: 가짜 돈 100만 원으로 시작 → .*산 것: KODEX/);
  assert.match(t, /📦 왜: .*'ETF 변동성 목표 조절'을 따라요/); assert.ok(!/합계|1,100,000/.test(t));
  const runs = Object.fromEntries((await getRuns(DB)).map((r) => [r.id, r]));
  const card = buildScorecard(allStrategies(kv), runs, {}, now);
  assert.deepEqual(card.rows.filter((r) => r.book === 'family').map((r) => r.id).sort(), ['family_mother_v2', 'family_self_v2']);
  const settings = parseSettings({ style: 'simple' });
  assert.equal(eventRoute('halt', { nowSec: now, settings, strategyId: 'family_self_v1', family: false }), 'drop');
  assert.equal(eventRoute('halt', { nowSec: now, settings, strategyId: 'family_self_v2', family: true }), 'send');
  const lg = await ledgerSummary(env, kv, now);
  assert.equal(lg.famRows.length, 2); assert.equal(lg.family.length, 2); assert.equal(lg.familySig, null);
  DB.raw.prepare("INSERT INTO data_health (source, last_ok, last_err) VALUES ('feed:news_kr', ?, ?)").run(now - DAY, now - 60);
  assert.match(await dailyBriefText(env, now), /뉴스.*숫자에는 영향이 없어요/); // #F-030 4
  DB.raw.prepare("INSERT INTO data_health (source, last_ok, last_err) VALUES ('krx:etf', ?, ?)").run(now - DAY, now - 60);
  assert.match(await dailyBriefText(env, now), /위 숫자가 늦을 수 있어요/);
});

function vmCtx() {
  const js = [...dashboardHtml().matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const el = () => ({ addEventListener() {}, innerHTML: '', style: {}, classList: { add() {}, remove() {} } });
  const ctx = vm.createContext({ console, setInterval() {}, setTimeout() {}, clearTimeout() {}, window: { addEventListener() {} }, localStorage: { getItem: () => null }, AbortController, document: { addEventListener() {}, querySelector: el, querySelectorAll: () => [] }, fetch: () => new Promise(() => {}) });
  vm.runInContext(js, ctx); return ctx;
}
test('화면: 첫 칸에 사람마다 지금 얼마·산 것·까닭, [가족] 탭에 따르는 전략, 옛 규칙 설명은 없음', async () => {
  const { env, now } = await linkedDb();
  const o = await overview(env, now);
  assert.equal(o.strategies.find((s) => s.id === 'family_self_v2').follows.id, E);
  assert.equal(o.familyNow.length, 2); assert.equal(o.followHistory.length, 1); assert.equal(o.learn.length, 4);
  const ctx = vmCtx(); ctx.d = JSON.parse(JSON.stringify(o));
  const h = vm.runInContext('DATA=plainData(d);glanceCard()', ctx);
  assert.match(h, /가족 계좌<\/div>/); assert.match(h, /본인/); assert.match(h, /산 것<\/b> KODEX/); assert.ok(!/합계|1,100,000/.test(h));
  const f = vm.runInContext('viewFamily()', ctx);
  assert.match(f, /따르는 전략/); assert.match(f, /바뀐 기록/); assert.ok(!/사는 조건|장부 모두 같은 규칙/.test(f));
  assert.ok(!/사는 조건 5개/.test(vm.runInContext('statusCard()', ctx)));
  assert.match(vm.runInContext('restOfRank()', ctx), /어떻게 배우나/);
  assert.match(vm.runInContext('countLine()', ctx), /전략 0개 \+ 가족 장부 2개 .* 옛 PC 봇 규칙 2개/); // 옛 장부는 전략 수에도 가족에도 안 셈
  assert.equal(vm.runInContext('topAccount()', ctx), null);
});

test('못 산 까닭은 숫자로: 1주 값 > 쓸 수 있는 돈', () => {
  const book = { id: 'family_self_v2', profile: '본인', initialCash: 100_000, follows: { id: E, name: 'E' } };
  const st = { initialCash: 100_000, equity: 100_000, cash: 100_000, pos: {}, pending: [], fills: 0, lastT: 5, lastPx: { 278530: 29_130 }, lastTargets: { t: 5, targets: { 278530: 0.07 } } };
  const r = familyRow(book, st, { segs: [{ ...seg(1, E), name: 'E. 이름 (매월)' }] });
  assert.equal(r.bought, '아직 산 것 없음'); assert.match(r.why, /KODEX 200TR 1주 29,130원 > 쓸 수 있는 돈 7,000원/);
  assert.match(familyRow(book, null, { segs: [seg(1, E)] }).next, /새로 시작/);
});

test('어떻게 배우나: 다음 판정일은 공개일 뒤 첫 일요일, 자료가 없어도 깨지지 않음', () => {
  assert.equal(firstSunday('2026-12-26'), '12월 27일'); assert.equal(firstSunday('2026-12-27'), '12월 27일');
  assert.equal(learnLines({}).length, 4);
  const L = learnLines({ 'research:lastImport': { gen: 1797721213, variants: 0, tried: 6 }, 'research:trials': { etf_trend: 58 }, 'candidates:status': { etf_allweather_v1: { status: 'waiting' }, etf_gold_trend_v1: { status: 'rejected' } }, 'ai:scorecard': { nDir: 103, hit: 0.689, bySym: { 278530: { nDir: 26, hit: 0.462 }, 379800: { nDir: 19, hit: 0.579 } } } }).join('\n');
  assert.match(L, /12월 20일에 6개 시험해 0개 채택 \(지금까지 시험 58개\)/); assert.match(L, /다음은 12월 27일/); assert.match(L, /통과 0개, 탈락 1개/); assert.match(L, /69%\(국내 ETF만 보면 51%\)/);
});
