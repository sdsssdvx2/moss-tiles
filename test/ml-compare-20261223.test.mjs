// 기계학습 비교(backtest/ML-PREREG-20261223.md): 미래 자료가 새지 않는지, 보존 구간이 섞이지 않는지, 운영 목록에 없는지.
// 여기 숫자는 모두 가짜 자료다. 모델 성적의 근거로 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBars } from './helpers.mjs';
import { STRATEGIES } from '../src/strategies/index.js';
import { CANDIDATES } from '../src/strategies/candidates.js';
import { runBacktest } from '../src/core/backtest.js';
import { features, samples, solve, fitRidge, fitGbt, mlStrategy, MODELS, ML_TRIALS, EQ, BOND, NEED, HORIZON } from '../backtest/ml/models.mjs';
import { runDev, runFinal, runRule, foldsOf, pairedBootstrap, precheck, reportKo, RULES, HOLD } from '../backtest/ml/compare.mjs';

const mk = (n, seed, drift, vol) => makeBars({ start: '2015-01-02', n, seed, drift, vol, skipNonKrx: true });
const series = { [EQ[0]]: mk(1800, 3, 0.0003, 0.012), [EQ[1]]: mk(1800, 11, 0.0004, 0.010).slice(700), [BOND]: mk(1800, 5, 0.00008, 0.0004) };
const hoFrom = series[EQ[0]][1400].t;
const upTo = (s, t) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.filter((b) => b.t < t)]));
const devSeries = upTo(series, hoFrom);
// 특정 날짜부터 가격을 완전히 바꾼 자료
const twisted = (from) => Object.fromEntries(Object.entries(series).map(([k, v]) => [k, v.map((b, i) => (b.t < from ? b : { ...b, o: b.o * (1 + (i % 7) / 5), h: b.h * 3, l: b.l / 3, c: b.c * (1 + (i % 5) / 4) }))]));

test('학습 표본: 맞힐 값의 마지막 날이 학습 구간 안에만 있고, 뒤 가격을 바꿔도 그대로', () => {
  const toT = series[EQ[0]][900].t;
  const a = samples(series, toT);
  assert.ok(a.length > 50);
  assert.ok(a.every((s) => s.end <= toT && s.t < s.end));
  assert.deepEqual(samples(twisted(series[EQ[0]][901].t), toT), a);
});

test('입력값: 자료가 253봉 미만이면 없음, 있으면 8개', () => {
  const c = series[EQ[0]].map((b) => b.c);
  assert.equal(features(c.slice(0, NEED - 1)), null);
  assert.equal(features(c.slice(0, NEED)).length, 8);
});

test('판단에 뒤 가격이 새지 않음: 이후 자료를 바꿔도 그날까지의 장부와 체결이 같음', () => {
  const k = 1100, toT = series[EQ[0]][k].t;
  for (const [id, m] of Object.entries(MODELS)) {
    const s = mlStrategy(id, m.fit(samples(series, series[EQ[0]][900].t), m.grid[0]));
    const run = (d) => runBacktest({ strategy: s, series: d, fromT: series[EQ[0]][901].t, toT });
    const a = run(series), b = run(twisted(series[EQ[0]][k + 1].t));
    assert.deepEqual(a.points, b.points); assert.deepEqual(a.fills, b.fills);
  }
});

test('선형 모델: 규제가 없으면 정답을 찾고, 규제가 아주 크면 평균만 말함', () => {
  assert.deepEqual(solve([[2, 0], [0, 4]], [2, 8]), [1, 2]);
  const S = Array.from({ length: 200 }, (_, i) => { const x = [Math.sin(i), Math.cos(i * 1.7)]; return { x, y: 0.5 + 2 * x[0] - x[1] }; });
  const m = fitRidge(S, { lambda: 0 });
  for (const s of S.slice(0, 20)) assert.ok(Math.abs(m.predict(s.x) - s.y) < 1e-8);
  const avg = S.reduce((a, s) => a + s.y, 0) / S.length;
  assert.ok(Math.abs(fitRidge(S, { lambda: 1e9 }).predict([1, 1]) - avg) < 1e-6);
});

test('트리 모델: 계단을 배우고, 잎이 너무 작아지지 않고, 다시 돌려도 같음', () => {
  const S = Array.from({ length: 300 }, (_, i) => { const x = [i / 300, (i * 37 % 100) / 100]; return { x, y: x[0] > 0.5 ? 1 : -1 }; });
  const m = fitGbt(S, { trees: 180 });
  assert.ok(m.predict([0.9, 0.5]) > 0.8 && m.predict([0.1, 0.5]) < -0.8);
  assert.deepEqual(fitGbt(S, { trees: 20 }).forest, fitGbt(S, { trees: 20 }).forest);
  const few = fitGbt(S.slice(0, 30), { trees: 5 }); // 표본 30개면 20개짜리 잎 둘로 나눌 수 없음
  assert.ok(few.forest.every((t) => t.j === undefined));
});

test('앞 구간 단계: 보존 구간 자료가 섞이면 멈추고, 여섯 가지를 모두 적음', () => {
  assert.throws(() => runDev(series, hoFrom), /보존 구간/);
  const dev = runDev(devSeries, hoFrom);
  assert.equal(ML_TRIALS, 6);
  assert.equal(Object.values(dev.models).reduce((a, m) => a + m.trials.length, 0), 6);
  for (const m of Object.values(dev.models)) assert.equal(Math.max(...m.trials.map((t) => t.sharpe)), m.trials.find((t) => JSON.stringify(t.hp) === JSON.stringify(m.chosen)).sharpe);
  const f = foldsOf(devSeries[EQ[0]].map((b) => b.t));
  assert.ok(f.length >= 2 && f.every((x, i) => x.trainTo < x.from && (!i || f[i - 1].to < x.from)));

  // 끝까지 한 번 돌아가는지(가짜 자료라 결과 자체는 뜻이 없음)
  const rules = Object.fromEntries([...RULES, HOLD].map((id) => [id, runRule(id, series, hoFrom)]));
  const fin = runFinal(series, hoFrom, dev, rules, 258);
  for (const m of Object.values(fin.models)) {
    assert.equal(m.checks.length, 9 + 1 + 2 + 2); // 기존 관문 9 + 연구실 전체 + 두 규칙보다 높음 + 운이 아님
    assert.equal(m.verdict === '나아짐', m.checks.every((c) => c.ok));
  }
  assert.match(reportKo(dev, fin), /결론: 나아/);
  assert.ok(precheck(series, {}, {}).length); // 마지막 날이 다르면 열지 않음
});

test('짝지은 재추출: 같은 장부끼리는 앞서는 비율이 0, 매일 더 번 쪽은 1', () => {
  const p = runRule(HOLD, series, hoFrom).points;
  assert.equal(pairedBootstrap(p, p, { n: 50 }).winShare, 0);
  let g = 1; const up = p.map((x) => ({ ...x, equity: x.equity * (g *= 1.001) }));
  assert.equal(pairedBootstrap(up, p, { n: 50 }).winShare, 1);
});

test('운영 전략 목록과 사전 등록 후보 어디에도 없음', () => {
  for (const s of [...STRATEGIES, ...CANDIDATES]) assert.ok(!/^ml_/.test(s.id) && s.family !== 'ml_compare');
  assert.equal(HORIZON, 21);
});
