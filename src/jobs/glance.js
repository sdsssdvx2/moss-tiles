// 2026-12-22: 주식을 모르는 사람이 맨 위 세 칸만 보고 알게 — '지금 상태 · 오늘 바뀐 것 · 할 일'.
// 화면(api.js overview.glance)과 봇 요약(notify.js)이 같은 판정을 쓴다. 읽기만 한다: 장부·신호·결정에는 손대지 않는다.
// 지키는 것: 고장·멈춤·자료 없음·주인이 볼 것이 있으면 '할 일 없음'(level 'ok')이라고 하지 않는다.
//   ok    잘 돎, 할 일 없음            watch 늦는 것이 있지만 저절로 다시 함
//   look  고장은 아니고 주인이 볼 것    act   고쳐야 함            wait  아직 판단할 기록이 없음
// 화면을 오래 열어 뒀거나 서버에 못 닿은 경우('확인 못 함')는 브라우저만 알 수 있어 dashboard.js가 판정한다.
import { healthReport, HEALTH_KEYS } from './health.js';
import { selfCheckProblems } from './selfcheck.js';
import { DAY, HOUR, kstDayT } from '../core/calendar.js';
import { sourceName } from '../ui/words.js';

/** 판정에 필요한 kv 열쇠(화면은 kv를 골라 읽으므로 api.js가 이 목록을 더해 읽는다). */
export const GLANCE_KEYS = Object.freeze([...new Set([...HEALTH_KEYS, 'decision:current', 'decision:weeklyAt', 'research:lastImport', 'sleeve:aggressive:stopped'])]);
/** 최근 보안 기록(주인이 확인할 로그인). 기록 표 전체를 훑지 않게 마지막 300줄만 본다. */
export const SECURITY_SQL = "SELECT t, message FROM events WHERE id > (SELECT COALESCE(MAX(id), 0) FROM events) - 300 AND kind = 'security' ORDER BY id DESC LIMIT 10";

const TICK_ACT_MIN = 120; // 10분마다 도는 일이 이만큼 멈추면 '늦음'이 아니라 '멈춤'
const span = (min) => (min >= 2 * 1440 ? `${Math.round(min / 1440)}일` : min >= 120 ? `${Math.round(min / 60)}시간` : `${min}분`);

const SELF_TODO = {
  full: '결론 계산이 왜 멈췄는지 봐야 해요',
  nodecision: '결론 계산이 왜 안 되는지 봐야 해요',
  weekly: '월요일 결론이 왜 안 나갔는지 봐야 해요',
  research: "GitHub Actions에서 'weekly'를 다시 돌려야 해요",
  ai: '무료 AI 한도와 모델이 살아 있는지 봐야 해요',
  crypto1d: '코인 시세가 왜 안 들어오는지 봐야 해요',
  krx1d: '국내 시세가 왜 안 들어오는지 봐야 해요',
};
/** 자기 점검 문장에 남은 어려운 말만 바꾼다. */
export const easySelfText = (t) => String(t).replace(/자동 결정\(전체 평가\)/g, '결론을 다시 계산하는 일').replace(/자동 결정이/g, '결론이').replace(/결론·성과표가/g, '결론이').replace(/\(GitHub Actions 'weekly' 확인\)/g, '').replace(/코인 일봉 시세/g, '코인 하루 시세');

/** 자기 점검이 보낸 글(여러 문제가 ' / '로 이어짐)에서 고칠 것 목록을 찾는다. 모르는 문제면 빈 목록. */
export function selfTodos(message) {
  const m = String(message);
  const rules = [[/전체 평가/, 'full'], [/한 번도 안 나왔어요/, 'nodecision'], [/월요일 결론이 \d+일째/, 'weekly'], [/주간 연구 결과/, 'research'], [/무료 AI 판단/, 'ai'], [/코인 일봉/, 'crypto1d'], [/국내 ETF 시세가/, 'krx1d']];
  return rules.filter(([re]) => re.test(m)).map(([, k]) => SELF_TODO[k]);
}

