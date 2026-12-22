// 2026-12-06 #F-024: 알림 '간단히'(하루 한 통 + 주간 결론 + 고장·보안) · 봇 한마디 웹훅 · 시험 표시 · 아는 기기 로그인은 기록만.
// 메모리 D1만 씀(운영 자료 안 건드림). 기존 시험 줄은 안 고침.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import * as N from '../src/core/notify-schedule.js';
import { notifyPending, scheduledSummary, dailyBriefText, setTestMark, saveNotifySettings, notifyStatus, TEST_PREFIX, QUEUED } from '../src/jobs/notify.js';
import { handleTgHook, commandOf, HOOK_KEY, HELP_TEXT, setHook } from '../src/jobs/tg-hook.js';
import { shortWeeklyText } from '../src/core/decision.js';
import { kvAll, kvSetStmt, eventStmt, runUpsertStmt } from '../src/db/store.js';
import worker from '../src/worker.js';
import { dashboardHtml } from '../src/ui/dashboard.js';

const kst = (date, hhmm) => Date.parse(`${date}T${hhmm}:00+09:00`) / 1000;
const SIMPLE = { summaryTimes: ['08:40'], summaryDays: 'daily', events: { lifecycle: 'instant', crypto: 'instant', data: 'summary' }, quiet: { enabled: false, start: '23:00', end: '07:00' }, style: 'simple' };
function tgEnv() {
  const sent = [];
  const fetcher = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return new Response('{"ok":true}', { status: 200 }); };
  return { env: { DB: makeD1(), TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '42', OWNER_PASSWORD: 'owner-pass-1234567' }, sent, fetcher };
}
const st = (o) => ({ v: 1, initialCash: 100000, cash: 100000, pos: {}, pending: [], equity: 100000, peak: 100000, dayStartEquity: 100000, weekStartEquity: 100000, halted: false, fills: 0, bench: 100000, startT: kst('2026-11-19', '09:00'), lastT: Date.parse('2026-12-04T00:00:00Z') / 1000, ...o });
async function seedRuns(env) {
  const runs = [
    { id: 'family_self_v1:paper', strategy_id: 'family_self_v1', mode: 'paper', state: st({}) },
    { id: 'family_mother_v1:paper', strategy_id: 'family_mother_v1', mode: 'paper', state: st({ initialCash: 1000000, cash: 1000000, equity: 1000000, dayStartEquity: 1000000, peak: 1000000 }) },
    { id: 'btc_perp_lev3_v1:paper', strategy_id: 'btc_perp_lev3_v1', mode: 'paper', state: st({ initialCash: 10000000, equity: 14680000, fills: 1, startT: kst('2026-11-18', '09:00') }) },
  ];
  await env.DB.batch(runs.map((r) => runUpsertStmt(env.DB, r)));
}

test('style: code default stays detail (old behaviour); simple keeps only weekly conclusion, self-check, security and family halts', () => {
  assert.equal(N.parseSettings(null).style, 'detail');
  assert.equal(N.parseSettings({ style: 'simple' }).style, 'simple');
  assert.equal(N.parseSettings({ style: 'loud' }).style, 'detail');
  const s = N.parseSettings({ ...SIMPLE, events: { lifecycle: 'off', crypto: 'off', data: 'off' } });
  const r = (k, id = null) => N.eventRoute(k, { nowSec: kst('2026-12-07', '12:00'), settings: s, strategyId: id });
  for (const k of ['decision_weekly', 'self_check', 'security']) assert.equal(r(k), 'send', k);
  for (const k of ['stage', 'promote', 'kill', 'market_alert', 'data_error', 'market_signal', 'start']) assert.equal(r(k), 'drop', k);
  assert.equal(r('halt', 'family_self_v1'), 'send');
  assert.equal(r('halt', 'btc_perp_lev3_v1'), 'drop');
  assert.equal(r('halt', null), 'drop');
  const quiet = N.parseSettings({ ...SIMPLE, quiet: { enabled: true, start: '22:00', end: '07:00' } });
  assert.equal(N.eventRoute('self_check', { nowSec: kst('2026-12-07', '23:00'), settings: quiet }), 'queue');
});

