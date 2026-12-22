// 2026-12-22: 화면 캐시와 청소가 D1을 덜 읽게 바꾼 질의 — 예전 질의와 결과(줄·순서)가 완전히 같아야 한다.
// 예전 질의문을 여기 그대로 두고 같은 자료에 나란히 돌린다. 표 전체를 훑지 않는지도 실행 계획으로 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1, rng } from './helpers.mjs';
import { paperCurves, feedCounts, enoughFills, FEED_COUNTS_SQL, RECENT_FILLS_SQL, RECENT_FILL_DAYS, REBALANCES_SQL } from '../src/api.js';
import { PRUNE_HOURLY_SQL } from '../src/jobs/collect.js';

const DAY = 86400, HOUR = 3600, NOW = Date.UTC(2026, 11, 22, 3, 0) / 1000;
const OLD = {
  feeds: 'SELECT source, COUNT(*) AS n, MAX(t) AS last FROM feed_items WHERE t >= ? GROUP BY source',
  fills: "SELECT run_id, t, sym, side, qty, price, fee, tax, pnl, reason FROM fills WHERE run_id LIKE '%:paper' ORDER BY t DESC, seq DESC LIMIT 60",
  rebal: "SELECT run_id, COUNT(DISTINCT t) AS n FROM fills WHERE run_id LIKE '%:paper' GROUP BY run_id",
  curves: "SELECT run_id, t, equity, bench, invested FROM equity WHERE run_id LIKE '%:paper' AND (t % 86400) = 0 ORDER BY run_id, t",
  mkt: "SELECT k, v FROM kv WHERE k IN ('variants', 'criteria:log') OR k LIKE 'mkt:%'",
  prune: "DELETE FROM candles WHERE market = 'crypto' AND tf = '1h' AND t < ?",
};
const all = async (DB, sql, ...a) => (await DB.prepare(sql).bind(...a).all()).results;
const plan = (DB, sql) => DB.raw.prepare(`EXPLAIN QUERY PLAN ${sql}`).all().map((r) => r.detail).join(' | ');
const addRun = (DB, id, mode) => DB.raw.prepare("INSERT INTO runs (id, strategy_id, mode, state, updated_at) VALUES (?, ?, ?, '{}', 0)").run(id, id.split(':')[0], mode);

test('feed counts: same rows in the same order as GROUP BY (old-only sources, one item, empty table)', async () => {
  const from = NOW - 3 * DAY;
  const empty = makeD1();
  assert.deepEqual(feedCounts(await all(empty, FEED_COUNTS_SQL, from)), []);
  for (let seed = 1; seed <= 20; seed++) {
    const DB = makeD1(), r = rng(seed);
    const ins = DB.raw.prepare("INSERT OR IGNORE INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES (?, ?, '*', 'x', ?, 0)");
    for (const src of ['news_kr', 'dart', 'macro', 'upbit_notice', 'fear_greed', 'Zeta', '한글']) {
      const age = r() < 0.3 ? [4, 30] : [0, 30]; // 일부 출처는 3일 안에 아무것도 없음
      for (let i = 0; i < 1 + Math.floor(r() * 60); i++) ins.run(src, Math.floor(NOW - (age[0] + r() * (age[1] - age[0])) * DAY), String(i));
    }
    ins.run('edge', from, 'a'); ins.run('edge2', from - 1, 'a');
    assert.deepEqual(feedCounts(await all(DB, FEED_COUNTS_SQL, from)), await all(DB, OLD.feeds, from), `seed ${seed}`);
  }
  assert.match(plan(empty, OLD.feeds), /SCAN feed_items/);
  assert.doesNotMatch(plan(empty, FEED_COUNTS_SQL), /SCAN (feed_items|f)\b/);
});

test('recent fills and rebalances: same 60 rows in the same order (ties, backtest books, quiet weeks, empty)', async () => {
  let widened = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const DB = makeD1(), r = rng(seed);
    const ins = DB.raw.prepare("INSERT OR REPLACE INTO fills (run_id, t, seq, sym, side, qty, price, gross, fee, tax, pnl, reason, cash) VALUES (?, ?, ?, ?, 'BUY', 1, ?, 1, 0, 0, 0, 'r', 1)");
    const books = Array.from({ length: 12 }, (_, i) => `s${(i * 7) % 12}_v1`);
    for (const b of books) { addRun(DB, `${b}:paper`, 'paper'); addRun(DB, `${b}:bt`, 'bt'); }
    const n = [0, 5, 59, 60, 61, 400][seed % 6], quiet = Math.floor(seed / 6) % 2 ? 20 : 0; // quiet: 최근 20일 체결이 없음
    const today = Math.floor(NOW / DAY) * DAY;
    for (let i = 0; i < n; i++) ins.run(`${books[Math.floor(r() * 12)]}:paper`, today - (quiet + Math.floor(r() * 12)) * DAY, Math.floor(r() * 3), `S${i}`, i); // 같은 날·같은 seq가 많음
    for (let i = 0; i < 200; i++) ins.run(`${books[i % 12]}:bt`, today - Math.floor(r() * 900) * DAY, i % 3, 'BT', i);
    const first = await all(DB, RECENT_FILLS_SQL, NOW - RECENT_FILL_DAYS * DAY);
    if (first.length < 60) widened++;
    assert.deepEqual(await enoughFills(DB, first), await all(DB, OLD.fills), `seed ${seed}`);
    assert.deepEqual(await all(DB, REBALANCES_SQL), await all(DB, OLD.rebal), `seed ${seed}`);
  }
  assert.ok(widened > 5 && widened < 40, String(widened)); // 두 길(14일로 충분 / 다시 읽기)이 모두 시험됨
  const DB = makeD1();
  for (const sql of [RECENT_FILLS_SQL, REBALANCES_SQL]) assert.doesNotMatch(plan(DB, sql), /SCAN fills/);
});

