// Telegram notifications to the OWNER chat only (optional). Secrets: TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.
// Schedule & routing are owner-editable (kv 'notify:settings', see src/core/notify-schedule.js):
//   - daily summary at one or more KST times (평일만/매일), once per slot per day (kv 'notify:sent', compare-and-set)
//   - event alerts per category: 즉시 / 하루 요약에 포함 / 끄기
//   - quiet hours: instant alerts are queued (events.notified = 2) and go out with the next summary
import { lifecycleAll, getRuns, kvAll, kvSetStmt } from '../db/store.js';
import { allStrategies } from '../strategies/index.js';
import { isFamilyBook } from '../strategies/family.js';
import { ymd } from '../core/calendar.js';
import { symName } from '../config.js';
import { alertText } from './alert-text.js';
import { labGlance, SECURITY_SQL } from './glance.js';
import { failMatters } from './health.js';
import { sourceName } from '../ui/words.js';
import { familyRows, familyLine } from './family-view.js';
import { parseSettings, dueSummaries, eventRoute, migrateLegacyGuard, nextSummaries, DEFAULTS, validateSettings } from '../core/notify-schedule.js';

export const QUEUED = 2; // events.notified: 0 = new, 1 = done, 2 = waiting for the next summary

export const telegramReady = (env) => !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);

export async function sendTelegram(env, text, fetcher = fetch) {
  if (!telegramReady(env)) return false;
  const res = await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: text.slice(0, 3900), disable_web_page_preview: true }),
  });
  return res.ok;
}

const ids = (list) => list.map(() => '?').join(',');
async function markEvents(env, list, value) {
  // B17: D1 allows at most 100 bound parameters per statement
  for (let i = 0; i < list.length; i += 100) {
    const chunk = list.slice(i, i + 100);
    await env.DB.prepare(`UPDATE events SET notified = ${value} WHERE id IN (${ids(chunk)})`).bind(...chunk).run();
  }
}

/**
 * Data-error alerts (category 'data' in 즉시 mode): one 'data_error' event when a source turns bad
 * (last error newer than last success). State: kv 'notify:data:bad' = [sources already alerted].
 */
async function dataErrorEvents(env, kv, now) {
  const { results } = await env.DB.prepare('SELECT source, last_ok, last_err, err FROM data_health').all();
  const bad = results.filter((h) => (h.last_err || 0) > (h.last_ok || 0) && failMatters(h, kv['ready:krx:1d'], now));
  const prev = new Set(Array.isArray(kv['notify:data:bad']) ? kv['notify:data:bad'] : []);
  const cur = bad.map((h) => h.source).sort();
  const fresh = bad.filter((h) => !prev.has(h.source));
  const stmts = [];
  for (const h of fresh) stmts.push(env.DB.prepare('INSERT INTO events (t, kind, strategy_id, message, notified) VALUES (?,?,?,?,0)').bind(now, 'data_error', null, `⚠️ 데이터 오류: ${h.source} — ${String(h.err || '원인 미상').slice(0, 120)}`));
  if (cur.join() !== [...prev].sort().join()) { stmts.push(kvSetStmt(env.DB, 'notify:data:bad', cur)); kv['notify:data:bad'] = cur; }
  if (stmts.length) await env.DB.batch(stmts);
  return fresh.length;
}

