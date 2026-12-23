// 사전 등록(backtest/ML-PREREG-20261223.md)의 모델 2개. 순수 함수만, 외부 패키지·무작위 없음.
// 운영 전략 목록(src/strategies)에 등록하지 않는다. 비교 연구에만 쓴다.
import { sma } from '../../src/core/indicators.js';
import { realizedVol, monthOf } from '../../src/strategies/common.js';

export const EQ = ['278530', '379800'];
export const BOND = '153130';
export const NEED = 253;      // 252일 수익에 필요한 종가 수
export const HORIZON = 21;    // 맞힐 값의 길이(거래일)
export const STEP = 5;        // 학습 표본 간격(거래일)
export const CLIP = 3;
export const HURDLE = 2 * 0.00015 + 2 * 0.0005; // 왕복 비용 0.13%
export const TARGET_VOL = 0.08, VOL_N = 60;     // etf_voltarget_v1 과 같음
const ETF_RISK = { maxPositionWeight: 0.30, minCash: 0.40, dailyLossLimit: 0.02, weeklyLossLimit: 0.04, maxDrawdownHalt: 0.20 };

export const FEATURES = ['ret21', 'ret63', 'ret126', 'ret252', 'sma200', 'volRatio', 'vol60', 'dd252'];

/** 마지막 종가까지의 정보로만 만든 입력값 8개. 자료가 모자라면 null. */
export function features(closes) {
  if (closes.length < NEED) return null;
  const c = closes.slice(-NEED), last = c[c.length - 1];
  const v60 = realizedVol(c, 60, 252), v20 = realizedVol(c, 20, 252);
  if (!(v60 > 0) || !(v20 > 0)) return null;
  const ret = (n) => Math.log(last / c[c.length - 1 - n]) / (v60 * Math.sqrt(n / 252));
  const x = [ret(21), ret(63), ret(126), ret(252), (last / sma(c, 200) - 1) / v60, Math.log(v20 / v60), v60, last / Math.max(...c.slice(-252)) - 1];
  return x.every(Number.isFinite) ? x : null;
}

/**
 * 학습 표본. 맞힐 값 = (다음 봉 시가 → 그 21봉 뒤 시가 로그 수익 - 같은 날짜의 단기채권 로그 수익) ÷ (60일 변동성 × √(21/252)).
 * 맞힐 값의 마지막 날(end)이 toT 이하인 표본만 돌려준다 → 시험 기간 가격이 학습에 새지 않는다.
 */
export function samples(series, toT) {
  const bond = new Map((series[BOND] || []).map((b) => [b.t, b.o]));
  const out = [];
  for (const sym of EQ) {
    const bars = series[sym] || [], closes = bars.map((b) => b.c);
    for (let i = NEED - 1; i + 1 + HORIZON < bars.length; i += STEP) {
      const a = bars[i + 1], z = bars[i + 1 + HORIZON];
      if (z.t > toT) break;
      const b0 = bond.get(a.t), b1 = bond.get(z.t);
      if (!b0 || !b1) continue;
      const x = features(closes.slice(i + 1 - NEED, i + 1));
      if (!x) continue;
      const scale = x[6] * Math.sqrt(HORIZON / 252);
      const y = (Math.log(z.o / a.o) - Math.log(b1 / b0)) / scale;
      out.push({ sym, t: bars[i].t, end: z.t, x, y: Math.max(-CLIP, Math.min(CLIP, y)) });
    }
  }
  return out;
}

const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/** 대칭 양의 정부호 연립방정식(가우스 소거, 부분 피벗). */
export function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(M[i][k]) > Math.abs(M[p][k])) p = i;
    [M[k], M[p]] = [M[p], M[k]];
    for (let i = k + 1; i < n; i++) {
      const f = M[i][k] / M[k][k];
      for (let j = k; j <= n; j++) M[i][j] -= f * M[k][j];
    }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) x[i] = (M[i][n] - M[i].reduce((s, v, j) => (j > i && j < n ? s + v * x[j] : s), 0)) / M[i][i];
  return x;
}

/** 규제 선형 회귀: 입력은 학습 표본의 평균·표준편차로 맞추고 절편은 규제하지 않는다. (X'X/N + λI)β = X'y/N */
export function fitRidge(S, { lambda }) {
  const n = S.length, p = S[0].x.length;
  const mu = Array.from({ length: p }, (_, j) => mean(S.map((s) => s.x[j])));
  const sd = mu.map((m, j) => Math.sqrt(mean(S.map((s) => (s.x[j] - m) ** 2))) || 1);
  const Z = S.map((s) => s.x.map((v, j) => (v - mu[j]) / sd[j]));
  const y0 = mean(S.map((s) => s.y));
  const A = Array.from({ length: p }, (_, i) => Array.from({ length: p }, (_, j) => Z.reduce((a, z) => a + z[i] * z[j], 0) / n + (i === j ? lambda : 0)));
  const b = Array.from({ length: p }, (_, i) => Z.reduce((a, z, k) => a + z[i] * (S[k].y - y0), 0) / n);
  const beta = solve(A, b);
  return { kind: 'ridge', lambda, n, y0, mu, sd, beta, predict: (x) => y0 + x.reduce((a, v, j) => a + beta[j] * ((v - mu[j]) / sd[j]), 0) };
}

