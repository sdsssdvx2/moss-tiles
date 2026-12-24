// 가상 장부 내보내기·되살리기(tools/ledger.mjs). 지어낸 시세와 자료만 쓴다.
// 표나 칸을 더했는데 tools/ledger-tables.mjs에 안 적으면 첫 시험이 실패한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { makeBars, makeD1 } from './helpers.mjs';
import { TABLES } from '../tools/ledger-tables.mjs';
import { LedgerError, diffLedgers, loadLedger, readLedger, replayLedger, repoMigrations, restoreInMemory, restoreSql, schemaGaps, workerVars, writeLedger } from '../tools/ledger-file.mjs';
import { paperTask } from '../src/jobs/paper.js';
import { candleStmts, kvAll, kvSetStmt } from '../src/db/store.js';
import { KRX_ALL } from '../src/config.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'ledger-test-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;
const file = () => join(dir, `moss-ledger-${files++}.jsonl.gz`);
const cli = (...args) => spawnSync(process.execPath, ['--no-warnings', join(ROOT, 'tools/ledger.mjs'), ...args], { encoding: 'utf8' });
/** 파일로 쓰고, 읽고, 빈 DB에 되살린다. */
function roundTrip(raw) {
  const path = file(), before = readLedger(raw);
  writeLedger(path, before);
  const loaded = loadLedger(path), db = restoreInMemory(loaded);
  return { path, before, db, after: readLedger(db) };
}

// ---------- 표와 칸 ----------
test('지금 DB의 모든 표와 칸이 장부 파일에 담기거나, 빼는 목록에 까닭과 함께 있다', () => {
  assert.deepEqual(schemaGaps(makeD1().raw), [], '새 표나 칸은 tools/ledger-tables.mjs의 TABLES에 더하거나, 까닭과 함께 LEFT_OUT_TABLES에 적는다');
});
test('표나 칸이 늘거나 없어졌는데 목록에 없으면 알아채고 내보내기를 멈춘다', () => {
  for (const [sql, want] of [
    ['CREATE TABLE new_book (id TEXT PRIMARY KEY)', '표 new_book: 장부 파일 목록에 없음'],
    ['ALTER TABLE fills ADD COLUMN venue TEXT', '칸 fills.venue: 장부 파일 목록에 없음'],
    ['ALTER TABLE backtests DROP COLUMN curve', '칸 backtests.curve: DB에 없음'],
    ['DROP TABLE allocations', '표 allocations: DB에 없음'],
  ]) {
    const { raw } = makeD1();
    raw.exec(sql);
    assert.deepEqual(schemaGaps(raw), [want]);
    assert.throws(() => readLedger(raw), (e) => e instanceof LedgerError && e.message.includes(want));
  }
});