/** Route new events: send now (max per tick), queue for the next summary, or drop. */
export async function notifyPending(env, { fetcher = fetch, max = 5, kv = null, now = Math.floor(Date.now() / 1000) } = {}) {
  const settings = parseSettings(kv?.['notify:settings']);
  if (telegramReady(env) && settings.events.data === 'instant') await dataErrorEvents(env, kv || {}, now);
  const { results } = await env.DB.prepare('SELECT id, t, kind, strategy_id, message FROM events WHERE notified = 0 ORDER BY id LIMIT 30').all();
  if (!results.length) return 0;
  const done = []; const queue = [];
  const byId = results.some((e) => e.strategy_id) ? Object.fromEntries(allStrategies(kv || {}).map((s) => [s.id, s])) : {}; // 쉬는 계좌 이름(보낼 글에만 씀)
  let sent = 0;
  for (const e of results) {
    if (!telegramReady(env)) { done.push(e.id); continue; }
    const route = eventRoute(e.kind, { nowSec: now, settings, strategyId: e.strategy_id, family: byId[e.strategy_id] ? isFamily(byId[e.strategy_id]) : null });
    if (route === 'drop') { done.push(e.id); continue; }
    if (route === 'hold') continue; // quiet hours and no summary: stays new, goes out after quiet hours
    // 2026-12-06: security(로그인 알림)는 한 틱 5건 한도에 안 묶임
    if (route === 'queue' || (sent >= max && e.kind !== 'security')) { (settings.summaryTimes.length ? queue : done).push(e.id); continue; }
    let ok = false;
    try { ok = await sendTelegram(env, `${testActive(kv, now, e.t) ? TEST_PREFIX : ''}[모의투자봇] ${alertText(e, { strategy: byId[e.strategy_id] || null })}`, fetcher); } catch { ok = false; }
    if (!ok) break; // Telegram down: leave this and later events for the next tick
    sent++; done.push(e.id);
  }
  await markEvents(env, done, 1);
  await markEvents(env, queue, QUEUED);
  return sent;
}

const pct = (x) => `${x >= 0 ? '+' : ''}${(Math.round(x * 1000) / 10).toFixed(1)}%`;

