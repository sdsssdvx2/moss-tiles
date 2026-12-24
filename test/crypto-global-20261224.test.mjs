// 2026-12-24 #F-038: 코인 전체 지표 — 멈춘 원본을 오늘 값으로 적지 않고, 막힌 출처는 다음 출처로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FEEDS } from '../src/data/feeds.js';
import { makeD1 } from './helpers.mjs';
import { worldLines } from '../src/jobs/ai.js';
import { feedsTask } from '../src/jobs/feeds.js';
import { kvAll } from '../src/db/store.js';

const DAY = 86400, NOW = Date.UTC(2026, 11, 24, 2) / 1000, TODAY = Date.UTC(2026, 11, 24) / 1000;
const feed = FEEDS.find((f) => f.id === 'crypto_global');
const days = (last, n = 40) => Array.from({ length: n }, (_, i) => ({ t: last - (n - 1 - i) * DAY, y: i < n - 7 ? 500_000 : 600_000 }));
const chain = (last) => Response.json({ values: days(last).map((d) => ({ x: d.t, y: d.y })) });
const metrics = (last) => Response.json({ data: days(last).map((d) => ({ asset: 'btc', time: new Date(d.t * 1000).toISOString(), AdrActCnt: String(d.y) })) });
const no = (s) => new Response('x', { status: s });
const web = (m) => async (url) => { for (const [k, f] of Object.entries(m)) if (new URL(url).hostname.includes(k)) return f(); return no(404); };
const paprika = () => Response.json({ market_cap_usd: 1.82e12, bitcoin_dominance_percentage: 52.04, market_cap_change_24h: -0.58 });

test('코인게코가 막히면 코인파프리카, 활성 주소는 Coin Metrics를 실제 날짜로', async () => {
  const [g, a] = await feed.fetch(web({ coingecko: () => no(403), coinpaprika: paprika, coinmetrics: () => metrics(TODAY - DAY) }), {}, NOW);
  assert.match(g.payload.title, /1\.82조 달러 \(24시간 -0\.6%\), 비트코인 점유율 52\.0%/);
  assert.equal(a.t, TODAY - DAY);
  assert.equal(a.payload.value, 600_000);
  assert.match(a.payload.title, /600천 개.*\+20%/);
});

test('원본이 멈췄으면(나흘 넘게 묵음) 안 적음. 다른 출처가 살아 있으면 그것으로', async () => {
  const old = () => chain(TODAY - 16 * DAY);
  const only = await feed.fetch(web({ coinpaprika: paprika, coinmetrics: () => no(500), blockchain: old }), {}, NOW);
  assert.deepEqual(only.map((x) => x.payload.id), ['cg_global']);
  const swap = await feed.fetch(web({ coinpaprika: paprika, coinmetrics: () => metrics(TODAY - 9 * DAY), blockchain: () => chain(TODAY - 2 * DAY) }), {}, NOW);
  assert.equal(swap[1].t, TODAY - 2 * DAY);
  await assert.rejects(() => feed.fetch(web({ blockchain: old }), {}, NOW), /CRYPTO_GLOBAL_FAILED .*blockchain:STALE/);
});

test('이상한 값(0원, 점유율 0)은 안 적고 다음 출처로', async () => {
  const bad = () => Response.json({ data: { total_market_cap: { usd: 0 }, market_cap_percentage: { btc: 0 } } });
  const [g] = await feed.fetch(web({ coingecko: bad, coinpaprika: paprika, coinmetrics: () => metrics(TODAY - DAY) }), {}, NOW);
  assert.equal(g.payload.value, 1.82e12);
});

test('AI에 가는 줄: 사흘 지난 지표는 빠짐', async () => {
  const DB = makeD1(), put = (t, en) => DB.raw.prepare("INSERT INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES ('crypto_global',?,'KRW-BTC','onchain',?,?)").run(t, JSON.stringify({ id: 'btc_active_addr', en }), NOW);
  put(TODAY - 5 * DAY, 'old');
  assert.deepEqual(await worldLines({ DB }, NOW), []);
  put(TODAY - DAY, 'new');
  assert.deepEqual(await worldLines({ DB }, NOW), ['- new']);
});

test('같은 날짜면 나중에 받은 줄이 이김(이미 쌓인 멈춘 값에 가리지 않게)', async () => {
  const DB = makeD1(), put = (en, at) => DB.raw.prepare("INSERT INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES ('crypto_global',?,'KRW-BTC','onchain',?,?)").run(TODAY - DAY, JSON.stringify({ id: 'btc_active_addr', en }), at);
  put('a frozen', NOW - DAY); put('b fresh', NOW); put('c frozen', NOW - 2 * DAY);
  assert.deepEqual(await worldLines({ DB }, NOW), ['- b fresh']);
});

test('둘 다 막히면 코인로어, 안 된 출처의 까닭은 남기고 다시 되면 지움', async () => {
  const DB = makeD1(), env = { DB }, lore = () => Response.json([{ total_mcap: 1.72e12, btc_d: '54.82', mcap_change: '-0.56' }]);
  const only = Object.fromEntries(FEEDS.filter((f) => f.id !== 'crypto_global').map((f) => [`feed:at:${f.id}`, NOW + 10 * DAY]));
  const run = async (at, m) => { assert.equal(await feedsTask(env, { ...await kvAll(DB), ...only }, at, { fetcher: web(m) }), true); return kvAll(DB); };
  let kv = await run(NOW, { coingecko: () => no(429), coinpaprika: () => no(502), coinlore: lore, coinmetrics: () => metrics(TODAY - DAY) });
  assert.deepEqual(kv['feed:part:crypto_global'], { t: NOW, err: 'coingecko:429,coinpaprika:502' });
  assert.match(JSON.parse(DB.raw.prepare("SELECT payload FROM feed_items WHERE sym = '*crypto'").get().payload).title, /1\.72조 달러 \(24시간 -0\.6%\), 비트코인 점유율 54\.8%/);
  const gecko = () => Response.json({ data: { total_market_cap: { usd: 1.8e12 }, market_cap_percentage: { btc: 53 }, market_cap_change_percentage_24h_usd: 1 } });
  kv = await run(NOW + DAY, { coingecko: gecko, coinmetrics: () => metrics(TODAY) });
  assert.equal(kv['feed:part:crypto_global'].err, null);
});

test('뉴스·세계 지표도 일부 출처만 안 되면 받은 것은 쓰고 까닭을 남김', async () => {
  const get = (id, m) => FEEDS.find((f) => f.id === id).fetch(web(m), {}, NOW);
  const rss = () => new Response('<rss><channel><item><title>제목</title></item></channel></rss>');
  const news = await get('news_kr', { yna: rss, hankyung: rss, blockmedia: rss, tokenpost: rss, 'news.google': () => no(503) });
  assert.equal(news.length, 4);
  assert.equal(news.partial, 'google:503,google:503,google:503');
  const macro = await get('macro', { yahoo: () => no(429), frankfurter: () => Response.json({ date: '2026-12-23', rates: { KRW: 1336 } }) });
  assert.deepEqual(macro.map((x) => x.payload.id), ['usdkrw']);
  assert.match(macro.partial, /us10y:429/);
  const all = await get('news_kr', { yna: rss, hankyung: rss, blockmedia: rss, tokenpost: rss, 'news.google': rss });
  assert.equal(all.partial, undefined);
});
