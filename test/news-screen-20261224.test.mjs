// 2026-12-24 #F-033·#F-034·#F-036: 뉴스 간격·중복, AI에 줄 60줄 고르기, 첫 화면의 새 줄들.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { parseRssTitles, newsEvery, FEEDS } from '../src/data/feeds.js';
import { feedsTask } from '../src/jobs/feeds.js';
import { pickNews } from '../src/jobs/ai.js';
import { realProgress } from '../src/jobs/real-progress.js';
import { familyRow } from '../src/jobs/family-view.js';
import { dashboardHtml } from '../src/ui/dashboard.js';
import { dayT, isKrxBusinessDay, nextKrxBusinessDay } from '../src/core/calendar.js';
import { makeD1 } from './helpers.mjs';

const HOUR = 3600, kst = (s) => Date.parse(`${s}+09:00`) / 1000;
const NOW = kst('2026-12-24T10:00:00');
const item = (title, date, mid = '<link>https://x.test/1</link><category>c</category>') => `<item><title><![CDATA[${title}]]></title>${mid}${date ? `<pubDate>${date}</pubDate>` : ''}</item>`;

test('기사 시각: 제목 뒤에 다른 칸이 있어도 읽고, 시각 없는 글이 다음 글 시각을 가져오지 않음', () => {
  const r = parseRssTitles(`<rss>${item('가', 'Thu, 24 Dec 2026 09:00:00 +0900')}${item('나', '')}${item('다', 'Thu, 24 Dec 2026 08:00:00 +0900')}</rss>`);
  assert.deepEqual(r, [{ title: '가', t: NOW - HOUR }, { title: '나', t: null }, { title: '다', t: NOW - 2 * HOUR }]);
  assert.equal(parseRssTitles(item('가', '') + item('나', ''), 1).length, 1);
});

test('간격: 장 서는 날 8~16시 1시간, 그 밖·쉬는 날 3시간', () => {
  assert.equal(newsEvery(kst('2026-12-24T08:00:00')), HOUR);
  assert.equal(newsEvery(kst('2026-12-24T15:59:00')), HOUR);
  assert.equal(newsEvery(kst('2026-12-24T07:59:00')), 3 * HOUR);
  assert.equal(newsEvery(kst('2026-12-24T16:00:00')), 3 * HOUR);
  assert.equal(newsEvery(kst('2026-12-25T10:00:00')), 3 * HOUR); // 성탄절
  assert.equal(newsEvery(kst('2026-12-26T10:00:00')), 3 * HOUR); // 토
});

test('같은 기사를 다시 받아도 한 줄, 앞날 시각은 지금으로', async () => {
  const DB = makeD1(), kv = {}, xml = item('반복 기사', 'Thu, 24 Dec 2026 09:00:00 +0900') + item('앞날 기사', 'Fri, 25 Dec 2026 09:00:00 +0900');
  for (const f of FEEDS) if (f.id !== 'news_kr') kv[`feed:at:${f.id}`] = NOW + 9 * HOUR;
  const run = (now) => feedsTask({ DB }, kv, now, { fetcher: async () => new Response(xml) });
  assert.equal(await run(NOW), true);
  const n = () => DB.raw.prepare("SELECT COUNT(*) n FROM feed_items WHERE payload LIKE '%반복 기사%'").get().n;
  const first = n();
  assert.equal(await run(NOW + 30 * 60), false); // 아직 1시간이 안 됨
  assert.equal(await run(NOW + HOUR), true);
  assert.equal(n(), first);
  assert.ok(DB.raw.prepare('SELECT MAX(t) t FROM feed_items').get().t <= NOW + HOUR);
});

test('AI에 줄 60줄: 중복 없이, 새것 절반과 하루치 고르게, 공지·지표는 10줄까지, 적으면 그대로', () => {
  const h = (i) => ({ source: 'n', sym: '*krx', type: 'headline', payload: `{"title":"t${i}"}` });
  const rows = [...Array(200)].map((_, i) => h(i));
  const got = pickNews([{ ...rows[0] }, ...rows]);
  assert.equal(got.length, 60);
  assert.equal(new Set(got.map((r) => r.payload)).size, 60);
  assert.deepEqual(got.slice(0, 30), rows.slice(0, 30));
  const idx = got.map((r) => rows.findIndex((x) => x.payload === r.payload));
  assert.deepEqual([...idx].sort((a, b) => a - b), idx); // 순서(새것부터)는 그대로
  assert.ok(idx.at(-1) > 180, '하루의 오래된 쪽도 들어감');
  const few = rows.slice(0, 12);
  assert.deepEqual(pickNews(few), few);
  const notice = [...Array(50)].map((_, i) => ({ source: 'm', sym: '*', type: 'notice', payload: `n${i}` }));
  const mix = pickNews([...notice, ...rows]);
  assert.equal(mix.length, 60);
  assert.equal(mix.filter((r) => r.type === 'notice').length, 10);
});

