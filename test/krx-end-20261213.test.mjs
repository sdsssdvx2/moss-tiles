// 2026-12-13 (#F-026): KRX Open API 종료(2027-01-29) 대응.
// 사용자(12-13): "이거 큰일난거 아냐 나한테? … 인증키도 만료되고 나면 이제 새로 발급 못해서 못쓰는거 아니야?"
// 키가 없거나 끊겨도 국내 시세가 같은 날(장 마감 16:40 뒤) 네이버로 들어오고, 봇이 사람 말로 한 번 알려야 한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1, makeBars } from './helpers.mjs';
import { kvAll, kvSetStmt } from '../src/db/store.js';
import { krxDailyTask, krxNavBackfillTask, coreKrxCodes, krxCodes, krxOfficialOn, krxOpenApiEnded } from '../src/jobs/collect.js';
import { handleTgHook, HOOK_KEY, REPLY_KEY } from '../src/jobs/tg-hook.js';
import { dayT, ymdCompact, kstAt } from '../src/core/calendar.js';

const PREV = dayT('2026-12-11'); // 금
const D = dayT('2026-12-14');    // 월
const D2 = dayT('2026-12-15');   // 화

function naverXml(bars) {
  return `<chartdata>${bars.map((b) => `<item data="${ymdCompact(b.t)}|${Math.round(b.o)}|${Math.round(Math.max(b.h, b.o, b.c))}|${Math.round(Math.min(b.l, b.o, b.c))}|${Math.round(b.c)}|${b.v}" />`).join('')}</chartdata>`;
}
/** official: 'ok' | 'auth' | '524' | 'empty' | 'html'. 네이버는 upTo 날까지의 봉. */
function mockFetch({ official = 'ok', upTo = D }) {
  const calls = { krx: 0, naver: 0 };
  const naver = {};
  const f = async (url) => {
    const u = new URL(url);
    if (u.hostname === 'fchart.stock.naver.com') {
      calls.naver++;
      const s = u.searchParams.get('symbol');
      if (!naver[s]) naver[s] = makeBars({ start: '2024-01-02', n: 900, seed: Number(s.slice(0, 3)) + 1, skipNonKrx: true, p0: 30000 });
      return new Response(naverXml(naver[s].filter((b) => b.t <= f.upTo).slice(-Number(u.searchParams.get('count')))), { headers: { 'content-type': 'text/xml' } });
    }
    if (u.hostname === 'data-dbg.krx.co.kr') {
      calls.krx++;
      if (f.official === 'auth') return Response.json({ respCode: '401' }, { status: 401 });
      if (f.official === '524') return new Response('timeout', { status: 524 });
      if (f.official === 'html') return new Response('<html>서비스 종료</html>', { status: 200 });
      if (f.official === 'empty') return Response.json({ OutBlock_1: [] });
      const d = u.searchParams.get('basDd');
      const rows = krxCodes().map((c, i) => ({ BAS_DD: d, ISU_CD: c, TDD_OPNPRC: String(10000 + i), TDD_HGPRC: String(10100 + i), TDD_LWPRC: String(9900 + i), TDD_CLSPRC: String(10050 + i), ACC_TRDVOL: '1000' }));
      return Response.json({ OutBlock_1: rows });
    }
    return new Response('nope', { status: 404 });
  };
  f.official = official; f.upTo = upTo; f.calls = calls;
  return f;
}
/** 12-11까지 모두 모인 상태(평범한 주말 뒤). */
async function seeded() {
  const db = makeD1();
  const cur = Object.fromEntries(krxCodes().map((c) => [c, PREV]));
  const cov = Object.fromEntries(krxCodes().map((c) => [c, { min: dayT('2021-12-01'), max: PREV, n: 1200 }]));
  await db.batch([kvSetStmt(db, 'krx:cur', cur), kvSetStmt(db, 'ready:krx:1d', PREV), kvSetStmt(db, 'cov:krx:1d', cov)]);
  return db;
}
async function ticks(env, now, fetcher, n = 12) {
  for (let i = 0; i < n; i++) await krxDailyTask(env, await kvAll(env.DB), now + i * 600, { fetcher });
  return kvAll(env.DB);
}
const naverRows = (db, t) => db.raw.prepare("SELECT COUNT(*) n FROM candles WHERE market='krx' AND tf='1d' AND t=? AND src='naver'").get(t).n;
const selfChecks = (db) => db.raw.prepare("SELECT message FROM events WHERE kind='self_check'").all().map((r) => r.message);