// ---------- 모든 칸 ----------
const AWKWARD = `따옴표 ' " \` · 줄1\r\n줄2; DROP TABLE runs; -- /* $$ \\ 😀`;
/** 표마다 모든 칸을 채운 줄 두 개. 칸이 늘면 저절로 같이 채운다. */
function fillEverything(raw) {
  const fixed = { 'runs.mode': 'bt', 'fills.side': 'SELL', 'fills.phase': 'exit', 'kv.v': JSON.stringify({ note: AWKWARD }) };
  for (const t of Object.keys(TABLES)) for (const i of [1, 2]) {
    const cols = raw.prepare('SELECT name, type FROM pragma_table_info(?)').all(t);
    const v = cols.map(({ name, type }) => fixed[`${t}.${name}`] ?? (type === 'INTEGER' ? 1_790_000_000 + i : type === 'REAL' ? i / 3 : `${t}.${name}.${i} ${AWKWARD}`));
    raw.prepare(`INSERT INTO ${t} (${cols.map((c) => c.name)}) VALUES (${cols.map(() => '?')})`).run(...v);
  }
}
test('모든 표의 모든 칸이 파일을 거쳐 빈 DB에 똑같이 돌아온다', () => {
  const { raw } = makeD1();
  fillEverything(raw);
  raw.prepare("INSERT INTO ai_audit (id, t, model, prompt, response, ok, note) VALUES (9, 1, 'm', ?, ?, 0, NULL)").run('가😀'.repeat(60_000), AWKWARD.repeat(4_000)); // D1의 문장 한도 100KB보다 긴 글
  raw.prepare('INSERT INTO equity (run_id, t, equity, cash, invested, bench) VALUES (?,?,?,?,?,?)').run('x', 1, 0.1 + 0.2, 1e-9, 123456789.12345679, -1 / 3);
  const { before, after, db } = roundTrip(raw);
  assert.deepEqual(diffLedgers(before, after), []);
  for (const [t, cols] of Object.entries(TABLES)) for (const [i, c] of cols.entries()) assert.ok(after.rows[t].some((r) => r[i] !== null), `${t}.${c}에 넣은 자료가 없음`);
  assert.deepEqual(db.prepare('SELECT name FROM d1_migrations ORDER BY id').all().map((r) => r.name), repoMigrations().map((m) => m.name)); // 다음 배포가 다시 적용하지 않게
  for (const mode of ['empty', 'replace']) for (const s of restoreSql(before, mode)) assert.ok(Buffer.byteLength(s) < 100_000, `${mode}: ${Buffer.byteLength(s)}바이트 문장`);
});
test('로그인 자료와 비밀값은 파일에 들어가지 않는다', () => {
  const { raw } = makeD1(), kv = raw.prepare('INSERT INTO kv (k, v, updated_at) VALUES (?, ?, 1)');
  kv.run('tg:hook', JSON.stringify({ secret: 'MADE-UP-hook-secret-000' }));
  kv.run('auth:devices', '[{"name":"MADE-UP-device"}]');
  kv.run('overview:cache', '{"x":"MADE-UP-cache"}');
  kv.run('family:follow', '{"segs":[]}');
  raw.exec(`INSERT INTO owner_sessions VALUES ('MADE-UP-session', 1, 2, NULL, 'ua'); INSERT INTO login_rate_limits VALUES ('MADE-UP-bucket', 1, 1, NULL);
    INSERT INTO data_health (source, err) VALUES ('MADE-UP-source', 'x'); INSERT INTO events (t, kind, message) VALUES (1, 'security', 'MADE-UP-login'), (2, 'stage', '남는 알림')`);
  const { path, after } = roundTrip(raw), all = gunzipSync(readFileSync(path)).toString();
  assert.ok(!all.includes('MADE-UP'));
  assert.deepEqual(after.rows.kv.map((r) => r[0]), ['family:follow']);
  assert.deepEqual(after.rows.events.map((r) => r[4]), ['남는 알림']);
  kv.run('new:thing', JSON.stringify({ a: { api_key: 'MADE-UP-key-0000000' } })); // 목록에 없는 새 비밀값
  assert.throws(() => readLedger(raw), (e) => /new:thing/.test(e.message) && !e.message.includes('MADE-UP'));
});

