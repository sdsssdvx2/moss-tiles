// 2026-12-13 (#F-026): 사용자가 data.go.kr 키를 받음 → KRX 공식 길이 꺼지거나 끝난 뒤에도 ETF NAV(괴리율 연구)를 이어 받는다.
// 사용자(12-13 03:4x): "data.go.kr 가입했고 로그인 완료했어. 어떻게 하면 되? 그 외에 더 신청할건 없나?"
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import { kvAll, kvSetStmt } from '../src/db/store.js';
import { krxNavDataGoKrTask } from '../src/jobs/collect.js';
import { fetchDataGoKrEtfDay } from '../src/data/krx.js';
import { dayT, ymdCompact, kstAt } from '../src/core/calendar.js';

const item = (basDt, srtnCd, o = {}) => ({ basDt, srtnCd, itmsNm: 'ETF', clpr: '10050', nav: '10040.5', trPrc: '123456789', nPptTotAmt: '987654321000', ...o });
function goFetch({ fail = null, emptyDays = new Set() } = {}) {
  const calls = [];
  const f = async (url) => {
    const u = new URL(url);
    if (u.hostname !== 'apis.data.go.kr') return new Response('nope', { status: 404 });
    const d = u.searchParams.get('basDt');
    calls.push(d);
    if (fail === 'auth') return new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>', { status: 200 });
    if (fail === '500') return new Response('x', { status: 500 });
    const items = emptyDays.has(d) ? [] : [item(d, '069500'), item(d, '091160', { nav: '' }), item(d, '999999')];
    return Response.json({ response: { header: { resultCode: '00', resultMsg: 'NORMAL SERVICE.' }, body: { numOfRows: 2000, pageNo: 1, totalCount: items.length, items: { item: items } } } });
  };
  f.calls = calls;
  return f;
}
const navRows = (db) => db.raw.prepare("SELECT t, sym, value, note FROM signals WHERE kind='etf_nav' ORDER BY t, sym").all();

test('응답 읽기: 원하는 종목·그날만, NAV 없는 종목은 뺌, 숫자로', async () => {
  const D = dayT('2026-12-14');
  const r = await fetchDataGoKrEtfDay(goFetch(), 'key', D, ['069500', '091160']);
  assert.deepEqual(Object.keys(r.navs), ['069500']);
  assert.deepEqual(r.navs['069500'], { nav: 10040.5, c: 10050, tv: 123456789, na: 987654321000 });
  assert.equal(r.empty, false);
  await assert.rejects(fetchDataGoKrEtfDay(goFetch({ fail: 'auth' }), 'key', D, ['069500']), /DATAGOKR_AUTH/);
});

test('공식 길이 꺼진 동안: 다음 영업일 13:30 뒤 그날 NAV를 저장, 그 전엔 안 부름', async () => {
  const db = makeD1();
  const env = { DB: db, KRX_AUTH_KEY: 'k', DATA_GO_KR_KEY: 'g' };
  await db.batch([kvSetStmt(db, 'krx:off', kstAt(dayT('2026-12-20'), 0)), kvSetStmt(db, 'navgo:cur', dayT('2026-12-11'))]);
  const f = goFetch();
  assert.equal(await krxNavDataGoKrTask(env, await kvAll(db), kstAt(dayT('2026-12-15'), 12, 0), { fetcher: f }), false);
  assert.equal(f.calls.length, 0, '12-14 자료는 12-15 13시 뒤에 나옴');
  assert.equal(await krxNavDataGoKrTask(env, await kvAll(db), kstAt(dayT('2026-12-15'), 13, 40), { fetcher: f }), true);
  assert.deepEqual(f.calls, ['20261214']);
  const rows = navRows(db);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].t, dayT('2026-12-14'));
  assert.deepEqual(JSON.parse(rows[0].note), { c: 10050, tv: 123456789, na: 987654321000 });
  assert.equal((await kvAll(db))['navgo:cur'], dayT('2026-12-14'));
});

test('공식 길이 살아 있으면(그쪽이 NAV를 줌) data.go.kr는 안 부름 · 키 없으면 안 부름', async () => {
  const db = makeD1();
  const f = goFetch();
  const now = kstAt(dayT('2026-12-15'), 14);
  assert.equal(await krxNavDataGoKrTask({ DB: db, KRX_AUTH_KEY: 'k', DATA_GO_KR_KEY: 'g' }, await kvAll(db), now, { fetcher: f }), false);
  assert.equal(await krxNavDataGoKrTask({ DB: db }, await kvAll(db), now, { fetcher: f }), false);
  assert.equal(f.calls.length, 0);
});

test('2027-01-29 뒤(키 없이도): 밀린 날을 틱마다 3일씩 · 빈 날(달력이 놓친 휴장)은 하루 더 지나면 넘어감', async () => {
  const db = makeD1();
  const env = { DB: db, DATA_GO_KR_KEY: 'g', KRX_AUTH_KEY: 'k' };
  await db.batch([kvSetStmt(db, 'navgo:cur', dayT('2027-01-25'))]); // 월
  const f = goFetch({ emptyDays: new Set(['20270127']) });
  const now = kstAt(dayT('2027-02-02'), 14); // 화 — 2-01까지 나옴
  await krxNavDataGoKrTask(env, await kvAll(db), now, { fetcher: f });
  let kv = await kvAll(db);
  assert.equal(kv['navgo:cur'], dayT('2027-01-28'), '1-26·1-27(빈 날, 이미 하루 지남)·1-28');
  await krxNavDataGoKrTask(env, kv, now, { fetcher: f });
  kv = await kvAll(db);
  assert.equal(kv['navgo:cur'], dayT('2027-02-01'));
  assert.equal(navRows(db).filter((r) => r.t === dayT('2027-01-27')).length, 0, '빈 날은 채우지 않음');
});

test('오류면 쉼: 인증 오류 하루, 그 밖 1시간 · 기록은 datagokr:nav', async () => {
  const db = makeD1();
  const env = { DB: db, DATA_GO_KR_KEY: 'g' };
  await db.batch([kvSetStmt(db, 'navgo:cur', dayT('2026-12-11'))]);
  const now = kstAt(dayT('2026-12-15'), 14);
  await krxNavDataGoKrTask(env, await kvAll(db), now, { fetcher: goFetch({ fail: 'auth' }) });
  assert.ok((await kvAll(db))['navgo:off'] >= now + 86400);
  const h = db.raw.prepare("SELECT source, err FROM data_health WHERE source='datagokr:nav'").get();
  assert.match(h.err, /DATAGOKR_AUTH/);
  await db.batch([kvSetStmt(db, 'navgo:off', 0)]);
  await krxNavDataGoKrTask(env, await kvAll(db), now, { fetcher: goFetch({ fail: '500' }) });
  const off = (await kvAll(db))['navgo:off'];
  assert.ok(off > now && off <= now + 3600);
});

test('주소에 키가 들어가지만 결과·기록에는 안 남음', async () => {
  const db = makeD1();
  const env = { DB: db, DATA_GO_KR_KEY: 'SECRET-KEY-123' };
  await db.batch([kvSetStmt(db, 'navgo:cur', dayT('2026-12-11'))]);
  await krxNavDataGoKrTask(env, await kvAll(db), kstAt(dayT('2026-12-15'), 14), { fetcher: goFetch({ fail: '500' }) });
  const dump = JSON.stringify(db.raw.prepare('SELECT * FROM data_health').all()) + JSON.stringify(await kvAll(db));
  assert.ok(!dump.includes('SECRET-KEY-123'));
  assert.equal(ymdCompact(dayT('2026-12-14')), '20261214');
});
