// 가상 장부 파일을 읽고 쓰고, 되살리는 SQL을 만들고, 체결을 다시 돌려 본다. DB에는 직접 닿지 않는다(명령은 ledger.mjs).
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { TABLES, LEFT_OUT_TABLES, LEFT_OUT_ROWS } from './ledger-tables.mjs';
import { advanceRun } from '../src/jobs/paper.js';
import { createState } from '../src/core/engine.js';
import { strategyById } from '../src/strategies/index.js';
import { kvAll } from '../src/db/store.js';
import { INITIAL_CASH } from '../src/config.js';

const FORMAT = 'moss-ledger', VERSION = 1;
export class LedgerError extends Error {}

const MIGRATIONS = new URL('../migrations/', import.meta.url);
export const repoMigrations = () => readdirSync(MIGRATIONS).filter((x) => x.endsWith('.sql')).sort()
  .map((name) => ({ name, sql: readFileSync(new URL(name, MIGRATIONS), 'utf8') }));

// ---------- 표와 칸 ----------
const columnsOf = (db, table) => db.prepare('SELECT name, pk FROM pragma_table_info(?) ORDER BY cid').all(table);
export const tableNames = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name)
  .filter((n) => !n.startsWith('sqlite_') && !n.startsWith('_cf_'));

/** DB의 표 이름이 목록(columns)과 다른 곳. */
export function tableGaps(names, columns = TABLES) {
  return [
    ...names.filter((n) => !columns[n] && !LEFT_OUT_TABLES[n]).map((n) => `표 ${n}: 장부 파일 목록에 없음`),
    ...Object.keys(columns).filter((n) => !names.includes(n)).map((n) => `표 ${n}: DB에 없음`),
  ];
}
/** 표와 칸이 목록과 다른 곳. 빈 배열이면 빠진 것이 없다. */
export function schemaGaps(db, columns = TABLES) {
  const names = tableNames(db), out = tableGaps(names, columns);
  for (const [t, want] of Object.entries(columns)) {
    if (!names.includes(t)) continue;
    const have = columnsOf(db, t).map((c) => c.name);
    out.push(...have.filter((c) => !want.includes(c)).map((c) => `칸 ${t}.${c}: 장부 파일 목록에 없음`),
      ...want.filter((c) => !have.includes(c)).map((c) => `칸 ${t}.${c}: DB에 없음`));
  }
  return out;
}
const refuseGaps = (gaps) => {
  if (gaps.length) throw new LedgerError(`DB의 표가 이 저장소의 목록(tools/ledger-tables.mjs)과 달라 멈췄습니다.\n- ${gaps.join('\n- ')}`);
};

/** kv 값 안에 비밀값처럼 보이는 칸이 있으면 그 이름(값은 돌려주지 않음). */
function secretField(value, path = '') {
  if (!value || typeof value !== 'object') return null;
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string' && v.length >= 16 && /secret|token|passw|api_?key|cookie/i.test(k)) return `${path}${k}`;
    const inner = secretField(v, `${path}${k}.`);
    if (inner) return inner;
  }
  return null;
}

/**
 * SQLite DB → {migrations, columns, rows}. 줄은 기본 키 차례.
 * columns = 그 DB에 있어야 할 표와 칸. 나눠 되살리는 중인 DB는 파일을 만들 때의 표라서 파일의 columns를 준다.
 */
