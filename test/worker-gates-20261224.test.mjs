// 2026-12-24 #F-038: 바깥에서 들어오는 문 시험(그동안 비어 있던 곳). 로그인·토큰·다른 사이트 요청·로그아웃·장부를 지우는 단추.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import worker from '../src/worker.js';
import { createSession, sessionCookie } from '../src/auth.js';
import { allStrategies } from '../src/strategies/index.js';

const ctx = { waitUntil() {} }, HOST = 'https://lab.test';
const env0 = (more = {}) => ({ DB: makeD1(), OWNER_PASSWORD: 'owner-pass-1234567', EXPORT_TOKEN: 'export-token-aaaaaaaa', IMPORT_TOKEN: 'import-token-bbbbbbbb', INGEST_TOKEN: 'ingest-token-cccccccc', ...more });
const call = (env, method, path, { headers = {}, body } = {}) => worker.fetch(new Request(HOST + path, {
  method, headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body),
}), env, ctx);
const owner = async (env) => ({ cookie: sessionCookie(await createSession(new Request(HOST), env)).split(';')[0], origin: HOST });
const dump = (env) => JSON.stringify(['runs', 'fills', 'equity', 'kv', 'events', 'lifecycle', 'backtests'].map((t) => env.DB.raw.prepare(`SELECT * FROM ${t}`).all()));

const PRIVATE = [
  ['GET', '/api/overview'], ['GET', '/api/signals'], ['GET', '/api/research-state'], ['GET', '/api/notify/settings'], ['GET', '/api/notify/bot'], ['GET', '/api/members'],
  ['GET', '/api/admin/probe'], ['GET', '/api/no-such'],
  ['POST', '/api/import'], ['POST', '/api/ingest'], ['POST', '/api/notify/settings'], ['POST', '/api/notify/hook'], ['POST', '/api/notify/test'], ['POST', '/api/members'], ['POST', '/api/ask'],
  ['POST', '/api/admin/tick'], ['POST', '/api/admin/evaluate'], ['POST', '/api/admin/reset-sleeve'], ['POST', '/api/admin/test-telegram'], ['POST', '/api/admin/test-mark'],
];

test('로그인도 토큰도 없으면 모든 /api 가 401이고 아무것도 안 바뀜. 화면은 로그인 창만', async () => {
  const env = env0(), before = dump(env);
  const bad = [{}, { cookie: 'fip_owner=v1.aaaaaaaaaaaaaaaaaaaaaaaa.bbbbbbbbbbbbbbbbbbbbbbbb' }, { authorization: 'Bearer ' }, { authorization: 'Bearer wrong' }, { authorization: 'Bearer undefined' }];
  for (const headers of bad) for (const [m, p] of PRIVATE) {
    const r = await call(env, m, p, { headers, body: m === 'POST' ? {} : undefined });
    assert.equal(r.status, 401, `${m} ${p} ${JSON.stringify(headers)}`);
  }
  for (const p of ['/', '/index.html', '/probe']) {
    const r = await call(env, 'GET', p), text = await r.text();
    assert.match(text, /name="password"/);
    assert.doesNotMatch(text, /api\/overview/);
  }
  assert.equal(dump(env), before);
});

test('토큰은 저마다 자기 문만 연다. 토큰을 안 정한 서버에서는 그 문이 닫혀 있음', async () => {
  const env = env0(), b = (t) => ({ authorization: `Bearer ${t}` });
  assert.equal((await call(env, 'GET', '/api/signals', { headers: b(env.EXPORT_TOKEN) })).status, 200);
  assert.equal((await call(env, 'GET', '/api/research-state', { headers: b(env.IMPORT_TOKEN) })).status, 200);
  for (const [m, p, wrong] of [['GET', '/api/signals', 'IMPORT_TOKEN'], ['GET', '/api/research-state', 'EXPORT_TOKEN'], ['POST', '/api/import', 'EXPORT_TOKEN'], ['POST', '/api/import', 'INGEST_TOKEN'], ['POST', '/api/ingest', 'IMPORT_TOKEN']]) {
    assert.equal((await call(env, m, p, { headers: b(env[wrong]), body: m === 'POST' ? {} : undefined })).status, 401, `${p} ← ${wrong}`);
  }
  for (const t of ['EXPORT_TOKEN', 'IMPORT_TOKEN', 'INGEST_TOKEN']) for (const [m, p] of [['GET', '/api/overview'], ['POST', '/api/members'], ['POST', '/api/admin/reset-sleeve']]) {
    assert.equal((await call(env, m, p, { headers: b(env[t]), body: m === 'POST' ? {} : undefined })).status, 401, `${p} ← ${t}`);
  }
  const none = env0({ EXPORT_TOKEN: undefined, IMPORT_TOKEN: '', INGEST_TOKEN: undefined });
  for (const [m, p] of [['GET', '/api/signals'], ['POST', '/api/import'], ['POST', '/api/ingest']]) for (const t of ['', 'undefined', 'null']) {
    assert.equal((await call(none, m, p, { headers: b(t), body: m === 'POST' ? {} : undefined })).status, 401);
  }
});

