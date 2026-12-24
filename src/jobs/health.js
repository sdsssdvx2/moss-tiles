// Liveness / freshness report for the public /health endpoint (no money values, no error texts, no secrets).
// Used by an external morning health check: `ok:false` + `problems[]` means the paper lab has stalled.
import { DAY, HOUR, latestFinalKrxDay, latestFinalCryptoDay, latestFinalHour, isKrxBusinessDay, nextKrxBusinessDay, kstAt } from '../core/calendar.js';
import { kvSetStmt } from '../db/store.js';
import { candidateStrategies } from '../strategies/candidates.js';
import { CANDIDATE_ETFS, KRX_STOCKS } from '../config.js';

export const HEALTH_KEYS = ['tick:last', 'tick:lastErr', 'ready:krx:1d', 'ready:crypto:1d', 'ready:crypto:1h', 'lc:at', 'lc:fullAt', 'lc:fullTry', 'candidates:released', 'krx:cur', 'ai:at', 'ai:okAt'];
const FULL_STALE = 12 * HOUR; // full pass is due every 6h
const TICK_STALE = 30 * 60;  // cron runs every 10 min
const ERR_RECENT = 6 * HOUR; // a task error newer than this is reported
const AI_STALE = 36 * HOUR; // AI runs every 6h: ~6 failed runs in a row (all free models down/removed) is reported

/** KRX business days strictly after `from` up to and including `to`. */
function krxLag(from, to) {
  if (!from) return null;
  let n = 0;
  for (let t = from + DAY; t <= to && n < 60; t += DAY) if (isKrxBusinessDay(t)) n++;
  return n;
}

/**
 * 2026-12-25 #F-046: 국내 하루 시세가 '왔어야 하는데 아직 없는' 때인가. 공식 자료는 그 거래일 다음 날 08:40쯤, 안 오면 15시부터 다른 곳에서 받는다
 * → 오류 없이 빈 답만 왔을 때는 다음 날 16시부터 늦은 것으로 본다(오류가 난 것은 failMatters가 08시부터 말한다).
 */
export const KRX_DUE_HOUR = 16;
export function krxPriceDue(ready, now) {
  if (!ready) return true;
  const D = nextKrxBusinessDay(ready);
  return D <= latestFinalKrxDay(now) && now >= kstAt(D + DAY, KRX_DUE_HOUR);
}
/**
 * 출처의 마지막 실패(data_health 한 줄)를 지금 말할 일인가. 공식 KRX 하루 시세만 가린다: 기다리는 날의 자료가 나올 때(다음 날 08시) 전의 실패는
 * 어차피 자료가 없을 때 난 것이라 말하지 않는다. 08시 뒤의 실패와 인증 오류(시각과 무관)는 그대로 말한다.
 */
export function failMatters(h, ready, now) {
  if (!/^krx:(etf|stock)$/.test(h.source) || !ready || String(h.err || '') === 'KRX_AUTH') return true;
  const D = nextKrxBusinessDay(ready);
  return D <= latestFinalKrxDay(now) && h.last_err >= kstAt(D + DAY, 8);
}

/** Task names only (the part before ':ERR:'), never the error text. */
export const errTasks = (log = []) => [...new Set(log.filter((x) => String(x).includes(':ERR')).map((x) => String(x).split(':ERR')[0]))];

