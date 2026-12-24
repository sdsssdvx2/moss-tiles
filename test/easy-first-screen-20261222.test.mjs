// 2026-12-22: 주식 모르는 사람이 첫 화면·봇 알림에서 '지금 상태 · 바뀐 것 · 할 일'을 바로 알게.
// 가장 중요한 것: 고장·멈춤·오래된 자료·주인이 볼 것이 있을 때 '할 일 없음'으로 보이지 않는다. 메모리 D1만 씀.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { makeD1 } from './helpers.mjs';
import { labGlance, labChanges, arrivedToday, selfTodos } from '../src/jobs/glance.js';
import { alertText } from '../src/jobs/alert-text.js';
import { selfCheckProblems } from '../src/jobs/selfcheck.js';
import { krxSwitchText } from '../src/jobs/collect.js';
import { dailyBriefText, notifyPending } from '../src/jobs/notify.js';
import { overview } from '../src/api.js';
import { dashboardHtml } from '../src/ui/dashboard.js';
import { SOURCE_NAMES } from '../src/ui/words.js';
import { decideAll } from '../src/core/decision.js';
import { kvSetStmt, eventStmt, runUpsertStmt } from '../src/db/store.js';
import { latestFinalKrxDay, latestFinalCryptoDay, latestFinalHour, DAY, HOUR } from '../src/core/calendar.js';

const NOW = Date.parse('2026-12-22T21:00:00+09:00') / 1000; // 화요일 저녁
const healthy = (now = NOW, x = {}) => ({
  'tick:last': { t: now - 300 }, 'ready:krx:1d': latestFinalKrxDay(now) - DAY, 'ready:crypto:1d': latestFinalCryptoDay(now), 'ready:crypto:1h': latestFinalHour(now),
  'lc:at': now - HOUR, 'lc:fullAt': now - 3 * HOUR, 'lc:fullTry': now - 3 * HOUR, 'ai:at': now - 2 * HOUR, 'ai:okAt': now - 2 * HOUR,
  'decision:weeklyAt': now - DAY, 'research:lastImport': { at: now - 2 * DAY }, 'decision:current': { verdict: 'not_ready', headline: '지금은 실제 돈을 넣을 단계가 아니에요.' }, ...x });
const G = (x = {}, more = {}) => labGlance({ kv: healthy(NOW, x), now: NOW, ...more });

test('healthy lab: green, and only then "할 일: 없어요"', () => {
  const g = G();
  assert.deepEqual([g.level, g.state, g.todo, g.stateLines.length], ['ok', '잘 돌아가고 있어요', '없어요', 0]);
});

test('every broken or late state in the code turns "할 일 없음" off', () => {
  const H = HOUR;
  const cases = {
    'cron stopped 3h': [{ 'tick:last': { t: NOW - 3 * H } }, {}, 'act'],
    'cron 50 min late': [{ 'tick:last': { t: NOW - 50 * 60 } }, {}, 'watch'],
    'no run yet': [{ 'tick:last': undefined }, {}, 'wait'],
    'full pass 50h': [{ 'lc:fullAt': NOW - 50 * H }, {}, 'act'],
    'full pass 20h': [{ 'lc:fullAt': NOW - 20 * H }, {}, 'watch'],
    'no decision though evaluated': [{ 'decision:current': undefined }, {}, 'act'],
    'weekly conclusion 9d': [{ 'decision:weeklyAt': NOW - 9 * DAY }, {}, 'act'],
    'weekly research 10d': [{ 'research:lastImport': { at: NOW - 10 * DAY } }, {}, 'act'],
    'AI failing 40h': [{ 'ai:okAt': NOW - 40 * H }, {}, 'act'],
    'KRX prices 10d old': [{ 'ready:krx:1d': NOW - 10 * DAY }, {}, 'act'],
    'KRX prices 3 business days late': [{ 'ready:krx:1d': Date.parse('2026-12-17T00:00:00Z') / 1000 }, {}, 'watch'],
    'coin day prices 4d old': [{ 'ready:crypto:1d': NOW - 4 * DAY }, {}, 'act'],
    'coin hour prices 6h late': [{ 'ready:crypto:1h': latestFinalHour(NOW) - 6 * H }, {}, 'watch'],
    'coin hour prices 30h late': [{ 'ready:crypto:1h': latestFinalHour(NOW) - 30 * H }, {}, 'act'],
    'task error 1h ago': [{ 'tick:lastErr': { t: NOW - H, tasks: ['paper'] } }, {}, 'watch'],
    'main price source failing': [{}, { healthRows: [{ source: 'krx:etf', last_ok: NOW - DAY, last_err: NOW - H, err: 'KRX_AUTH' }] }, 'watch'], // 2026-12-25 #F-046 1ⓒ: 자료가 나올 때가 아닌 밤의 일시 실패는 말하지 않게 바뀜 → 시각과 무관한 인증 오류로
    'strategy passed the bar (owner decides)': [{ 'decision:current': { verdict: 'ready', headline: 'x' } }, {}, 'look'],
    'coin vanished from the exchange list': [{ 'mkt:guard': { frozen: ['KRW-ABC'] } }, {}, 'look'],
    'login from an unseen device': [{}, { security: [{ t: NOW - 2 * H, message: '🔐 연구실에 로그인했어요 — 처음 보는 기기 종류·통신사: Android' }] }, 'look'],
  };
  for (const [name, [kv, more, level]] of Object.entries(cases)) {
    const g = G(kv, more);
    assert.equal(g.level, level, name);
    assert.notEqual(g.todo, '없어요', name);
    assert.ok(g.todoLines.length, name);
    assert.doesNotMatch([g.state, ...g.stateLines, g.todo, ...g.todoLines].join('\n'), /undefined|NaN|null|krx:|lifecycle|tick/, name);
  }
});

