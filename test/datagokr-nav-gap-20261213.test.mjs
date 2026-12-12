// #F-026 (12-13): krx:off가 풀린 날 앞날(공식이 NAV를 안 준 날)을 data.go.kr가 메우는지, 공식 NAV가 있는 날은 안 부르는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import { kvAll, kvSetStmt } from '../src/db/store.js';
import { krxNavDataGoKrTask } from '../src/jobs/collect.js';
import { dayT, kstAt } from '../src/core/calendar.js';

const item = (basDt) => ({ basDt, srtnCd: '069500', clpr: '100', nav: '99.5', trPrc: '1', nPptTotAmt: '2' });
function goFetch() {
  const calls = [];
  const f = async (url) => { const d = new URL(url).searchParams.get('basDt'); calls.push(d); return Response.json({ response: { header: { resultCode: '00' }, body: { items: { item: [item(d)] } } } }); };
  f.calls = calls; return f;
}
const nav = (db, t) => db.prepare("INSERT INTO signals (kind, sym, t, value, note) VALUES ('etf_nav', '069500', ?, 1, '{}')").bind(t);

test('공식 길이 다시 켜진 뒤: 공식이 안 준 앞날(12-14)은 13:30 뒤 data.go.kr로 메움, 그 뒤엔 하루 한 번 꼴만 조회', async () => {
  const db = makeD1();
  const env = { DB: db, KRX_AUTH_KEY: 'k', DATA_GO_KR_KEY: 'g' };
  // krx:off 동안 data.go.kr가 12-11까지 받음, 공식 etf_nav도 12-11까지. krx:off는 12-15 12:00에 풀림.
  await db.batch([nav(db, dayT('2026-12-11')), kvSetStmt(db, 'navgo:cur', dayT('2026-12-11')), kvSetStmt(db, 'krx:off', kstAt(dayT('2026-12-15'), 12))]);
  const f = goFetch();
  assert.equal(await krxNavDataGoKrTask(env, await kvAll(db), kstAt(dayT('2026-12-15'), 13), { fetcher: f }), false); // 13:30 전
  assert.equal(f.calls.length, 0);
  assert.equal(await krxNavDataGoKrTask(env, await kvAll(db), kstAt(dayT('2026-12-15'), 14), { fetcher: f }), true);
  assert.deepEqual(f.calls, ['20261214']);
  // 12-16 08시: 공식이 12-15 NAV를 줌 → 12-16 14시에는 12-15를 다시 안 부름(MAX(t)부터)
  await db.batch([nav(db, dayT('2026-12-15'))]);
  assert.equal(await krxNavDataGoKrTask(env, await kvAll(db), kstAt(dayT('2026-12-16'), 14), { fetcher: f }), false);
  assert.deepEqual(f.calls, ['20261214']);
  const kv = await kvAll(db);
  assert.equal(kv['navgo:cur'], dayT('2026-12-15'));
  // 같은 날 다음 틱: 다음 날 자료가 아직 없으니 조회도 안 함(navgo:cur만 보고 끝)
  let q = 0; const orig = db.prepare.bind(db); db.prepare = (sql) => { if (/MAX\(t\)/.test(sql)) q++; return orig(sql); };
  assert.equal(await krxNavDataGoKrTask(env, kv, kstAt(dayT('2026-12-16'), 14, 10), { fetcher: f }), false);
  assert.equal(q, 0);
});