test('키 없음: 장 마감 16:40 뒤 같은 날 네이버로 모든 기존 종목이 모이고 공식 API는 한 번도 안 부름', async () => {
  const db = await seeded();
  const env = { DB: db };
  const f = mockFetch({});
  const kv = await ticks(env, kstAt(D, 16, 50), f);
  assert.equal(kv['ready:krx:1d'], D);
  assert.equal(f.calls.krx, 0);
  assert.ok(naverRows(db, D) >= coreKrxCodes().length);
  assert.equal(selfChecks(db).length, 0, '키가 원래 없으면 바뀐 게 없으니 알림 없음');
});

test('키 있음 + 인증 오류(401) 한 번: 공식 길을 7일 끄고 같은 틱부터 바로 네이버, 봇에 사람 말 한 번', async () => {
  const db = await seeded();
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  const f = mockFetch({ official: 'auth' });
  const now = kstAt(D2, 8, 40);
  await krxDailyTask(env, await kvAll(db), now, { fetcher: f });
  let kv = await kvAll(db);
  assert.ok(kv['krx:off'] >= now + 7 * 86400 - 1);
  assert.equal(krxOfficialOn(env, kv, now + 3600), false);
  assert.ok(f.calls.naver > 0, '같은 틱에 대체 시작(전엔 다음 날 15시까지 기다림)');
  const before = f.calls.krx;
  kv = await ticks(env, now + 600, f);
  assert.equal(kv['ready:krx:1d'], D, '08:40대에 바로 채워짐');
  assert.equal(f.calls.krx, before, '꺼진 동안 공식 재시도 없음');
  const msgs = selfChecks(db);
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /네이버 공개 차트/);
  assert.match(msgs[0], /따로 하실 일은 없고, 가짜 돈 장부와 주간 연구는 평소처럼/);
  assert.ok(!/KRX_AUTH|401|undefined|NaN/.test(msgs[0]), '내부 코드 없이 사람 말');
});

test('524 하루는 끄지 않음(같은 날 재시도는 한 번으로 셈) · 서로 다른 영업일 2일 연속이면 끔', async () => {
  const db = await seeded();
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  const f = mockFetch({ official: '524', upTo: D2 });
  await krxDailyTask(env, await kvAll(db), kstAt(D2, 8, 40), { fetcher: f });
  await krxDailyTask(env, await kvAll(db), kstAt(D2, 9, 40), { fetcher: f }); // 같은 날 재시도
  let kv = await kvAll(db);
  assert.equal(kv['krx:fails'].n, 1);
  assert.ok(!kv['krx:off']);
  assert.equal(naverRows(db, D), 0, '하루 실패면 예전처럼 15시까지 공식을 기다림');
  kv = await ticks(env, kstAt(D2, 15, 5), f);
  assert.equal(kv['ready:krx:1d'], D, '15시 뒤 네이버가 채움');
  // 다음 영업일도 실패 → 끔
  await krxDailyTask(env, await kvAll(db), kstAt(dayT('2026-12-16'), 8, 40), { fetcher: f });
  kv = await kvAll(db);
  assert.equal(kv['krx:fails'].n, 2);
  assert.ok(kv['krx:off'] > kstAt(dayT('2026-12-16'), 8, 40));
  assert.equal(selfChecks(db).length, 1);
  assert.match(selfChecks(db)[0], /며칠째 안 와서/);
});

test('공식이 다시 되면 실패 횟수 0으로', async () => {
  const db = await seeded();
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  await db.batch([kvSetStmt(db, 'krx:fails', { n: 1, d: PREV })]);
  const f = mockFetch({ official: 'ok' });
  await krxDailyTask(env, await kvAll(db), kstAt(D2, 8, 40), { fetcher: f });
  const kv = await kvAll(db);
  assert.equal(kv['krx:fails'].n, 0);
  assert.equal(kv['ready:krx:1d'], D);
  assert.equal(f.calls.naver, 0, '공식이 되면 네이버 안 씀(지금 동작 그대로)');
});

test('HTML(종료 안내 화면)도 실패로 셈', async () => {
  const db = await seeded();
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  const f = mockFetch({ official: 'html' });
  await krxDailyTask(env, await kvAll(db), kstAt(D2, 8, 40), { fetcher: f });
  assert.equal((await kvAll(db))['krx:fails'].n, 1);
});

