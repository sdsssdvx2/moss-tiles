#!/usr/bin/env node
// 가상 장부 내보내기 · 살펴보기 · 되살리기. 쓰는 법은 RESTORE.md 2절과 3절, 또는 `node tools/ledger.mjs`.
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TABLES, LEFT_OUT_TABLES } from './ledger-tables.mjs';
import { LedgerError, diffLedgers, headOf, loadLedger, nextPart, readLedger, replayLedger, repoMigrations, restoreInMemory, restoreSql, rowCounts, rowWrites, tableGaps, workerVars, writeLedger } from './ledger-file.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WRANGLER = 'wrangler@4.152.0'; // deploy.yml과 같은 판
const DB_NAME = 'family-invest-paper-v2-db';
const DAY_WRITES = 60_000; // 무료 하루 10만 줄 가운데. 같은 계정의 다른 DB와 봇이 평소 하루 약 2만 6천 줄을 쓴다(2026-12-24 잼)
const HELP = `가상 장부를 파일로 내보내고 빈 DB에 되살립니다. (가짜 돈 장부 전용)

  node tools/ledger.mjs export  --remote            운영 D1 → 파일 (읽기만)
  node tools/ledger.mjs check   <파일>              파일만으로 되살려 보고 체결을 다시 돌려 견줌 (DB에 안 닿음)
  node tools/ledger.mjs restore <파일> --remote     파일 → 빈 D1

  --local / --remote   어느 DB인지. 꼭 하나를 적습니다. --local은 이 폴더의 wrangler dev용 DB
  --db <이름>          --remote에서 쓸 D1 이름 (기본 ${DB_NAME})
  --out <파일>         export로 만들 파일 (기본 ledger-backups/moss-ledger-<시각>.jsonl.gz)
  --writes <수>        restore가 한 번에 쓸 줄 수. --remote 기본 ${DAY_WRITES}(무료 요금제는 하루 10만). 남으면 다음 날 같은 명령을 다시
                       유료 요금제면 큰 수를 적어 한 번에 넣습니다
  --overwrite <이름>   비어 있지 않은 DB의 장부를 지우고 되살립니다. 그 D1 이름을 그대로 적어야 합니다`;

function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--local' || a === '--remote') o[a.slice(2)] = true;
    else if (['--db', '--out', '--overwrite', '--writes'].includes(a)) {
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new LedgerError(`${a} 뒤에 값이 필요합니다.`);
      o[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) throw new LedgerError(`모르는 옵션입니다: ${a}`);
    else o._.push(a);
  }
  return o;
}
const say = (s = '') => console.log(s);
const num = (n) => n.toLocaleString('ko-KR');

// ---------- wrangler ----------
/** npx를 셸 없이 부른다(윈도에서 따옴표가 깨지지 않게). 못 찾으면 npx를 그대로 부른다. */
function npx() {
  const bin = dirname(process.execPath);
  const cli = [join(bin, 'node_modules/npm/bin/npx-cli.js'), join(bin, '../lib/node_modules/npm/bin/npx-cli.js')].find(existsSync);
  return cli ? [process.execPath, [cli]] : ['npx', []];
}
/**
 * 운영은 빈 폴더에서 부른다. 저장소의 wrangler.jsonc에는 D1 번호 자리에 __D1_DATABASE_ID__가 있어서,
 * 그 폴더에서 부르면 이름으로 찾지 않고 그 글자를 번호로 써 버린다.
 */
