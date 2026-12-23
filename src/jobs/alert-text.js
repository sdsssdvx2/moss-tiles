// 2026-12-22: 봇 알림을 주식 모르는 사람 말로. 보낼 때만 바꾸고, 저장된 기록([기록] 탭)과 알림을 만드는 쪽(장부·평가·수집)은 그대로 둔다.
// 바꾼 알림 끝에는 '이 알림으로 할 일' 한 줄. 모르는 글은 손대지 않고 그대로 보낸다(뜻을 지어내지 않게).
import { selfTodos, easySelfText } from './glance.js';
import { sourceName } from '../ui/words.js';
import { isFamilyBook } from '../strategies/family.js';

const NONE = '✅ 이 알림으로 할 일: 없어요';
const none = (why) => (why ? `${NONE} — ${why}` : NONE);
const LOOK = '🔎 이 알림으로 할 일: ';
const FIX = '🔧 이 알림으로 할 일: ';

/** 손실 한도로 쉬는 계좌 이름. 가족이면 '가족 계좌(본인)'. */
const accountName = (s) => (!s ? '모의 계좌 하나' : isFamilyBook(s) ? `가족 계좌(${s.profile || '가족'})` : `연구용 계좌 '${String(s.name).replace(/\s*\(.*\)$/, '')}'`);

/** 알림 하나 → [쉬운 글, 할 일 줄]. 바꿀 줄 모르는 글이면 null. strategy = 그 알림의 전략(없으면 null). */
function rewrite(e, strategy) {
  const m = String(e.message);
  let x;
  switch (e.kind) {
    case 'self_check':
      if (m.startsWith('🩺 연구실 자기 점검: ')) {
        const todo = selfTodos(m);
        return [`🩺 고장 알림: ${easySelfText(m.slice('🩺 연구실 자기 점검: '.length))}`, `${FIX}고쳐야 해요 — ${todo.length ? todo.join(' / ') : '무엇이 멈췄는지 봐야 해요'}`];
      }
      if ((x = /^⚠️ D1 읽기 오늘\(UTC\) (\d+)만 행/.exec(m))) return [`⚠️ 오늘 저장소를 평소보다 많이 읽었어요(하루 무료 한도 500만 줄 중 ${x[1]}만 줄). 시세 모으기와 가짜 돈 기록은 그대로 돌고, 화면만 조금 늦게 새로 고쳐요.`, `${LOOK}오늘은 없어요. 며칠 이어지면 봐야 해요(한도를 넘으면 같은 계정의 다른 사이트도 멈춰요)`];
      if (m.startsWith('📡 ')) return [m, NONE];
      if (m.startsWith('⚠️ 국내 시세가 멈췄어요')) return [m, `${FIX}고쳐야 해요 — 예비 시세 받는 곳을 켜야 해요`];
      return null;
    case 'decision_weekly':
      return [m, /^📌 이번 주 결론: 지금은 실제 돈을 넣을 단계가 아니에요/.test(m) ? none('저절로 계속 시험해요') : `${LOOK}결론이 평소와 달라요. 화면에서 결론을 읽어 보세요. 실제 돈은 저절로 들어가지 않아요`];
    case 'halt':
      if (m.includes('공격형 슬롯 전체 손실')) return [`⛔ 위험하게 굴려 보던 실험 계좌를 모두 멈췄어요. 정해 둔 손실 한도를 넘었기 때문이에요. 가짜 돈이라 실제 손해는 없어요.`, none('멈춘 채 둬도 돼요. 저절로 다시 시작하지는 않아요')];
      if ((x = /^고점 대비 ([\d.]+)% 손실 → 한도 (\d+)%/.exec(m))) return [`⛔ ${accountName(strategy)}가 쉬어요. 가장 많았을 때보다 ${x[1]}% 줄어 정해 둔 한도(${x[2]}%)를 넘어서, 가진 것을 모두 팔고 멈춰요. 가짜 돈이라 실제 손해는 없어요.`, none('쉰 뒤 저절로 다시 시작해요')];
      return null;
    case 'data_error':
      if ((x = /^⚠️ 데이터 오류: (\S+) — /.exec(m))) return [`⚠️ 자료 하나를 못 받았어요: ${sourceName(x[1])}. 저절로 다시 받아 봐요.`, `${LOOK}지금 당장은 없어요. 내일도 안 들어오면 봐야 해요`];
      return null;
    case 'market_alert':
      if ((x = /^🚨 코인 시장 신호: (.+) → 청산 전용/.exec(m))) return [`🚨 거래소가 주의하라고 알린 코인이 있어요: ${x[1]}. 그래서 가짜 돈 계좌가 이 코인을 새로 사지 않아요.`, /사라짐/.test(m) ? `${LOOK}업비트에서 사라진 코인이 맞는지 확인해 보세요` : NONE];
      if ((x = /^⚠️ (.+) → 알트코인 새 매수 보류/.exec(m))) return [`⚠️ ${x[1]}. 그래서 비트코인·이더리움 말고 다른 코인은 가짜 돈으로도 잠시 새로 사지 않아요.`, none('풀리면 저절로 다시 사요')];
      return null;
    default:
      return null;
  }
}

/** 봇으로 보낼 글. todo:false = 하루 요약 안에 끼울 때(할 일은 요약 맨 위에 따로 있음). */
export function alertText(e, { strategy = null, todo = true } = {}) {
  const r = rewrite(e, strategy);
  if (!r) return String(e.message);
  return todo ? `${r[0]}\n${r[1]}` : r[0];
}
