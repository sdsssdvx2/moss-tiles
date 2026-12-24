// ETF 분배금 받기(2026-12-24 #F-035). 출처 ETFro(KG제로인, https://etfro.com): 키 없음, 수집 허용, 출처 표기 부탁.
// 종목마다 하루 한 번, 한 틱에 한 종목. 받은 값은 운영 DB(kv 'krx:dist')에만 두고 공개 저장소에는 올리지 않는다(재배포 조건이 안 적혀 있음).
import { HOUR } from '../core/calendar.js';
import { mergeDist, distRowOk } from '../core/dist.js';
import { KRX_ETFS, CANDIDATE_ETFS } from '../config.js';
import { kvSetStmt, healthOk, healthErr } from '../db/store.js';

export const DIST_SYMS = Object.freeze([...Object.keys(KRX_ETFS), ...Object.keys(CANDIDATE_ETFS)]);
export const DIST_EVERY = 20 * HOUR, DIST_RETRY = 3 * HOUR;

export async function distTask(env, kv, now, { fetcher = fetch } = {}) {
  const ready = kv['ready:krx:1d'];
  if (!ready || String(env.DIST_ENABLED ?? 'true') === 'false') return false;
  const cur = kv['krx:dist'] || { v: 1, at: {}, items: [] };
  const sym = DIST_SYMS.filter((s) => (cur.at[s] || 0) <= now - DIST_EVERY).sort((a, b) => (cur.at[a] || 0) - (cur.at[b] || 0))[0];
  if (!sym) return false;
  let next;
  try {
    const res = await fetcher(`https://etfro.com/etf/${sym}.json`, { headers: { 'user-agent': 'family-invest-paper/2 (paper trading notes; one request per ETF per day)' } });
    if (!res.ok) throw new Error(`ETFRO_HTTP_${res.status}`);
    const j = JSON.parse(await res.text());
    if (String(j.code) !== sym || !Array.isArray(j.distributions?.recent) || (j.distributions.recent.length && !j.distributions.recent.some(distRowOk))) throw new Error('ETFRO_SHAPE');
    next = { v: 1, at: { ...cur.at, [sym]: now }, items: mergeDist(cur.items, sym, j.distributions.recent, ready).items };
    await env.DB.batch([kvSetStmt(env.DB, 'krx:dist', next)]);
    await healthOk(env.DB, 'dist:etfro');
  } catch (e) {
    next = { ...cur, at: { ...cur.at, [sym]: now - DIST_EVERY + DIST_RETRY } };
    await env.DB.batch([kvSetStmt(env.DB, 'krx:dist', next)]);
    await healthErr(env.DB, 'dist:etfro', e);
  }
  kv['krx:dist'] = next;
  return true;
}
