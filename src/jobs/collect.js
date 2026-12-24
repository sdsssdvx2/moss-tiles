// Incremental market-data collection. Small batches per cron tick (Workers Free: 10 ms CPU,
// 50 external subrequests). Coverage cursors live in kv (no full-table scans: D1 free tier
// enforces daily row-read limits).
import { DAY, HOUR, latestFinalCryptoDay, latestFinalHour, latestFinalKrxDay, nextKrxBusinessDay, prevKrxBusinessDay, kstAt, dayT } from '../core/calendar.js';
import { fetchUpbitCandles, finalOnly, fetchUpbitTop } from '../data/upbit.js';
import { fetchKrxDay, fetchNaverDaily, fetchDataGoKrHistory, fetchDataGoKrEtfDay } from '../data/krx.js';
import { candleStmts, kvSetStmt, eventStmt, healthOk, healthErr } from '../db/store.js';
import { CRYPTO_CORE, KRX_ETFS, KRX_STOCKS, CANDIDATE_ETFS, krxMeta, CRYPTO_MAX, RETENTION, ETF_NAV_UNIVERSE } from '../config.js';

export function cryptoUniverse(kv) {
  const u = kv['crypto:universe'];
  return Array.isArray(u) && u.length ? u : CRYPTO_CORE;
}
/** 기존 장부가 쓰는 종목: 이것만 수집 진행 조건(ready:krx:1d)과 공식 API 날짜 커서를 정한다. */
export const coreKrxCodes = () => [...Object.keys(KRX_ETFS), ...Object.keys(KRX_STOCKS)];
/** 수집 대상 전체: 후보용 새 ETF는 맨 뒤(틱당 대체 수집 몫에서 기존 종목이 먼저). */
const isCandidateCode = (c) => c in CANDIDATE_ETFS && !(c in KRX_ETFS) && !(c in KRX_STOCKS);
export const krxCodes = () => [...coreKrxCodes(), ...Object.keys(CANDIDATE_ETFS).filter(isCandidateCode)];
/** 후보 종목의 수집 실패는 'cand:' 출처로 기록 → /health 는 보여 주기만 하고 멈춤 경보로 세지 않는다(health.js 정규식 밖). */
const srcFor = (src, c) => (isCandidateCode(c) ? `cand:${src}` : src);

function covKey(market, tf) { return `cov:${market}:${tf}`; }
function mergeCov(cov, sym, bars) {
  if (!bars.length) return;
  const c = cov[sym] || { min: bars[0].t, max: bars[bars.length - 1].t };
  c.min = Math.min(c.min, bars[0].t); c.max = Math.max(c.max, bars[bars.length - 1].t);
  cov[sym] = c;
}

/**
 * 자료 이상치 점검(2026-11-18): 국내 1배 ETF가 하루 ±15%, 개별주가 ±30%(가격제한폭) 넘게 움직이면 경고.
 * 비공식(네이버) 자료면 KRX 공식 종가(etf_bydd_trd → signals 'etf_nav'.note.c)와 대조한다. 자료를 고치지는 않는다:
 * 2026-07-31 KODEX 200TR +22.1%는 KRX 공식 종가 38,810원 = 네이버 38,810원, NAV +20%로 실제 시세였다.
 * Pure part: returns null or {ret, limit}.
 */
export function jumpCheck(prevClose, bar, { etf = false } = {}) {
  if (!(prevClose > 0) || !(bar?.c > 0)) return null;
  const ret = bar.c / prevClose - 1, limit = etf ? 0.15 : 0.30;
  return Math.abs(ret) > limit ? { ret, limit } : null;
}
async function jumpEvents(env, kv, sym, bars, src) {
  const recent = Date.now() / 1000 - 10 * DAY; // only fresh bars (backfills of old history would spam)
  if (!bars.length || bars[bars.length - 1].t < recent) return [];
  const prev = await env.DB.prepare("SELECT c FROM candles WHERE market = 'krx' AND tf = '1d' AND sym = ? AND t < ? ORDER BY t DESC LIMIT 1").bind(sym, bars[0].t).first();
  const out = [];
  let pc = prev?.c;
  for (const b of bars) {
    const j = b.t >= recent && jumpCheck(pc, b, { etf: !!krxMeta[sym]?.etf });
    pc = b.c;
    const key = `jump:${sym}:${b.t}`;
    if (!j || kv[key]) continue;
    kv[key] = 1;
    let check = src === 'krx' ? 'KRX 공식 자료 기준 → 실제 급변으로 봄' : 'KRX 공식 종가와 대조 필요';
    if (src !== 'krx') {
      const nav = await env.DB.prepare("SELECT note FROM signals WHERE kind = 'etf_nav' AND sym = ? AND t = ?").bind(sym, b.t).first().catch(() => null);
      let oc = null; try { oc = JSON.parse(nav?.note || 'null')?.c; } catch (_) {}
      if (oc > 0) check = Math.abs(oc / b.c - 1) < 0.005 ? `KRX 공식 종가(${oc.toLocaleString('ko-KR')}원)와 일치 → 실제 시세` : `⚠️ KRX 공식 종가 ${oc.toLocaleString('ko-KR')}원과 다름 → 자료 오류 가능`;
    }
    const d = new Date(b.t * 1000).toISOString().slice(0, 10);
    out.push(kvSetStmt(env.DB, key, 1), env.DB.prepare('INSERT INTO events (t, kind, strategy_id, message, notified) VALUES (?,?,?,?,0)')
      .bind(Math.floor(Date.now() / 1000), 'data_warn', null, `[자료 점검] ${krxMeta[sym]?.name || sym} ${d} 하루 ${(j.ret * 100).toFixed(1)}% (기준 ±${Math.round(j.limit * 100)}%, 출처 ${src}): ${check}`));
  }
  return out;
}