test('not a to-do: a known device login, an old alert, a family account resting on its own rule, an optional feed', () => {
  assert.equal(G({}, { security: [{ t: NOW - HOUR, message: '전에 로그인한 적 있는 기기 종류·통신사(3번째)' }] }).level, 'ok');
  assert.equal(G({}, { security: [{ t: NOW - 2 * DAY, message: '처음 보는 기기 종류·통신사' }] }).level, 'ok');
  const rest = G({}, { halted: ['본인'] });
  assert.equal(rest.level, 'ok');
  assert.match(rest.notes[0], /본인.*저절로 다시 시작/);
  assert.equal(G({}, { healthRows: [{ source: 'feed:news_kr', last_ok: 1, last_err: NOW - 60 }] }).level, 'ok');
});

test('a fix outranks a look, a look outranks "late"', () => {
  assert.equal(G({ 'lc:fullAt': NOW - 50 * HOUR, 'decision:current': { verdict: 'ready' } }).level, 'act');
  const g = G({ 'lc:fullAt': NOW - 20 * HOUR, 'decision:current': { verdict: 'ready' } });
  assert.equal(g.level, 'look');
  assert.equal(g.state, '돌고 있지만 늦는 것이 있어요');
});

test('what changed today: Monday bar on Tuesday = new; weekend and holidays say there is no new price', () => {
  const day = (s) => Date.parse(`${s}T00:00:00Z`) / 1000;
  assert.equal(arrivedToday(day('2026-12-21'), '1d', NOW), true);
  assert.equal(arrivedToday(day('2026-12-18'), '1d', NOW), false);
  const book = (id, st, x = {}) => ({ id, name: id, label: '본인', family: true, bench: false, timeframe: '1d', state: { equity: 100000, dayStartEquity: 100000, lastT: day('2026-12-21'), ...st }, ...x });
  const lab = { ...book('lab', { equity: 1e7 }), family: false, name: '연구 전략 (매월)' };
  const decision = { headline: '지금은 실제 돈을 넣을 단계가 아니에요.' };
  const flat = labChanges({ books: [book('f', {}), lab], decision, now: NOW });
  assert.deepEqual(flat, ['가족 계좌: 그대로예요 (합계 100,000원, 12월 21일 장까지)', '사고판 것은 없어요', '결론은 그대로예요: 지금은 실제 돈을 넣을 단계가 아니에요.']);
  const moved = labChanges({ books: [book('f', { equity: 98500 }), lab], decision, decisionLog: [{ t: NOW - HOUR }], now: NOW,
    fills: [{ run_id: 'f:paper', t: day('2026-12-21'), side: 'BUY', name: 'KODEX 200' }, { run_id: 'lab:paper', t: day('2026-12-21'), side: 'SELL', name: 'x' }, { run_id: 'lab:paper', t: day('2026-12-10'), side: 'SELL', name: 'x' }] });
  assert.deepEqual(moved.slice(0, 3), ['가족 계좌: 1,500원 줄었어요 (합계 98,500원, 12월 21일 장까지)', '가족 계좌(본인)가 가짜 돈으로 산 것: KODEX 200', '연구용 계좌 1개가 가짜 돈으로 1번 사고팔았어요']);
  assert.match(moved.at(-1), /^결론이 바뀌었어요/);
  assert.match(labChanges({ books: [lab], decision: { ...decision, at: NOW - 20 * HOUR }, now: NOW }).at(-1), /새로 계산하지 못했어요/);
  const sunday = Date.parse('2026-12-20T12:00:00+09:00') / 1000;
  assert.match(labChanges({ books: [book('f', { lastT: day('2026-12-18') })], now: sunday })[0], /오늘 새로 들어온 국내 시세가 없어요/);
  assert.ok(labChanges({ books: [{ ...lab, state: { ...lab.state, halted: true, haltedT: day('2026-12-21') } }], now: NOW }).includes('손실 한도에 닿아 오늘부터 쉬는 계좌: 연구 전략'));
});