test('빈 응답만 오면 "확인함"으로 넘기지 않고 다음 날 15시 뒤 네이버가 봉을 채움', async () => {
  const db = await seeded();
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  const f = mockFetch({ official: 'empty' });
  const kv = await ticks(env, kstAt(D2, 15, 5), f);
  assert.equal(kv['ready:krx:1d'], D);
  assert.ok(naverRows(db, D) >= coreKrxCodes().length, '봉이 실제로 들어감(전엔 빈 채로 ready만 전진)');
});

test('2027-01-29가 지나면 키가 있어도 공식 API를 안 부르고, 알림은 한 번만', async () => {
  const db = makeD1();
  const fri = dayT('2027-01-29');
  const mon = dayT('2027-02-01');
  const cur = Object.fromEntries(krxCodes().map((c) => [c, fri]));
  const cov = Object.fromEntries(krxCodes().map((c) => [c, { min: dayT('2022-01-03'), max: fri, n: 1200 }]));
  await db.batch([kvSetStmt(db, 'krx:cur', cur), kvSetStmt(db, 'ready:krx:1d', fri), kvSetStmt(db, 'cov:krx:1d', cov)]);
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  assert.equal(krxOpenApiEnded(env, kstAt(fri, 23, 59)), false, '1-29 하루 끝까지는 씀');
  assert.equal(krxOpenApiEnded(env, kstAt(dayT('2027-01-30'), 0, 1)), true);
  const f = mockFetch({ official: 'ok', upTo: mon });
  const kv = await ticks(env, kstAt(mon, 16, 50), f);
  assert.equal(f.calls.krx, 0);
  assert.equal(kv['ready:krx:1d'], mon, '같은 날 16:40 뒤 네이버로');
  await ticks(env, kstAt(dayT('2027-02-02'), 16, 50), f, 3);
  const msgs = selfChecks(db);
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /2027-01-29로 서비스가 끝나서/);
});