/** Write bars + updated coverage atomically (one D1 batch = one query). */
async function store(env, kv, market, tf, sym, bars, src, extra = [], { keep = false } = {}) {
  const cov = kv[covKey(market, tf)] || (kv[covKey(market, tf)] = {});
  mergeCov(cov, sym, bars);
  if (market === 'krx' && tf === '1d') { try { extra = [...extra, ...(await jumpEvents(env, kv, sym, bars, src))]; } catch (_) {} }
  const stmts = [...candleStmts(env.DB, market, tf, sym, bars, src, { keep }), kvSetStmt(env.DB, covKey(market, tf), cov), ...extra];
  for (let i = 0; i < stmts.length; i += 500) await env.DB.batch(stmts.slice(i, i + 500));
}

/** ETF NAV snapshots -> signals(kind 'etf_nav'). value = NAV, note = {c, tv, na} JSON. Research data only. */
export function navStmts(db, dayLabelT, navs) {
  const ins = db.prepare('INSERT OR REPLACE INTO signals (sym, t, kind, value, note) VALUES (?,?,?,?,?)');
  return Object.entries(navs || {}).map(([code, n]) => ins.bind(code, dayLabelT, 'etf_nav', n.nav, JSON.stringify({ c: n.c, tv: n.tv, na: n.na })));
}

const failKey = (src, sym) => `fail:${src}:${sym}`;
function inBackoff(kv, src, sym, now) { return (kv[failKey(src, sym)] || 0) > now; }

// ---------------- crypto ----------------
export async function cryptoCandlesTask(env, kv, now, tf, { perTick = 4, fetcher = fetch } = {}) {
  const universe = cryptoUniverse(kv);
  const target = tf === '1d' ? latestFinalCryptoDay(now) : latestFinalHour(now);
  const step = tf === '1d' ? DAY : HOUR;
  const cov = kv[covKey('crypto', tf)] || {};
  const stale = universe.filter((s) => (!cov[s] || cov[s].max < target) && !inBackoff(kv, 'upbit', s, now))
    .sort((a, b) => (cov[a]?.max || 0) - (cov[b]?.max || 0));
  const src = `upbit:${tf}`;
  let did = 0;
  for (const sym of stale.slice(0, perTick)) {
    try {
      const need = cov[sym] ? Math.ceil((target - cov[sym].max) / step) + 1 : 200;
      const bars = finalOnly(await fetchUpbitCandles(fetcher, sym, tf, { count: Math.min(200, need + 1) }), tf, now);
      await store(env, kv, 'crypto', tf, sym, bars, 'upbit');
      did++;
    } catch (e) {
      await healthErr(env.DB, src, e);
      kv[failKey('upbit', sym)] = now + 30 * 60;
      await env.DB.batch([kvSetStmt(env.DB, failKey('upbit', sym), kv[failKey('upbit', sym)])]);
    }
  }
  if (did) await healthOk(env.DB, src);
  // readiness: BTC present and >=80% of the universe updated, or 3h grace for stragglers.
  const c2 = kv[covKey('crypto', tf)] || {};
  const upd = universe.filter((s) => c2[s]?.max >= target).length;
  const graceOver = now > target + step + 3 * HOUR;
  const readyKey = `ready:crypto:${tf}`;
  if ((c2['KRW-BTC']?.max >= target) && (upd >= Math.ceil(universe.length * 0.8) || graceOver) && (kv[readyKey] || 0) < target) {
    kv[readyKey] = target;
    await env.DB.batch([kvSetStmt(env.DB, readyKey, target)]);
  }
  return did > 0;
}