test('validateSettings keeps the stored style when an old form leaves it out; rejects unknown styles; status shows it', async () => {
  const { style, ...noStyle } = SIMPLE;
  assert.equal(N.validateSettings(noStyle, 'detail').style, 'detail');
  assert.equal(N.validateSettings(noStyle).style, 'simple');
  assert.throws(() => N.validateSettings({ ...SIMPLE, style: 'x' }), /알림 방식/);
  const { env } = tgEnv();
  await kvSetStmt(env.DB, 'notify:settings', { ...SIMPLE, style: 'detail' }).run();
  assert.equal((await saveNotifySettings(env, noStyle)).style, 'detail');
  assert.equal((await notifyStatus(env)).settings.style, 'detail');
});

test("'오늘 한 줄': family accounts first (won + %), holdings, top lab account labelled fake money/days/trades; 2026-12-22: status · what changed · to-do come first", async () => {
  const { env } = tgEnv();
  await seedRuns(env);
  const now = kst('2026-12-07', '08:40');
  const t = await dailyBriefText(env, now);
  const lines = t.split('\n');
  assert.ok(lines.length <= 7, t);
  assert.match(lines[0], /오늘 한 줄 · 12월 7일\(월\) · 가짜 돈, 실제 주문 없음/);
  assert.match(lines[1], /지금 상태: /);
  assert.match(lines[2], /바뀐 것\(12\/4부터\): 가족 계좌 그대로\(±0원\) · 사고판 것 없음/);
  assert.match(lines[3], /할 일: /);
  assert.match(lines[4], /가족 계좌\(본인 10만·어머니 100만\): 지금 합계 1,100,000원 · 처음부터 ±0원\(\+0\.0%\) · 최근 7일 ±0원/);
  assert.match(lines[5], /들고 있는 것: 없음 — 전부 현금/);
  assert.match(t, /연구용 모의 계좌 1개 중 지금 수익률 1등: .+ \+46\.8% \(가짜 돈 1,000만 원으로 18일째 굴리는 중 · 거래 1번 · 기간·거래가 적어 운일 수 있음\)/);
  assert.doesNotMatch(t, /샤프|낙폭|TR|sleeve|_v1/);
});

test("'오늘 한 줄': a family holding and a trade show up; a gain is in won; stale data adds a warning line", async () => {
  const { env } = tgEnv();
  await seedRuns(env);
  const fam = st({ pos: { '069500': { qty: 3, cost: 90000, entryT: 1 } }, equity: 103000, dayStartEquity: 101000, cash: 10000, fills: 1 });
  await runUpsertStmt(env.DB, { id: 'family_self_v1:paper', strategy_id: 'family_self_v1', mode: 'paper', state: fam }).run();
  await env.DB.prepare("INSERT INTO fills (run_id, t, seq, sym, side, qty, price, gross, fee, tax, pnl, reason, cash) VALUES ('family_self_v1:paper', ?, 1, '069500', 'BUY', 3, 30000, 90000, 10, 0, 0, 'r', 10000)").bind(Date.parse('2026-12-04T00:00:00Z') / 1000).run();
  const now = kst('2026-12-07', '08:40');
  await env.DB.prepare("INSERT INTO data_health (source, last_ok, last_err, err) VALUES ('krx:etf', ?, ?, 'x')").bind(now - 3 * 86400, now - 3600).run();
  const t = await dailyBriefText(env, now);
  assert.match(t, /처음부터 \+3,000원/);
  assert.match(t, /바뀐 것\(12\/4부터\): 가족 계좌 \+2,000원/);
  assert.match(t, /들고 있는 것: .+\(본인\)/);
  assert.match(t, /가짜 돈으로 사고판 것: 가족 1번, 연구용 없음/);
  assert.match(t, /자료가 잘 안 들어오는 곳 1개\(국내 ETF 시세\(KRX\)\)/);
});

test('simple 08:40 summary = the brief; detail = the old summary; queued events ride along and are closed', async () => {
  const { env, sent, fetcher } = tgEnv();
  await seedRuns(env);
  await kvSetStmt(env.DB, 'notify:settings', SIMPLE).run();
  await env.DB.batch([eventStmt(env.DB, { t: 1, kind: 'self_check', message: 'S1' })]);
  await env.DB.prepare(`UPDATE events SET notified = ${QUEUED}`).run();
  const p = await scheduledSummary(env, kst('2026-12-07', '08:40'), { fetcher });
  const r = await p;
  assert.equal(r.ok, true);
  assert.match(sent[0].body.text, /^📊 모의투자 오늘 한 줄/);
  assert.match(sent[0].body.text, /🔔 S1/);
  assert.equal(env.DB.raw.prepare('SELECT notified FROM events').get().notified, 1);
  const d = tgEnv(); await seedRuns(d.env);
  await (await scheduledSummary(d.env, kst('2026-12-07', '08:40'), { fetcher: d.fetcher }));
  assert.match(d.sent[0].body.text, /^📊 모의투자 하루 요약/);
});