test('등록 안 한 바깥 엔진의 장부는 안 받음', async () => {
  const env = env0(), before = dump(env);
  const r = await call(env, 'POST', '/api/ingest', { headers: { authorization: `Bearer ${env.INGEST_TOKEN}` }, body: { strategy_id: 'etf_trend_v1', points: [{ t: 1, equity: 9e9 }] } });
  assert.match((await r.json()).error, /not registered/);
  assert.equal(dump(env), before);
});

test('로그인했어도 다른 사이트가 시킨 요청은 403이고 아무것도 안 바뀜', async () => {
  const env = env0(), me = await owner(env), before = dump(env);
  for (const h of [{ origin: 'https://evil.test' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }]) for (const [m, p] of PRIVATE) {
    if (m !== 'POST' || p === '/api/import' || p === '/api/ingest') continue;
    assert.equal((await call(env, m, p, { headers: { ...me, ...h }, body: {} })).status, 403, `${p} ${JSON.stringify(h)}`);
  }
  assert.equal(dump(env), before);
});

test('로그아웃하면 그 로그인은 다시 못 씀. 비밀번호를 바꾸면 전부 끊김', async () => {
  const env = env0(), a = await owner(env), b = await owner(env);
  assert.equal((await call(env, 'GET', '/api/members', { headers: a })).status, 200);
  const out = await call(env, 'POST', '/logout', { headers: a });
  assert.equal(out.status, 303);
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await call(env, 'GET', '/api/members', { headers: a })).status, 401);
  assert.equal((await call(env, 'GET', '/api/members', { headers: b })).status, 200, '다른 기기는 그대로');
  env.OWNER_PASSWORD = 'new-pass-7654321';
  assert.equal((await call(env, 'GET', '/api/members', { headers: b })).status, 401);
});

test('구성원 바꾸기: 틀린 값은 까닭과 함께 400이고 안 바뀜, 맞으면 바뀌고 기록이 남음', async () => {
  const env = env0(), me = await owner(env), before = dump(env);
  assert.equal((await call(env, 'POST', '/api/members', { headers: me, body: {} })).status, 400);
  const bad = await call(env, 'POST', '/api/members', { headers: me, body: { op: { type: 'add', label: '', budgetKrw: 100000 } } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /이름/);
  assert.equal(dump(env), before);
  const ok = await call(env, 'POST', '/api/members', { headers: me, body: { op: { type: 'add', label: '시험', budgetKrw: 100000, profile: 'balanced' } } });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.match(env.DB.raw.prepare("SELECT v FROM kv WHERE k = 'family:members'").get().v, /시험/);
  assert.match(env.DB.raw.prepare('SELECT message FROM events ORDER BY id DESC LIMIT 1').get().message, /가족 설정 변경/);
});

test('공격형 새로 시작: 공격형 모의 장부만 지우고 나머지 장부와 과거 검증은 그대로, 기록이 남음', async () => {
  const env = env0(), me = await owner(env), raw = env.DB.raw;
  const aggr = allStrategies({}).filter((s) => s.sleeve === 'aggressive').map((s) => s.id);
  assert.ok(aggr.length);
  const ids = [...aggr.map((s) => `${s}:paper`), `${aggr[0]}:bt`, 'etf_trend_v1:paper', 'family_self_v2:paper'];
  for (const id of ids) {
    raw.prepare("INSERT INTO runs (id, strategy_id, mode, engine, state, start_after, last_t, updated_at) VALUES (?,?,?,'x','{}',0,1,1)").run(id, id.split(':')[0], id.split(':')[1]);
    raw.prepare('INSERT INTO equity (run_id, t, equity, cash, invested, bench) VALUES (?,1,1,1,0,1)').run(id);
    raw.prepare("INSERT INTO fills (run_id,t,seq,sym,side,qty,price,gross,fee,tax,pnl,reason,cash) VALUES (?,1,0,'A','BUY',1,1,1,0,0,0,'',1)").run(id);
  }
  raw.prepare("INSERT INTO kv VALUES ('sleeve:aggressive:stopped','1',1)").run();
  assert.equal((await call(env, 'POST', '/api/admin/reset-sleeve', { headers: me, body: {} })).status, 200);
  const keep = ids.filter((id) => !aggr.some((s) => id === `${s}:paper`)).sort();
  for (const [t, c] of [['runs', 'id'], ['equity', 'run_id'], ['fills', 'run_id']]) assert.deepEqual(raw.prepare(`SELECT ${c} id FROM ${t} ORDER BY 1`).all().map((r) => r.id), keep, t);
  assert.equal(raw.prepare("SELECT COUNT(*) n FROM kv WHERE k = 'sleeve:aggressive:stopped'").get().n, 0);
  assert.match(raw.prepare('SELECT message FROM events ORDER BY id DESC LIMIT 1').get().message, /공격형/);
});

test('질문: 글이 아니면 400', async () => {
  const env = env0(), me = await owner(env);
  assert.equal((await call(env, 'POST', '/api/ask', { headers: me, body: { q: 1 } })).status, 400);
  assert.equal((await call(env, 'GET', '/no-such', { headers: me })).status, 404);
});