// ---------- 파일 ----------
test('끊기거나 깨진 파일은 거절하고, 이미 있는 파일은 덮어쓰지 않는다', () => {
  const { raw } = makeD1();
  fillEverything(raw);
  const { path, before } = roundTrip(raw), buf = readFileSync(path);
  assert.throws(() => writeLedger(path, before), /EEXIST/);
  for (const bad of [buf.subarray(0, buf.length - 20), Buffer.from('hello')]) {
    const p = file(); writeFileSync(p, bad);
    assert.throws(() => loadLedger(p), LedgerError);
  }
});
test('장부 파일은 git에 올라가지 않는다', (t) => {
  const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' });
  if (git('rev-parse', '--is-inside-work-tree').stdout?.trim() !== 'true') return t.skip('git 저장소가 아님');
  for (const p of ['ledger-backups/moss-ledger-1.jsonl.gz', 'ledger-backups/x.json', 'moss-ledger-1.jsonl.gz', 'docs/moss-ledger-1.jsonl.gz']) assert.equal(git('check-ignore', '-q', '--no-index', p).status, 0, p);
  const r = cli('export', '--local', '--out', join(ROOT, 'my-ledger.gz')); // 가려지지 않는 자리는 DB를 읽기 전에 거절
  assert.equal(r.status, 1);
  assert.match(r.stderr, /git에 올라갈 수 있는 자리/);
});
test('나중에 표가 바뀌어도 옛 파일을 되살린 뒤 새 마이그레이션을 이어서 적용한다', () => {
  const { raw } = makeD1();
  fillEverything(raw);
  const old = { ...readLedger(raw), migrations: repoMigrations().map((m) => m.name) };
  const db = restoreInMemory(old, [...repoMigrations(), { name: '9999_later.sql', sql: "ALTER TABLE fills ADD COLUMN venue TEXT;\nUPDATE fills SET venue = 'old';" }]);
  assert.deepEqual(db.prepare('SELECT DISTINCT venue FROM fills').all().map((r) => r.venue), ['old']);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM d1_migrations').get().n, repoMigrations().length + 1);
  assert.throws(() => restoreInMemory({ ...old, migrations: ['8888_unknown.sql'] }), LedgerError);
});

// ---------- 체결 다시 돌리기 ----------
const BARS = 45;
/** 지어낸 시세 위에서 모든 전략의 모의 장부를 2027년 1월까지 한 봉씩 돌린다. */
async function world() {
  const DB = makeD1(), env = { ...workerVars(), DB }, stmts = [];
  Object.keys(KRX_ALL).forEach((s, i) => stmts.push(...candleStmts(DB, 'krx', '1d', s, makeBars({ start: '2025-03-03', n: 470, seed: 100 + i, skipNonKrx: true, drift: 0.0006, p0: 20000 + i * 1000 }), 'test')));
  ['KRW-BTC', 'KRW-ETH', 'KRW-XRP'].forEach((s, i) => {
    stmts.push(...candleStmts(DB, 'crypto', '1d', s, makeBars({ start: '2025-08-20', n: 520, seed: 200 + i, drift: 0.001, vol: 0.03, p0: 50_000_000 / (i + 1) }), 'test'));
    stmts.push(...candleStmts(DB, 'crypto', '1h', s, makeBars({ n: 700, seed: 300 + i, vol: 0.006, p0: 50_000_000 }).map((b, k) => ({ ...b, t: Date.UTC(2026, 11, 20) / 1000 + k * 3600 })), 'test'));
  });
  // AI 점수·뉴스 거부권·코인 위험 신호: 장부가 이 기록까지 보고 샀으므로 같이 되살아나야 체결이 같다
  const sig = DB.prepare('INSERT INTO signals (sym, t, kind, value, note) VALUES (?,?,?,?,?)');
  for (let d = 0; d < 80; d++) {
    const t = Date.UTC(2026, 10, 1, 3) / 1000 + d * 86400;
    for (const m of ['*krx', '*crypto']) stmts.push(sig.bind(m, t, 'news_veto', d % 11 === 0 ? 1 : 0, '지어낸 뉴스'));
    for (const [i, s] of ['KRW-BTC', 'KRW-ETH', 'KRW-XRP', ...Object.keys(KRX_ALL)].entries()) for (const k of ['ai_score', 'ai_score_disc', 'ai_score_nl']) stmts.push(sig.bind(s, t, k, Math.sin(d / 5 + i + k.length), '지어낸 점수'));
    if (d % 7 === 0) stmts.push(sig.bind('*mkt', t, 'risk_snap', 1, '{}'), sig.bind('KRW-XRP', t, 'risk_block', 1, '지어낸 위험'));
  }
  await DB.batch(stmts);
  const times = (m, tf) => DB.raw.prepare('SELECT DISTINCT t FROM candles WHERE market = ? AND tf = ? ORDER BY t').all(m, tf).map((r) => r.t);
  const lines = [['krx', '1d'], ['crypto', '1d'], ['crypto', '1h']].map(([m, tf]) => [`ready:${m}:${tf}`, times(m, tf)]);
  await kvSetStmt(DB, 'crypto:universe', ['KRW-BTC', 'KRW-ETH', 'KRW-XRP']).run();
  /** 끝에서 left번째 봉까지 모든 장부를 돌린다. */
  const step = async (target, left) => {
    await target.DB.batch(lines.map(([k, ts]) => kvSetStmt(target.DB, k, ts[ts.length - 1 - left])));
    const kv = await kvAll(target.DB);
    for (let i = 0; i < 2; i++) await paperTask(target, kv, 1_800_000_000, { maxSteps: 99 });
  };
  return { env, step, last: Object.fromEntries(lines.map(([k, ts]) => [k, ts.at(-1)])) };
}
const same = (rows) => rows.every((r) => r.skipped || (r.same === r.stored && r.replayed === r.stored && r.money === r.stored));