const js = dashboardHtml().split('<script>')[1].split('</script>')[0];
function ctxOf(extra = {}) {
  const ctx = vm.createContext({ console, setInterval() {}, setTimeout() {}, clearTimeout() {},
    window: { addEventListener() {}, scrollTo() {} }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} }, AbortController,
    document: { addEventListener() {}, querySelector: () => ({ addEventListener() {}, innerHTML: '', style: {}, classList: { add() {}, remove() {} } }), querySelectorAll: () => [] },
    fetch: () => new Promise(() => {}), ...extra });
  vm.runInContext(js, ctx);
  return ctx;
}

test('screen: an old page, a failed connection or an old server answer never shows "할 일 없음"', () => {
  const ctx = ctxOf();
  ctx.D = { now: NOW, cachedAt: NOW, glance: { ...G(), changes: ['사고판 것은 없어요'] } };
  const v = (now, fails) => vm.runInContext(`glanceView(D,${now},${fails})`, ctx);
  assert.equal(v(NOW + 60, 0).level, 'ok');
  assert.equal(v(NOW + 29 * 60, 0).level, 'ok');
  for (const bad of [v(NOW + 30 * 60, 0), v(NOW + 60, 1)]) { assert.equal(bad.level, 'unknown'); assert.equal(bad.todo, '아직 알 수 없어요'); }
  assert.equal(v(NOW + 30 * 60, 0).changes.length, 0, 'yesterday is not shown as today');
  ctx.D = { now: NOW };
  assert.equal(v(NOW + 60, 0).level, 'unknown', 'answer made by the version before this change');
});

test('screen: from a real overview() payload the three boxes come first, in order, above everything else', async () => {
  const env = { DB: makeD1() };
  await env.DB.batch(Object.entries(healthy(NOW, { 'decision:current': decideAll([], { now: NOW }) })).map(([k, v]) => kvSetStmt(env.DB, k, v)));
  const d = await overview(env, NOW);
  assert.equal(d.glance.level, 'ok', JSON.stringify(d.glance));
  const ctx = ctxOf({ Date: class extends Date { static now() { return (NOW + 60) * 1000; } } });
  ctx.raw = d;
  const h = vm.runInContext('DATA=plainData(raw);viewRank()', ctx);
  assert.ok(h.startsWith('<section class="card glance" id="glance" data-level="ok"'));
  const at = ['지금 상태</div>', '잘 돌아가고 있어요', '실제 돈은 들어가 있지 않아요', '오늘 바뀐 것</div>', '사고판 것은 없어요', '할 일</div>', '없어요</div>', '실제 돈은 어디서 켜나요?'].map((w) => h.indexOf(w));
  assert.ok(at.every((x) => x >= 0), at.join());
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  await kvSetStmt(env.DB, 'tick:last', { t: NOW - 5 * HOUR }).run();
  ctx.raw = await overview(env, NOW);
  const broken = vm.runInContext('DATA=plainData(raw);viewRank()', ctx);
  assert.match(broken, /data-level="act"[\s\S]*고장 난 곳이 있어요[\s\S]*5시간째 멈춰 있어요[\s\S]*고쳐야 해요/);
});

test('screen and bot use the same source names', () => {
  assert.deepEqual(JSON.parse(js.match(/const SRCN=(\{.*?\});/)[1]), { ...SOURCE_NAMES });
});

test('alerts: every self-check problem gets its own "what to fix"; unknown texts are sent as they are', () => {
  const broken = healthy(NOW, { 'lc:fullAt': NOW - 50 * HOUR, 'decision:weeklyAt': NOW - 9 * DAY, 'research:lastImport': { at: NOW - 10 * DAY }, 'ai:okAt': NOW - 40 * HOUR, 'ready:crypto:1d': NOW - 4 * DAY, 'ready:krx:1d': NOW - 10 * DAY });
  const probs = [...selfCheckProblems(broken, NOW), ...selfCheckProblems(healthy(NOW, { 'decision:current': undefined }), NOW)];
  assert.equal(probs.length, 7);
  for (const p of probs) {
    assert.equal(selfTodos(p.text).length, 1, p.key);
    const t = alertText({ kind: 'self_check', message: `🩺 연구실 자기 점검: ${p.text}` });
    assert.match(t, /^🩺 고장 알림: .+\n🔧 이 알림으로 할 일: 고쳐야 해요 — /, p.key);
    assert.doesNotMatch(t, /없어요$|전체 평가|성과표/, p.key);
  }
  for (const kind of ['promote', 'stage', 'self_check', 'halt', 'market_alert', 'security']) assert.equal(alertText({ kind, message: 'P1' }), 'P1');
});

