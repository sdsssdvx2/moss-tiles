// 무료 D1은 하루 10만 줄까지만 쓸 수 있다 → 장부를 며칠에 나눠 되살린다(tools/ledger.mjs restore). 지어낸 자료만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import { TABLES } from '../tools/ledger-tables.mjs';
import { diffLedgers, headOf, nextPart, readLedger, restoreInMemory, restoreSql, rowCounts, rowWrites } from '../tools/ledger-file.mjs';

function sample() {
  const { raw } = makeD1();
  const c = raw.prepare("INSERT INTO candles VALUES ('krx','1d',?,?,1,2,0.5,1.5,10,'krx')"), s = raw.prepare("INSERT INTO signals VALUES (?,?,'etf_nav',1.25,NULL)");
  for (let i = 0; i < 300; i++) { c.run(i % 2 ? '069500' : '153130', 1_790_000_000 + i); s.run('069500', 1_790_000_000 + i); }
  raw.prepare("INSERT INTO kv VALUES ('family:members',?,1)").run(JSON.stringify({ note: `긴 글 '; -- ${'가'.repeat(60_000)}` }));
  raw.exec("INSERT INTO fills (run_id,t,seq,sym,side,qty,price,gross,fee,tax,pnl,reason,cash) VALUES ('a:paper',1,0,'069500','BUY',1,2,2,0,0,0,'r',1)");
  return { raw, ledger: { ...readLedger(raw), migrations: null } };
}

test('쓰기 셈: 표 한 줄 + 색인마다 한 줄(WITHOUT ROWID의 기본 키는 표 자체)', () => {
  const w = rowWrites(makeD1().raw);
  assert.deepEqual(Object.keys(w), Object.keys(TABLES));
  assert.deepEqual([w.candles, w.fills, w.signals, w.kv, w.allocations], [1, 1, 2, 2, 1]);
});

test('나눠 넣기: 몫을 넘지 않고, 끊긴 데서 이어지고, 다 넣으면 처음 장부와 같다', () => {
  const { raw, ledger } = sample(), cost = rowWrites(raw), total = nextPart(ledger, cost).writes;
  let db = null, done = {}, days = 0, wrote = 0;
  for (;;) {
    const p = nextPart(ledger, cost, done, 250);
    assert.ok(p.writes <= 250);
    const sql = [...restoreSql(ledger, db ? 'empty' : 'new', undefined, p.part)];
    if (!db) db = makeEmpty();
    db.exec('BEGIN'); for (const x of sql) db.exec(x); db.exec('COMMIT');
    wrote += p.writes; days++;
    const have = readLedger(db);
    done = rowCounts(have);
    assert.deepEqual(diffLedgers(headOf(ledger, done), have), [], `${days}번째까지 파일의 앞부분과 같음`);
    if (!p.left) break;
    assert.ok(days < 20);
  }
  assert.equal(wrote, total);
  assert.equal(days, Math.ceil(total / 250));
  assert.deepEqual(diffLedgers(ledger, readLedger(db)), []);
});

test('도중에 봇이 줄을 만들었으면 앞부분과 달라 이어 넣지 않는다', () => {
  const { raw, ledger } = sample(), p = nextPart(ledger, rowWrites(raw), {}, 250), db = makeEmpty();
  for (const x of restoreSql(ledger, 'new', undefined, p.part)) db.exec(x);
  db.exec("INSERT INTO kv VALUES ('aaa','1',1)");
  const have = readLedger(db);
  assert.notDeepEqual(diffLedgers(headOf(ledger, rowCounts(have)), have), []);
});

/** 표가 하나도 없는 DB. */
function makeEmpty() {
  const db = restoreInMemory({ migrations: null, columns: {}, rows: {}, keys: {} });
  for (const { name, type } of db.prepare("SELECT name, type FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type").all()) db.exec(`DROP ${type} IF EXISTS "${name}"`);
  return db;
}