test('되살린 뒤 체결을 처음부터 다시 돌려도 수량과 가격이 같고, 이어서 돌려도 원래 장부와 같다', async () => {
  const w = await world();
  for (let left = BARS; left >= 10; left--) await w.step(w.env, left);
  const { path, before, db, after } = roundTrip(w.env.DB.raw);
  assert.deepEqual(diffLedgers(before, after), []);

  const again = await replayLedger(db, workerVars());
  assert.ok(same(again), JSON.stringify(again.filter((r) => !same([r]))));
  const ran = again.filter((r) => !r.skipped), fills = ran.reduce((a, r) => a + r.stored, 0);
  assert.ok(ran.length >= 25 && fills >= 100, `장부 ${ran.length}개, 체결 ${fills}건`);
  const n = (sql) => db.prepare(`SELECT COUNT(*) n FROM fills WHERE ${sql}`).get().n;
  assert.ok(n("phase = 'entry'") > 0 && n("side = 'SELL'") > 0 && n('qty <> CAST(qty AS INTEGER)') > 0); // 선물, 매도, 소수 수량도 들어 있음

  // 이어서 9봉: 원래 DB와 되살린 DB가 똑같이 움직인다
  const copy = { ...workerVars(), DB: makeD1() };
  copy.DB.raw.exec('BEGIN'); for (const s of restoreSql(before, 'empty')) copy.DB.raw.exec(s); copy.DB.raw.exec('COMMIT');
  for (let left = 9; left >= 0; left--) { await w.step(w.env, left); await w.step(copy, left); }
  assert.equal(copy.DB.raw.prepare("SELECT last_t t FROM runs WHERE id = 'etf_trend_v1:paper'").get().t, w.last['ready:krx:1d']);
  const books = (raw) => { const l = readLedger(raw); return { ...l, columns: { fills: TABLES.fills, equity: TABLES.equity, runs: TABLES.runs.filter((c) => c !== 'updated_at') }, rows: { ...l.rows, runs: l.rows.runs.map((r) => r.slice(0, -1)) } }; };
  assert.deepEqual(diffLedgers(books(w.env.DB.raw), books(copy.DB.raw)), []);
  assert.ok(w.last['ready:krx:1d'] > Date.UTC(2027, 0, 4) / 1000 && w.last['ready:crypto:1d'] > Date.UTC(2027, 0, 4) / 1000); // 2027-01-04부터 바뀔 계산도 지나간다
  assert.ok(same(await replayLedger(copy.DB.raw, workerVars())));

  // 명령으로도 같은 답, 그리고 값이 하나라도 다르면 알아챈다
  const ok = cli('check', path);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const l = loadLedger(path), f = l.rows.fills.find((r) => r[4] === 'BUY' && r[0].endsWith(':paper'));
  f[5] += 1e-8;
  const p2 = file(); writeLedger(p2, l);
  const bad = cli('check', p2);
  assert.equal(bad.status, 2, bad.stdout + bad.stderr);
  assert.ok(bad.stdout.includes(`✗ ${f[0]}`));
});
