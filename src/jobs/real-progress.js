// '실제 돈은 언제?'에 답하는 한 줄(2026-12-24 #F-034 2): 미리 정한 조건 중 몇 개를 넘었고 무엇이 남았는지.
// 결정(kv decision:current)에 이미 있는 판정을 쉬운 말로 옮기기만 한다. 기준·판정에는 손대지 않고, 실제 주문 기능도 없다.
import { plainStrategy } from './family-view.js';

/** 기준 문장 → 쉬운 말. 모르는 문장이면 원래 글 그대로. */
export function plainCheck(text) {
  const t = String(text);
  let m;
  if (/^과거 자료 검증/.test(t)) return '과거 검증';
  if (/^운영 점검/.test(t)) return '운영 점검(가짜 돈 계좌가 계산대로 움직이는지)';
  if ((m = /실제 조정 (\d+)\/(\d+)회/.exec(t))) return `사고판 날 ${m[1]}/${m[2]}번`;
  if ((m = /^모의 수익 (\S+%) ≥ .*기준 (\S+%)/.exec(t))) return `그냥 들고 있기보다 나음(지금 ${m[1]}, 넘을 값 ${m[2]})`;
  if ((m = /실력 확률 (\d+%) \(≥ (\d+%)\)/.exec(t))) return `운이 아닐 확률 ${m[1]}(${m[2]} 넘어야)`;
  if ((m = /최대 낙폭 (\S+%) \(한도 (\S+%)\)/.exec(t))) return `손실 한도 안(지금 ${m[1]}, 한도 ${m[2]})`;
  return t;
}
export function realProgress(d) {
  if (!d?.nearest || d.verdict === 'ready') return null;
  const c = (d.candidates || []).find((x) => x.id === d.nearest.id);
  if (!c?.checks?.length) return null;
  const left = c.checks.filter((x) => !x.ok).map((x) => plainCheck(x.text));
  return `조건 ${c.checks.length}개 중 ${c.checks.length - left.length}개 넘었어요(가장 가까운 '${plainStrategy(c.name)}'). 남은 것: ${left.join(' · ')}`;
}