export async function cryptoBackfillTask(env, kv, now, tf, { perTick = 2, fetcher = fetch } = {}) {
  const universe = cryptoUniverse(kv);
  const days = tf === '1d' ? Number(env.CRYPTO_BACKFILL_DAYS || 1100) : RETENTION.hourlyDays;
  const floor = now - days * DAY;
  const cov = kv[covKey('crypto', tf)] || {};
  const todo = universe.filter((s) => cov[s] && cov[s].min > floor && !kv[`bf:crypto:${tf}:${s}`]);
  let did = 0;
  for (const sym of todo.slice(0, perTick)) {
    try {
      const bars = await fetchUpbitCandles(fetcher, sym, tf, { count: 200, toSec: cov[sym].min + (tf === '1d' ? 9 * HOUR : 0) });
      const older = bars.filter((b) => b.t < cov[sym].min && b.t >= floor);
      const extra = older.length < 5 ? [kvSetStmt(env.DB, `bf:crypto:${tf}:${sym}`, 1)] : [];
      if (extra.length) kv[`bf:crypto:${tf}:${sym}`] = 1;
      await store(env, kv, 'crypto', tf, sym, older, 'upbit', extra);
      did++;
    } catch (e) { await healthErr(env.DB, `upbit:${tf}`, e); break; }
  }
  return did > 0;
}

export async function cryptoUniverseTask(env, kv, now, { fetcher = fetch } = {}) {
  if ((kv['crypto:universe:at'] || 0) > now - 7 * DAY) return false;
  try {
    const top = await fetchUpbitTop(fetcher, 10);
    const u = [...new Set(['KRW-BTC', 'KRW-ETH', ...top])].slice(0, CRYPTO_MAX);
    kv['crypto:universe'] = u; kv['crypto:universe:at'] = now;
    await env.DB.batch([kvSetStmt(env.DB, 'crypto:universe', u), kvSetStmt(env.DB, 'crypto:universe:at', now)]);
    await healthOk(env.DB, 'upbit:universe');
  } catch (e) {
    kv['crypto:universe:at'] = now - 7 * DAY + 6 * HOUR; // retry in 6h
    await env.DB.batch([kvSetStmt(env.DB, 'crypto:universe:at', kv['crypto:universe:at'])]);
    await healthErr(env.DB, 'upbit:universe', e);
  }
  return true;
}

/** 오래된 1시간 봉 지우기. 종목을 기본 키로 하나씩 찾아 종목마다 오래된 범위만 읽는다(예전엔 1시간 봉 전체를 훑음, 지우는 줄은 같음). */
export const PRUNE_HOURLY_SQL = `DELETE FROM candles WHERE market = 'crypto' AND tf = '1h' AND t < ?1 AND sym IN (
  WITH RECURSIVE s(sym) AS (
    SELECT MIN(sym) FROM candles WHERE market = 'crypto' AND tf = '1h'
    UNION ALL SELECT (SELECT MIN(c.sym) FROM candles c WHERE c.market = 'crypto' AND c.tf = '1h' AND c.sym > s.sym) FROM s WHERE s.sym IS NOT NULL)
  SELECT sym FROM s WHERE sym IS NOT NULL)`;

export async function pruneHourlyTask(env, kv, now) {
  if ((kv['prune:at'] || 0) > now - DAY) return false;
  await env.DB.batch([
    env.DB.prepare(PRUNE_HOURLY_SQL).bind(now - (RETENTION.hourlyDays + 5) * DAY),
    env.DB.prepare("DELETE FROM equity WHERE run_id LIKE '%:paper' AND t < ? AND run_id IN (SELECT id FROM runs WHERE strategy_id LIKE '%1h%')").bind(now - 400 * DAY),
    env.DB.prepare('DELETE FROM owner_sessions WHERE expires_at < ?').bind(now),
    kvSetStmt(env.DB, 'prune:at', now),
  ]);
  kv['prune:at'] = now;
  return true;
}

// ---------------- KRX ----------------
const allowNaver = (env) => String(env.ALLOW_UNOFFICIAL_NAVER ?? 'true') !== 'false';

// 2026-12-13 (#F-026): KRX Open API는 2027-01-29까지만 됨(12-25부터 키 새로 받기·연장 중단, 같은 자료는 data.go.kr).
// 전에는 키가 있으면 공식이 실패해도 대체(네이버)를 다음 날 15시까지 기다려 08:40 글이 하루 묵었다.
// 이제: 끝 날짜가 지났거나, 인증 오류 한 번 또는 서로 다른 영업일 2일 연속 실패면 공식 길을 7일 끄고(kv 'krx:off') 바로 대체.
export const KRX_OPENAPI_END = '2027-01-29';
export const KRX_OFF_FOR = 7 * DAY;
export function krxOpenApiEnded(env, now) {
  const end = String(env.KRX_OPENAPI_END || KRX_OPENAPI_END);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return false;
  return now >= kstAt(dayT(end) + DAY, 0); // 그날 KST 끝까지는 씀
}
export function krxOfficialOn(env, kv, now) {
  return !!env.KRX_AUTH_KEY && !krxOpenApiEnded(env, now) && !((kv['krx:off'] || 0) > now);
}
const hasFallback = (env) => allowNaver(env) || !!env.DATA_GO_KR_KEY;
/** 사람 말 알림(비전문가용). 대체 길이 있으면 '할 일 없음', 없으면 '시세가 멈춤'. */
export function krxSwitchText(env, why) {
  if (!hasFallback(env)) return `⚠️ 국내 시세가 멈췄어요: 한국거래소 공식 자료가 ${why} 대신 받을 곳이 꺼져 있어요(설정 ALLOW_UNOFFICIAL_NAVER). 가짜 돈 장부의 국내 종목은 새 가격 없이 멈춰 있어요.`;
  const where = allowNaver(env) ? '네이버 공개 차트' : '공공데이터포털';
  return `📡 국내 시세 받는 곳을 바꿨어요: 한국거래소 공식 자료가 ${why} 이제 ${where}에서 받아요. 따로 하실 일은 없고, 가짜 돈 장부와 주간 연구는 평소처럼 돌아요. ${env.DATA_GO_KR_KEY ? '개별 주식 종가와 연구용 자료(ETF 가격과 실제 가치의 차이)는 공공데이터포털에서 하루 늦게 이어 받아요.' : '연구용 자료 하나(ETF 가격과 실제 가치의 차이)만 쉬어요.'}`;
}

