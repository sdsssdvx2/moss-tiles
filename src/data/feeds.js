// Non-price data feeds as plugins with one common item schema:
//   { source, t (epoch s), sym ('*' = market-wide), type, payload (object), fetched_at }
// Health is tracked per source in data_health ('feed:<id>'). All feeds are optional and cheap.
import { DAY, HOUR, kstDayT, kstParts, isKrxBusinessDay } from '../core/calendar.js';
import { healthOk, healthErr } from '../db/store.js';

const decodeXml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();

export function parseRssTitles(xml, max = 15) {
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/g; // 2026-12-24: 글 하나씩 잘라서 찾는다. 예전 식은 제목 뒤에 다른 칸이 있으면 기사 시각을 놓쳐, 같은 제목이 받을 때마다 새 글로 다시 쌓였다
  let m;
  while ((m = re.exec(xml)) && out.length < max) {
    const title = m[1].match(/<title>([\s\S]*?)<\/title>/), date = m[1].match(/<pubDate>([\s\S]*?)<\/pubDate>/);
    if (!title) continue;
    const t = Date.parse(date ? decodeXml(date[1]) : '') / 1000;
    out.push({ title: decodeXml(title[1]).slice(0, 200), t: Number.isFinite(t) ? Math.floor(t) : null });
  }
  return out;
}

/** 뉴스 받는 간격(2026-12-24 #F-034): 국내 장이 서는 날 8~16시에는 1시간, 그 밖에는 3시간. 예전에는 늘 6시간. */
export function newsEvery(now) {
  const d = kstDayT(now), hh = kstParts(now).hh;
  return isKrxBusinessDay(d) && hh >= 8 && hh < 16 ? HOUR : 3 * HOUR;
}

// ---- 뉴스레터(2026-11-24, #F-009 ②): 무료 RSS 두 곳, 비교 장부(공시·뉴스레터 포함 AI 점수) 입력 전용 ----
// 고른 까닭(조사 2026-11-24, 모두 로그인·구독 없이 GET 한 번): 어피티 머니레터 카테고리 피드 = 한국어 시장·거시 해설, 매일, 본문 전문
// (약관은 상업적 사용만 막음, robots는 /wp-admin/만) / Glassnode Insights = 비트코인·이더리움 온체인 주간 해설, 전문(Ghost 표준 RSS).
// 스티비·뉴닉·메일리는 RSS가 없고, 한국어 Substack(Bankless Korea)은 2025-02 뒤 멈춤 → 제외. 한국은행 RSS는 월 1~3건이라 제외.
// 어피티 피드는 한 번에 약 1.4MB → 앞에서 몇 건만 읽고 끊는다(CPU·메모리).
export const NEWSLETTER_SOURCES = Object.freeze([
  Object.freeze({ sym: '*krx', name: '어피티 머니레터', url: 'https://uppity.co.kr/category/newsletter/feed' }),
  Object.freeze({ sym: '*crypto', name: 'Glassnode', url: 'https://insights.glassnode.com/rss/', skip: /\+\s*Glassnode|Glassnode\s*\+|sponsored/i,
    // 2026-11-24 15:50 운영: Cloudflare Worker에서 HTTP 403 cf-mitigated:challenge(봇 확인) — PC에서는 됨. 다른 코인 뉴스레터 RSS(Bankless·The Defiant·Galaxy·Decrypt·Bitcoin Magazine·Cointelegraph)도
    // Cloudflare 뒤, 봇 확인 없는 곳은 Kraken 블로그(광고·상장 공지)·CoinDesk(뉴스 — 뉴스 제목 피드와 겹침)뿐 → 끔. 매일 '데이터 문제'로 찍히지 않게.
    off: 'Cloudflare 봇 확인(403)' }), // 제휴·홍보 글('X + Glassnode') 제외
]);
export const NEWSLETTER_KEEP_DAYS = 14; // Glassnode는 1~3주 간격이라 2주 안의 글을 둔다
const stripHtml = (s) => decodeXml(String(s)).replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();