const D = { verdict: 'not_ready', nearest: { id: 'a' }, candidates: [{ id: 'a', name: 'A. 변동성 조절(월간)', checks: [
  { ok: true, text: '과거 자료 검증 통과(보존 구간)' }, { ok: false, text: '운영 점검 통과(모의 장부가 백테스트와 똑같이 움직임)' }, { ok: false, text: '처음 보는 자료에서 실제 조정 2/12회' },
  { ok: false, text: '모의 수익 0.1% ≥ 같은 투자비율 기준 1.0%' }, { ok: false, text: '연구실 전체 시도 수 보정 실력 확률 36% (≥ 50%)' }, { ok: false, text: '모르는 새 조건' }] }] };
test('실제 돈까지 어디쯤: 넘은 수와 남은 것, 모르는 조건은 원래 글, 근거 없으면 줄도 없음', () => {
  assert.equal(realProgress(D), "조건 6개 중 1개 넘었어요(가장 앞선 연구실 시험 계좌 '변동성 조절'). 남은 것: 운영 점검 · 사고판 날 2번 → 12번 · 수익 0.1% → 1.0% 넘기 · 운이 아닐 확률 36% → 50% · 모르는 새 조건");
  assert.equal(realProgress(null), null);
  assert.equal(realProgress({ ...D, nearest: null }), null);
  assert.equal(realProgress({ ...D, verdict: 'ready' }), null);
});

const book = { id: 'family_self_v2', profile: '본인', follows: null, initialCash: 100000 };
const follow = { segs: [{ from: 1, id: 'etf_voltarget_v1', name: 'ETF 변동성 목표 조절', why: 'w', at: 1 }] };
const st = (o) => ({ initialCash: 100000, equity: 100000, lastT: 10, pos: {}, pending: [], fills: 0, lastPx: { 278530: 29340, 379800: 26000 }, lastTargets: { targets: { 278530: 0.07, 379800: 0.3 } }, ...o });
test('본인 계좌: 1주가 몫보다 비싸 빠진 종목이 있으면 사실상 1종목이라고 말함', () => {
  const r = familyRow(book, st({ pending: [{ sym: '379800', side: 'BUY', qty: 1 }] }), follow);
  assert.match(r.note, /^금액이 작아 사실상 1종목이에요: KODEX 200TR 1주 29,340원인데 이 계좌 몫은 7,000원$/);
  const both = familyRow(book, st({ equity: 1e6, pending: [{ sym: '379800', side: 'BUY', qty: 1 }, { sym: '278530', side: 'BUY', qty: 2 }] }), follow);
  assert.equal(both.note, '');
  assert.match(familyRow(book, st({ dist: { net: 1234 } }), follow).note, /받은 분배금 1,234원/);
});

test('화면: 금액은 이름 바로 옆, 같은 까닭은 한 번만, 뉴스 줄, 고장이면 할 일이 앞', () => {
  const js = [...dashboardHtml().matchAll(/<script(?![^>]*data-theme)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const el = () => ({ addEventListener() {}, classList: { toggle() {}, add() {}, remove() {} }, dataset: {}, style: {}, setAttribute() {}, querySelectorAll: () => [], getAttribute: () => null, innerHTML: '', textContent: '' });
  const ctx = vm.createContext({ console, URL, Date, Math, JSON, Intl, setTimeout() {}, clearTimeout() {}, setInterval() {}, fetch: async () => { throw new Error('x'); }, AbortController, location: { hash: '', href: 'http://x/' }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }), navigator: {}, window: { addEventListener() {}, scrollTo() {} }, document: { querySelector: el, querySelectorAll: () => [], addEventListener() {}, getElementById: el, documentElement: { ...el(), getAttribute: () => null }, body: el(), visibilityState: 'visible' } });
  vm.runInContext(js, ctx);
  const a = familyRow(book, st({ pending: [{ sym: '379800', side: 'BUY', qty: 1 }] }), follow);
  const b = familyRow({ ...book, id: 'family_mother_v2', profile: '어머니' }, st({ pos: { 379800: { qty: 1 } }, fills: 1, equity: 100000 }), follow);
  ctx.d = { familyNow: [a, b], news: { at: NOW, failing: false, everyH: 1 } };
  const h = vm.runInContext('DATA=d;famGlance()', ctx);
  assert.match(h, /<b>본인<\/b><span class="num big">100,000원<\/span>/);
  assert.match(h, /다음 거래일 아침에<br>KODEX 미국S&amp;P500 1주 사요/);
  assert.match(h, /남은 현금 <span class="num">74,000원/);
  assert.equal(h.split("과거 검증을 통과한").length - 1, 1);
  assert.match(h, /사실상 1종목/);
  assert.match(vm.runInContext('newsLine()[0]', ctx), /^뉴스 제목은 12월 24일 10:00에 받았어요\(지금은 1시간마다\)$/);
});

test('휴장일: 2027년 노동절·제헌절 대체공휴일은 쉬는 날', () => {
  assert.equal(nextKrxBusinessDay(dayT('20270430')), dayT('20270504'));
  assert.equal(nextKrxBusinessDay(dayT('20270716')), dayT('20270720'));
  assert.equal(isKrxBusinessDay(dayT('20260717')), false);
});