/**
 * Daily KRX update. Strategy:
 *  1) Official KRX Open API (if KRX_AUTH_KEY, until KRX_OPENAPI_END, not while kv 'krx:off'): one request per day for all ETFs (+ stocks).
 *  2) Symbols still missing -> Naver public chart, then 공공데이터포털 (DATA_GO_KR_KEY) if Naver fails/off.
 *  ready:krx:1d advances only when every core symbol has been checked for the target day.
 */
export async function krxDailyTask(env, kv, now, { perTick = 6, fetcher = fetch } = {}) {
  const target = latestFinalKrxDay(now);
  const codes = krxCodes();
  const core = coreKrxCodes();
  const cur = kv['krx:cur'] || {};
  const officialOn = krxOfficialOn(env, kv, now);
  const officialCovers = (c) => krxOfficialOn(env, kv, now) && (krxMeta[c].etf || !(kv['krx:stock:off'] > now)); // 틱 안에서 꺼지면 바로 대체
  // 종목이 기다리는 날 = 마지막으로 모은 날의 다음 영업일(달력이 놓친 휴장일에 걸려도 하루만 기다림, #F-026 레드팀 ③)
  const dueDay = (c) => (cur[c] ? Math.min(target, nextKrxBusinessDay(cur[c])) : target);
  // 2026-12-24 (#F-038): 네이버의 주식 종가는 시간외·대체거래소까지 끝난 값이라 공식 종가와 거의 늘 다르다(ETF는 같음).
  // 공식 길이 끊겼고 공공데이터포털 키가 있으면 주식은 그쪽 공식 종가(다음 영업일 13시 뒤)로 받고, 그다음 영업일 18시까지 안 오면 네이버.
  // 그동안 주식을 안 쓰는 장부는 기다리지 않는다(주식을 쓰는 장부는 paper.js readyFor가 종목 커서로 묶음).
  const stk = (c) => !krxMeta[c].etf && !!env.DATA_GO_KR_KEY;
  const portal = (c) => stk(c) && !officialCovers(c);
  const portalAt = (c, h) => kstAt(nextKrxBusinessDay(dueDay(c)), h);
  // 공식이 끊긴 뒤 ETF의 '늦음'은 포털에도 그날이 올라왔을 때(다음 영업일 18시)부터: 달력으로 하루만 기다리면 금요일 저녁
  // 네이버가 안 될 때 토요일 15시에 봉 없이 넘어가, 장부가 금요일을 영영 건너뛰었다(2026-12-24 레드팀).
  const late = (c) => now > (portal(c) ? kstAt(nextKrxBusinessDay(nextKrxBusinessDay(dueDay(c))), 18)
    : !officialCovers(c) && env.DATA_GO_KR_KEY ? portalAt(c, 18) : kstAt(dueDay(c) + DAY, 15));
  const fallbackDue = (c) => (cur[c] || 0) < target && !inBackoff(kv, 'krxfb', c, now) && (portal(c) ? now >= portalAt(c, 13) : !officialCovers(c) || late(c));
  // 기존 종목이 다 모였으면 끝. 단, 후보용 새 ETF가 아직 대체 수집 차례면 그것만 계속(실패 종목은 30분 쉼)
  if ((kv['ready:krx:1d'] || 0) >= target && !codes.some((c) => (!core.includes(c) || portal(c)) && fallbackDue(c))) return false;
  const cov = kv['cov:krx:1d'] || {};
  let did = false;
  const extraStmts = [];
  // 2026-12-25 #F-046 레드팀 ②: 주식 쪽만 실패하면 ETF 셈에 안 잡혀 끝없이 조용했다(그동안 주식 봉은 네이버 값). 같은 기준으로 따로 센다.
  const stockOff = (why) => {
    kv['krx:stock:off'] = now + KRX_OFF_FOR; extraStmts.push(kvSetStmt(env.DB, 'krx:stock:off', kv['krx:stock:off']));
    if (kv['krx:stock:notice'] || kv['krx:offNotice']) return; // 공식 길 전체가 끊긴 알림이 이미 나갔으면 주식만 바뀌었다는 말은 틀림
    kv['krx:stock:notice'] = now;
    extraStmts.push(kvSetStmt(env.DB, 'krx:stock:notice', now), eventStmt(env.DB, { t: now, kind: 'self_check', message: `📡 개별 주식 시세 받는 곳을 바꿨어요: 한국거래소 공식 자료가 ${why} 이제 ${env.DATA_GO_KR_KEY ? '공공데이터포털(하루 늦음)' : '네이버 공개 차트'}에서 받아요. ETF는 그대로예요. 따로 하실 일은 없어요.` }));
  };
  const countStockFail = (why) => {
    if (now < kstAt(D0() + DAY, 8)) return;
    const f = kv['krx:sfails'] || { n: 0 }, nf = f.d === D0() ? f : { n: (f.n || 0) + 1, d: D0() };
    kv['krx:sfails'] = nf; extraStmts.push(kvSetStmt(env.DB, 'krx:sfails', nf));
    if (nf.n >= 2 && hasFallback(env)) stockOff(why);
  };
  let D0 = () => target;
  const notifyOnce = (why) => { // 공식 길이 끊긴 일 하나에 알림 한 번(다시 성공하면 지워짐)
    if (kv['krx:offNotice']) return;
    kv['krx:offNotice'] = now;
    extraStmts.push(kvSetStmt(env.DB, 'krx:offNotice', now), eventStmt(env.DB, { t: now, kind: 'self_check', message: krxSwitchText(env, why) }));
  };

  if (env.KRX_AUTH_KEY && krxOpenApiEnded(env, now)) notifyOnce(`${String(env.KRX_OPENAPI_END || KRX_OPENAPI_END)}로 서비스가 끝나서`);

  if (officialOn) {
    const minCur = Math.min(...core.filter(officialCovers).map((c) => cur[c] || 0)); // 후보 종목이 늦어도 공식 API 날짜는 기존 종목 기준(포털로 받는 주식이 늦어도 ETF 날짜는 안 묶임)
    const D = minCur ? nextKrxBusinessDay(minCur) : target;
    D0 = () => D;
    const tryKey = `krx:try:${D}`;
    // ETF 공식 실패 셈: 자료가 나왔어야 할 때(D+1 08시 뒤)만, 같은 날 재시도는 한 번으로. 대체 길이 없으면 끄지 않음(레드팀 ②).
    const countFail = (auth, why) => {
      if (!auth && now < kstAt(D + DAY, 8)) return false;
      const f = kv['krx:fails'] || { n: 0 };
      const nf = f.d === D ? { ...f } : { n: (f.n || 0) + 1, d: D };
      kv['krx:fails'] = nf; extraStmts.push(kvSetStmt(env.DB, 'krx:fails', nf));
      if (!(auth || nf.n >= 2) || !hasFallback(env)) return false;
      kv['krx:off'] = now + KRX_OFF_FOR; extraStmts.push(kvSetStmt(env.DB, 'krx:off', kv['krx:off']));
      notifyOnce(why);
      return true;
    };
    if (D <= target && (kv[tryKey] || 0) < now - 50 * 60) {
      kv[tryKey] = now; extraStmts.push(kvSetStmt(env.DB, tryKey, now));
      for (const kind of ['etf', 'stock']) {
        if (kind === 'stock' && kv['krx:stock:off'] > now) continue;
        const want = codes.filter((c) => (kind === 'etf') === !!krxMeta[c].etf && (cur[c] || 0) < D);
        if (!want.length) continue;
        let got;
        try {
          got = await fetchKrxDay(fetcher, env.KRX_AUTH_KEY, kind, D, want, kind === 'etf' ? ETF_NAV_UNIVERSE : null);
        } catch (e) {
          await healthErr(env.DB, `krx:${kind}`, e);
          const auth = String(e.message) === 'KRX_AUTH';
          if (kind === 'stock') { if (auth) stockOff('인증 오류로 끊겨서'); else countStockFail('며칠째 안 와서'); }
          if (kind === 'etf' && countFail(auth, auth ? '인증 오류로 끊겨서' : '며칠째 안 와서')) break; // 주식 쪽도 건너뜀 — 아래 대체가 바로 채움
          continue;
        }
        const { bars, navs, empty } = got;
        did = true;
        if (empty) {
          // 2026-12-25 #F-046: 아직 안 나온 날의 빈 답은 '서버가 정상으로 답함' → 앞서 난 실패 표시를 지운다(밤에 한 번 난 307이 다음 자료까지 경고로 남았음).
          // 나왔어야 할 때(다음 날 10시 뒤)의 빈 답은 정상으로 치지 않는다.
          if (now < kstAt(D + DAY, 10)) await healthOk(env.DB, `krx:${kind}`);
          // Not yet published (T+1 morning) or a closure the calendar missed. After D+1 15:00 KST treat as no session —
          // 단 대체 길이 있으면 '확인함'으로 넘기지 않고 대체가 채우게 둠(#F-026: 서비스가 빈 응답만 주면 봉이 소리 없이 빔).
          if (now > kstAt(D + DAY, 15) && !hasFallback(env)) for (const c of want) cur[c] = Math.max(cur[c] || 0, D);
          // 영업일인데 D+1 10시 뒤에도 비면 실패로 셈(서비스가 빈 응답으로 죽는 경우, 레드팀 ④)
          if (kind === 'stock' && now > kstAt(D + DAY, 10)) countStockFail('빈 자료만 줘서');
          if (kind === 'etf' && now > kstAt(D + DAY, 10) && countFail(false, '빈 자료만 줘서')) break;
          continue;
        }
        try { // 저장 오류는 KRX 실패로 세지 않음(레드팀 ⑥)
          for (const [c, b] of Object.entries(bars)) { await store(env, kv, 'krx', '1d', c, [b], 'krx'); cur[c] = Math.max(cur[c] || 0, D); }
          if (kind === 'etf') {
            extraStmts.push(...navStmts(env.DB, D, navs));
            if (Object.keys(navs || {}).length && !kv['nav:first']) { kv['nav:first'] = D; extraStmts.push(kvSetStmt(env.DB, 'nav:first', D)); }
          }
          // a symbol absent from a non-empty official day (trading halt) is considered checked
          for (const c of want) cur[c] = Math.max(cur[c] || 0, D);
          await healthOk(env.DB, `krx:${kind}`);
        } catch (e) { await healthErr(env.DB, `krx:${kind}`, e); continue; }
        if (kind === 'stock' && (kv['krx:sfails']?.n || kv['krx:stock:notice'])) {
          kv['krx:sfails'] = { n: 0 }; kv['krx:stock:notice'] = 0;
          extraStmts.push(kvSetStmt(env.DB, 'krx:sfails', kv['krx:sfails']), kvSetStmt(env.DB, 'krx:stock:notice', 0));
        }
        if (kind === 'etf' && (kv['krx:fails']?.n || kv['krx:offNotice'])) {
          kv['krx:fails'] = { n: 0 }; kv['krx:offNotice'] = 0;
          extraStmts.push(kvSetStmt(env.DB, 'krx:fails', kv['krx:fails']), kvSetStmt(env.DB, 'krx:offNotice', 0));
        }
      }
    }
  }

  // Per-symbol fallbacks for anything the official path did not cover (or no key).
  const fallback = codes.filter(fallbackDue)
    .sort((a, b) => portal(a) - portal(b) || (portal(a) ? (cur[a] || 0) - (cur[b] || 0) : 0)); // 포털 주식은 맨 뒤(막혔을 때 ETF가 안 밀리게), 그중 늦은 종목부터(계속 막히면 끝의 몇 개가 굶지 않게)
  for (const c of fallback.slice(0, perTick)) {
    let src = allowNaver(env) ? 'naver' : 'datagokr';
    try {
      let bars;
      // #F-026: 네이버 먼저(그날 16:40부터 있음). data.go.kr(다음 영업일 13시 뒤)은 네이버가 꺼졌거나 실패할 때만.
      const viaDataGoKr = () => fetchDataGoKrHistory(fetcher, env.DATA_GO_KR_KEY, c, krxMeta[c].etf, Math.max((cov[c]?.max || target - 40 * DAY) - 5 * DAY, target - 60 * DAY), target);
      if (portal(c) && !(late(c) && allowNaver(env))) {
        src = 'datagokr'; bars = await viaDataGoKr();
      } else if (allowNaver(env)) {
        const count = cov[c] ? Math.min(60, Math.ceil((target - cov[c].max) / DAY) + 3) : 400;
        try { bars = await fetchNaverDaily(fetcher, c, count); } catch (e) {
          if (!env.DATA_GO_KR_KEY) throw e;
          await healthErr(env.DB, srcFor('naver', c), e);
          src = 'datagokr'; bars = await viaDataGoKr();
        }
      } else if (env.DATA_GO_KR_KEY) {
        bars = await viaDataGoKr();
      } else break;
      const upTo = stk(c) && src === 'naver' ? dueDay(c) : target; // 주식을 네이버로 받을 때는 늦은 그날 것만(오늘 것은 시간외가 안 끝난 값)
      bars = bars.filter((b) => b.t <= upTo);
      // 이미 있는 봉은 덮지 않는다: 네이버는 분배락 때 옛 값을 낮춰 고치므로, 덮으면 이미 그 값으로 사고판 장부의 재생이 어긋난다
      await store(env, kv, 'krx', '1d', c, bars, src, [], { keep: true });
      did = true;
      await healthOk(env.DB, srcFor(src, c));
      // 그날 봉이 아직 없으면 '모았음'으로 치지 않고 30분 뒤 다시(레드팀 ①). 늦을 대로 늦었으면(진짜 휴장) 넘어감.
      const last = Math.max(0, ...bars.map((b) => b.t));
      // #F-046 레드팀 ①: 네이버가 실패해 포털로 받은 때는 포털에 그날이 올라올 때(다음 영업일 18시)까지 넘기지 않는다.
      // 전에는 금요일분이 토요일 15시에 봉 없이 '모았음'이 되어 장부가 그날을 영영 건너뛰었다.
      const skip = late(c) && (src === 'naver' || now > portalAt(c, 18));
      if (stk(c) && last > (cur[c] || 0) && last < target) cur[c] = last; // 공식 종가는 하루 늦게 오므로 온 날까지만 나아감
      else if (stk(c) && last < target && skip) cur[c] = dueDay(c); // 그날 봉이 끝내 없음(거래정지) → 하루만 넘어감
      else if (!stk(c) && src === 'datagokr' && last < target && (last > (cur[c] || 0) || skip)) cur[c] = last > (cur[c] || 0) ? last : dueDay(c); // 포털 자료는 온 날까지만, 없으면 하루만 넘어감(며칠 만에 살아나도 오늘을 건너뛰지 않게)
      else if (last === target || skip) cur[c] = target;
      else { kv[failKey('krxfb', c)] = now + 30 * 60; extraStmts.push(kvSetStmt(env.DB, failKey('krxfb', c), kv[failKey('krxfb', c)])); }
    } catch (e) {
      await healthErr(env.DB, srcFor(src, c), e);
      kv[failKey('krxfb', c)] = now + 30 * 60;
      extraStmts.push(kvSetStmt(env.DB, failKey('krxfb', c), kv[failKey('krxfb', c)]));
    }
  }
  kv['krx:cur'] = cur;
  extraStmts.push(kvSetStmt(env.DB, 'krx:cur', cur));
  const allChecked = core.every((c) => (cur[c] || 0) >= target || portal(c)); // 후보 종목 수집 실패가 기존 장부를 멈추지 않게
  if (allChecked) { kv['ready:krx:1d'] = target; extraStmts.push(kvSetStmt(env.DB, 'ready:krx:1d', target)); }
  await env.DB.batch(extraStmts);
  return did;
}

