// 2026-12-24 #F-038: KRX 공식 API가 끝난 뒤 — 이미 있는 봉은 안 덮고, 주식은 공공데이터포털 공식 종가로, 다른 장부는 안 기다림.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import { candleStmts, kvAll, kvSetStmt } from '../src/db/store.js';
import { krxDailyTask, krxCodes } from '../src/jobs/collect.js';
import { readyFor } from '../src/jobs/paper.js';
import { healthReport } from '../src/jobs/health.js';
import { KRX_STOCKS, krxMeta } from '../src/config.js';
import { byId } from '../src/strategies/index.js';
import { dayT, ymdCompact, kstAt } from '../src/core/calendar.js';

const P = dayT('20270225'), D = dayT('20270226'), D2 = dayT('20270302'); // 목 · 금 · 화(3/1 휴장)
const S = '005930', E = '153130';
const bar = (t, c) => ({ t, o: 100, h: 200, l: 50, c, v: 1 });
/** 네이버: 옛 값을 낮춰 고쳐 줌(c=90), 새 봉은 c=101. 포털: 공식 종가 c=100, upTo까지만. */
function server({ portalUpTo = P, portalOk = true } = {}) {
  const f = async (url) => {
    const u = new URL(url);
    if (u.hostname === 'fchart.stock.naver.com') {
      f.naver.push(u.searchParams.get('symbol'));
      const row = (t, c) => `<item data="${ymdCompact(t)}|100|200|50|${c}|1" />`;
      return new Response(`<chartdata>${row(P, 90)}${row(D, 101)}${f.day >= D2 ? row(D2, 101) : ''}</chartdata>`);
    }
    if (u.hostname === 'apis.data.go.kr') {
      f.portal.push(u.searchParams.get('likeSrtnCd'));
      if (!f.portalOk) return new Response('x', { status: 500 });
      const item = [P, D, D2].filter((t) => t <= f.portalUpTo).map((t) => ({ basDt: ymdCompact(t), srtnCd: u.searchParams.get('likeSrtnCd'), mkp: '100', hipr: '200', lopr: '50', clpr: '100', trqu: '1' }));
      return Response.json({ response: { header: { resultCode: '00' }, body: { items: { item } } } });
    }
    throw new Error('공식 API를 부르면 안 됨 ' + u.hostname);
  };
  return Object.assign(f, { naver: [], portal: [], portalUpTo, portalOk, day: D });
}
async function seeded() {
  const DB = makeD1();
  await DB.batch([S, E].flatMap((s) => candleStmts(DB, 'krx', '1d', s, [bar(P, 100)], 'krx')));
  await DB.batch([kvSetStmt(DB, 'krx:cur', Object.fromEntries(krxCodes().map((c) => [c, P]))), kvSetStmt(DB, 'ready:krx:1d', P),
    kvSetStmt(DB, 'cov:krx:1d', Object.fromEntries(krxCodes().map((c) => [c, { min: dayT('20220103'), max: P, n: 1200 }])))]);
  return DB;
}
const run = async (env, now, f, n = 8) => { for (let i = 0; i < n; i++) await krxDailyTask(env, await kvAll(env.DB), now + i * 600, { fetcher: f }); return kvAll(env.DB); };
const row = (DB, s, t) => DB.raw.prepare("SELECT c, src FROM candles WHERE market='krx' AND sym=? AND t=?").get(s, t);