/** /health의 짧은 코드 → 쉬운 한 줄. 자기 점검(고쳐야 함)이 같은 일을 이미 말하면 null. */
function plainHealth(code, checks, has) {
  const c = String(code);
  if (c === 'tick:none') return { level: 'wait', text: '아직 첫 실행 기록이 없어요' };
  if (c.startsWith('tick:stale')) {
    const stopped = checks.tickAgeMin >= TICK_ACT_MIN;
    return { level: stopped ? 'act' : 'watch', text: `10분마다 하던 일이 ${span(checks.tickAgeMin)}째 ${stopped ? '멈춰 있어요' : '늦어지고 있어요'}`, todo: '프로그램이 도는 서버(Cloudflare)가 왜 멈췄는지 봐야 해요' };
  }
  if (c.endsWith(':none') && /^(krx1d|crypto1d|crypto1h):/.test(c)) return { level: 'wait', text: `${c.startsWith('krx') ? '국내' : '코인'} 시세가 아직 한 번도 안 들어왔어요` };
  if (c === 'krx1d:due') return { level: 'watch', text: '들어올 때가 된 국내 시세가 아직 안 왔어요' };
  if (c.startsWith('krx1d')) return has('krx1d') ? null : { level: 'watch', text: `국내 시세가 ${checks.krxLagDays}거래일 늦어요` };
  if (c.startsWith('crypto1d')) return has('crypto1d') ? null : { level: 'watch', text: `코인 하루 시세가 ${checks.crypto1dLagDays}일 늦어요` };
  if (c.startsWith('crypto1h')) return has('crypto1d') ? null : { level: checks.crypto1hLagHours >= 24 ? 'act' : 'watch', text: `코인 1시간 시세가 ${span(checks.crypto1hLagHours * 60)} 늦어요`, todo: SELF_TODO.crypto1d };
  if (c.startsWith('candidate:lag')) return { level: 'watch', text: '새로 시험하는 전략 하나가 시세를 못 받고 있어요' };
  if (c.startsWith('task:error')) return { level: 'watch', text: '최근 6시간 안에 작업 하나가 실패했어요' };
  if (c.startsWith('source:')) return { level: 'watch', text: `‘${sourceName(c.slice(7))}’을(를) 마지막에 못 받았어요` };
  if (c.startsWith('ai:fail')) return has('ai') ? null : { level: 'act', text: `무료 AI 판단이 ${checks.aiOkAgeHours}시간째 실패해요`, todo: SELF_TODO.ai };
  if (c.startsWith('lifecycle:full')) return has('full') || has('nodecision') ? null : { level: 'watch', text: '결론을 다시 계산하는 일이 늦어지고 있어요' };
  return { level: 'watch', text: '점검에서 평소와 다른 것이 나왔어요' }; // 새 문제 코드가 생겨도 '이상 없음'으로 새지 않게
}

const kstText = (t) => { const d = new Date((t + 9 * HOUR) * 1000); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };

/**
 * 지금 상태와 할 일. { level, state, stateLines[], todo, todoLines[], notes[] } — 모두 그대로 보여 줄 수 있는 글.
 * kv = GLANCE_KEYS + 'mkt:guard', healthRows = data_health 줄, security = SECURITY_SQL 결과,
 * halted = 쉬는 가족 계좌 이름들, fromCron = 예약 실행 안에서 부름(지금 돌고 있으니 '실행이 멈춤'은 보지 않음).
 */
