// 2026-12-25 #F-046: KRX 헛경고 · 하루를 건너뛰지 않기 · 맨 위 가상 돈/진짜 돈 · 전략 견줌표 · 다음 날짜.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { makeD1 } from './helpers.mjs';
import { kvAll, kvSetStmt } from '../src/db/store.js';
import { krxDailyTask, krxCodes } from '../src/jobs/collect.js';
import { fetchKrxDay } from '../src/data/krx.js';
import { healthReport, failMatters, krxPriceDue } from '../src/jobs/health.js';
import { labGlance } from '../src/jobs/glance.js';
import { nextRebalance, dayWord, familyRow } from '../src/jobs/family-view.js';
import { maxDrop } from '../src/api.js';
import { dashboardHtml } from '../src/ui/dashboard.js';
import { DAY, dayT, kstAt, ymdCompact, latestFinalCryptoDay, latestFinalHour } from '../src/core/calendar.js';

const D23 = dayT('2026-12-23'), D24 = dayT('2026-12-24');
const kv = (now, ready = D23) => ({ 'tick:last': { t: now - 300 }, 'ready:krx:1d': ready, 'ready:crypto:1d': latestFinalCryptoDay(now), 'ready:crypto:1h': latestFinalHour(now), 'lc:at': now - 3600, 'lc:fullAt': now - 3600, 'lc:fullTry': now - 3600, 'ai:okAt': now - 3600, 'ai:at': now - 3600, 'decision:weeklyAt': now - DAY, 'research:lastImport': { at: now - DAY }, 'decision:current': { verdict: 'not_ready' } });
const row = (err, ok, msg = 'KRX_HTTP_307') => ['krx:etf', 'krx:stock'].map((source) => ({ source, last_ok: ok, last_err: err, err: msg }));

test('사용자가 본 일: 12-24 21:40의 307은 자료가 나올 때 전이라 화면에 안 오른다', () => {
  const err = kstAt(D24, 21, 40), rows = row(err, kstAt(D24, 8, 40));
  for (const now of [kstAt(D24, 22), kstAt(D24 + DAY, 1, 40), kstAt(D24 + DAY, 9)]) {
    const r = healthReport(kv(now), rows, now);
    assert.deepEqual(r.problems, []);
    assert.equal(labGlance({ kv: kv(now), healthRows: rows, now }).level, 'ok');
  }
});
test('진짜 늦음은 숨지 않는다: 아침에 난 실패, 인증 오류, 빈 답만 온 채 다음 날 16시', () => {
  const now = kstAt(D24 + DAY, 9);
  assert.deepEqual(healthReport(kv(now), row(kstAt(D24 + DAY, 8, 40), kstAt(D24, 8, 40)), now).problems, ['source:krx:etf', 'source:krx:stock']);
  assert.ok(failMatters({ source: 'krx:stock', err: 'KRX_AUTH', last_err: kstAt(D24, 21) }, D23, kstAt(D24, 22)));
  assert.ok(failMatters({ source: 'naver', last_err: 1 }, D23, kstAt(D24, 22)));
  assert.equal(krxPriceDue(D23, kstAt(D24 + DAY, 15, 59)), false);
  const late = kstAt(D24 + DAY, 16);
  assert.deepEqual(healthReport(kv(late), [], late).problems, ['krx1d:due']);
  const g = labGlance({ kv: kv(late), healthRows: [], now: late });
  assert.equal(g.level, 'watch'); assert.match(g.stateLines[0], /국내 시세가 아직 안 왔어요/);
});