export function healthReport(kv, healthRows, now) {
  const tick = kv['tick:last'] || null;
  const lastErr = kv['tick:lastErr'] || null;
  const problems = [];
  const tickAgeMin = tick?.t ? Math.round((now - tick.t) / 60) : null;
  if (tickAgeMin == null) problems.push('tick:none');
  else if (now - tick.t > TICK_STALE) problems.push(`tick:stale:${tickAgeMin}m`);
  // KRX: the official daily file arrives next morning, so a lag of 1 business day is normal
  const krxLagDays = krxLag(kv['ready:krx:1d'], latestFinalKrxDay(now));
  if (krxLagDays == null || krxLagDays >= 2) problems.push(`krx1d:lag:${krxLagDays ?? 'none'}`);
  // 공개된 사전 등록 후보 장부가 자기 종목(후보용 새 ETF) 수집이 멈춰 2거래일 넘게 서 있으면 보고(조용히 멈추지 않게)
  for (const s of candidateStrategies(kv['candidates:released'])) {
    const late = (s.universe || []).filter((x) => x in CANDIDATE_ETFS);
    if (!late.length || !kv['ready:krx:1d']) continue;
    const lag = krxLag(Math.min(...late.map((x) => kv['krx:cur']?.[x] || 0)) || null, kv['ready:krx:1d']);
    if (lag == null || lag >= 2) problems.push(`candidate:lag:${s.id}:${lag ?? 'none'}`);
  }
  // 공식 API가 끝난 뒤 주식(공공데이터포털)은 하루 늦는 것이 보통이고, 거래정지·포털 장애 때 이틀까지 더 기다림 → 4거래일 넘게 서 있으면 보고
  const st = Object.keys(KRX_STOCKS).map((x) => kv['krx:cur']?.[x]).filter(Boolean);
  const stLag = st.length && kv['ready:krx:1d'] ? krxLag(Math.min(...st), kv['ready:krx:1d']) : 0;
  if (stLag == null || stLag >= 4) problems.push(`candidate:lag:krx_stock:${stLag ?? 'none'}`);
  const c1d = kv['ready:crypto:1d'];
  const crypto1dLagDays = c1d ? Math.round((latestFinalCryptoDay(now) - c1d) / DAY) : null;
  if (crypto1dLagDays == null || crypto1dLagDays >= 2) problems.push(`crypto1d:lag:${crypto1dLagDays ?? 'none'}`);
  const c1h = kv['ready:crypto:1h'];
  const crypto1hLagHours = c1h ? Math.round((latestFinalHour(now) - c1h) / HOUR) : null;
  if (crypto1hLagHours == null || crypto1hLagHours >= 4) problems.push(`crypto1h:lag:${crypto1hLagHours ?? 'none'}`);
  const recentErr = lastErr?.t && now - lastErr.t < ERR_RECENT ? lastErr : null;
  if (recentErr) problems.push(`task:error:${recentErr.tasks.join(',')}`);
  const failing = (healthRows || []).filter((r) => r.last_err && r.last_err > (r.last_ok || 0) && now - r.last_err < DAY);
  const failingSources = failing.map((r) => r.source);
  // a failing optional feed (news, fear&greed) is shown but is not a stall by itself
  for (const r of failing) if (/^(upbit:1[dh]|krx:|naver|datagokr$)/.test(r.source) && failMatters(r, kv['ready:krx:1d'], now)) problems.push(`source:${r.source}`);
  // 오류 없이 빈 답만 와도 올 때(다음 날 16시)가 지났으면 늦은 것(#F-046 레드팀 ③)
  if (krxLagDays === 1 && krxPriceDue(kv['ready:krx:1d'], now) && !problems.some((p) => p.startsWith('source:krx:'))) problems.push('krx1d:due');
  // 2026-12-13 (#F-025): AI가 계속 실패하면 장부는 안전 쪽(새 매수 0.5배·보류)으로 조용히 돌기만 함 → 여기서 보고.
  // 첫 성공(ai:okAt) 전에는 판정하지 않음(배포 직후 거짓 경보 방지).
  const aiOkAt = kv['ai:okAt'] || null;
  const aiOkAgeHours = aiOkAt ? Math.round((now - aiOkAt) / HOUR) : null;
  if (aiOkAt && (kv['ai:at'] || 0) > aiOkAt && now - aiOkAt > AI_STALE) problems.push(`ai:fail:${aiOkAgeHours}h`);
  // full lifecycle pass (automatic decision / weekly conclusion): only judged once a tick has tried one
  const fullAt = kv['lc:fullAt'] || null;
  const fullPassAgeHours = fullAt ? Math.round((now - fullAt) / HOUR) : null;
  if (kv['lc:fullTry']) {
    if (!fullAt && now - kv['lc:fullTry'] > HOUR) problems.push('lifecycle:full:none');
    else if (fullAt && now - fullAt > FULL_STALE) problems.push(`lifecycle:full:stale:${fullPassAgeHours}h`);
  }
  return {
    ok: problems.length === 0, problems,
    checks: { tickAgeMin, krxLagDays, crypto1dLagDays, crypto1hLagHours, failingSources,
      lastErrorAt: lastErr?.t || null, lastErrorTasks: lastErr?.tasks || [], lifecycleAgeHours: kv['lc:at'] ? Math.round((now - kv['lc:at']) / HOUR) : null, fullPassAgeHours, aiOkAgeHours },
  };
}

export async function loadHealth(env, now) {
  const marks = HEALTH_KEYS.map(() => '?').join(',');
  const [{ results: kvRows }, { results: hRows }] = await Promise.all([
    env.DB.prepare(`SELECT k, v FROM kv WHERE k IN (${marks})`).bind(...HEALTH_KEYS).all(),
    env.DB.prepare('SELECT source, last_ok, last_err, err FROM data_health').all(),
  ]);
  const kv = {};
  for (const r of kvRows) { try { kv[r.k] = JSON.parse(r.v); } catch { kv[r.k] = r.v; } }
  return healthReport(kv, hRows, now);
}

/** Statements recording the tick heartbeat (+ last task error). One or two small kv writes per tick. */
export function heartbeatStmts(db, now, log) {
  const tasks = errTasks(log);
  const stmts = [kvSetStmt(db, 'tick:last', { t: now, log: (log || []).map((x) => String(x).split(':ERR')[0] + (String(x).includes(':ERR') ? ':ERR' : '')).slice(0, 20) })];
  // error texts stay in D1 for the owner (never returned by /health)
  if (tasks.length) stmts.push(kvSetStmt(db, 'tick:lastErr', { t: now, tasks, detail: (log || []).filter((x) => String(x).includes(':ERR')).map((x) => String(x).slice(0, 160)) }));
  return stmts;
}