export function labGlance({ kv = {}, healthRows = [], security = [], halted = [], now, fromCron = false }) {
  const items = [];
  const self = selfCheckProblems(kv, now);
  const has = (k) => self.some((p) => p.key === k);
  for (const p of self) items.push({ level: 'act', text: easySelfText(p.text), todo: SELF_TODO[p.key] || '무엇이 멈췄는지 봐야 해요' });
  const h = healthReport(kv, healthRows, now);
  for (const code of h.problems) {
    if (fromCron && code.startsWith('tick:')) continue;
    const x = plainHealth(code, h.checks, has);
    if (x) items.push(x);
  }
  const d = kv['decision:current'];
  if (!d && !has('nodecision')) items.push({ level: 'wait', text: '첫 결론을 계산하는 중이에요' });
  // 고장은 아니지만 주인만 볼 수 있는 것
  if (d?.verdict === 'ready') items.push({ level: 'look', todo: '결론이 바뀌었어요. 아래 결론을 읽어 보세요. 읽기 전에는 아무 일도 일어나지 않고, 실제 돈은 저절로 들어가지 않아요' });
  const gone = kv['mkt:guard']?.frozen || [];
  if (gone.length) items.push({ level: 'look', todo: `업비트 목록에서 사라진 코인(${gone.map((s) => String(s).replace('KRW-', '')).slice(0, 3).join(', ')})이 있어요. 업비트에서 확인해 보세요` });
  for (const e of security) {
    if (now - e.t >= DAY) continue;
    if (/처음 보는 기기/.test(e.message)) { items.push({ level: 'look', todo: `${kstText(e.t)}에 처음 보는 기기로 로그인했어요. 본인이면 그냥 두고, 아니면 관리자 비밀번호를 바꾸세요` }); break; }
  }
  const of = (l) => items.filter((x) => x.level === l);
  const act = of('act'), watch = of('watch'), wait = of('wait'), look = of('look');
  const level = act.length ? 'act' : look.length ? 'look' : watch.length ? 'watch' : wait.length ? 'wait' : 'ok';
  const uniq = (list) => [...new Set(list.filter(Boolean))];
  const state = act.length ? '고장 난 곳이 있어요' : watch.length ? '돌고 있지만 늦는 것이 있어요' : wait.length ? '아직 준비 중이에요' : '잘 돌아가고 있어요';
  const todoLines = uniq([...act, ...look].map((x) => x.todo));
  const todo = act.length ? '고쳐야 해요' : look.length ? '확인할 것이 있어요'
    : watch.length ? '지금 당장은 없어요' : wait.length ? '아직 알 수 없어요' : '없어요';
  if (level === 'watch') todoLines.push('저절로 다시 해 봐요. 내일도 이 글이 보이면 고쳐야 해요');
  if (level === 'wait') todoLines.push('첫 기록이 들어온 뒤에 알려 드려요');
  if (level === 'ok') todoLines.push('모두 저절로 돌아가요. 누르거나 살 것이 없어요');
  const notes = [];
  if (halted.length) notes.push(`가족 계좌(${halted.join(', ')})는 정해 둔 손실 한도에 닿아 쉬는 중이에요. 쉰 뒤 저절로 다시 시작해요`);
  if (kv['sleeve:aggressive:stopped']) notes.push('위험하게 굴려 보던 실험 계좌는 손실 한도에 닿아 멈춰 있어요. 그대로 둬도 돼요');
  return { level, state, stateLines: uniq([...act, ...watch, ...wait].map((x) => x.text)), todo, todoLines, notes };
}

// ---------- 오늘 바뀐 것 ----------
const won = (x) => `${Math.abs(Math.round(x)).toLocaleString('ko-KR')}원`;
const barDay = (t) => { const d = new Date(t * 1000); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; }; // 봉 이름표(UTC 자정 = 그 거래일)
const short = (n) => String(n || '').replace(/\s*\(.*\)$/, '');

/** 이 봉이 오늘(한국 날짜) 새로 들어온 것인가. 하루 봉은 다음 날 아침에 들어온다(국내 8시 무렵, 코인 9시). */
export const arrivedToday = (t, tf, now) => (tf === '1h' ? t >= kstDayT(now) - 9 * HOUR : t + DAY >= kstDayT(now));

/**
 * 오늘 바뀐 것(쉬운 문장 목록). books = [{ id, name, label, family, bench, timeframe, state }] 모의 장부,
 * fills = 최근 가상 체결(새것부터, { run_id, t, side, name }), fillsCap = 읽어 온 최대 줄 수.
 */
