// 2026-12-06 접속 통제(구역 F 계획-새기기알림.md): 처음 보는 기기 로그인·잠금이 새로 걸린 순간만 텔레그램 알림.
// 로그인 응답(303/401/429)·쿠키는 그대로여야 한다. 시험은 메모리 D1만 쓴다(운영 자료 안 건드림).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import worker from '../src/worker.js';
import { notifyPending } from '../src/jobs/notify.js';
import { uaKey, uaLabel, DEVICES_KEY } from '../src/auth-alert.js';
import { overview } from '../src/api.js';

const CH_WIN = (v) => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${v}.0.0.0 Safari/537.36`;
const AND = 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const PASS = 'owner-pass-1234567';
const ctx = { waitUntil() {} };

function env0() { return { DB: makeD1(), OWNER_PASSWORD: PASS, TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' }; }
const login = (env, ua, password = PASS, ip = '203.0.113.7') => {
  const r = new Request('https://x/login', { method: 'POST', headers: { 'user-agent': ua, 'cf-connecting-ip': ip }, body: new URLSearchParams({ password }) });
  Object.defineProperty(r, 'cf', { value: { country: 'KR', city: 'Seoul', asOrganization: 'Example Telecom' } });
  return worker.fetch(r, env, ctx);
};
const sec = (env) => env.DB.raw.prepare("SELECT message, notified FROM events WHERE kind = 'security' ORDER BY id").all();

test('uaKey: same browser after a version bump = same device; other OS = other device; labels are plain', async () => {
  assert.equal(await uaKey(CH_WIN(131)), await uaKey(CH_WIN(132)));
  assert.notEqual(await uaKey(CH_WIN(131)), await uaKey(AND));
  assert.match(await uaKey(''), /^[0-9a-f]{16}$/);
  assert.equal(uaLabel(CH_WIN(131)), 'Windows · Chrome');
  assert.equal(uaLabel(AND), 'Android · Chrome');
  assert.equal(uaLabel(''), '알 수 없는 기기 · 브라우저 정보 없음');
});

test('every successful login alerts; tag says first-seen or known device kind + network; response and cookie unchanged; no secrets in text', async () => {
  const env = env0();
  const r1 = await login(env, CH_WIN(131));
  assert.equal(r1.status, 303);
  assert.match(r1.headers.get('set-cookie'), /^fip_owner=v1\..+HttpOnly; Secure; SameSite=Strict/);
  assert.equal(sec(env).length, 1);
  assert.match(sec(env)[0].message, /연구실에 로그인했어요 — 처음 보는 기기 종류·통신사: Windows · Chrome · KR · Seoul · Example Telecom · \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  await login(env, CH_WIN(131));
  await login(env, CH_WIN(133)); // browser update = same kind
  assert.equal(sec(env).length, 3, 'known devices still alert (UA cannot tell two Windows Chromes apart)');
  assert.match(sec(env)[1].message, /전에 로그인한 적 있는 기기 종류·통신사\(2번째\)/);
  assert.match(sec(env)[2].message, /\(3번째\)/);
  await login(env, AND);
  assert.match(sec(env)[3].message, /처음 보는 기기 종류·통신사: Android · Chrome/);
  for (const { message: m } of sec(env)) {
    assert.doesNotMatch(m, /\b\d{1,3}(\.\d{1,3}){3}\b|[0-9a-f]{1,4}(:[0-9a-f]{0,4}){4,}/i, 'no IP');
    for (const bad of [PASS, 'Mozilla', 'KHTML', 'fip_owner', 'v1.']) assert.ok(!m.includes(bad), bad);
  }
  const dev = JSON.parse(env.DB.raw.prepare('SELECT v FROM kv WHERE k = ?').get(DEVICES_KEY).v);
  assert.equal(dev.length, 2);
  assert.ok(dev.every((d) => /^[0-9a-f]{16}$/.test(d.k) && Object.keys(d).sort().join() === 'first,k,last,n,name'), 'only key + label stored, no raw user-agent');
});

test('a broken devices value means "first seen" (never silences), and a missing cf still logs in', async () => {
  const env = env0();
  env.DB.raw.prepare("INSERT INTO kv (k, v, updated_at) VALUES (?, '{not json', 1)").run(DEVICES_KEY);
  await login(env, CH_WIN(131));
  assert.match(sec(env)[0].message, /처음 보는 기기 종류·통신사/);
  const r = await worker.fetch(new Request('https://x/login', { method: 'POST', headers: { 'user-agent': CH_WIN(131) }, body: new URLSearchParams({ password: PASS }) }), env, ctx);
  assert.equal(r.status, 303);
  assert.match(sec(env)[1].message, /위치 모름/);
});

test('lockout: exactly one alert on the failure that starts the block (also with 8 concurrent failures), none for the 429s, at most one per 30 minutes', async () => {
  const env = env0();
  for (let i = 0; i < 7; i++) assert.equal((await login(env, CH_WIN(131), 'wrong' + i)).status, 401);
  assert.equal(sec(env).length, 0);
  assert.equal((await login(env, CH_WIN(131), 'wrong7')).status, 401);
  assert.equal(sec(env).length, 1);
  assert.match(sec(env)[0].message, /틀린 비밀번호가 여러 번 들어와 그 접속을 30분 잠갔어요/);
  assert.ok(!sec(env)[0].message.includes('wrong'));
  assert.equal((await login(env, CH_WIN(131), PASS)).status, 429);
  for (let i = 0; i < 8; i++) await login(env, CH_WIN(131), 'x' + i, '198.51.100.9');
  assert.equal(sec(env).length, 1, 'second lockout inside 30 minutes is not re-alerted');
  const env2 = env0();
  await Promise.all(Array.from({ length: 8 }, (_, i) => login(env2, CH_WIN(131), 'c' + i, '192.0.2.1')));
  assert.equal(sec(env2).length, 1);
});

test('more than 5 security events in one tick: all sent, none queued or dropped', async () => {
  const env = env0();
  for (let i = 0; i < 7; i++) env.DB.raw.prepare("INSERT INTO events (t, kind, message, notified) VALUES (1, 'security', ?, 0)").run('s' + i);
  env.DB.raw.prepare("INSERT INTO events (t, kind, message, notified) VALUES (1, 'kill', 'k', 0)").run();
  const sent = [];
  const fetcher = async (url, init) => { sent.push(JSON.parse(init.body).text); return new Response('{}', { status: 200 }); };
  const kv = { 'notify:settings': { summaryTimes: [], summaryDays: 'daily', events: { lifecycle: 'instant', crypto: 'instant', data: 'instant' }, quiet: { enabled: false, start: '23:00', end: '07:00' } } };
  await notifyPending(env, { fetcher, kv });
  assert.equal(sent.filter((t) => /\] s\d$/.test(t)).length, 7);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE kind='security' AND notified=1").get().n, 7);
});

test('security events go out on the next 10-minute tick even when every notification category is off, and a broken DB never breaks login', async () => {
  const env = env0();
  env.DB.raw.prepare("INSERT INTO kv (k, v, updated_at) VALUES ('notify:settings', ?, 1)").run(JSON.stringify({ summaryTimes: [], summaryDays: 'daily', events: { lifecycle: 'off', crypto: 'off', data: 'off' }, quiet: { enabled: true, start: '00:00', end: '23:59' } }));
  await login(env, CH_WIN(131));
  const sent = [];
  const fetcher = async (url, init) => { sent.push(JSON.parse(init.body).text); return new Response('{}', { status: 200 }); };
  const kv = { 'notify:settings': JSON.parse(env.DB.raw.prepare("SELECT v FROM kv WHERE k='notify:settings'").get().v) };
  assert.equal(await notifyPending(env, { fetcher, kv }), 1);
  assert.match(sent[0], /^\[모의투자봇\] 🔐 연구실에 로그인했어요 — 처음 보는 기기 종류·통신사/);
  assert.equal(sec(env)[0].notified, 1);
  // kv/events 쓰기가 실패해도 로그인은 그대로
  const broken = env0();
  const prep = broken.DB.prepare;
  broken.DB.prepare = (sql) => (/INTO kv|INTO events|FROM kv/.test(sql) ? { bind() { return this; }, first: async () => { throw new Error('d1 down'); }, run: async () => { throw new Error('d1 down'); }, all: async () => { throw new Error('d1 down'); } } : prep(sql));
  assert.equal((await login(broken, CH_WIN(131))).status, 303);
});

test('devices list never reaches the dashboard payload', async () => {
  const env = env0();
  await login(env, CH_WIN(131));
  const o = JSON.stringify(await overview(env, Math.floor(Date.now() / 1000)));
  assert.ok(!o.includes(DEVICES_KEY));
  assert.ok(!o.includes('auth:lockAlertAt'));
  assert.ok(!o.includes('KHTML'));
});