function target(o, tmp) {
  if (!!o.local === !!o.remote) throw new LedgerError('--local과 --remote 중 하나를 적어 주세요.');
  if (o.local && o.db) throw new LedgerError('--db는 --remote와 함께 씁니다.');
  const name = o.db || DB_NAME, cwd = o.local ? ROOT : tmp, where = o.local ? '--local' : '--remote';
  const run = (args) => {
    const [cmd, pre] = npx();
    const r = spawnSync(cmd, [...pre, '-y', WRANGLER, 'd1', ...args, where], { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
    if (r.error || r.status !== 0) {
      const why = `${r.stdout || ''}\n${r.stderr || ''}`.replace(/\x1b\[[0-9;]*m/g, '').replace(/https?:\/\/\S+/g, '(주소)').replace(/accounts\/\w+/g, 'accounts/(번호)').trim().split('\n').slice(-12).join('\n');
      throw new LedgerError(`wrangler가 실패했습니다: d1 ${args[0]}\n${r.error?.message || why}`);
    }
    return r.stdout;
  };
  const query = (sql) => {
    const out = run(['execute', name, '--json', '--command', sql]);
    return JSON.parse(out.slice(out.indexOf('[')))[0].results;
  };
  return { name, label: `${o.local ? '로컬' : '운영'} D1 ${name}`, run, query };
}
const userTables = (t) => t.query("SELECT name FROM sqlite_master WHERE type = 'table'").map((r) => r.name).filter((n) => !n.startsWith('sqlite_') && !n.startsWith('_cf_'));

/** D1에서 장부 표만 한 번에 받아(D1이 내보내는 동안 다른 쓰기를 멈춰 표끼리 어긋나지 않음) 메모리 DB로 읽는다. */
function pull(t, tmp, names, columns = TABLES) {
  const gaps = tableGaps(names, columns);
  if (gaps.length) throw new LedgerError(`${t.label}의 표가 이 저장소의 목록(tools/ledger-tables.mjs)과 달라 멈췄습니다.\n- ${gaps.join('\n- ')}`);
  const applied = names.includes('d1_migrations');
  const sql = join(tmp, 'dump.sql');
  try {
    t.run(['export', t.name, '--output', sql, '-y', ...[...Object.keys(columns), ...(applied ? ['d1_migrations'] : [])].flatMap((x) => ['--table', x])]);
    const db = new DatabaseSync(':memory:');
    db.exec(`BEGIN;\n${readFileSync(sql, 'utf8')}\nCOMMIT;`);
    return readLedger(db, { columns, migrations: applied ? db.prepare('SELECT name FROM d1_migrations ORDER BY id').all().map((r) => r.name) : null });
  } finally { rmSync(sql, { force: true }); }
}

// ---------- 파일 자리 ----------
/** 장부 파일이 공개 저장소에 올라가지 않게: 저장소 안이면 .gitignore에 걸리는 자리만 받는다. */
function safePath(path) {
  const p = resolve(path), inGit = (args) => spawnSync('git', args, { cwd: existsSync(dirname(p)) ? dirname(p) : ROOT, encoding: 'utf8' });
  if (existsSync(p)) throw new LedgerError(`이미 있는 파일입니다. 덮어쓰지 않습니다: ${p}`);
  if (inGit(['rev-parse', '--is-inside-work-tree']).stdout?.trim() === 'true' && inGit(['check-ignore', '-q', '--no-index', p]).status === 1) {
    throw new LedgerError(`git에 올라갈 수 있는 자리라 만들지 않습니다: ${p}\nledger-backups/ 폴더나 저장소 바깥을 쓰거나, 이름을 moss-ledger-….jsonl.gz로 해 주세요.`);
  }
  return p;
}
const stamp = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
const defaultOut = (tag = '') => join(ROOT, 'ledger-backups', `moss-ledger-${tag}${stamp()}.jsonl.gz`);
function save(path, ledger) { mkdirSync(dirname(path), { recursive: true }); return writeLedger(path, ledger); }

// ---------- 명령 ----------
function doExport(o, tmp) {
  if (o._.length) throw new LedgerError('파일 이름은 --out 뒤에 적어 주세요.');
  const t = target(o, tmp), path = safePath(o.out || defaultOut());
  const ledger = pull(t, tmp, userTables(t)), count = save(path, ledger);
  say(`${t.label}의 장부를 파일로 만들었습니다.\n${path}\n`);
  for (const [name, n] of Object.entries(count)) say(`  ${name.padEnd(13)}${num(n)}줄`);
  say('\n일부러 뺀 것');
  for (const [name, why] of Object.entries(LEFT_OUT_TABLES)) say(`  ${name}: ${why}`);
  for (const x of ledger.skipped) say(`  ${x.table} 표에서 ${x.what} ${num(x.n)}줄: ${x.why}`);
  say(`\n가족 설정이 들어 있으니 공개되지 않는 곳에 두세요. 이어서 확인: node tools/ledger.mjs check "${path}"`);
}

function fileArg(o) {
  if (o._.length !== 1) throw new LedgerError('장부 파일 하나를 적어 주세요.');
  return loadLedger(o._[0]);
}
async function doCheck(o) {
  if (o.local || o.remote || o.db || o.out || o.overwrite || o.writes) throw new LedgerError('check는 파일만 봅니다. 다른 옵션 없이 써 주세요.');
  const ledger = fileArg(o), db = restoreInMemory(ledger);
  const diff = diffLedgers(ledger, readLedger(db));
  if (diff.length) throw new LedgerError(`되살린 장부가 파일과 다릅니다.\n- ${diff.join('\n- ')}`);
  say(`파일을 메모리 안의 빈 DB에 되살렸고, 모든 줄과 값이 파일과 같습니다. (만든 때 ${ledger.madeAt})\n\n체결 다시 돌리기 (수량·가격이 같은 체결 / 저장된 체결)`);
  const rows = await replayLedger(db, workerVars());
  let bad = 0;
  for (const r of rows) {
    if (r.skipped) { say(`  - ${r.id}: 돌리지 않음(${r.skipped})`); continue; }
    const ok = r.same === r.stored && r.replayed === r.stored; if (!ok) bad++;
    say(`  ${ok ? '✓' : '✗'} ${r.id}: ${r.same}/${r.stored}${r.replayed !== r.stored ? `, 다시 돌리니 ${r.replayed}건` : ''}${ok ? '' : `, 처음 다른 봉 ${new Date(r.firstDiff * 1000).toISOString().slice(0, 16)}Z`}${ok && r.money !== r.stored ? ` (수수료·손익·현금은 ${r.stored - r.money}건 다름)` : ''}`);
  }
  const ran = rows.filter((r) => !r.skipped);
  say(`\n장부 ${ran.length - bad}/${ran.length}개의 수량과 가격이 모두 같습니다.`);
  if (bad) say('다른 장부가 있어도 파일은 온전합니다. 코인 목록이 바뀌었거나, 120일이 지나 지워진 1시간 시세가 필요하거나, 그 뒤 계산 규칙이 바뀐 장부는 다시 돌리면 다를 수 있습니다.');
  return bad ? 2 : 0;
}

// 무료 한도는 하루(UTC)·계정 단위라, 이 컴퓨터에서 오늘 쓴 줄 수를 적어 두고 같은 날 또 넣는 것을 막는다.
const WRITES_FILE = join(ROOT, 'ledger-backups', 'restore-writes.json');
const today = () => new Date().toISOString().slice(0, 10);
function usedToday() {
  try { const x = JSON.parse(readFileSync(WRITES_FILE, 'utf8')); return x.day === today() ? Number(x.writes) || 0 : 0; } catch { return 0; }
}
function noteWrites(n) { const writes = usedToday() + n; mkdirSync(dirname(WRITES_FILE), { recursive: true }); writeFileSync(WRITES_FILE, JSON.stringify({ day: today(), writes })); }

function doRestore(o, tmp) {
  if (o.out) throw new LedgerError('--out은 export에서 씁니다.');
  if (o.writes && !(Number(o.writes) >= 1)) throw new LedgerError('--writes에는 1 이상의 수를 적어 주세요.');
  const t = target(o, tmp), ledger = fileArg(o), names = userTables(t);
  const perDay = o.writes ? Number(o.writes) : o.remote ? DAY_WRITES : Infinity, used = o.remote ? usedToday() : 0, budget = Math.max(0, perDay - used);
  const usedNote = used ? ` 오늘 이 컴퓨터에서 이미 ${num(used)}줄을 썼습니다.` : '';
  const cost = rowWrites(restoreInMemory({ ...ledger, rows: Object.fromEntries(Object.keys(ledger.rows).map((x) => [x, []])) }));
  const later = repoMigrations().filter((m) => ledger.migrations && !ledger.migrations.includes(m.name)).length; // 파일을 만든 뒤에 나온 것
  let mode = 'new', done = {}, cleared = 0;
  if (names.length) {
    const strange = tableGaps(names, ledger.columns);
    if (strange.length) throw new LedgerError(`${t.label}의 표가 이 저장소와 달라 되살리지 않았습니다. 새 D1을 만들어 거기에 되살려 주세요.\n- ${strange.join('\n- ')}`);
    const at = names.includes('d1_migrations') ? t.query('SELECT name FROM d1_migrations ORDER BY id').map((r) => r.name) : [];
    const want = ledger.migrations || repoMigrations().map((m) => m.name);
    if (JSON.stringify(at) !== JSON.stringify(want)) throw new LedgerError(`${t.label}의 마이그레이션이 파일을 만들 때와 달라 되살리지 않았습니다. 표가 하나도 없는 새 D1에 되살려 주세요.`);
    const has = t.query(`SELECT ${names.filter((n) => n !== 'd1_migrations').map((n) => `EXISTS(SELECT 1 FROM ${n}) AS ${n}`).join(', ')}`)[0];
    const full = Object.keys(has).filter((n) => has[n]);
    mode = full.length ? 'replace' : 'empty';
    if (full.length && !o.overwrite && !full.some((n) => LEFT_OUT_TABLES[n])) { // 나눠 넣던 것이면(있는 줄이 모두 파일의 앞부분과 같으면) 이어서
      const have = pull(t, tmp, names, ledger.columns), n = rowCounts(have);
      if (!have.skipped.some((x) => x.n) && !diffLedgers(headOf(ledger, n), have).length) { mode = 'empty'; done = n; }
    }
    if (mode === 'replace' && o.overwrite === t.name) { // 지우는 것도 쓰기로 센다(지금 DB에 있는 줄 수만큼). 지운 뒤에 막히면 장부가 빈 채로 남는다
      const old = t.query(`SELECT ${Object.keys(ledger.columns).map((n) => `(SELECT COUNT(*) FROM ${n})`).join(' + ')} AS n`)[0].n;
      cleared = old; const need = old + nextPart(ledger, cost).writes;
      if (need > budget) throw new LedgerError(`지우고 다시 넣으려면 약 ${num(need)}줄을 써야 해서 멈췄습니다(이번 몫 ${num(budget)}줄).${usedNote} 아무것도 바꾸지 않았습니다.\n새 D1에 되살리거나, 지난 7일 안이면 time-travel로 되돌려 주세요. 유료 요금제면 --writes에 큰 수를 적으면 됩니다.`);
    }
    if (mode === 'replace' && o.overwrite !== t.name) {
      throw new LedgerError(`${t.label}가 비어 있지 않아 되살리지 않았습니다(줄이 있는 표: ${full.join(', ')}). 아무것도 바꾸지 않았습니다.\n새 D1을 만들어 거기에 되살리는 것이 안전합니다(나눠 넣던 중에 봇이 돌았을 때도 새 D1에 처음부터). 지금 있는 장부를 지우고 바꾸려면 --overwrite ${t.name}를 붙이세요.`);
    }
    if (mode === 'replace') {
      const before = defaultOut('before-restore-');
      save(before, pull(t, tmp, names, ledger.columns));
      say(`지우기 전 장부를 따로 담았습니다: ${before}`);
    }
  }
  const next = nextPart(ledger, cost, done, budget), whole = !next.left && !Object.values(done).some(Boolean);
  if (!next.writes && next.left) throw new LedgerError(used ? `오늘 몫을 다 써서 넣지 않았습니다.${usedNote} 무료 한도는 오전 9시(한국 시각)에 풀립니다. 그 뒤에 같은 명령을 다시 실행하세요.` : '--writes가 너무 작아 한 줄도 넣지 못합니다.');
  const writes = next.writes || mode !== 'empty';
  if (writes) {
    const sql = join(tmp, 'restore.sql');
    writeFileSync(sql, [...restoreSql(ledger, mode, undefined, whole ? null : next.part)].join('\n'), { mode: 0o600 });
    if (o.remote) noteWrites(next.writes + cleared); // 넣기 전에 적는다: 넣은 뒤 끊겨도 오늘 또 넣지 않게
  }
  const upTo = Object.fromEntries(Object.entries(next.part).map(([x, p]) => [x, p[1]]));
  let diff;
  try {
    if (writes) t.run(['execute', t.name, '--file', join(tmp, 'restore.sql'), '-y']);
    // 빈 D1에 한 번에 넣었을 때만 뒤에 나온 마이그레이션까지 적용돼 있다. 나머지는 파일을 만들 때의 표
    diff = diffLedgers(headOf(ledger, upTo), pull(t, tmp, userTables(t), mode === 'new' && whole ? TABLES : ledger.columns));
  } catch (e) {
    if (writes && e instanceof LedgerError) e.message += `\n\n이번 몫 ${num(next.writes)}줄은 이미 들어갔을 수 있습니다. ${o.remote ? '무료 요금제면 내일 오전 9시(한국 시각) 뒤에 같은 명령을 다시 실행하세요.' : '같은 명령을 다시 실행하세요.'} 들어간 데까지 확인하고 이어서 넣습니다.`;
    throw e;
  }
  if (diff.length) throw new LedgerError(`되살렸지만 다시 읽어 보니 파일과 다른 곳이 있습니다. 이 DB를 쓰지 마세요.\n- ${diff.join('\n- ')}`);
  if (next.left) {
    say(`${t.label}에 이번 몫 ${num(next.writes)}줄을 넣었고, 넣은 데까지는 파일과 같습니다. 아직 약 ${num(next.left)}줄을 더 써야 합니다.\n무료 요금제의 하루 한도 때문에 나눠 넣습니다. 내일 오전 9시(한국 시각) 뒤에 같은 명령을 다시 실행하면 이어서 넣습니다(${Math.ceil(next.left / perDay)}번 남음).\n다 넣기 전에는 배포하지 마세요. 봇이 줄을 만들면 이어서 넣을 수 없습니다.`);
    return 3;
  }
  say(`${writes ? `${t.label}에 되살렸고, 다시 읽어 보니 모든 줄과 값이 파일과 같습니다.` : `${t.label}에 이미 모두 들어 있고, 모든 줄과 값이 파일과 같습니다. 아무것도 넣지 않았습니다.`} (만든 때 ${ledger.madeAt})`);
  if (later && !(mode === 'new' && whole)) say(`파일을 만든 뒤에 나온 마이그레이션 ${later}개는 아직 적용하지 않았습니다. 다음 배포가 적용합니다.`);
}

process.on('SIGINT', () => {}); // 도중에 끊어도 아래 finally가 임시 파일(걸러 내기 전 사본)을 지우게
const tmp = mkdtempSync(join(tmpdir(), 'moss-ledger-'));
try {
  const [cmd, ...rest] = process.argv.slice(2), o = parseArgs(rest);
  if (cmd === 'export') doExport(o, tmp);
  else if (cmd === 'check') process.exitCode = await doCheck(o);
  else if (cmd === 'restore') process.exitCode = doRestore(o, tmp) || 0;
  else { say(HELP); process.exitCode = cmd && cmd !== '--help' ? 1 : 0; }
} catch (e) {
  if (!(e instanceof LedgerError)) throw e;
  console.error(e.message); process.exitCode = 1;
} finally { rmSync(tmp, { recursive: true, force: true }); }