export function labChanges({ books, fills = [], fillsCap = 60, decision = null, decisionLog = [], now }) {
  const out = [];
  const byRun = Object.fromEntries(books.map((b) => [`${b.id}:paper`, b]));
  const fam = books.filter((b) => b.family && b.state?.lastT);
  const linked = books.some((b) => b.family && b.linked);
  if (linked) {
    // 2026-12-23 #F-030: 연구실 전략을 따르는 계좌는 사람마다 따로 적는다(합계 한 숫자로 묶지 않음). 금액·산 것은 바로 위 '가족 계좌' 칸에 있다.
    const seen = fam.filter((b) => arrivedToday(b.state.lastT, '1d', now));
    const d = (b) => Math.round(b.state.equity - (b.state.dayStartEquity ?? b.state.equity));
    if (seen.length) out.push(`가족 계좌 하루 변화: ${seen.map((b) => `${b.label} ${d(b) ? `${won(d(b))} ${d(b) > 0 ? '늘었어요' : '줄었어요'}` : '그대로'}`).join(' · ')} (${barDay(Math.max(...seen.map((b) => b.state.lastT)))} 장까지)`);
    else out.push(fam.length ? `가족 계좌: 오늘 새로 들어온 국내 시세가 없어요 (${barDay(Math.max(...fam.map((b) => b.state.lastT)))} 장까지)` : '가족 계좌: 새로 시작해서 첫 거래일을 기다려요');
  } else if (fam.length) {
    const last = Math.max(...fam.map((b) => b.state.lastT));
    const total = fam.reduce((a, b) => a + b.state.equity, 0);
    const diff = Math.round(fam.filter((b) => b.state.lastT === last).reduce((a, b) => a + b.state.equity - (b.state.dayStartEquity ?? b.state.equity), 0));
    const move = diff > 0 ? `${won(diff)} 늘었어요` : diff < 0 ? `${won(diff)} 줄었어요` : '그대로예요';
    const sum = `합계 ${Math.round(total).toLocaleString('ko-KR')}원`;
    if (arrivedToday(last, '1d', now)) out.push(`가족 계좌: ${move} (${sum}, ${barDay(last)} 장까지)`);
    else out.push(`가족 계좌: 오늘 새로 들어온 국내 시세가 없어요 (${sum}, ${barDay(last)} 장까지)`);
  }
  const fresh = fills.filter((f) => { const b = byRun[f.run_id]; return b && !b.bench && arrivedToday(f.t, b.timeframe, now); });
  const famF = fresh.filter((f) => byRun[f.run_id].family), labF = fresh.filter((f) => !byRun[f.run_id].family);
  for (const f of famF.slice(0, 3)) out.push(`가족 계좌(${byRun[f.run_id].label})가 가짜 돈으로 ${f.side === 'BUY' ? '산' : '판'} 것: ${f.name}`);
  if (labF.length) out.push(`연구용 계좌 ${new Set(labF.map((f) => f.run_id)).size}개가 가짜 돈으로 ${labF.length}번${fills.length >= fillsCap && fresh.length === fills.length ? ' 넘게' : ''} 사고팔았어요`);
  if (!fresh.length) out.push('사고판 것은 없어요');
  const rest = books.filter((b) => !b.bench && b.state?.halted && b.state.haltedT && arrivedToday(b.state.haltedT, b.timeframe, now));
  if (rest.length) out.push(`손실 한도에 닿아 오늘부터 쉬는 계좌: ${rest.slice(0, 2).map((b) => (b.family ? `가족(${b.label})` : short(b.name))).join(', ')}${rest.length > 2 ? ` 외 ${rest.length - 2}개` : ''}`);
  if (decision?.headline) {
    const moved = decisionLog.some((c) => c.t >= kstDayT(now) - 9 * HOUR);
    const stale = decision.at && now - decision.at > 12 * HOUR; // 6시간마다 새로 계산해야 함
    out.push(stale ? `결론을 오늘 새로 계산하지 못했어요. 마지막 결론: ${decision.headline}` : `${moved ? '결론이 바뀌었어요' : '결론은 그대로예요'}: ${decision.headline}`);
  }
  return out;
}