test('끝난 뒤: ETF는 그날 저녁 네이버, 주식은 다음 영업일 13시 뒤 공식 종가. 이미 있던 봉은 그대로', async () => {
  const DB = await seeded(), f = server(), env = { DB, KRX_AUTH_KEY: 'x', DATA_GO_KR_KEY: 'k' };
  let kv = await run(env, kstAt(D, 16, 45), f);
  assert.equal(kv['ready:krx:1d'], D); // 주식을 기다리지 않음
  assert.equal(row(DB, E, D).c, 101);
  assert.deepEqual({ ...row(DB, E, P) }, { c: 100, src: 'krx' }); // 네이버의 낮춘 값(90)으로 덮지 않음
  assert.equal(row(DB, S, D), undefined);
  assert.equal(f.portal.length + f.naver.filter((s) => s in KRX_STOCKS).length, 0);
  const s = byId['krx_trend_v1'];
  assert.equal(readyFor(s, kv), P);   // 주식을 쓰는 장부만 기다림
  assert.equal(readyFor(byId['etf_voltarget_v1'], kv), D);
  assert.ok(!healthReport(kv, [], kstAt(D, 18)).problems.some((p) => p.includes('krx_stock')));
  f.portalUpTo = D; f.day = D2;
  kv = await run(env, kstAt(D2, 13, 5), f);
  assert.deepEqual({ ...row(DB, S, D) }, { c: 100, src: 'datagokr' });
  assert.equal(readyFor(s, kv), D);
  kv = await run(env, kstAt(D2, 16, 45), f);
  assert.equal(kv['ready:krx:1d'], D2);
  assert.equal(readyFor(s, kv), D);
  assert.equal(f.naver.some((x) => x in KRX_STOCKS), false);
});

test('포털이 이틀 안 되면 그날 것만 네이버로(멈추지 않음), 고장으로 보고', async () => {
  const DB = await seeded(), f = server({ portalOk: false }), env = { DB, KRX_AUTH_KEY: 'x', DATA_GO_KR_KEY: 'k' };
  await run(env, kstAt(D, 16, 45), f);
  await run(env, kstAt(D2, 13, 5), f);
  assert.equal(row(DB, S, D), undefined);
  await run(env, kstAt(D2, 18, 5), f, 14);
  assert.equal(row(DB, S, D), undefined, '하루는 더 기다림');
  const D3 = D2 + 86400;
  const kv = await run(env, kstAt(D3, 18, 5), f, 20);
  assert.deepEqual({ ...row(DB, S, D) }, { c: 101, src: 'naver' });
  assert.ok(Object.keys(KRX_STOCKS).every((c) => kv['krx:cur'][c] === D), '맨 끝 종목도 굶지 않음');
  assert.equal(row(DB, S, D2), undefined);
  const h = DB.raw.prepare("SELECT source, last_ok, last_err FROM data_health WHERE source = 'datagokr'").all().map((r) => ({ ...r, last_err: kstAt(D3, 18, 20) })); // 기록 시각은 실제 시계라 시험 날짜로 맞춤
  assert.equal(h.length, 1);
  assert.ok(healthReport(kv, h, kstAt(D3, 18, 30)).problems.includes('source:datagokr'));
  assert.equal(readyFor(byId['krx_trend_v1'], kv), D);
});

test('포털 키가 없으면 주식도 예전처럼 그날 저녁 네이버', async () => {
  const DB = await seeded(), f = server(), kv = await run({ DB, KRX_AUTH_KEY: 'x' }, kstAt(D, 16, 45), f);
  assert.equal(kv['ready:krx:1d'], D);
  assert.equal(readyFor(byId['krx_trend_v1'], kv), D);
  assert.equal(Object.keys(KRX_STOCKS).every((c) => !krxMeta[c].etf && row(DB, c, D)?.src === 'naver'), true);
});

test('금요일 저녁부터 네이버가 안 되면 월요일에 채울 때까지 기다림(봉 없이 넘어가지 않음)', async () => {
  const DB = await seeded(), env = { DB, KRX_AUTH_KEY: 'x', DATA_GO_KR_KEY: 'k' }, f = server();
  const down = Object.assign(async (url) => (new URL(url).hostname.includes('naver') ? new Response('x', { status: 503 }) : f(url)), {});
  await run(env, kstAt(D, 16, 45), down);
  let kv = await run(env, kstAt(D + 86400, 15, 10), down, 12); // 토요일
  assert.equal(kv['ready:krx:1d'], P);
  f.portalUpTo = D; f.day = D2;
  kv = await run(env, kstAt(D2, 13, 5), down, 12);
  assert.equal(row(DB, E, D).src, 'datagokr');
  assert.equal(kv['ready:krx:1d'], D);
});
