// KRX daily candle sources (read-only market data; no brokerage access).
//  1) krx   : KRX 정보데이터시스템 Open API (official). Secret KRX_AUTH_KEY (same binding name as the old worker).
//             One request returns ALL listed ETFs (or KOSPI stocks) for one day.
//  2) datagokr : 공공데이터포털 금융위원회 주식/증권상품 시세 (official, T+1). Secret DATA_GO_KR_KEY.
//  3) naver : 네이버 금융 공개 차트 (unofficial, no key). Per-symbol history; used as fallback / backfill.
import { dayT, ymdCompact } from '../core/calendar.js';

const num = (v) => {
  const n = Number(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
};

function validBar(b) {
  return [b.t, b.o, b.h, b.l, b.c, b.v].every(Number.isFinite) && b.c > 0 && b.o > 0 && b.h >= Math.max(b.o, b.c) - 1e-9 && b.l <= Math.min(b.o, b.c) + 1e-9;
}

// ---------- KRX Open API ----------
export const KRX_ENDPOINTS = {
  etf: 'https://data-dbg.krx.co.kr/svc/apis/etp/etf_bydd_trd',
  stock: 'https://data-dbg.krx.co.kr/svc/apis/sto/stk_bydd_trd',
};

/**
 * Pick the wanted codes from a KRX day document (all ETFs or all KOSPI stocks for one day).
 * A single JSON.parse + Set lookup measured fastest in V8 (~1 ms for ~300 KB; see scripts/cpu-bench.mjs).
 * Returns {bars:{code:bar}, empty:boolean}.
 */
export function extractKrxRows(text, codes, dayLabelT, navCodes = null) {
  let doc;
  try { doc = JSON.parse(text); } catch { throw new Error('KRX_INVALID_JSON'); }
  const rc = doc?.respCode;
  if (rc != null && !['0', '000', '200'].includes(String(rc))) throw new Error(String(rc) === '401' || String(rc) === '403' ? 'KRX_AUTH' : `KRX_APP_${rc}`);
  const items = doc?.OutBlock_1;
  if (!Array.isArray(items)) throw new Error('KRX_FORMAT');
  if (!items.length) return { bars: {}, navs: {}, empty: true };
  const want = new Set(codes);
  const navWant = navCodes ? new Set(navCodes) : null;
  const day = ymdCompact(dayLabelT);
  const bars = {};
  const navs = {};
  for (const row of items) {
    let code = String(row.ISU_SRT_CD || row.ISU_CD || '');
    if (code.length === 12 && code.startsWith('KR')) code = code.slice(3, 9);
    if (String(row.BAS_DD) !== day) continue;
    if (navWant?.has(code)) {
      const n = navRow(row);
      if (n) navs[code] = n;
    }
    if (!want.has(code)) continue;
    const b = { t: dayLabelT, o: num(row.TDD_OPNPRC), h: num(row.TDD_HGPRC), l: num(row.TDD_LWPRC), c: num(row.TDD_CLSPRC), v: num(row.ACC_TRDVOL) };
    if (validBar(b)) bars[code] = b; // halted symbols report 0 open -> skipped
  }
  return { bars, navs, empty: false };
}

/**
 * ETF NAV snapshot from one etf_bydd_trd row (for the ETF 괴리율 research; no trading use yet).
 * nav: 확정 NAV(장 종료 후 공표 → t일 신호, t+1 시가 체결만 허용), c: 종가, tv: 거래대금, na: 순자산총액.
 * Returns null when NAV or close is missing/non-positive (no forward-fill).
 */
export function navRow(row) {
  const nav = num(row?.NAV);
  const c = num(row?.TDD_CLSPRC);
  if (!(nav > 0) || !(c > 0)) return null;
  const tv = num(row?.ACC_TRDVAL);
  const na = num(row?.INVSTASST_NETASST_TOTAMT);
  return { nav, c, tv: Number.isFinite(tv) ? tv : null, na: Number.isFinite(na) ? na : null };
}

export async function fetchKrxDay(fetcher, key, kind, dayLabelT, codes, navCodes = null) {
  if (!key) throw new Error('KRX_NO_KEY');
  const res = await fetcher(`${KRX_ENDPOINTS[kind]}?basDd=${ymdCompact(dayLabelT)}`, { headers: { AUTH_KEY: key, Accept: 'application/json' }, redirect: 'manual' });
  if (res.status === 401 || res.status === 403) throw new Error('KRX_AUTH');
  if (res.status === 429) throw new Error('KRX_RATE_LIMIT');
  if (!res.ok) { // 2026-12-25 #F-046: 다른 주소로 보내면(점검·종료 안내 등) 어디인지 남긴다. 쿼리는 뺀다(키가 섞일 수 있음).
    let to = '';
    if (res.status >= 300 && res.status < 400) try { const u = new URL(res.headers.get('location') || '', KRX_ENDPOINTS[kind]); if (res.headers.get('location')) to = ` to ${u.host}${u.pathname}`; } catch { /* 주소가 없으면 숫자만 */ }
    throw new Error(`KRX_HTTP_${res.status}${to}`);
  }
  return extractKrxRows(await res.text(), codes, dayLabelT, navCodes);
}

// ---------- 공공데이터포털 ----------
// 2026-12-13 실제 호출로 확인: 옛 주소(/service/…)는 'NO_OPENAPI_SERVICE_ERROR(폐기됨)' → _V2 주소. 항목 이름은 그대로(basDt·srtnCd·mkp·hipr·lopr·clpr·trqu·trPrc, ETF는 nav·nPptTotAmt도).
export const DATAGOKR = {
  stock: 'https://apis.data.go.kr/1160100/GetStockSecuritiesInfoService_V2/getStockPriceInfo_V2',
  etf: 'https://apis.data.go.kr/1160100/GetSecuritiesProductInfoService_V2/getETFPriceInfo_V2',
};
export function parseDataGoKr(doc) {
  const header = doc?.response?.header;
  if (header && header.resultCode !== '00') throw new Error(`DATAGOKR_${header.resultCode}`);
  let items = doc?.response?.body?.items?.item || [];
  if (!Array.isArray(items)) items = [items];
  return items.map((r) => ({ code: String(r.srtnCd), bar: { t: dayT(String(r.basDt)), o: num(r.mkp), h: num(r.hipr), l: num(r.lopr), c: num(r.clpr), v: num(r.trqu) } }))
    .filter((x) => validBar(x.bar));
}
export async function fetchDataGoKrHistory(fetcher, key, code, isEtf, fromT, toT) {
  if (!key) throw new Error('DATAGOKR_NO_KEY');
  const u = new URL(isEtf ? DATAGOKR.etf : DATAGOKR.stock);
  u.searchParams.set('serviceKey', key);
  u.searchParams.set('resultType', 'json');
  u.searchParams.set('likeSrtnCd', code);
  u.searchParams.set('beginBasDt', ymdCompact(fromT));
  // endBasDt는 '그 날보다 작은'(미포함)으로 쓰는 서비스라 하루 뒤로 넘기고, 아래에서 toT까지만 남긴다(포함이어도 같은 결과).
  u.searchParams.set('endBasDt', ymdCompact(toT + 86400));
  u.searchParams.set('numOfRows', '1000');
  const res = await fetcher(u.toString(), { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`DATAGOKR_HTTP_${res.status}`);
  return parseDataGoKr(await res.json()).filter((x) => x.code === code && x.bar.t >= fromT && x.bar.t <= toT).map((x) => x.bar).sort((a, b) => a.t - b.t);
}

/**
 * 2026-12-13 (#F-026): KRX Open API가 끝난 뒤 ETF NAV(괴리율 연구)를 공공데이터포털 ETF 시세에서 하루치 한 번에.
 * 금융위원회_증권상품시세정보 getETFPriceInfo: 기준일 다음 영업일 13시 뒤 갱신. 항목 clpr(종가)·nav·trPrc(거래대금)·nPptTotAmt(순자산총액).
 * Returns {navs:{code:{nav,c,tv,na}}, empty}. NAV나 종가가 없으면 그 종목은 뺌(앞 값으로 채우지 않음).
 */
export async function fetchDataGoKrEtfDay(fetcher, key, dayLabelT, navCodes) {
  if (!key) throw new Error('DATAGOKR_NO_KEY');
  const u = new URL(DATAGOKR.etf);
  u.searchParams.set('serviceKey', key);
  u.searchParams.set('resultType', 'json');
  u.searchParams.set('basDt', ymdCompact(dayLabelT));
  u.searchParams.set('numOfRows', '2000');
  u.searchParams.set('pageNo', '1');
  const res = await fetcher(u.toString(), { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`DATAGOKR_HTTP_${res.status}`);
  const text = await res.text();
  let doc;
  try { doc = JSON.parse(text); } catch { throw new Error(/SERVICE_KEY|AUTH|ACCESS_DENIED/i.test(text) ? 'DATAGOKR_AUTH' : 'DATAGOKR_INVALID_JSON'); }
  const header = doc?.response?.header;
  if (header && header.resultCode !== '00') throw new Error(`DATAGOKR_${header.resultCode}`);
  let items = doc?.response?.body?.items?.item || [];
  if (!Array.isArray(items)) items = [items];
  const want = new Set(navCodes);
  const day = ymdCompact(dayLabelT);
  const navs = {};
  for (const r of items) {
    const code = String(r.srtnCd || '');
    if (!want.has(code) || String(r.basDt) !== day) continue;
    const nav = num(r.nav), c = num(r.clpr), tv = num(r.trPrc), na = num(r.nPptTotAmt);
    if (nav > 0 && c > 0) navs[code] = { nav, c, tv: Number.isFinite(tv) ? tv : null, na: Number.isFinite(na) ? na : null };
  }
  return { navs, empty: !items.length };
}

// ---------- Naver public chart (unofficial) ----------
export function parseNaverChart(xml) {
  const out = [];
  const re = /data="(\d{8})\|([\d.]+)\|([\d.]+)\|([\d.]+)\|([\d.]+)\|([\d.]+)"/g;
  let m;
  while ((m = re.exec(xml))) {
    const b = { t: dayT(m[1]), o: +m[2], h: +m[3], l: +m[4], c: +m[5], v: +m[6] };
    if (validBar(b)) out.push(b);
  }
  return out.sort((a, b) => a.t - b.t);
}
export async function fetchNaverDaily(fetcher, code, count = 30) {
  const res = await fetcher(`https://fchart.stock.naver.com/sise.nhn?symbol=${encodeURIComponent(code)}&timeframe=day&count=${count}&requestType=0`);
  if (!res.ok) throw new Error(`NAVER_HTTP_${res.status}`);
  const bars = parseNaverChart(await res.text());
  if (!bars.length) throw new Error('NAVER_EMPTY');
  return bars;
}
