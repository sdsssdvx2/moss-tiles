// '어떻게 배우나' 네 줄 (2026-12-23 #F-030 2). 저장된 숫자만 읽어 쉬운 말로 — 새로 계산하거나 바꾸는 것은 없다.
import { candidateById } from '../strategies/candidates.js';
import { plainStrategy } from './family-view.js';
import { CASH_LIKE } from '../config.js';

const kday = (t) => { const d = new Date((t + 9 * 3600) * 1000); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`; };
/** 공개일(한국 날짜) 이후 첫 일요일 = 주간 검증이 도는 날. */
export function firstSunday(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7));
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
}
export function learnLines(kv) {
  const L = [];
  L.push('신경망이나 강화학습이 아니에요. 미리 적어 둔 규칙을 옛 시세로 시험해서 통과한 것만 쓰고, 못 넘으면 버려요. 기계학습도 견줘 봤지만 지금 규칙보다 낫지 않아 안 써요(12월 23일)');
  const im = kv['research:lastImport'], total = Object.values(kv['research:trials'] || {}).reduce((a, n) => a + (n | 0), 0);
  L.push(im ? `매주 일요일 — 규칙의 숫자를 바꿔 다시 시험: ${kday(im.gen || im.at)}에 ${im.tried != null ? `${im.tried}개 시험해 ` : ''}${im.variants | 0}개 채택${total ? ` (지금까지 시험 ${total}개)` : ''}` : '매주 일요일 — 규칙의 숫자를 바꿔 다시 시험: 아직 첫 결과가 없어요');
  const st = Object.entries(kv['candidates:status'] || {});
  const n = (s) => st.filter(([, v]) => v.status === s).length;
  const next = st.filter(([id, v]) => v.status === 'waiting' && candidateById[id]?.releaseDate).map(([id]) => candidateById[id]).sort((a, b) => (a.releaseDate < b.releaseDate ? -1 : 1))[0];
  L.push(`2주마다 — 새 규칙 하나를 판정: ${next ? `다음은 ${firstSunday(next.releaseDate)} '${plainStrategy(next.name)}'` : '기다리는 후보 없음'} (지금까지 통과 ${n('released')}개, 탈락 ${n('rejected')}개)`);
  const sc = kv['ai:scorecard'];
  if (sc?.nDir) {
    const etf = Object.entries(sc.bySym || {}).filter(([s, v]) => /^\d/.test(s) && !CASH_LIKE.has(s) && v.nDir);
    const nd = etf.reduce((a, [, v]) => a + v.nDir, 0), hit = etf.reduce((a, [, v]) => a + (v.hit || 0) * v.nDir, 0);
    L.push(`6시간마다 — AI가 매긴 점수를 7일 뒤 실제 가격과 맞춰 보고 AI에게 다시 알려 줘요: 방향이 맞은 비율 ${Math.round(sc.hit * 100)}%${nd ? `(국내 ETF만 보면 ${Math.round((hit / nd) * 100)}%)` : ''}. 비교용 계좌에만 쓰고 가족 계좌에는 안 써요`);
  } else if (sc?.prev?.nDir) L.push(`6시간마다 — AI가 매긴 점수를 7일 뒤 실제 가격과 맞춰 봐요: AI를 바꾼 지 얼마 안 돼 새 AI는 아직 채점 전이에요. 바꾸기 전 AI는 방향이 맞은 비율 ${Math.round(sc.prev.hit * 100)}%였어요`);
  else L.push('6시간마다 — AI가 매긴 점수를 7일 뒤 실제 가격과 맞춰 봐요: 아직 채점된 것이 없어요');
  return L;
}