/**
 * ETF NAV history backfill from the official KRX API (one request = all ETFs for one day), walking backwards
 * from the first collected day to KRX_NAV_BACKFILL_YEARS (default 5). A few days per tick; stops on auth errors.
 * Empty days (holidays the calendar missed) are simply skipped — NAV is never forward-filled.
 */
export async function krxNavBackfillTask(env, kv, now, { perTick = 3, fetcher = fetch } = {}) {
  if (!krxOfficialOn(env, kv, now) || kv['navbf:done'] || (kv['navbf:off'] || 0) > now) return false; // #F-026: 끝 날짜·꺼짐도 봄
  const start = kv['navbf:cur'] || kv['nav:first'];
  if (!start) return false; // wait until the daily collector has produced the first NAV day
  const floor = now - Number(env.KRX_NAV_BACKFILL_YEARS || 5) * 365 * DAY;
  let D = start;
  const stmts = [];
  let did = false;
  for (let i = 0; i < perTick; i++) {
    D = prevKrxBusinessDay(D);
    if (D < floor) { kv['navbf:done'] = 1; stmts.push(kvSetStmt(env.DB, 'navbf:done', 1)); break; }
    try {
      const { navs } = await fetchKrxDay(fetcher, env.KRX_AUTH_KEY, 'etf', D, [], ETF_NAV_UNIVERSE);
      stmts.push(...navStmts(env.DB, D, navs));
      did = true;
    } catch (e) {
      await healthErr(env.DB, 'krx:navbf', e);
      const wait = String(e.message) === 'KRX_AUTH' ? 7 * DAY : HOUR;
      kv['navbf:off'] = now + wait; stmts.push(kvSetStmt(env.DB, 'navbf:off', kv['navbf:off']));
      D = nextKrxBusinessDay(D); // retry this day later
      break;
    }
  }
  if (D !== start) { kv['navbf:cur'] = D; stmts.push(kvSetStmt(env.DB, 'navbf:cur', D)); }
  for (let i = 0; i < stmts.length; i += 500) await env.DB.batch(stmts.slice(i, i + 500));
  if (did) await healthOk(env.DB, 'krx:navbf'); // 2026-11-27: 성공도 적어야 데이터 탭이 옛 오류(✗)만 보여 주지 않음
  return did;
}