export function readLedger(db, { migrations = null, columns = TABLES } = {}) {
  refuseGaps(schemaGaps(db, columns));
  const rows = {}, keys = {}, skipped = LEFT_OUT_ROWS.map((x) => ({ ...x, n: 0 }));
  for (const [t, cols] of Object.entries(columns)) {
    keys[t] = columnsOf(db, t).filter((c) => c.pk).sort((a, b) => a.pk - b.pk).map((c) => c.name);
    const rules = skipped.filter((x) => x.table === t);
    rows[t] = [];
    for (const r of db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM "${t}" ORDER BY ${keys[t].map((c) => `"${c}"`).join(', ')}`).iterate()) {
      const rule = rules.find((x) => x.test(r));
      if (rule) { rule.n++; continue; }
      if (t === 'kv') {
        let v = null; try { v = JSON.parse(r.v); } catch { /* JSON이 아닌 옛 값 */ }
        const f = secretField(v);
        if (f) throw new LedgerError(`kv '${r.k}'의 ${f} 칸이 비밀값처럼 보여 멈췄습니다. 비밀값이면 tools/ledger-tables.mjs의 LEFT_OUT_ROWS에 적어 주세요.`);
      }
      rows[t].push(cols.map((c) => {
        const v = r[c];
        if (v !== null && typeof v !== 'string' && !Number.isFinite(v)) throw new LedgerError(`${t}.${c}에 파일에 담을 수 없는 값이 있습니다.`);
        return v;
      }));
    }
  }
  return { migrations, columns, keys, rows, skipped };
}

// ---------- 파일 (gzip으로 묶은 JSON 줄) ----------
/** 첫 줄 = 머리, 다음 줄들 = {t: 표, r: [줄, …]}, 마지막 줄 = 줄 수. 이미 있는 파일은 덮어쓰지 않는다. */
export function writeLedger(path, ledger, madeAt = new Date().toISOString()) {
  const count = Object.fromEntries(Object.entries(ledger.rows).map(([t, r]) => [t, r.length]));
  const parts = [], line = (o) => parts.push(Buffer.from(`${JSON.stringify(o)}\n`));
  line({ format: FORMAT, version: VERSION, madeAt, migrations: ledger.migrations, columns: ledger.columns, keys: ledger.keys });
  for (const [t, r] of Object.entries(ledger.rows)) for (let i = 0; i < r.length; i += 500) line({ t, r: r.slice(i, i + 500) });
  line({ end: true, count });
  writeFileSync(path, gzipSync(Buffer.concat(parts)), { flag: 'wx', mode: 0o600 });
  return count;
}
export function loadLedger(path) {
  let buf;
  try { buf = gunzipSync(readFileSync(path)); } catch (e) { throw new LedgerError(e.code === 'ENOENT' ? `파일이 없습니다: ${path}` : `파일이 깨졌거나 장부 파일이 아닙니다: ${path}`); }
  let head = null, end = null, rows = {};
  for (let i = 0, j; i < buf.length; i = j + 1) {
    j = buf.indexOf(10, i); if (j < 0) j = buf.length;
    let o; try { o = JSON.parse(buf.toString('utf8', i, j)); } catch { throw new LedgerError(`파일이 깨졌거나 장부 파일이 아닙니다: ${path}`); }
    if (!head) {
      if (o.format !== FORMAT) throw new LedgerError(`장부 파일이 아닙니다: ${path}`);
      if (o.version !== VERSION) throw new LedgerError(`이 저장소가 모르는 판의 장부 파일입니다(판 ${o.version}). 저장소를 새로 받아 주세요.`);
      head = o; rows = Object.fromEntries(Object.keys(o.columns).map((t) => [t, []]));
    } else if (o.end) end = o;
    else for (const r of o.r) rows[o.t].push(r);
  }
  const short = end && Object.entries(end.count).filter(([t, n]) => rows[t]?.length !== n);
  if (!end || short.length) throw new LedgerError(`파일이 끝까지 있지 않습니다: ${path}`);
  return { madeAt: head.madeAt, migrations: head.migrations, columns: head.columns, keys: head.keys, rows };
}

/**
 * 무료 요금제는 하루 10만 줄까지만 쓸 수 있고, 넘으면 UTC 자정까지 그 계정의 모든 D1이 읽기도 쓰기도 막힌다
 * (2026-09-01부터 적용). 색인마다 한 줄을 더 쓴 것으로 센다. 그래서 큰 장부는 며칠에 나눠 넣는다.
 */
export function rowWrites(db) {
  return Object.fromEntries(Object.keys(TABLES).map((t) => {
    const bare = /WITHOUT\s+ROWID/i.test(db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(t).sql);
    return [t, 1 + db.prepare('SELECT origin FROM pragma_index_list(?)').all(t).filter((i) => !(bare && i.origin === 'pk')).length];
  }));
}
/** 이미 들어간 줄(done: 표마다 줄 수) 다음부터 budget만큼. part = 표마다 [처음, 끝), left = 다 넣기까지 남는 쓰기. */
export function nextPart(ledger, cost, done = {}, budget = Infinity) {
  const part = {}; let writes = 0, left = 0;
  for (const t of Object.keys(ledger.columns)) {
    const from = done[t] || 0, rest = ledger.rows[t].length - from, w = cost[t] || 1;
    const take = Math.max(0, Math.min(rest, Math.floor((budget - writes) / w)));
    part[t] = [from, from + take]; writes += take * w; left += (rest - take) * w;
  }
  return { part, writes, left };
}
/** 장부의 앞부분만(표마다 처음부터 n줄). */
export const headOf = (ledger, n) => ({ ...ledger, rows: Object.fromEntries(Object.entries(ledger.rows).map(([t, r]) => [t, r.slice(0, n[t] ?? r.length)])) });
export const rowCounts = (ledger) => Object.fromEntries(Object.entries(ledger.rows).map(([t, r]) => [t, r.length]));

/** 두 장부가 다른 곳. a의 칸만 본다(b에 나중에 생긴 칸은 빼고). 빈 배열이면 모든 줄과 값이 같다. */
export function diffLedgers(a, b) {
  const out = [];
  for (const [t, cols] of Object.entries(a.columns)) {
    const x = a.rows[t], y = b.rows[t] || [], at = cols.map((c) => (b.columns[t] || []).indexOf(c));
    if (x.length !== y.length) { out.push(`${t}: ${x.length}줄 ↔ ${y.length}줄`); continue; }
    const n = x.filter((r, i) => at.some((k, c) => !Object.is(r[c] === 0 ? 0 : r[c], y[i][k] === 0 ? 0 : y[i][k]))).length;
    if (n) out.push(`${t}: ${n}줄의 값이 다름`);
  }
  return out;
}

// ---------- 되살리는 SQL ----------
const MAX_SQL = 90_000; // D1은 문장 하나가 100KB를 넘으면 거절한다
const bytes = (s) => Buffer.byteLength(s);
// wrangler는 파일을 ';'로 나눈다. 줄바꿈·';'·주석 표시가 든 글은 16진수로 적어 잘못 나뉘지 않게 한다.
const text = (s) => (/[\x00-\x1f\x7f;$\\`"]|--|\/\*/.test(s) ? `CAST(X'${Buffer.from(s).toString('hex')}' AS TEXT)` : `'${s.replaceAll("'", "''")}'`);
const literal = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : text(v));
function pieces(s, max = 40_000) { // 글자를 쪼개지 않게 나눈다
  const out = []; let cur = '', n = 0;
  for (const ch of s) { const b = bytes(ch); if (n + b > max) { out.push(cur); cur = ''; n = 0; } cur += ch; n += b; }
  return [...out, cur];
}

function* insertSql(ledger, part = null) {
  for (const [t, cols] of Object.entries(ledger.columns)) {
    const head = `INSERT INTO "${t}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES `;
    let buf = [], size = 0;
    const flush = () => { const s = buf.length ? `${head}${buf.join(',')};` : null; buf = []; size = 0; return s; };
    for (const r of part ? ledger.rows[t].slice(...part[t]) : ledger.rows[t]) {
      let row = `(${r.map(literal).join(',')})`, more = [];
      if (bytes(row) + bytes(head) > MAX_SQL) { // 아주 긴 글: 앞부분만 넣고 나머지를 이어 붙인다
        const cut = r.map((v) => (typeof v === 'string' && bytes(v) > 5_000 ? pieces(v) : null));
        const key = ledger.keys[t].map((c) => `"${c}" = ${literal(r[cols.indexOf(c)])}`).join(' AND ');
        row = `(${r.map((v, i) => literal(cut[i] ? '' : v)).join(',')})`;
        more = cut.flatMap((p, i) => (p || []).map((x) => `UPDATE "${t}" SET "${cols[i]}" = "${cols[i]}" || ${text(x)} WHERE ${key};`));
      }
      const b = bytes(row) + 1;
      if (size + b + bytes(head) > MAX_SQL) { const s = flush(); if (s) yield s; }
      buf.push(row); size += b;
      if (more.length) { yield flush(); yield* more; }
    }
    const s = flush(); if (s) yield s;
  }
}

const MIGRATION_TABLE = `CREATE TABLE d1_migrations(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE,
  applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);`; // wrangler@4.152.0이 만드는 표와 같다. 그래야 다음 배포가 이미 적용한 마이그레이션을 건너뛴다

/**
 * 장부를 넣는 SQL.
 * 'new'     = 표가 하나도 없는 DB: 파일을 만들 때의 표를 만들고, 장부를 넣고, 그 뒤에 나온 마이그레이션을 이어서 적용
 * 'empty'   = 표는 있고 줄이 없는 DB
 * 'replace' = 줄이 있는 DB: 장부 표를 비우고 넣음(로그인 표와 비밀값 줄은 그대로)
 * part를 주면(nextPart) 그 줄만 넣고, 뒤에 나온 마이그레이션은 적용하지 않는다(나눠 넣는 중에는 파일과 표가 같아야 이어진다. 배포가 적용한다).
 */
export function* restoreSql(ledger, mode, migrations = repoMigrations(), part = null) {
  const old = ledger.migrations || migrations.map((m) => m.name);
  const missing = old.filter((n) => !migrations.some((m) => m.name === n));
  if (missing.length) throw new LedgerError(`이 저장소에 없는 마이그레이션으로 만든 파일입니다(${missing.join(', ')}). 저장소를 새로 받아 주세요.`);
  const apply = (m) => `${m.sql.trimEnd()}\nINSERT INTO d1_migrations (name) VALUES (${text(m.name)});`;
  if (mode === 'new') { yield MIGRATION_TABLE; for (const m of migrations) if (old.includes(m.name)) yield apply(m); }
  if (mode === 'replace') for (const t of Object.keys(ledger.columns)) yield t === 'kv' ? "DELETE FROM kv WHERE k <> 'tg:hook' AND k NOT LIKE 'auth:%';" : `DELETE FROM "${t}";`;
  yield* insertSql(ledger, part);
  if (mode === 'new' && !part) for (const m of migrations) if (!old.includes(m.name)) yield apply(m);
}

/** 메모리 안의 빈 DB에 되살린다. 운영에도 로컬 D1에도 닿지 않는다. */
export function restoreInMemory(ledger, migrations) {
  const db = new DatabaseSync(':memory:');
  db.exec('BEGIN');
  for (const s of restoreSql(ledger, 'new', migrations)) db.exec(s);
  db.exec('COMMIT');
  return db;
}

// ---------- 체결 다시 돌리기 ----------
class Stmt {
  constructor(db, sql, args = []) { Object.assign(this, { db, sql, args }); }
  bind(...a) { return new Stmt(this.db, this.sql, a.map((x) => (x === undefined ? null : typeof x === 'boolean' ? Number(x) : x))); }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args), meta: {} }; }
  async first() { return this.db.prepare(this.sql).get(...this.args) ?? null; }
}

