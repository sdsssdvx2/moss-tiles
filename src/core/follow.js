// 가족 계좌가 어느 연구실 전략을 따를지 정하는 순수 규칙 (2026-12-23 #F-031). I/O 없음, 가상 돈만.
// 규칙은 결과를 보기 전에 고정했다(계획-가족장부잇기.md). 모의 수익은 고르는 데 쓰지 않는다.
//   1) 따를 수 있는 것: 국내 · 과거 검증 통과 뒤 모의 검증 중(paper) 또는 그 위(live_candidate).
//      기준선·연구용·AI/뉴스 덧씌움·선물 시뮬레이션·공격 슬롯/장부·과거 검증이 불가능한 것·가족 장부는 뺀다.
//   2) 여럿이면 연구실 전체 시도 수로 보정한 실력 확률(dsrLab)이 높은 것, 같으면 id 순.
//   3) 한 번 고르면 갈아타지 않는다. 그 전략 자신이 탈락·중단하거나 목록에서 빠지면 그만두고 팔며, 그때 다시 고른다.
//      새 버전이 나와 '대체됨'이 된 것만으로는 그만두지 않는다(그러면 새 버전마다 갈아타게 된다).
//   4) 그만둔 전략은 REPICK_DAYS 안에는 다시 고르지 않는다. 따를 것이 없으면 현금.
// 저장: kv 'family:follow' = { v:1, segs:[{ from, id|null, name, why, at }], dropped:{ id: t } }. segs는 덧붙이기만 한다.
//   from 봉 '다음' 봉부터 그 줄이 효력 → 이미 지난 봉의 판단은 바뀌지 않아 처음부터 다시 돌려도 체결이 같다.
export const REPICK_DAYS = 28;
const DAY = 86400;
const OK_STAGES = ['paper', 'live_candidate'];
const END_WHY = { bt_failed: '과거 검증 기준에서 탈락', halted: '손실 한도에 닿아 중단' };

/** 이 전략을 가족 계좌가 따를 수 있는 종류인가(단계는 보지 않음). f = lifecycle.js의 facts 한 줄. */
export function followKind(f) {
  return !!f && f.market === 'krx' && !f.benchmarkOnly && !f.researchOnly && !f.simulationOnly && !f.sleeve && !f.growthCandidate && !f.noBacktest && !f.external && !f.overlay && !f.memberBook;
}
export const followable = (f) => followKind(f) && OK_STAGES.includes(f.stage) && !!f.bt;

/**
 * 따르던 전략을 그만둘 까닭(없으면 null). 'backtest'(검증 자료가 잠깐 없음)는 그만두는 까닭이 아니다.
 * f.ownStage = 대체 표시를 하기 전의 자기 단계, f.prevStage = 직전에 저장된 단계(부분 평가에서 난 중단을 놓치지 않게).
 */
export function dropReason(f) {
  if (!f) return '전략 목록에서 빠짐';
  const st = f.ownStage || f.stage;
  if (END_WHY[st]) return END_WHY[st];
  if (f.prevStage === 'halted') return END_WHY.halted;
  if (!followKind(f)) return '따를 수 있는 종류가 아니게 됨';
  return null;
}

/** 지금 효력 있는(마지막) 줄. */
export const currentSeg = (follow) => (Array.isArray(follow?.segs) && follow.segs.length ? follow.segs[follow.segs.length - 1] : null);

/**
 * 이번 평가 뒤의 따르기 기록. 바뀐 것이 없으면 { follow: 그대로, seg: null }.
 * @param facts 전체 평가의 facts(단계는 대체·정지까지 반영한 마지막 값)
 * @param from 지금 시세가 확정된 마지막 국내 봉('ready:krx:1d')
 */
export function nextFollow(follow0, facts, { now, from }) {
  if (!Number.isFinite(from)) return { follow: follow0 || null, seg: null };
  const cur = currentSeg(follow0);
  const dropped = { ...(follow0?.dropped || {}) };
  let why = null;
  if (cur?.id) {
    const r = dropReason(facts.find((f) => f.id === cur.id));
    if (!r) return { follow: follow0, seg: null };
    dropped[cur.id] = now;
    why = `${cur.name}: ${r}`;
  }
  const list = facts.filter((f) => followable(f) && !(dropped[f.id] != null && now - dropped[f.id] < REPICK_DAYS * DAY))
    .sort((a, b) => (b.bt.dsrLab ?? -1) - (a.bt.dsrLab ?? -1) || (a.id < b.id ? -1 : 1));
  const pick = list[0] || null;
  if (!pick && cur && !cur.id) return { follow: follow0, seg: null }; // 여전히 따를 것이 없음
  const seg = {
    from, at: now, id: pick?.id || null, name: pick?.name || null, ...(pick?.def ? { def: pick.def } : {}),
    why: [why, pick ? `과거 검증을 통과한 국내 전략 ${list.length}개${list.length > 1 ? ' 중 실력 확률이 가장 높음' : '뿐이라 이것을 따름'}(비교·연구용 제외)` : '과거 검증을 통과한 국내 전략이 없어 현금으로 기다림'].filter(Boolean).join(' → '),
  };
  return { follow: { v: 1, segs: [...(follow0?.segs || []), seg], dropped }, seg };
}

/** 봉 t에 효력 있는 줄의 번호(없으면 -1). */
export function segIndexAt(segs, t) {
  let k = -1;
  for (let i = 0; i < segs.length; i++) if (segs[i].from < t) k = i;
  return k;
}