test('short weekly text: headline, one reason, next check, disclaimer — no jargon', () => {
  const d = { verdict: 'not_ready', headline: '지금은 실제 돈을 넣을 단계가 아니에요.', reasons: ['처음 보는 자료로 모의 기록 19일째예요.', '기준을 통과한 전략: 0개.', '과거 자료 검증을 넘은 전략부터 아직 없어요.'], nextCheckText: '12월 14일', disclaimer: '투자 조언이 아니며, 실제 돈은 손실이 날 수 있어요.', changes: [{ text: '샤프 0.9' }] };
  const t = shortWeeklyText(d);
  assert.equal(t.split('\n').length, 4);
  assert.match(t, /까닭: 미리 정한 기준을 넘은 전략이 아직 0개예요\./);
  assert.match(t, /다음 점검: 12월 14일/);
  assert.doesNotMatch(t, /샤프/);
});

test("test mark: '(시험)' only on events created after it was switched on; switching it on leaves an unmarked security alert", async () => {
  const { env, sent, fetcher } = tgEnv();
  const now = kst('2026-12-07', '12:00');
  await env.DB.batch([eventStmt(env.DB, { t: now - 60, kind: 'security', message: 'before' })]);
  await setTestMark(env, 99, now); // clamps to 30
  await env.DB.batch([eventStmt(env.DB, { t: now + 5, kind: 'security', message: 'after' })]);
  const kv = await kvAll(env.DB);
  assert.equal(kv['test:until'].until, now + 30 * 60);
  await notifyPending(env, { fetcher, kv, now: now + 10 });
  const texts = sent.map((s) => s.body.text);
  assert.ok(texts.some((x) => x === '[모의투자봇] before'), texts.join('|'));
  assert.ok(texts.some((x) => /^\[모의투자봇\] 🧪 연구실 '시험 중' 표시를 30분 켰어요/.test(x)), texts.join('|'));
  assert.ok(texts.some((x) => x === `${TEST_PREFIX}[모의투자봇] after`), texts.join('|'));
  await notifyPending(env, { fetcher, kv: await kvAll(env.DB), now: now + 31 * 60 });
});

test('bot words: commandOf', () => {
  assert.equal(commandOf('조용히'), 'simple');
  assert.equal(commandOf(' /자세히 '), 'detail');
  assert.equal(commandOf('/start@family_invest_paper_bot'), 'help');
  assert.equal(commandOf('오늘'), 'today');
  assert.equal(commandOf('사줘'), null);
  assert.match(HELP_TEXT, /합쳐졌어요/);
  assert.match(HELP_TEXT, /국내 장중 실시간 시세/);
  assert.match(HELP_TEXT, /실제 주문/);
});

test('webhook: before the login check, always 200; only the right secret + owner private chat changes the style; replays ignored', async () => {
  const { env, sent, fetcher } = tgEnv();
  await kvSetStmt(env.DB, 'notify:settings', { ...SIMPLE, style: 'detail' }).run();
  await kvSetStmt(env.DB, HOOK_KEY, { secret: 'S3cret_-x', lastUpdate: 0 }).run();
  const hook = (body, secret = 'S3cret_-x') => new Request('https://x/tg/hook', { method: 'POST', headers: { 'content-type': 'application/json', ...(secret ? { 'x-telegram-bot-api-secret-token': secret } : {}) }, body: JSON.stringify(body) });
  const msg = (id, text, chat = { id: 42, type: 'private' }) => ({ update_id: id, message: { chat, text } });
  const style = async () => (await kvAll(env.DB))['notify:settings'].style;
  const ctx = { waitUntil() {} };
  // through the real worker (no cookie): never the login page
  let r = await worker.fetch(hook(msg(1, '조용히'), null), env, ctx);
  assert.equal(r.status, 200); assert.equal(await r.text(), 'ok'); assert.equal(await style(), 'detail');
  r = await worker.fetch(hook(msg(2, '조용히'), 'wrong-secre'), env, ctx);
  assert.equal(await style(), 'detail');
  r = await worker.fetch(hook(msg(3, '조용히', { id: 7, type: 'private' })), env, ctx);
  assert.equal(await style(), 'detail', 'other chat');
  r = await worker.fetch(hook(msg(4, '조용히', { id: 42, type: 'group' })), env, ctx);
  assert.equal(await style(), 'detail', 'group chat');
  r = await worker.fetch(hook({ update_id: 5 }), env, ctx);
  assert.equal(r.status, 200);
  r = await handleTgHook(hook(msg(6, '조용히')), env, null, kst('2026-12-07', '12:00'), fetcher);
  assert.equal(r.status, 200); assert.equal(await style(), 'simple');
  assert.match(sent.at(-1).body.text, /하루 한 통/);
  await handleTgHook(hook(msg(6, '자세히')), env, null, kst('2026-12-07', '12:00'), fetcher);
  assert.equal(await style(), 'simple', 'same update_id again = ignored');
  await handleTgHook(hook(msg(7, '자세히')), env, null, kst('2026-12-07', '12:00'), fetcher);
  assert.equal(await style(), 'detail');
  const before = sent.length;
  await handleTgHook(hook(msg(8, '아무 말')), env, null, kst('2026-12-07', '12:00'), fetcher);
  assert.equal(sent.length, before, 'unknown words get no answer');
  await handleTgHook(hook(msg(3, '조용히')), env, null, kst('2026-12-07', '12:00'), fetcher); // after a quiet week Telegram may pick a LOWER random id
  assert.equal(await style(), 'simple', 'a smaller new update_id is still handled');
  for (const s of sent) assert.ok(!JSON.stringify(s.body).includes('S3cret'), 'secret never sent');
  const all = await kvAll(env.DB);
  assert.deepEqual(Object.keys(all['notify:settings']).sort(), ['events', 'quiet', 'style', 'summaryDays', 'summaryTimes']);
});