// ---------- 2026-12-06 #F-024: 알림 '간단히' — 하루 한 통 '오늘 한 줄' ----------
// 사용자 원문(12-06): "더 간단하고 중요한 정보만(가상 수익률 등) 보내는게 어떨까?" / 11-30: "실제 가상 돈은 여전히 그대로 10만원 100만원에서 그대로인데"
// → 첫 줄은 가족 계좌(본인·어머니). 연구 계좌 32개는 합치지 않고, 지금 수익률이 가장 높은 하나만 '가짜 돈·N일째·거래 N번'과 함께(#F-023).
// 읽기만 함(장부·평가를 안 바꿈). 밤사이 미뤄진 주간 결론·고장 알림이 있을 때만 그 줄이 덧붙음.
// 2026-12-22: 맨 위 세 줄을 '지금 상태 · 바뀐 것 · 할 일'로. 판정은 첫 화면과 같은 곳(glance.js)에서 하고, 고장·확인할 것이 있으면 '할 일: 없어요'라고 쓰지 않는다.
export const TEST_KEY = 'test:until'; // 주인이 켜는 '시험 중' 표시(최대 30분): 그동안 나가는 모든 봇 글 첫 줄에 '(시험)'
export const TEST_PREFIX = '(시험 — 무시하세요) ';
// 12-06 레드팀: 비밀번호를 훔친 사람이 로그인한 뒤 시험 표시를 켜 자기 로그인 알림을 '시험'으로 꾸미지 못하게,
// 표시는 '켠 뒤에 생긴 사건'에만 붙이고(from), 켤 때마다 표시 없는 보안 알림을 하나 남긴다(setTestMark).
export const testMark = (kv) => { const v = kv?.[TEST_KEY]; return v && typeof v === 'object' ? { from: Number(v.from) || 0, until: Number(v.until) || 0 } : { from: 0, until: 0 }; };
export const testActive = (kv, now, t = now) => { const m = testMark(kv); return m.until > now && t >= m.from; };
const won = (x) => `${x > 0 ? '+' : x < 0 ? '−' : '±'}${Math.abs(Math.round(x)).toLocaleString('ko-KR')}원`;
const manwon = (x) => (x >= 10000 && x % 10000 === 0 ? `${(x / 10000).toLocaleString('ko-KR')}만` : `${Math.round(x).toLocaleString('ko-KR')}원`);
const mdU = (t) => { const d = new Date(t * 1000); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; }; // 봉 시각(UTC 자정 = 그 거래일)
/** 계좌 금액을 만드는 시세 출처만(뉴스·지표가 빠진 날에는 금액이 늦지 않는다, #F-030 4). */
const PRICE_SOURCE = /^(krx:(etf|stock)$|upbit:1|naver$)/;
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];
const mdK = (t) => { const d = new Date((t + 9 * 3600) * 1000); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${WEEKDAY[d.getUTCDay()]})`; };
export const isFamily = isFamilyBook; // 옛 PC 봇 규칙 장부(legacy)는 가족 합계에 넣지 않는다
const plainName = (n) => String(n || '').replace(/\s*\(.*\)$/, '').replace(/^[^:]{1,12}:\s*/, ''); // '레버리지 비교: …' 같은 내부 꼬리표도 뗌

const LIGHT = { ok: '🟢', watch: '🟡', wait: '🟡', look: '🟢', act: '🔴' };
const TODO_MARK = { ok: '✅', watch: '🟡', wait: '🟡', look: '🔎', act: '🔧' };
/** 봇 요약 맨 위의 '지금 상태'와 '할 일' 두 줄(첫 화면과 같은 판정). 상태를 못 읽으면 '없어요'가 아니라 '확인 못 함'. */
export async function glanceLines(env, kv, now, { halted = [], fromCron = false } = {}) {
  try {
    const [{ results: healthRows }, { results: security }] = await Promise.all([
      env.DB.prepare('SELECT source, last_ok, last_err, err FROM data_health').all(), env.DB.prepare(SECURITY_SQL).all()]);
    const g = labGlance({ kv, healthRows, security, halted, now, fromCron });
    const list = (a, n = 2) => (a.length ? ` — ${a.slice(0, n).join(' / ')}${a.length > n ? ` 외 ${a.length - n}개` : ''}` : '');
    const light = g.level === 'look' && g.stateLines.length ? '🟡' : LIGHT[g.level];
    return { state: `${light} 지금 상태: ${g.state}${list(g.stateLines)}`, todo: `${TODO_MARK[g.level]} 할 일: ${g.todo}${g.level === 'ok' ? '' : list(g.todoLines)}`, notes: g.notes, glance: g };
  } catch { return { state: '🟡 지금 상태: 확인하지 못했어요', todo: '🟡 할 일: 아직 알 수 없어요 — 화면에서 다시 봐 주세요', notes: [], glance: null }; }
}

export async function dailyBriefText(env, now, { queued = [], kv: given = null, fromCron = false } = {}) {
  const kv = given || await kvAll(env.DB);
  const lc = await lifecycleAll(env.DB);
  const runs = Object.fromEntries((await getRuns(env.DB)).filter((r) => r.mode === 'paper').map((r) => [r.strategy_id, r]));
  const strats = allStrategies(kv);
  const lines = [`📊 모의투자 오늘 한 줄 · ${mdK(now)} · 가짜 돈, 실제 주문 없음`];

  // 가족 계좌
  const fam = strats.filter((s) => isFamily(s) && !s.closed && runs[s.id]);
  let since = now - 86400;
  const top = await glanceLines(env, kv, now, { fromCron, halted: fam.filter((s) => runs[s.id].state.halted).map((s) => s.profile || plainName(s.name)) });
  let famMove = null; // '바뀐 것' 줄에 쓸 가족 계좌 변화
  const linked = strats.filter((s) => isFamily(s) && !s.closed && s.follows !== undefined);
  if (linked.length) {
    // 2026-12-23 #F-030·#F-031: 사람마다 한 줄(지금 얼마 · 산 것 · 왜/다음). 두 사람 금액을 더한 숫자는 쓰지 않는다.
    const rows = familyRows(linked.map((s) => ({ book: s, state: runs[s.id]?.state })), kv['family:follow'] || null);
    for (const r of rows) lines.push(`💰 ${familyLine(r)}${r.next ? ` · ${r.next}` : ''}`);
    const whys = [...new Set(rows.map((r) => r.why).filter(Boolean))];
    if (whys.length) lines.push(`📦 왜: ${whys.join(' / ')}`);
    const live = fam.filter((s) => runs[s.id].state.lastT);
    if (live.length) {
      since = Math.max(...live.map((s) => runs[s.id].state.lastT));
      famMove = `가족 계좌 ${live.map((s) => { const st = runs[s.id].state, d = st.equity - (st.dayStartEquity ?? st.equity); return `${s.profile} ${Math.round(d) === 0 ? '그대로' : won(d)}`; }).join('·')}`;
    } else famMove = '가족 계좌 새로 시작';
  } else if (fam.length) {
    let eq = 0, init = 0, prevBar = 0, week = 0, lastT = 0;
    for (const s of fam) {
      const st = runs[s.id].state;
      eq += st.equity; init += st.initialCash; prevBar += st.equity - (st.dayStartEquity ?? st.equity);
      lastT = Math.max(lastT, st.lastT || 0);
      // 최근 7일: 7일 전 이전의 마지막 기록과 비교(없으면 시작 금액)
      const old = await env.DB.prepare('SELECT equity FROM equity WHERE run_id = ? AND t <= ? ORDER BY t DESC LIMIT 1').bind(`${s.id}:paper`, now - 7 * 86400).first();
      week += st.equity - (old?.equity ?? st.initialCash);
    }
    if (lastT) since = lastT;
    const who = fam.map((s) => `${s.profile || plainName(s.name)} ${manwon(runs[s.id].state.initialCash)}`).join('·');
    if (lastT) famMove = `가족 계좌 ${Math.round(prevBar) === 0 ? '그대로(±0원)' : won(prevBar)}`;
    lines.push(`💰 가족 계좌(${who}): 지금 합계 ${Math.round(eq).toLocaleString('ko-KR')}원 · 처음부터 ${won(eq - init)}(${pct(init ? eq / init - 1 : 0)}) · 최근 7일 ${won(week)}`);
    const held = [];
    // 장부의 pos = { 종목: { qty, cost, entryT } } (12-06 운영 자료로 확인 — 숫자만 오는 옛 모양도 받음)
    const qtyOf = (q) => (typeof q === 'number' ? q : Number(q?.qty) || 0);
    for (const s of fam) for (const [sym, q] of Object.entries(runs[s.id].state.pos || {})) if (qtyOf(q) > 0) held.push(`${symName(sym)}(${s.profile || plainName(s.name)})`);
    lines.push(held.length ? `📦 들고 있는 것: ${held.join(', ')}` : '📦 들고 있는 것: 없음 — 전부 현금(사는 조건이 아직 안 맞아 기다리는 중)');
  } else lines.push('💰 가족 계좌: 아직 없어요(연구실 [가족] 탭에서 만들어요).');

  // 사고판 것(가족 계좌의 마지막 거래일 이후 — 국내는 하루 늦게 들어오므로)
  let trades = '사고판 것은 확인하지 못했어요';
  try {
    const { results } = await env.DB.prepare("SELECT run_id, COUNT(*) AS n FROM fills WHERE t >= ? AND run_id LIKE '%:paper' GROUP BY run_id").bind(since).all();
    const byId = Object.fromEntries(strats.map((s) => [s.id, s]));
    let famN = 0, labN = 0;
    for (const r of results || []) {
      const s = byId[String(r.run_id).replace(/:paper$/, '')];
      if (!s || s.benchmarkOnly) continue;
      if (isFamily(s)) famN += r.n; else labN += r.n;
    }
    trades = famN || labN ? `가짜 돈으로 사고판 것: 가족 ${famN ? `${famN}번` : '없음'}, 연구용 ${labN ? `${labN}번` : '없음'}` : '사고판 것 없음';
  } catch { /* 위 '확인하지 못했어요' 그대로 */ }
  lines.splice(1, 0, top.state, `🔄 바뀐 것(${mdU(since)}부터): ${[famMove, trades].filter(Boolean).join(' · ')}`, top.todo);
  for (const n of top.notes) lines.push(`⏸️ ${n}`);

  // 연구 계좌 중 지금 수익률이 가장 높은 것(대시보드 topAccount와 같은 거르기)
  const lab = strats.filter((s) => runs[s.id] && !s.benchmarkOnly && !s.sleeve && !s.closed && !isFamily(s) && !s.legacyFamily && lc[s.id]?.stage !== 'retired');
  if (lab.length) {
    const ret = (s) => runs[s.id].state.equity / runs[s.id].state.initialCash - 1;
    const best = lab.sort((a, b) => ret(b) - ret(a))[0];
    const st = runs[best.id].state;
    const days = st.startT ? Math.max(0, Math.floor((now - st.startT) / 86400)) : 0, n = st.fills || 0;
    // 12-06 레드팀: 여럿 중 1등은 운일 수 있어 '몇 개 중 1등'을 늘 적음(추천처럼 읽히지 않게)
    lines.push(`🧪 연구용 모의 계좌 ${lab.length}개 중 지금 수익률 1등: ${plainName(best.name)} ${pct(ret(best))} (가짜 돈 ${manwon(st.initialCash)} 원으로 ${days}일째 굴리는 중 · 거래 ${n}번${days < 30 || n < 10 ? ' · 기간·거래가 적어 운일 수 있음' : ''}) — 시험용이라 가족 계좌와는 다른 돈이에요`);
  }
  // 자료가 안 들어오면 '±0원'을 '변화 없음'으로 읽지 않게(12-06 레드팀): 최근 2일 안의 실패만(dailySummaryText와 같은 기준)
  try {
    const { results } = await env.DB.prepare('SELECT source, last_ok, last_err, err FROM data_health').all();
    const bad = (results || []).filter((h) => (h.last_err || 0) > (h.last_ok || 0) && now - (h.last_err || 0) < 2 * 86400 && failMatters(h, kv['ready:krx:1d'], now));
    if (bad.length) lines.push(`⚠️ 자료가 잘 안 들어오는 곳 ${bad.length}개(${bad.slice(0, 3).map((b) => sourceName(b.source)).join(', ')})${bad.some((b) => PRICE_SOURCE.test(b.source)) ? ' — 위 숫자가 늦을 수 있어요' : ' — 가족·연구 계좌 숫자에는 영향이 없어요'}`);
  } catch { /* 줄 하나 빠질 뿐 */ }
  for (const e of queued.slice(0, 5)) lines.push(`🔔 ${alertText(e, { todo: false, strategy: strats.find((s) => s.id === e.strategy_id) || null })}`);
  if (queued.length > 5) lines.push(`🔔 외 ${queued.length - 5}건(연구실 [기록] 탭)`);
  return lines.join('\n');
}

export async function dailySummaryText(env, now, { settings = parseSettings(null), queued = [], fromCron = false } = {}) {
  const lc = await lifecycleAll(env.DB);
  const runs = Object.fromEntries((await getRuns(env.DB)).map((r) => [r.strategy_id + ':' + r.mode, r]));
  const kv = await kvAll(env.DB);
  const d = kv['decision:current'];
  const top = await glanceLines(env, kv, now, { fromCron });
  const lines = [`📊 모의투자 하루 요약 (${ymd(now + 9 * 3600)})`, top.state, top.todo, '', '※ 가상 돈입니다. 실제 주문은 하지 않습니다.', '※ 장부 숫자는 그날 변화가 아니라 각 장부를 시작한 날부터 쌓인 결과예요. 0.0%는 대개 규칙상 사는 조건이 안 맞아 현금으로 기다리는 장부예요.', ''];
  if (d?.headline) lines.push(`📌 결론: ${d.headline}`, d.connect?.text || '', `(${d.disclaimer})`, '', '자세히(장부별 숫자, 읽지 않아도 됨):');
  const strats = allStrategies(kv);
  for (const s of strats) {
    const r = runs[`${s.id}:paper`];
    const l = lc[s.id];
    if (!r || s.closed) continue;
    const ret = r.state.equity / r.state.initialCash - 1;
    const b = r.state.bench / r.state.initialCash - 1;
    lines.push(`• ${s.name}: 시작부터 ${pct(ret)} (비교: 그냥 보유 ${pct(b)}) — ${l?.label || '평가 대기'}${r.state.halted ? ' ⛔' : ''}`);
  }
  let dataLine = false;
  if (settings.events.data !== 'off') {
    const { results } = await env.DB.prepare('SELECT source, last_ok, last_err, err FROM data_health').all();
    // 2026-11-23: 오래전 한 번 실패하고 꺼진 출처(예: krx:navbf 11-19)가 매일 '데이터 문제'로 찍히지 않게 최근 2일 실패만
    const bad = results.filter((h) => (h.last_err || 0) > (h.last_ok || 0) && now - (h.last_err || 0) < 2 * 86400 && failMatters(h, kv['ready:krx:1d'], now));
    if (bad.length) { lines.push('', `⚠️ 못 받은 자료: ${bad.map((b) => sourceName(b.source)).join(', ')}`); dataLine = true; }
  }
  const ev = queued.filter((e) => !(dataLine && e.kind === 'data_error'));
  if (ev.length) {
    lines.push('', `🔔 지난 요약 뒤 알림 ${ev.length}건`);
    for (const e of ev.slice(0, 15)) lines.push(`· ${alertText(e, { todo: false, strategy: strats.find((s) => s.id === e.strategy_id) || null })}`);
    if (ev.length > 15) lines.push(`· 외 ${ev.length - 15}건 (대시보드 '기록' 탭)`);
  }
  return lines.join('\n');
}

// ---------- scheduled summary (called first thing in every cron tick: one small kv read) ----------
const NOTIFY_KEYS = ['notify:settings', 'notify:sent', 'summary:last', 'test:until'];
async function readNotifyKv(env) {
  const { results } = await env.DB.prepare(`SELECT k, v FROM kv WHERE k IN (${ids(NOTIFY_KEYS)})`).bind(...NOTIFY_KEYS).all();
  const m = Object.fromEntries(results.map((r) => [r.k, r.v]));
  const settings = parseSettings(m['notify:settings']);
  let sentRaw = m['notify:sent'] ?? null;
  let sent = {};
  try { sent = sentRaw ? JSON.parse(sentRaw) : {}; } catch { sent = {}; }
  let legacy = m['summary:last'] ?? null;
  try { legacy = legacy ? JSON.parse(legacy) : null; } catch { /* stored raw */ }
  let test = null;
  try { test = m['test:until'] ? JSON.parse(m['test:until']) : null; } catch { test = null; }
  return { settings, sent: migrateLegacyGuard(sent, legacy, settings), sentRaw, test: { [TEST_KEY]: test } };
}

/** Compare-and-set kv 'notify:sent' so overlapping ticks cannot both claim a slot. */
async function casSent(env, fromRaw, to, now) {
  const toRaw = JSON.stringify(to);
  const r = fromRaw === null
    ? await env.DB.prepare("INSERT OR IGNORE INTO kv (k, v, updated_at) VALUES ('notify:sent', ?1, ?2)").bind(toRaw, now).run()
    : await env.DB.prepare("UPDATE kv SET v = ?1, updated_at = ?3 WHERE k = 'notify:sent' AND v = ?2").bind(toRaw, fromRaw, now).run();
  return (r.meta?.changes ?? 0) === 1 ? toRaw : null;
}

/**
 * Claims due summary slots (cheap) and returns a promise that sends them (for ctx.waitUntil).
 * On a failed send the claim is released so the next tick retries inside the catch-up window.
 */
export async function scheduledSummary(env, now, { fetcher = fetch } = {}) {
  if (!telegramReady(env)) return null;
  const { settings, sent, sentRaw, test } = await readNotifyKv(env);
  const due = dueSummaries({ nowSec: now, settings, sent });
  if (!due.length) return null;
  const next = { ...Object.fromEntries(Object.entries(sent).filter(([k]) => settings.summaryTimes.includes(k))) };
  for (const d of due) next[d.slot] = d.date;
  const claimed = await casSent(env, sentRaw, next, now);
  if (claimed === null) return null;
  return (async () => {
    const { results: queued } = await env.DB.prepare(`SELECT id, kind, strategy_id, message FROM events WHERE notified = ${QUEUED} ORDER BY id LIMIT 200`).all();
    // 2026-12-06 #F-024: '간단히'면 '오늘 한 줄', '자세히'면 예전 하루 요약 그대로
    const body = settings.style === 'simple' ? await dailyBriefText(env, now, { queued, fromCron: true }) : await dailySummaryText(env, now, { settings, queued, fromCron: true });
    const text = (testActive(test, now) ? TEST_PREFIX : '') + body;
    let ok = false;
    try { ok = await sendTelegram(env, text, fetcher); } catch { ok = false; }
    if (ok) await markEvents(env, queued.map((e) => e.id), 1);
    else await casSent(env, claimed, sent, now);
    return { slots: due.map((d) => d.slot), ok, queued: queued.length };
  })();
}

// ---------- settings API ----------
/**
 * 2026-11-24 #F-012: 이 Worker가 쓰는 봇의 사용자 이름과 웹훅 사용 여부(주인 전용 화면 조회). 토큰·웹훅 주소는 돌려주지 않는다.
 * 다른 구역이 같은 봇에 명령(getUpdates/웹훅)을 붙이려 할 때 겹치는지 보려는 것.
 */
export async function botInfo(env, fetcher = fetch) {
  if (!env.TELEGRAM_BOT_TOKEN) return { ready: false };
  const call = async (m) => {
    const res = await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${m}`);
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(`TG_${m}_${res.status}`);
    return j.result || {};
  };
  try {
    const me = await call('getMe');
    const wh = await call('getWebhookInfo');
    return { ready: true, username: me.username || null, webhook: !!wh.url, pending: Number(wh.pending_update_count) || 0 };
  } catch (e) { return { ready: true, error: String(e?.message || e).replace(/bot[0-9]+:[A-Za-z0-9_-]+/g, 'bot***').slice(0, 60) }; }
}
export async function notifyStatus(env, now = Math.floor(Date.now() / 1000)) {
  const { settings, sent } = await readNotifyKv(env);
  const q = await env.DB.prepare(`SELECT COUNT(*) AS n FROM events WHERE notified = ${QUEUED}`).first();
  return { settings, defaults: DEFAULTS, sent, next: nextSummaries({ nowSec: now, settings, sent }), queued: q?.n || 0, telegram: telegramReady(env) };
}
export async function saveNotifySettings(env, input) {
  const { settings: cur } = await readNotifyKv(env);
  const s = validateSettings(input, cur.style);
  const stmts = [kvSetStmt(env.DB, 'notify:settings', s)];
  // No summary any more: nothing would ever deliver queued events, so close them.
  if (!s.summaryTimes.length) stmts.push(env.DB.prepare(`UPDATE events SET notified = 1 WHERE notified = ${QUEUED}`));
  await env.DB.batch(stmts);
  return s;
}
/** 2026-12-06 #F-024: 봇 한마디('조용히'·'자세히')로 알림 방식만 바꿈. 다른 설정은 그대로. */
export async function setNotifyStyle(env, style) {
  const { settings } = await readNotifyKv(env);
  const s = validateSettings({ ...settings, style });
  await env.DB.batch([kvSetStmt(env.DB, 'notify:settings', s)]);
  return s;
}
/** 주인 전용: 앞으로 minutes분(1~30) 동안 나가는 봇 글 첫 줄에 '(시험)'. 0이면 끔. */
export async function setTestMark(env, minutes, now = Math.floor(Date.now() / 1000)) {
  const m = Math.max(0, Math.min(30, Math.floor(Number(minutes) || 0)));
  const until = m ? now + m * 60 : 0;
  const stmts = [kvSetStmt(env.DB, TEST_KEY, { from: now, until })];
  if (m) stmts.push(env.DB.prepare("INSERT INTO events (t, kind, strategy_id, message, notified) VALUES (?, 'security', NULL, ?, 0)")
    .bind(now - 1, `🧪 연구실 '시험 중' 표시를 ${m}분 켰어요 — 그동안 생기는 봇 글 첫 줄에 '(시험)'이 붙어요. 직접 켠 게 아니면 관리자 비밀번호를 바꾸세요.`));
  await env.DB.batch(stmts);
  return { until };
}
/** Manual sends from the settings card. 'summary' previews the summary incl. queued events without consuming them. */
export async function notifyTest(env, mode, now = Math.floor(Date.now() / 1000), fetcher = fetch) {
  if (!telegramReady(env)) return { sent: false, error: '텔레그램이 아직 연결되지 않았습니다 (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID)' };
  if (mode === 'summary') {
    const { settings } = await readNotifyKv(env);
    const { results: queued } = await env.DB.prepare(`SELECT id, kind, strategy_id, message FROM events WHERE notified = ${QUEUED} ORDER BY id LIMIT 200`).all();
    const body = settings.style === 'simple' ? await dailyBriefText(env, now, { queued }) : await dailySummaryText(env, now, { settings, queued });
    return { sent: await sendTelegram(env, '[미리보기] ' + body, fetcher) };
  }
  return { sent: await sendTelegram(env, '[모의투자봇] 알림 테스트입니다. (가상 투자 알림 전용 · 실제 주문 없음)', fetcher) };
}
