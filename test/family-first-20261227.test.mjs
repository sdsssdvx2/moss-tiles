// 2026-12-27: 지금의 가족 계좌를 맨 먼저 계산한다. 차례만 바뀌고 저장되는 값은 같아야 한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import { paperTask } from '../src/jobs/paper.js';
import { lifecycleTask } from '../src/jobs/lifecycle.js';
import { isFamilyBook } from '../src/strategies/family.js';
import { linkMembers } from '../src/core/members.js';
import { activeStrategies } from '../src/strategies/index.js';
import { DAY, dayT, isKrxBusinessDay } from '../src/core/calendar.js';

const E = 'etf_voltarget_v1', IDS = [E, 'krx_bh_v1', 'krx_etf_ma_v1', 'family_self_v1', 'family_mother_v1', 'family_self_v2', 'family_mother_v2'];
const seg = (from, id) => ({ from, at: from, id, name: id, why: '시험' });
const days = []; for (let t = dayT('2026-08-03'); days.length < 120; t += DAY) if (isKrxBusinessDay(t)) days.push(t);
function lab() {
  const DB = makeD1();
  const ins = DB.raw.prepare("INSERT INTO candles (market, tf, sym, t, o, h, l, c, v, src) VALUES ('krx','1d',?,?,?,?,?,?,1,'test')");
  const px = { 278530: 29000, 379800: 22000, 153130: 11000, '069500': 40000 };
  Object.entries(px).forEach(([sym, p0], k) => days.forEach((t, i) => { const c = Math.round(p0 * (1 + 0.0008 * i + 0.02 * Math.sin((i + k * 7) / 6))); ins.run(sym, t, c, c, c, c); }));
  const kv = { 'family:members': linkMembers(null, days[80] + DAY).state, 'family:follow': { v: 1, segs: [seg(days[80], E)] } };
  return { DB, env: { DB, MARKET_SIGNALS_ENABLED: 'false' }, kv };
}
const only = (kv) => activeStrategies(kv).filter((s) => IDS.includes(s.id));
const dump = (DB) => JSON.stringify([
  DB.raw.prepare('SELECT run_id, t, seq, sym, side, qty, price, fee FROM fills ORDER BY run_id, t, seq').all(),
  DB.raw.prepare('SELECT * FROM equity ORDER BY run_id, t').all(), DB.raw.prepare('SELECT id, state, start_after, last_t FROM runs ORDER BY id').all()]);

test('시세가 온 첫 회차에 지금의 가족 계좌 둘이 먼저, 그다음 나머지가 빠짐없이', async () => {
  const { env, kv } = lab();
  kv['ready:krx:1d'] = days[80]; await paperTask(env, kv, days[80] + DAY, { strategies: only(kv) });
  kv['ready:krx:1d'] = days[81];
  assert.deepEqual((await paperTask(env, kv, days[81] + DAY, { strategies: only(kv) })).sort(), ['family_mother_v2', 'family_self_v2']);
  const rest = []; for (let i = 0; i < 6; i++) rest.push(...await paperTask(env, kv, days[81] + DAY, { strategies: only(kv) }));
  assert.deepEqual(rest.sort(), [E, 'family_mother_v1', 'family_self_v1', 'krx_bh_v1', 'krx_etf_ma_v1'].sort()); // 옛 PC 봇 규칙 장부는 먼저가 아님
});

test('차례가 달라도 값은 같다: 가족 먼저 = 가족을 맨 나중(옛 차례)에 한 것 — 따르는 전략이 바뀌고 분배금이 들어와도', async () => {
  const go = async (famLast) => {
    const { DB, env, kv } = lab();
    const till = async (d, pick) => { for (let i = 0; i < 20; i++) if (!(await paperTask(env, kv, days[d] + DAY, { strategies: only(kv).filter(pick) })).length && i > 0) break; };
    for (let d = 80; d < 118; d++) {
      kv['ready:krx:1d'] = days[d];
      if (famLast) { await till(d, (s) => !isFamilyBook(s)); await till(d, isFamilyBook); } else await till(d, () => true);
      if (d === 90) kv['krx:dist'] = { v: 1, at: {}, items: [{ sym: '379800', rec: days[89], ex: days[88], pay: days[d] + DAY, amt: 60 }] };
      if (d === 100) kv['family:follow'].segs.push(seg(days[d], 'krx_etf_ma_v1'));
    }
    const st = JSON.parse(DB.raw.prepare("SELECT state FROM runs WHERE id = 'family_mother_v2:paper'").get().state);
    return { dump: dump(DB), dist: st.dist?.n || 0, n: DB.raw.prepare("SELECT COUNT(*) n FROM fills WHERE run_id = 'family_mother_v2:paper'").get().n };
  };
  const a = await go(false), b = await go(true);
  assert.ok(a.n > 1 && a.dist === 1, `체결 ${a.n} 분배 ${a.dist}`); // 시험 자료가 가족 계좌의 체결과 분배금을 정말로 지나감
  assert.equal(a.dump, b.dump);
});

for (const how of ['계산', '저장']) test(`가족 계좌의 ${how}이 실패해도 나머지 장부는 나아가고, 오류와 '어디까지 됐는지'가 올라온다`, async () => {
  const { DB, env, kv } = lab();
  kv['ready:krx:1d'] = days[80]; await paperTask(env, kv, days[80] + DAY, { strategies: only(kv) });
  kv['ready:krx:1d'] = days[81];
  const strategies = only(kv).map((s) => (how === '계산' && s.id === 'family_self_v2' ? { ...s, decide() { throw new Error('일부러'); } } : s));
  if (how === '저장') DB.raw.exec("CREATE TRIGGER no_self BEFORE UPDATE ON runs WHEN NEW.id = 'family_self_v2:paper' BEGIN SELECT RAISE(ABORT, '일부러'); END");
  const done = [];
  for (let i = 0; i < 6; i++) { const changed = []; await assert.rejects(paperTask(env, kv, days[81] + DAY, { strategies, changed }), /family_self_v2 .*일부러/); done.push(...changed); }
  assert.deepEqual(done.sort(), IDS.filter((x) => x !== 'family_self_v2').sort());
  const at = Object.fromEntries(DB.raw.prepare('SELECT strategy_id s, last_t t FROM runs').all().map((r) => [r.s, r.t]));
  for (const id of IDS) assert.equal(at[id], id === 'family_self_v2' ? null : days[81], id);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM equity WHERE run_id = 'family_self_v2:paper'").get().n, 0); // 반쯤 저장된 것 없음
});

test('같은 회차에 나아간 가족 계좌 둘 다 재생 일치 검사를 받는다', async () => {
  const { env, kv } = lab();
  kv['ready:krx:1d'] = days[80]; await paperTask(env, kv, days[80] + DAY, { strategies: only(kv) });
  kv['ready:krx:1d'] = days[81];
  const changed = await paperTask(env, kv, days[81] + DAY, { strategies: only(kv) });
  await lifecycleTask(env, kv, days[81] + DAY); // 첫 평가(모든 줄 만들기)
  kv['ready:krx:1d'] = days[82]; for (const k of Object.keys(kv)) if (k.startsWith('agree:')) delete kv[k];
  const c2 = await paperTask(env, kv, days[82] + DAY, { strategies: only(kv) });
  assert.deepEqual(c2.sort(), changed.sort());
  await lifecycleTask(env, kv, days[82] + DAY, { only: c2 });
  for (const id of c2) { assert.equal(kv[`agree:${id}`]?.checkedT, days[82], id); assert.equal(kv[`agree:${id}`].matched, kv[`agree:${id}`].total); }
});