const env0 = async (last) => {
  const DB = makeD1();
  await DB.batch([kvSetStmt(DB, 'krx:cur', Object.fromEntries(krxCodes().map((c) => [c, last]))), kvSetStmt(DB, 'ready:krx:1d', last), kvSetStmt(DB, 'cov:krx:1d', Object.fromEntries(krxCodes().map((c) => [c, { min: dayT('2022-01-03'), max: last, n: 1200 }])))]);
  return { DB, KRX_AUTH_KEY: 'x', DATA_GO_KR_KEY: 'k', KRX_OPENAPI_END: '2027-03-31' };
};
const official = (d) => Response.json({ OutBlock_1: krxCodes().map((c) => ({ BAS_DD: ymdCompact(d), ISU_CD: c, TDD_OPNPRC: '100', TDD_HGPRC: '200', TDD_LWPRC: '50', TDD_CLSPRC: '100', ACC_TRDVOL: '1' })) });
const net = (krx, naver) => async (url) => {
  const u = new URL(url);
  if (u.hostname === 'fchart.stock.naver.com') return naver();
  if (u.hostname === 'apis.data.go.kr') return Response.json({ response: { header: { resultCode: '00' }, body: { items: { item: [{ basDt: ymdCompact(D23), srtnCd: u.searchParams.get('likeSrtnCd'), mkp: '1', hipr: '1', lopr: '1', clpr: '1', trqu: '1' }] } } } });
  return krx(u.pathname.includes('etp') ? 'etf' : 'stock', dayT(u.searchParams.get('basDd').replace(/(....)(..)(..)/, '$1-$2-$3')));
};
const health = (env, s) => env.DB.raw.prepare('SELECT * FROM data_health WHERE source = ?').get(s);
const run = async (env, now, f, n = 1) => { for (let i = 0; i < n; i++) await krxDailyTask(env, await kvAll(env.DB), now + i * 600, { fetcher: f }); return kvAll(env.DB); };

test('밤의 307 뒤 빈 답(정상)이 오면 실패 표시가 지워지고, 307은 보낸 곳을 남긴다(쿼리는 뺌)', async () => {
  const env = await env0(D23);
  await run(env, kstAt(D24, 21, 40), net(() => new Response(null, { status: 307, headers: { location: 'https://openapi.krx.co.kr/notice/stop?AUTH_KEY=secret' } })));
  let h = health(env, 'krx:etf');
  assert.equal(h.err, 'KRX_HTTP_307 to openapi.krx.co.kr/notice/stop');
  const real = Date.now; Date.now = () => (h.last_err + 60) * 1000;
  try { await run(env, kstAt(D24 + DAY, 1, 40), net(() => Response.json({ OutBlock_1: [] }))); } finally { Date.now = real; }
  h = health(env, 'krx:etf');
  assert.ok(h.last_ok > h.last_err);
  await assert.rejects(fetchKrxDay(async () => new Response(null, { status: 307 }), 'k', 'etf', D24, []), /^Error: KRX_HTTP_307$/);
});
test('레드팀 ①: 공식도 네이버도 안 되면 봉 없이 "모았음"으로 넘기지 않는다(첫 매수일을 건너뛰지 않음)', async () => {
  const env = await env0(D23), bad = net(() => new Response('', { status: 500 }), () => new Response('x', { status: 500 }));
  const k = await run(env, kstAt(D24 + DAY, 15, 10), bad, 30);
  assert.equal(k['ready:krx:1d'], D23);
  const ok = await run(env, kstAt(D24 + DAY, 21), net((_, d) => official(d), () => new Response('x', { status: 500 })), 2);
  assert.equal(ok['ready:krx:1d'], D24);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM candles WHERE sym='379800' AND t=?").get(D24).n, 1);
});
test('레드팀 ②: 주식만 이틀째 실패하면 주식 길만 끄고 한 번 알린다. 하루 실패는 그대로', async () => {
  const env = await env0(dayT('2026-12-21')), f = net((k, d) => (k === 'stock' ? new Response('', { status: 500 }) : official(d)), () => new Response('x', { status: 500 }));
  let k = await run(env, kstAt(dayT('2026-12-23'), 8, 40), f);
  assert.equal(k['krx:sfails'].n, 1); assert.ok(!(k['krx:stock:off'] > 0));
  await env.DB.batch([kvSetStmt(env.DB, 'krx:cur', Object.fromEntries(krxCodes().map((c) => [c, D23])))]);
  k = await run(env, kstAt(D24 + DAY, 8, 40), f);
  assert.equal(k['krx:sfails'].n, 2); assert.ok(k['krx:stock:off'] > kstAt(D24 + DAY, 8, 40)); assert.ok(!k['krx:off']);
  const ev = env.DB.raw.prepare("SELECT message FROM events WHERE kind='self_check'").all();
  assert.equal(ev.length, 1); assert.match(ev[0].message, /개별 주식 시세 받는 곳을 바꿨어요/);
});

test('다음에 사고파는 날: 다음 달 첫 거래일에 정하고 그다음 거래일 아침. 모르는 전략은 지어내지 않음', () => {
  const r = nextRebalance('etf_voltarget_v1', D23);
  assert.deepEqual([dayWord(r.decide), dayWord(r.trade)], ['1월 4일(월)', '1월 5일(화)']);
  assert.equal(nextRebalance('모름', D23), null);
});
test('최대 손실: 하루 기록 전체와 지금 상태의 고점으로 잰다', () => {
  assert.equal(maxDrop([{ equity: 110 }, { equity: 99 }, { equity: 120 }], { initialCash: 100, peak: 120, equity: 114 }), 0.1);
  assert.equal(maxDrop([], { initialCash: 100, equity: 100 }), 0);
});

