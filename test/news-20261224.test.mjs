// 2026-12-24 #F-033·#F-034·#F-036: 뉴스 간격·중복, AI에 줄 60줄 고르기, 휴장일.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRssTitles, newsEvery, FEEDS } from '../src/data/feeds.js';
import { feedsTask } from '../src/jobs/feeds.js';
import { pickNews } from '../src/jobs/ai.js';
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

test('휴장일: 2027년 노동절·제헌절 대체공휴일은 쉬는 날', () => {
  assert.equal(nextKrxBusinessDay(dayT('20270430')), dayT('20270504'));
  assert.equal(nextKrxBusinessDay(dayT('20270716')), dayT('20270720'));
  assert.equal(isKrxBusinessDay(dayT('20260717')), false);
});