test('equity curves: hourly books read by date give the same points as reading every hour (gaps, odd start, one point, no rows)', async () => {
  for (let seed = 1; seed <= 20; seed++) {
    const DB = makeD1(), r = rng(seed);
    const ins = DB.raw.prepare('INSERT INTO equity (run_id, t, equity, cash, invested, bench) VALUES (?, ?, ?, 1, ?, ?)');
    const start = NOW - 40 * DAY + Math.floor(r() * 30) * HOUR;
    for (const id of ['h1', 'h2', 'h3']) for (let k = 0; k < 24 * 30; k++) if (r() > 0.2) ins.run(`${id}:paper`, Math.floor(start / HOUR) * HOUR + k * HOUR, k, r(), r());
    ins.run('one:paper', Math.floor(NOW / DAY) * DAY, 1, 1, 1); ins.run('odd:paper', Math.floor(NOW / DAY) * DAY + HOUR, 1, 1, 1);
    for (let k = 0; k < 30; k++) { ins.run('d1:paper', Math.floor(NOW / DAY) * DAY - k * DAY, k, 1, 1); ins.run('h1:bt', Math.floor(NOW / DAY) * DAY - k * DAY, k, 1, 1); }
    const want = {};
    for (const p of await all(DB, OLD.curves)) (want[p.run_id] ||= []).push(p);
    const ids = ['h1', 'h2', 'h3', 'one', 'odd', 'd1', 'none'].map((x) => `${x}:paper`);
    const got = await paperCurves(DB, ids, ids.filter((x) => !x.startsWith('d1')));
    assert.deepEqual(got, want, `seed ${seed}`);
    assert.deepEqual(await paperCurves(DB, ids), want); // 1시간 장부를 알려 주지 않아도 같은 답
  }
});

test('market keys: the key range picks the same kv rows as LIKE', async () => {
  const DB = makeD1();
  for (const k of ['variants', 'criteria:log', 'mkt:guard', 'mkt:at:notices', 'mkt:', 'mkt', 'mkt;x', 'mks:z', 'mktx', 'other']) DB.raw.prepare('INSERT INTO kv (k, v, updated_at) VALUES (?, ?, 0)').run(k, '1');
  const now = OLD.mkt.replace("k LIKE 'mkt:%'", "(k >= 'mkt:' AND k < 'mkt;')");
  const sort = (rows) => rows.map((r) => r.k).sort();
  assert.deepEqual(sort(await all(DB, now)), sort(await all(DB, OLD.mkt)));
  assert.doesNotMatch(plan(DB, now), /SCAN kv/);
});

test('hourly candle clean-up deletes exactly the same rows, without scanning every hourly bar', async () => {
  const mk = () => {
    const DB = makeD1(), r = rng(5);
    const ins = DB.raw.prepare("INSERT INTO candles (market, tf, sym, t, o, h, l, c, v, src) VALUES (?, ?, ?, ?, 1, 1, 1, 1, 1, 'x')");
    for (const [m, tf] of [['crypto', '1h'], ['crypto', '1d'], ['krx', '1d']]) for (const s of ['KRW-BTC', 'KRW-ETH', 'KRW-XRP', '005930']) for (let i = 0; i < 80; i++) if (r() > 0.1) ins.run(m, tf, s, 1000 + i);
    return DB;
  };
  for (const cut of [0, 1000, 1037, 5000]) {
    const a = mk(), b = mk();
    await a.prepare(OLD.prune).bind(cut).run(); await b.prepare(PRUNE_HOURLY_SQL).bind(cut).run();
    const q = 'SELECT * FROM candles ORDER BY market, tf, sym, t';
    assert.deepEqual(b.raw.prepare(q).all(), a.raw.prepare(q).all(), `cut ${cut}`);
  }
  const DB = mk();
  await DB.prepare(PRUNE_HOURLY_SQL).bind(5000).run(); await DB.prepare(PRUNE_HOURLY_SQL).bind(5000).run(); // 1시간 봉이 하나도 없어도 오류 없음
  assert.match(plan(DB, PRUNE_HOURLY_SQL), /SEARCH candles USING PRIMARY KEY \(market=\? AND tf=\? AND sym=\? AND t<\?\)/);
});