const page = () => {
  const js = [...dashboardHtml().matchAll(/<script(?![^>]*data-theme)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const el = () => ({ addEventListener() {}, classList: { toggle() {}, add() {}, remove() {} }, dataset: {}, style: {}, setAttribute() {}, querySelectorAll: () => [], getAttribute: () => null, innerHTML: '', textContent: '' });
  const ctx = vm.createContext({ console, URL, Date, Math, JSON, Intl, setTimeout() {}, clearTimeout() {}, setInterval() {}, fetch: async () => { throw new Error('x'); }, AbortController, location: { hash: '', href: 'http://x/' }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem() {} }, window: { addEventListener() {} }, navigator: {}, matchMedia: () => ({ matches: false, addEventListener() {} }), document: { getElementById: el, querySelector: el, querySelectorAll: () => [], addEventListener() {}, createElement: el, documentElement: el(), body: el() } });
  vm.runInContext(js, ctx);
  return ctx;
};
const S = (id, ret, mdd, fills, x = {}) => ({ id, name: id, market: 'krx', positions: [], paper: { ret, benchRet: 0, mdd, fills, initial: 1e7, equity: 1e7 * (1 + ret), startT: D23, lastT: D24 }, ...x });
test('맨 위 숫자 = 장부 값 그대로(원 단위), 사람마다, 더한 숫자 없음, 진짜 돈 수익률은 지어내지 않음', () => {
  const c = page(), fam = (id, profile, initialCash, equity) => familyRow({ id, profile, follows: null, initialCash }, { initialCash, equity, lastT: D24, pos: {}, pending: [], fills: 1, lastPx: {} }, { segs: [{ from: 1, id: 'etf_voltarget_v1', name: 'x', why: 'w', at: 1 }] }, kstAt(D24 + DAY, 9));
  c.d = { familyNow: [fam('family_self_v2', '본인', 1e5, 99873), fam('family_mother_v2', '어머니', 1e6, 1001234)], strategies: [S('family_self_v2', 0, 0, 1), S('family_mother_v2', 0, 0, 1)], decision: { nearest: { passed: 2, total: 6 } } };
  const h = vm.runInContext('DATA=d;moneyTop()', c);
  for (const w of ['99,873원', '−0.13%', '1,001,234원', '+0.12%', '>0원<', '아직 없음', '조건 6개 중 2개', '12월 24일 장 마감 값']) assert.ok(h.includes(w), w);
  assert.ok(!h.includes('1,101,107') && !h.includes('합계'));
  assert.equal(vm.runInContext('DATA={};moneyTop()+tradeCard()+labTable.name', c), 'labTable', '옛 저장본에 새 칸이 없어도 안 깨짐');
});
test('견줌표: 수익률·최대 손실·거래 수로 정렬, 한 번도 안 산 계좌는 늘 뒤, 가족 계좌는 섞지 않음', () => {
  const c = page(); c.d = { strategies: [S('a', 0.4, 0.05, 1), S('b', 0.1, 0.01, 9), S('쉼', 0, 0, 0), S('가족', 0.9, 0, 5, { memberKey: 'self' })] };
  const ids = (k) => vm.runInContext(`DATA=d;LSORT='${k}';labRows().map(s=>s.id).join()`, c);
  assert.deepEqual([ids('ret'), ids('mdd'), ids('fills')], ['a,b,쉼', 'b,a,쉼', 'b,a,쉼']);
});
test('레드팀 재검토: 포털이 며칠 만에 살아나 옛 날짜만 주면 거기까지만 나아간다(다음 거래일을 건너뛰지 않음)', async () => {
  const env = await env0(dayT('2026-12-22')), D28 = dayT('2026-12-28'); // 포털에는 12-23까지만
  const k = await run(env, kstAt(D28 + DAY, 7), net(() => new Response('', { status: 500 }), () => new Response('x', { status: 500 })), 12);
  assert.ok(k['krx:cur']['379800'] >= D23 && k['krx:cur']['379800'] < D28, '온 날과 마감이 지난 날까지만');
  assert.equal(k['ready:krx:1d'], dayT('2026-12-22'));
});