test('alerts: weekly conclusion, resting family account, source switch, missing data', () => {
  assert.match(alertText({ kind: 'decision_weekly', message: '📌 이번 주 결론: 지금은 실제 돈을 넣을 단계가 아니에요.\n까닭: …' }), /할 일: 없어요 — 저절로 계속 시험해요$/);
  const ready = alertText({ kind: 'decision_weekly', message: '📌 이번 주 결론: 가 전략이 기준을 통과했어요.' });
  assert.match(ready, /결론을 읽어 보세요/); assert.doesNotMatch(ready, /할 일: 없어요/);
  const halt = alertText({ kind: 'halt', message: '고점 대비 12.3% 손실 → 한도 12% 넘어 전부 팔고 멈춤' }, { strategy: { id: 'family_self_v1', profile: '본인', name: 'x' } });
  assert.match(halt, /^⛔ 가족 계좌\(본인\)가 쉬어요\. .*12\.3%.*한도\(12%\).*실제 손해는 없어요/);
  assert.match(halt, /쉰 뒤 저절로 다시 시작해요$/);
  const env = { ALLOW_UNOFFICIAL_NAVER: 'true' };
  assert.match(alertText({ kind: 'self_check', message: krxSwitchText(env, '끝나서') }), /할 일: 없어요$/);
  assert.match(alertText({ kind: 'self_check', message: krxSwitchText({ ALLOW_UNOFFICIAL_NAVER: 'false' }, '끝나서') }), /고쳐야 해요/);
  assert.doesNotMatch(alertText({ kind: 'market_alert', message: '🚨 코인 시장 신호: 가나(업비트 마켓 목록에서 사라짐(동결)) → 청산 전용·새로 사지 않음 (자동 매도 없음)' }), /할 일: 없어요/);
});

test('bot: brief says 없어요 only when healthy; the cron being the sender is not "stopped"; stored records stay as they were', async () => {
  const mk = async (x = {}) => {
    const env = { DB: makeD1(), TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' };
    await env.DB.batch(Object.entries(healthy(NOW, x)).filter(([, v]) => v !== undefined).map(([k, v]) => kvSetStmt(env.DB, k, v)));
    const st = { v: 1, initialCash: 100000, cash: 100000, pos: {}, pending: [], equity: 100000, peak: 100000, dayStartEquity: 100000, halted: false, fills: 0, bench: 100000, startT: NOW - 30 * DAY, lastT: Date.parse('2026-12-21T00:00:00Z') / 1000 };
    await runUpsertStmt(env.DB, { id: 'family_self_v1:paper', strategy_id: 'family_self_v1', mode: 'paper', state: st }).run();
    return env;
  };
  const top = async (env, o) => (await dailyBriefText(env, NOW, o)).split('\n').slice(1, 4);
  assert.deepEqual(await top(await mk()), ['🟢 지금 상태: 잘 돌아가고 있어요', '🔄 바뀐 것(12/21부터): 가족 계좌 그대로(±0원) · 사고판 것 없음', '✅ 할 일: 없어요']);
  const dead = await mk({ 'tick:last': { t: NOW - 5 * HOUR } });
  assert.match((await top(dead)).join('\n'), /🔴 지금 상태: 고장 난 곳이 있어요 — .*5시간째 멈춰 있어요[\s\S]*🔧 할 일: 고쳐야 해요/);
  assert.match((await top(dead, { fromCron: true }))[2], /할 일: 없어요/);
  const old = await mk({ 'lc:fullAt': NOW - 50 * HOUR });
  assert.match((await top(old, { fromCron: true }))[2], /^🔧 할 일: 고쳐야 해요/);

  const env = await mk();
  const raw = '고점 대비 12.3% 손실 → 한도 12% 넘어 전부 팔고 멈춤';
  await env.DB.batch([eventStmt(env.DB, { t: NOW, kind: 'halt', strategy_id: 'family_self_v1', message: raw })]);
  const sent = [];
  await notifyPending(env, { now: NOW, kv: { 'notify:settings': { style: 'simple' } }, fetcher: async (u, i) => { sent.push(JSON.parse(i.body).text); return new Response('{}'); } });
  assert.match(sent[0], /^\[모의투자봇\] ⛔ 가족 계좌\(본인\)가 쉬어요/);
  assert.equal(env.DB.raw.prepare('SELECT message FROM events').get().message, raw);
});