/**
 * 2026-12-13 (#F-026): 공식 KRX 길이 꺼졌거나 끝난 뒤, data.go.kr 키가 있으면 ETF NAV를 거기서 하루씩 이어 받음(괴리율 연구·네이버 급변 대조).
 * 자료는 기준일 다음 영업일 13시 뒤에 나옴 → 13:30 뒤부터. 밀린 날은 틱마다 최대 3일, 20영업일 넘게 밀렸으면 그 앞은 건너뜀.
 * kv 'navgo:cur' = 마지막으로 확인한 날. 오류면 1시간(인증 오류면 하루) 쉼.
 */
export async function krxNavDataGoKrTask(env, kv, now, { perTick = 3, fetcher = fetch } = {}) {
  if (!env.DATA_GO_KR_KEY || (kv['navgo:off'] || 0) > now) return false;
  const official = krxOfficialOn(env, kv, now);
  const avail = (D) => now >= kstAt(nextKrxBusinessDay(D), 13, 30);
  let last = kv['navgo:cur'];
  // 공식 길이 살아 있어도, 공식이 그날 NAV를 못 준 날(예: krx:off가 풀린 날의 앞날)은 data.go.kr로 메움.
  // 공식 NAV가 이미 있는 날은 건너뜀(MAX(t)부터). 조회는 다음 날 자료가 나올 때만(하루 한 번 꼴).
  if (official) {
    if (last && !avail(nextKrxBusinessDay(last))) return false;
    const row = await env.DB.prepare("SELECT MAX(t) AS t FROM signals WHERE kind = 'etf_nav'").first().catch(() => null);
    if (!last && !row?.t) return false; // 처음부터 공식이 주는 중이면 손대지 않음
    last = Math.max(last || 0, row?.t || 0);
  } else if (!last) {
    const row = await env.DB.prepare("SELECT MAX(t) AS t FROM signals WHERE kind = 'etf_nav'").first().catch(() => null);
    last = row?.t || prevKrxBusinessDay(latestFinalKrxDay(now));
  }
  let floor = latestFinalKrxDay(now);
  for (let i = 0; i < 20; i++) floor = prevKrxBusinessDay(floor);
  if (last < floor) last = floor;
  const stmts = [];
  let did = false;
  for (let i = 0; i < perTick; i++) {
    const D = nextKrxBusinessDay(last);
    if (!avail(D)) break;
    try {
      const { navs, empty } = await fetchDataGoKrEtfDay(fetcher, env.DATA_GO_KR_KEY, D, ETF_NAV_UNIVERSE);
      // 빈 날: 달력이 놓친 휴장이거나 아직 안 올라옴 → 하루 더 지나면 넘어감
      if (empty && now < kstAt(nextKrxBusinessDay(D) + DAY, 13, 30)) break;
      stmts.push(...navStmts(env.DB, D, navs));
      last = D; did = true;
    } catch (e) {
      await healthErr(env.DB, 'datagokr:nav', e);
      kv['navgo:off'] = now + (String(e.message) === 'DATAGOKR_AUTH' || /DATAGOKR_(20|30|31)$/.test(String(e.message)) ? DAY : HOUR);
      stmts.push(kvSetStmt(env.DB, 'navgo:off', kv['navgo:off']));
      break;
    }
  }
  if (did || (official && last !== kv['navgo:cur'])) { kv['navgo:cur'] = last; stmts.push(kvSetStmt(env.DB, 'navgo:cur', last)); }
  if (stmts.length) await env.DB.batch(stmts);
  if (did) await healthOk(env.DB, 'datagokr:nav');
  return did;
}