test('webhook register/unregister needs an owner session; setHook stores a random secret and never returns it', async () => {
  const { env } = tgEnv();
  const r = await worker.fetch(new Request('https://x/api/notify/hook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"on":true}' }), env, { waitUntil() {} });
  assert.equal(r.status, 401);
  const r2 = await worker.fetch(new Request('https://x/api/admin/test-mark', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"minutes":5}' }), env, { waitUntil() {} });
  assert.equal(r2.status, 401);
  const calls = [];
  const fetcher = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response('{"ok":true,"description":"Webhook was set"}', { status: 200 }); };
  const out = await setHook(env, true, 'https://lab.example', fetcher);
  assert.equal(out.ok, true);
  const secret = (await kvAll(env.DB))[HOOK_KEY].secret;
  assert.match(secret, /^[A-Za-z0-9_-]{40,}$/);
  assert.equal(calls[0].body.url, 'https://lab.example/tg/hook');
  assert.equal(calls[0].body.secret_token, secret);
  assert.deepEqual(calls[0].body.allowed_updates, ['message']);
  assert.ok(!JSON.stringify(out).includes(secret) && !JSON.stringify(out).includes('123:abc'));
  await setHook(env, false, 'https://lab.example', fetcher);
  assert.equal((await kvAll(env.DB))[HOOK_KEY], undefined);
});

test('known device kind + network login is recorded but not sent; first-seen is sent', async () => {
  const PASS = 'owner-pass-1234567';
  const env = { DB: makeD1(), OWNER_PASSWORD: PASS, TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' };
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const login = () => { const r = new Request('https://x/login', { method: 'POST', headers: { 'user-agent': UA }, body: new URLSearchParams({ password: PASS }) }); Object.defineProperty(r, 'cf', { value: { country: 'KR', asOrganization: 'Example Telecom' } }); return worker.fetch(r, env, { waitUntil() {} }); };
  await login(); await login();
  const rows = env.DB.raw.prepare("SELECT notified FROM events WHERE kind='security' ORDER BY id").all();
  assert.deepEqual(rows.map((r) => r.notified), [0, 1]);
  const sent = [];
  await notifyPending(env, { fetcher: async (u, i) => { sent.push(JSON.parse(i.body).text); return new Response('{}'); }, kv: {} });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /처음 보는 기기 종류·통신사/);
});

test('first screen: old-bot card answers site / what we collect / what is missing; notify card has the style choice', () => {
  const html = dashboardHtml();
  for (const w of ['이 연구실로 합쳐졌어요', '지금 모으는 것', '국내 장중 실시간 시세', '실제 주문', 'name="style" value="simple"', "style:fd.get('style')"]) assert.ok(html.includes(w), w);
  assert.doesNotMatch(html, /[a-z0-9-]+\.workers\.dev/); // 2026-12-23: 공개 저장소라 계정 이름이 든 주소는 화면 코드에 두지 않는다
});