const BINS = 16, DEPTH = 2, RATE = 0.05;
function growTree(X, r, idx, depth, minLeaf, cuts) {
  const total = idx.reduce((a, i) => a + r[i], 0), leaf = { v: total / idx.length };
  if (depth === 0 || idx.length < 2 * minLeaf) return leaf;
  let best = null;
  const base = total ** 2 / idx.length;
  for (let j = 0; j < cuts.length; j++) for (const c of cuts[j]) {
    let sl = 0, nl = 0;
    for (const i of idx) if (X[i][j] <= c) { sl += r[i]; nl++; }
    const nr = idx.length - nl;
    if (nl < minLeaf || nr < minLeaf) continue;
    const gain = sl ** 2 / nl + (total - sl) ** 2 / nr - base;
    if (gain > 1e-12 && (!best || gain > best.gain + 1e-12)) best = { gain, j, c };
  }
  if (!best) return leaf;
  return { j: best.j, c: best.c,
    l: growTree(X, r, idx.filter((i) => X[i][best.j] <= best.c), depth - 1, minLeaf, cuts),
    r: growTree(X, r, idx.filter((i) => X[i][best.j] > best.c), depth - 1, minLeaf, cuts) };
}
const evalTree = (t, x) => { while (t.j !== undefined) t = x[t.j] <= t.c ? t.l : t.r; return t.v; };

/** 작은 트리 묶음(깊이 2, 학습률 0.05, 제곱 오차). 무작위가 없어 언제 돌려도 같은 결과. */
export function fitGbt(S, { trees }) {
  const n = S.length, X = S.map((s) => s.x), idx = X.map((_, i) => i);
  const minLeaf = Math.max(20, Math.ceil(n * 0.1));
  const cuts = X[0].map((_, j) => {
    const v = X.map((x) => x[j]).sort((a, b) => a - b);
    return [...new Set(Array.from({ length: BINS }, (_, k) => v[Math.floor(((k + 1) * n) / (BINS + 1))]))];
  });
  const y0 = mean(S.map((s) => s.y)), res = S.map((s) => s.y - y0), forest = [];
  for (let k = 0; k < trees; k++) {
    const t = growTree(X, res, idx, DEPTH, minLeaf, cuts);
    forest.push(t);
    for (const i of idx) res[i] -= RATE * evalTree(t, X[i]);
  }
  return { kind: 'gbt', trees, n, y0, forest, predict: (x) => y0 + RATE * forest.reduce((a, t) => a + evalTree(t, x), 0) };
}

/** grid 는 단순한 것부터(동점이면 앞의 것을 고른다). */
export const MODELS = {
  ml_ridge_v1: { name: '규제 선형 모델', fit: fitRidge, grid: [{ lambda: 3 }, { lambda: 0.3 }, { lambda: 0.03 }] },
  ml_gbt_v1: { name: '작은 트리 모델', fit: fitGbt, grid: [{ trees: 20 }, { trees: 60 }, { trees: 180 }] },
};
export const ML_TRIALS = Object.values(MODELS).reduce((a, m) => a + m.grid.length, 0);

/** 학습을 마친 모델을 기존 엔진이 돌릴 수 있는 전략 모양으로 감싼다. 들지 말지만 모델이 정하고 비중은 변동성 목표 규칙과 같다. */
export function mlStrategy(id, model) {
  return {
    id, family: 'ml_compare', version: 1, cadence: 'slow', priorTrials: 0, researchOnly: true,
    name: MODELS[id].name, market: 'krx', timeframe: '1d', universe: [...EQ, BOND], benchSym: EQ[0],
    params: {}, grid: null, lookback: 262, risk: ETF_RISK,
    decide(ctx) {
      if (monthOf(ctx.t) === ctx.mem.month && ctx.barIndex > 0) return null;
      const targets = {}, reasons = {};
      let eq = 0;
      for (const sym of EQ) {
        const x = features(ctx.closes(sym, NEED));
        if (!x) continue;
        const excess = model.predict(x) * x[6] * Math.sqrt(HORIZON / 252);
        if (!(excess > HURDLE)) continue;
        const w = Math.min(0.30, TARGET_VOL / 2 / x[6]);
        targets[sym] = w; eq += w;
      }
      const bond = Math.max(0, Math.min(0.30, 0.60 - eq));
      if (bond > 0.02) targets[BOND] = bond;
      return { targets, reasons, mem: { month: monthOf(ctx.t) } };
    },
  };
}