/** One-time deep history per symbol (naver count=N or data.go.kr), when the deploy seed did not provide it. */
export async function krxBackfillTask(env, kv, now, { perTick = 1, fetcher = fetch } = {}) {
  const years = Number(env.KRX_BACKFILL_YEARS || 5);
  const floor = now - years * 365 * DAY;
  const cov = kv['cov:krx:1d'] || {};
  // 실패한 종목은 6시간 쉼 → 한 종목이 계속 실패해도 뒤 종목(후보 ETF)이 굶지 않게
  const todo = krxCodes().filter((c) => (!cov[c] || cov[c].min > floor + 30 * DAY) && !kv[`bf:krx:${c}`] && !inBackoff(kv, 'krxbf', c, now));
  if (!todo.length) return false;
  if (!allowNaver(env) && !env.DATA_GO_KR_KEY) return false;
  let did = false;
  for (const c of todo.slice(0, perTick)) {
    try {
      const bars = env.DATA_GO_KR_KEY
        ? await fetchDataGoKrHistory(fetcher, env.DATA_GO_KR_KEY, c, krxMeta[c].etf, floor, latestFinalKrxDay(now))
        : (await fetchNaverDaily(fetcher, c, Math.ceil(years * 250))).filter((b) => b.t <= latestFinalKrxDay(now));
      kv[`bf:krx:${c}`] = 1;
      await store(env, kv, 'krx', '1d', c, bars, env.DATA_GO_KR_KEY ? 'datagokr' : 'naver', [kvSetStmt(env.DB, `bf:krx:${c}`, 1)]);
      did = true;
    } catch (e) {
      await healthErr(env.DB, srcFor('krx:backfill', c), e);
      kv[failKey('krxbf', c)] = now + 6 * HOUR;
      await env.DB.batch([kvSetStmt(env.DB, failKey('krxbf', c), kv[failKey('krxbf', c)])]);
      break;
    }
  }
  return did;
}