/** RSS 글 목록: 제목·날짜·본문 앞부분(본문은 content:encoded, 없으면 description). */
export function parseRssItems(xml, max = 3, textMax = 600) {
  const out = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml)) && out.length < max) {
    const it = m[1];
    const pick = (tag) => { const r = it.match(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`)); return r ? r[1] : ''; };
    const t = Date.parse(decodeXml(pick('pubDate'))) / 1000;
    const body = pick('content:encoded') || pick('description');
    out.push({ title: stripHtml(pick('title')).slice(0, 150), t: Number.isFinite(t) ? Math.floor(t) : null, text: stripHtml(body).slice(0, textMax) });
  }
  return out;
}

/** 응답 앞부분만 읽기: </item>이 n번 나오거나 maxBytes를 넘으면 끊는다(나머지는 받지 않음). body 스트림이 없으면 text(). */
export async function readRssHead(res, n = 3, maxBytes = 400_000) {
  if (!res.body?.getReader) return String(await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader(), dec = new TextDecoder();
  let s = '', bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength; s += dec.decode(value, { stream: true });
      if (bytes >= maxBytes || (s.match(/<\/item>/g) || []).length >= n) break;
    }
  } finally { try { await reader.cancel(); } catch { /* already closed */ } }
  return s;
}

// ---- 세계 지표(2026-11-18 밤) ----
export const MACRO_SERIES = [
  { id: 'vix', y: '^VIX', ko: '미국 변동성 지수(VIX)', en: 'VIX', unit: '' },
  { id: 'us10y', y: '^TNX', ko: '미국 10년 국채 금리', en: 'US 10y yield', unit: '%' },
  { id: 'dxy', y: 'DX-Y.NYB', ko: '달러 지수', en: 'US dollar index', unit: '' },
  { id: 'usdkrw', y: 'KRW=X', ko: '원/달러 환율', en: 'USD/KRW', unit: '원' },
  { id: 'spx', y: '^GSPC', ko: 'S&P500', en: 'S&P 500', unit: '' },
  { id: 'ndx', y: '^IXIC', ko: '나스닥', en: 'Nasdaq Composite', unit: '' },
  { id: 'gold', y: 'GC=F', ko: '금', en: 'Gold', unit: '달러' },
  { id: 'oil', y: 'CL=F', ko: '유가(WTI)', en: 'WTI crude oil', unit: '달러' },
];
/** Yahoo chart JSON → [{t, c}] (빈 값 제거). 형식이 다르면 빈 배열. */
export function parseYahooChart(j) {
  const r = j?.chart?.result?.[0];
  const ts = r?.timestamp, cl = r?.indicators?.quote?.[0]?.close;
  if (!Array.isArray(ts) || !Array.isArray(cl)) return [];
  const out = [];
  for (let i = 0; i < ts.length; i++) if (Number.isFinite(cl[i]) && cl[i] > 0) out.push({ t: ts[i], c: cl[i] });
  return out;
}
/** 최신 값 + 약 한 달(20거래일) 변화 → 공통 항목. 금리·변동성 지수는 포인트 차이, 나머지는 % 변화. */
export function macroItem(m, bars) {
  if (!bars || bars.length < 2) return null;
  const last = bars[bars.length - 1], ref = bars[Math.max(0, bars.length - 21)];
  const isLevel = m.id === 'us10y' || m.id === 'vix';
  const chg = isLevel ? last.c - ref.c : last.c / ref.c - 1;
  const chgKo = isLevel ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}${m.id === 'us10y' ? '%p' : ''}` : `${chg >= 0 ? '+' : ''}${(chg * 100).toFixed(1)}%`;
  const val = last.c >= 1000 ? Math.round(last.c).toLocaleString('ko-KR') : last.c.toFixed(2);
  const valEn = last.c >= 1000 ? Math.round(last.c).toLocaleString('en-US') : last.c.toFixed(2);
  return { sym: '*world', t: Math.floor(last.t / DAY) * DAY, type: 'macro', payload: { id: m.id, title: `${m.ko} ${val}${m.unit} (한 달 ${chgKo})`, en: `${m.en} ${valEn}${m.unit === '%' ? '%' : ''} (1-month change ${chgKo.replace('%p', ' pts')})`, value: Math.round(last.c * 10000) / 10000, chg: Math.round(chg * 10000) / 10000 } };
}

const pct = (x, d) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`;
/** 시가총액·점유율이 말이 되는 값일 때만. */
function okCap({ cap, dom, chg }) {
  const g = { cap: Number(cap), dom: Number(dom), chg: Number(chg) };
  if (!(g.cap > 0) || !(g.dom > 0 && g.dom < 100) || !Number.isFinite(g.chg)) throw new Error('EMPTY');
  return g;
}
/** 날짜 순 하루 값들. 여드레치가 안 되거나 마지막 날이 나흘 넘게 묵었으면 안 씀(날짜를 모르면 묵었는지 볼 수 없어 그대로 둠). */
export function freshDays(rows, now) {
  const v = rows.filter((x) => x.y > 0);
  if (v.length < 8) throw new Error('EMPTY');
  if (now - v[v.length - 1].t > 4 * DAY) throw new Error('STALE');
  return v;
}

export const DART_UA = 'family-invest-paper/1.0';
export const FEEDS = [
  {
    id: 'news_kr', name: '뉴스 제목(언론사 RSS + 구글 뉴스, 한국어)', every: 3 * HOUR, everyAt: newsEvery, needs: null,
    // Google News blocks Cloudflare egress (503), so publisher RSS feeds are the main source; each source is optional
    // and the feed only fails when ALL of them fail. Only the newest part of each feed is parsed (CPU budget).
    sources: [
      ['*krx', 'https://www.yna.co.kr/rss/economy.xml'],
      ['*krx', 'https://www.hankyung.com/feed/finance'],
      ['*crypto', 'https://www.blockmedia.co.kr/feed'],
      ['*crypto', 'https://www.tokenpost.kr/rss'],
    ],
    queries: [['*crypto', '비트코인 OR 이더리움'], ['*krx', '코스피 OR 증시'], ['379800', 'S&P500 미국증시']],
    async fetch(fetcher, env, now) {
      const items = [], errors = [];
      const take = (sym, xml, n) => { for (const it of parseRssTitles(String(xml).slice(0, 60000), n)) if (!it.t || it.t > now - 2 * DAY) items.push({ sym, t: Math.min(it.t || now, now), type: 'headline', payload: { title: it.title } }); };
      for (const [sym, url] of this.sources) {
        try { const res = await fetcher(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; family-invest-paper/2; read-only headlines)' } }); if (!res.ok) throw new Error(String(res.status)); take(sym, await res.text(), 12); }
        catch (e) { errors.push(`${url.split('/')[2]}:${String(e?.message || e).slice(0, 20)}`); }
      }
      for (const [sym, q] of this.queries) {
        try { const res = await fetcher(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ko&gl=KR&ceid=KR:ko`); if (!res.ok) throw new Error(String(res.status)); take(sym, await res.text(), 10); }
        catch (e) { errors.push(`google:${String(e?.message || e).slice(0, 20)}`); }
      }
      if (errors.length === this.sources.length + this.queries.length) throw new Error(`NEWS_ALL_FAILED ${errors.join(',')}`.slice(0, 120));
      if (errors.length) items.partial = errors.join(',').slice(0, 160);
      return items;
    },
  },
  {
    id: 'fear_greed', name: '코인 공포·탐욕 지수(alternative.me)', every: 12 * HOUR, needs: null,
    async fetch(fetcher) {
      const res = await fetcher('https://api.alternative.me/fng/?limit=1&format=json');
      if (!res.ok) throw new Error(`FNG_HTTP_${res.status}`);
      const d = (await res.json())?.data?.[0];
      if (!d) throw new Error('FNG_EMPTY');
      return [{ sym: '*crypto', t: Number(d.timestamp), type: 'sentiment', payload: { value: Number(d.value), label: d.value_classification } }];
    },
  },
  {
    // 세계 지표(무료·키 없음). 실시간일 필요 없음: 하루 2번. 출처마다 따로 실패를 허용하고, 전부 실패할 때만 오류로 기록.
    // Yahoo 차트(비공식)는 막힐 수 있어 환율은 Frankfurter(ECB 기준, 공개)로 한 번 더 받는다. AI 프롬프트의 '세계 지표' 줄로만 쓰인다(매매 규칙에 직접 쓰지 않음).
    id: 'macro', name: '세계 지표(미국 금리·변동성 지수·달러·환율·S&P500·나스닥·금·유가)', every: 12 * HOUR, needs: null,
    series: MACRO_SERIES,
    async fetch(fetcher, env, now) {
      const items = [], errors = [];
      for (const m of this.series) {
        try {
          const res = await fetcher(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(m.y)}?range=3mo&interval=1d`, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; family-invest-paper/2; read-only daily macro)' } });
          if (!res.ok) throw new Error(String(res.status));
          const it = macroItem(m, parseYahooChart(await res.json()));
          if (!it) throw new Error('EMPTY');
          items.push(it);
        } catch (e) { errors.push(`${m.id}:${String(e?.message || e).slice(0, 12)}`); }
      }
      if (!items.some((i) => i.payload.id === 'usdkrw')) {
        try {
          const res = await fetcher('https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW');
          if (!res.ok) throw new Error(String(res.status));
          const j = await res.json();
          const v = Number(j?.rates?.KRW), t = Date.parse(`${j?.date}T00:00:00Z`) / 1000;
          if (v > 0) items.push({ sym: '*world', t: Number.isFinite(t) ? t : now, type: 'macro', payload: { id: 'usdkrw', title: `원/달러 환율 ${Math.round(v).toLocaleString('ko-KR')}원`, en: `USD/KRW ${v.toFixed(0)}`, value: v } });
        } catch (e) { errors.push(`fx:${String(e?.message || e).slice(0, 12)}`); }
      }
      if (!items.length) throw new Error(`MACRO_ALL_FAILED ${errors.join(',')}`.slice(0, 120));
      if (errors.length) items.partial = errors.join(',').slice(0, 160);
      return items;
    },
  },
  {
    // 코인 시장 전체·온체인(무료·키 없음): 전체 시가총액·비트코인 점유율 = 코인게코(Cloudflare에서는 403·429) → 코인파프리카 → 코인로어,
    // 활성 주소 수 = Coin Metrics 커뮤니티(CC BY-NC 4.0) → blockchain.info.
    // 2026-12-24: blockchain.info가 12-08에 멈췄는데 날마다 오늘 값으로 적고 있었다 → 자료의 실제 날짜로 적고, 나흘 넘게 묵었으면 안 씀.
    id: 'crypto_global', name: '코인 시장 전체·온체인(시가총액·비트코인 점유율·활성 주소)', every: 12 * HOUR, needs: null,
    async fetch(fetcher, env, now) {
      const items = [], errors = [];
      const day = Math.floor(now / DAY) * DAY;
      const getJson = async (url) => { const res = await fetcher(url, { headers: { accept: 'application/json' } }); if (!res.ok) throw new Error(String(res.status)); return res.json(); };
      const first = async (list) => { // 앞의 것이 안 되면 다음 것
        for (const [name, get] of list) try { return await get(); } catch (e) { errors.push(`${name}:${String(e?.message || e).slice(0, 12)}`); }
        return null;
      };
      const g = await first([
        ['coingecko', async () => { const d = (await getJson('https://api.coingecko.com/api/v3/global'))?.data; return okCap({ cap: d?.total_market_cap?.usd, dom: d?.market_cap_percentage?.btc, chg: d?.market_cap_change_percentage_24h_usd }); }],
        ['coinpaprika', async () => { const d = await getJson('https://api.coinpaprika.com/v1/global'); return okCap({ cap: d?.market_cap_usd, dom: d?.bitcoin_dominance_percentage, chg: d?.market_cap_change_24h }); }],
        ['coinlore', async () => { const d = (await getJson('https://api.coinlore.net/api/global/'))?.[0]; return okCap({ cap: d?.total_mcap, dom: d?.btc_d, chg: d?.mcap_change }); }],
      ]);
      if (g) items.push({ sym: '*crypto', t: day, type: 'onchain', payload: { id: 'cg_global', title: `코인 전체 시가총액 ${(g.cap / 1e12).toFixed(2)}조 달러 (24시간 ${pct(g.chg, 1)}%), 비트코인 점유율 ${g.dom.toFixed(1)}%`, en: `Total crypto market cap $${(g.cap / 1e12).toFixed(2)}T (24h ${pct(g.chg, 1)}%), BTC dominance ${g.dom.toFixed(1)}%`, value: g.cap, dominance: g.dom } });
      const from = new Date((day - 41 * DAY) * 1000).toISOString().slice(0, 10);
      const a = await first([
        ['coinmetrics', async () => freshDays(((await getJson(`https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=AdrActCnt&frequency=1d&page_size=60&start_time=${from}`))?.data || []).map((x) => ({ t: Date.parse(x.time) / 1000, y: Number(x.AdrActCnt) })), now)],
        ['blockchain', async () => freshDays(((await getJson('https://api.blockchain.info/charts/n-unique-addresses?timespan=40days&format=json'))?.values || []).map((x) => ({ t: x.x > 1e9 ? x.x : NaN, y: x.y })), now)],
      ]);
      if (a) {
        const avg = (v) => v.reduce((x, y) => x + y.y, 0) / v.length;
        const last7 = avg(a.slice(-7)), prev = avg(a.slice(0, Math.max(1, a.length - 7))), chg = prev > 0 ? last7 / prev - 1 : 0;
        const at = a[a.length - 1].t;
        items.push({ sym: 'KRW-BTC', t: Number.isFinite(at) ? Math.floor(at / DAY) * DAY : day, type: 'onchain', payload: { id: 'btc_active_addr', title: `비트코인 하루 활성 주소 ${Math.round(last7 / 1000)}천 개(7일 평균, 이전 한 달 대비 ${pct(chg * 100, 0)}%)`, en: `Bitcoin daily active addresses ${Math.round(last7 / 1000)}k (7d avg, ${pct(chg * 100, 0)}% vs prior month)`, value: last7, chg } });
      }
      if (!items.length) throw new Error(`CRYPTO_GLOBAL_FAILED ${errors.join(',')}`.slice(0, 160));
      if (errors.length) items.partial = errors.join(',').slice(0, 160);
      return items;
    },
  },
  {
    id: 'newsletter', name: '뉴스레터(어피티 머니레터 — 공시·뉴스레터 비교 장부에만 씀)', every: 12 * HOUR, needs: null,
    async fetch(fetcher, env, now) {
      const items = [], errors = [];
      const active = NEWSLETTER_SOURCES.filter((x) => !x.off);
      for (const src of active) {
        // 2026-11-24 운영 첫 수집: 어피티 3건, Glassnode 0건(PC에서는 됨) — 한 출처만 실패하면 조용했다 → 출처마다 data_health 'feed:newsletter:<host>'
        const hk = `feed:newsletter:${src.url.split('/')[2]}`;
        try {
          const res = await fetcher(src.url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; family-invest-paper/2; personal non-commercial, twice a day)', accept: 'application/rss+xml, application/xml' } });
          if (!res.ok) throw new Error(`HTTP_${res.status}${res.headers?.get?.('cf-mitigated') ? ` cf-mitigated:${res.headers.get('cf-mitigated')}` : ''}${res.headers?.get?.('server') ? ` server:${String(res.headers.get('server')).slice(0, 20)}` : ''}`);
          let n = 0;
          for (const it of parseRssItems(await readRssHead(res, 3), 3)) {
            if (!it.title || !it.t || src.skip?.test(it.title) || it.t < now - NEWSLETTER_KEEP_DAYS * DAY || it.t > now + HOUR) continue;
            items.push({ sym: src.sym, t: it.t, type: 'newsletter', payload: { src: src.name, title: it.title, text: it.text } }); n++;
          }
          if (env?.DB) await healthOk(env.DB, hk);
        } catch (e) {
          errors.push(`${src.url.split('/')[2]}:${String(e?.message || e).slice(0, 20)}`);
          if (env?.DB) await healthErr(env.DB, hk, e);
        }
      }
      if (errors.length === active.length) throw new Error(`NEWSLETTER_ALL_FAILED ${errors.join(',')}`.slice(0, 120));
      return items;
    },
  },
  // Upbit 유의·경고 종목 moved to data/market-signals.js (group 'upbit_flags', every 30 min, used as a risk guard).
  {
    id: 'dart', name: 'DART 공시(전자공시, 키 필요)', every: 12 * HOUR, needs: 'DART_API_KEY',
    async fetch(fetcher, env, now) {
      const d = new Date((now + 9 * HOUR) * 1000).toISOString().slice(0, 10).replace(/-/g, '');
      // 2026-11-23: User-Agent가 없으면 DART가 error1.html로 보내고 그 페이지가 자기 자신으로 다시 보내 'Too many redirects'
      // (Workers fetch는 기본 UA가 없음, PC curl로 재현). 오류 문구에 주소(인증키 포함)가 들어가지 않게 이름만 남긴다.
      let res;
      try {
        res = await fetcher(`https://opendart.fss.or.kr/api/list.json?crtfc_key=${encodeURIComponent(env.DART_API_KEY)}&bgn_de=${d}&end_de=${d}&page_count=50&corp_cls=Y`,
          { headers: { 'user-agent': DART_UA, accept: 'application/json' }, redirect: 'manual' });
      } catch (e) { throw new Error(`DART_FETCH_${String(e?.name || 'Error').slice(0, 20)}`); }
      if (res.status >= 300 && res.status < 400) throw new Error(`DART_REDIRECT_${res.status}`);
      if (!res.ok) throw new Error(`DART_HTTP_${res.status}`);
      const j = await res.json();
      if (j.status && j.status !== '000' && j.status !== '013') throw new Error(`DART_${j.status}`);
      return (j.list || []).slice(0, 50).map((x) => ({ sym: x.stock_code || '*krx', t: now, type: 'disclosure', payload: { corp: x.corp_name, title: String(x.report_nm).slice(0, 150) } }));
    },
  },
];