/** 다시 돌릴 때 쓸 운영 설정(wrangler.jsonc의 vars). AI는 부르지 않고 '켜져 있음'만 알린다. */
export function workerVars() {
  const t = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8')
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s || '').replace(/,(\s*[}\]])/g, '$1');
  return { ...JSON.parse(t).vars, AI: { run() { throw new Error('다시 돌리기에서는 AI를 부르지 않음'); } } };
}

/**
 * 모의 장부마다 첫 가상 돈부터 저장된 시세로 다시 돌려 체결을 견준다(읽기만).
 * same = 봉·종목·사고팔기·수량·가격이 모두 똑같은 체결 수. money = 수수료·세금·손익·현금까지 똑같은 수.
 */
export async function replayLedger(db, env = {}) {
  const e = { ...env, DB: { prepare: (sql) => new Stmt(db, sql) } }, kv = await kvAll(e.DB), out = [];
  for (const row of db.prepare("SELECT * FROM runs WHERE mode = 'paper' AND last_t IS NOT NULL ORDER BY id").all()) {
    const s = strategyById(kv, row.strategy_id);
    const stored = db.prepare('SELECT * FROM fills WHERE run_id = ? ORDER BY t, seq').all(row.id);
    if (!s || s.external) { out.push({ id: row.id, stored: stored.length, skipped: s ? '바깥 엔진이 보낸 장부' : '코드에 없는 전략' }); continue; }
    const run = { id: row.id, strategy_id: s.id, mode: 'paper', state: (s.createState || createState)(INITIAL_CASH), start_after: row.start_after, last_t: null };
    const fills = [];
    while ((run.last_t ?? -Infinity) < row.last_t) {
      const r = await advanceRun(e, kv, s, run, row.last_t, 1000);
      fills.push(...r.fills);
      if (!r.processed) break;
    }
    const key = (f) => JSON.stringify([f.t, f.seq, f.sym, f.side]);
    const again = new Map(fills.map((f) => [key(f), f]));
    const eq = (f, cols) => { const g = again.get(key(f)); return !!g && cols.every((c) => f[c] === g[c]); };
    const same = stored.filter((f) => eq(f, ['qty', 'price']));
    out.push({
      id: row.id, stored: stored.length, replayed: fills.length, same: same.length,
      money: same.filter((f) => eq(f, ['gross', 'fee', 'tax', 'pnl', 'cash'])).length,
      firstDiff: stored.find((f) => !eq(f, ['qty', 'price']))?.t ?? fills[stored.length]?.t ?? null,
    });
  }
  return out;
}