test('봇 도움말: 답을 보냈는지 kv tg:reply에 남김(토큰·비밀·글 내용 없이)', async () => {
  const db = makeD1();
  const sent = [];
  const fetcher = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{"ok":true}', { status: 200 }); };
  const env = { DB: db, TELEGRAM_BOT_TOKEN: '123:abc', TELEGRAM_CHAT_ID: '42' };
  await kvSetStmt(db, HOOK_KEY, { secret: 'S3cret_-x', lastUpdate: 0 }).run();
  const req = (id, text) => new Request('https://x/tg/hook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'S3cret_-x' }, body: JSON.stringify({ update_id: id, message: { chat: { id: 42, type: 'private' }, text } }) });
  const now = kstAt(D, 1, 13);
  await handleTgHook(req(1, '도움말'), env, null, now, fetcher);
  let r = (await kvAll(db))[REPLY_KEY];
  assert.deepEqual(r, { t: now, cmd: 'help', ok: true });
  assert.equal(sent.length, 1);
  const bad = async () => new Response('{"ok":false}', { status: 400 });
  await handleTgHook(req(2, '도움말'), env, null, now + 60, bad);
  r = (await kvAll(db))[REPLY_KEY];
  assert.equal(r.ok, false, '텔레그램이 거절하면 ok false로 남음');
  assert.ok(!JSON.stringify(r).includes('S3cret') && !JSON.stringify(r).includes('123:abc'));
});

// ---- 배포 전 레드팀(12-13 api-run) 지적 ----
test('레드팀 ①: 네이버에 그날 봉이 아직 없으면 ready를 올리지 않고 30분 뒤 다시', async () => {
  const db = await seeded();
  const env = { DB: db };
  const f = mockFetch({ upTo: PREV }); // 16:50인데 네이버에 아직 12-14 봉이 없음
  let kv = await ticks(env, kstAt(D, 16, 50), f, 8);
  assert.equal(kv['ready:krx:1d'], PREV, '빈 채로 전진하지 않음');
  f.upTo = D;
  kv = await ticks(env, kstAt(D, 17, 30), f, 8);
  assert.equal(kv['ready:krx:1d'], D);
  assert.ok(naverRows(db, D) >= coreKrxCodes().length);
});

test('레드팀 ②: 대신 받을 곳이 없으면(네이버 끔·data.go.kr 키 없음) 공식 길을 끄지 않음', async () => {
  const db = await seeded();
  const env = { DB: db, KRX_AUTH_KEY: 'k', ALLOW_UNOFFICIAL_NAVER: 'false' };
  await krxDailyTask(env, await kvAll(db), kstAt(D2, 8, 40), { fetcher: mockFetch({ official: 'auth' }) });
  const kv = await kvAll(db);
  assert.ok(!kv['krx:off']);
  assert.equal(krxOfficialOn(env, kv, kstAt(D2, 10)), true, '예전처럼 50분마다 다시 시도');
});

test('레드팀 ⑤: 7일 뒤 다시 꺼져도 알림은 한 번 · 공식이 살아나면 다음 끊김 때 다시 알림', async () => {
  const db = await seeded();
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  const f = mockFetch({ official: 'auth', upTo: dayT('2026-12-31') });
  await ticks(env, kstAt(D2, 8, 40), f, 8);
  await ticks(env, kstAt(dayT('2026-12-23'), 8, 40), f, 8); // 꺼짐이 풀린 뒤 또 인증 오류
  assert.ok((await kvAll(db))['krx:off'] > kstAt(dayT('2026-12-23'), 8, 40), '다시 꺼짐');
  assert.equal(selfChecks(db).length, 1, '같은 끊김에 알림 한 번');
  f.official = 'ok';
  await db.batch([kvSetStmt(db, 'krx:off', 0)]);
  await ticks(env, kstAt(dayT('2026-12-30'), 8, 40), f, 2);
  let kv = await kvAll(db);
  assert.equal(kv['krx:offNotice'], 0);
  f.official = 'auth';
  await ticks(env, kstAt(dayT('2026-12-31'), 8, 40), f, 2);
  assert.equal(selfChecks(db).length, 2, '살아났다 다시 끊기면 새로 알림');
});

test('레드팀 ④·⑪: 빈 응답이 D+1 10시 뒤에도 이어지면 실패로 셈 · 08시 전 실패는 안 셈', async () => {
  const db = await seeded();
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  await krxDailyTask(env, await kvAll(db), kstAt(D2, 7, 30), { fetcher: mockFetch({ official: '524' }) });
  assert.ok(!(await kvAll(db))['krx:fails']?.n, '자료가 나오기 전(08시 전) 실패는 안 셈');
  const f = mockFetch({ official: 'empty' });
  await krxDailyTask(env, await kvAll(db), kstAt(D2, 8, 40), { fetcher: f });
  assert.ok(!(await kvAll(db))['krx:fails']?.n, '08:40 빈 응답은 아직 안 나온 것일 수 있음');
  await krxDailyTask(env, await kvAll(db), kstAt(D2, 10, 40), { fetcher: f });
  assert.equal((await kvAll(db))['krx:fails'].n, 1);
});

test('레드팀 ⑦: 끝 날짜 뒤·꺼진 동안엔 NAV 과거 채우기도 공식 API를 안 부름', async () => {
  const db = makeD1();
  await db.batch([kvSetStmt(db, 'nav:first', dayT('2026-11-17'))]);
  const f = mockFetch({});
  const env = { DB: db, KRX_AUTH_KEY: 'k' };
  assert.equal(await krxNavBackfillTask(env, await kvAll(db), kstAt(dayT('2027-02-01'), 12), { fetcher: f }), false);
  await db.batch([kvSetStmt(db, 'krx:off', kstAt(D2, 12))]);
  assert.equal(await krxNavBackfillTask(env, await kvAll(db), kstAt(D2, 9), { fetcher: f }), false);
  assert.equal(f.calls.krx, 0);
});

test('레드팀 ⑧: 네이버를 끄고 대신 받을 곳도 없으면 알림이 "할 일 없음"이 아니라 "멈췄어요"', async () => {
  const { krxSwitchText } = await import('../src/jobs/collect.js');
  assert.match(krxSwitchText({ ALLOW_UNOFFICIAL_NAVER: 'false' }, '끊겨서'), /멈췄어요/);
  assert.match(krxSwitchText({ ALLOW_UNOFFICIAL_NAVER: 'false', DATA_GO_KR_KEY: 'x' }, '끊겨서'), /공공데이터포털/);
  assert.match(krxSwitchText({}, '끊겨서'), /네이버 공개 차트/);
});
