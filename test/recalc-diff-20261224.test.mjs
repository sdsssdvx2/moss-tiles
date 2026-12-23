// 검산(2026-12-24): 저장소 계산과 따로 짠 계산이 '다른' 곳. 계산 코드를 고치기 전에는 일부러 실패한다.
// 이 파일이 main에 있으면 다음 배포와 주간 연구가 시험 단계에서 멈춘다. 계산을 고친 뒤 함께 넣는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from './recalc-oracle.mjs';
import { DEFAULT_COSTS, feesFor, affordableQty } from '../src/core/costs.js';
import { runBacktest, walkForward } from '../src/core/backtest.js';
import { createFutState, stepFutures } from '../src/core/futures-sim.js';
import { byId } from '../src/strategies/index.js';

const data = JSON.parse(readFileSync(new URL('./fixtures/market-fixture.json', import.meta.url), 'utf8'));
const DAY = 86400;
const flat = (prices) => prices.map((p, i) => ({ t: (20000 + i) * DAY, o: p, h: p, l: p, c: p, v: 1 }));

test('검산 차이 1: 수수료가 정확히 0.5원에 걸리면 올림해야 하는데 1원 적게 뗀다', () => {
  const got = {}, want = {};
  for (const gross of [90_000, 190_000, 330_000, 13_090_000]) { got[gross] = feesFor('BUY', gross, DEFAULT_COSTS.krx).fee; want[gross] = R.fee(gross, 'stock').num(); }
  assert.deepEqual(got, want); // 90,000원 × 0.015% = 13.5원 → 14원
});

test('검산 차이 2: 코인을 샀다 팔면 장부의 수량이 산 수량에서 판 수량을 뺀 값과 다르다', () => {
  const off = [];
  for (const id of ['crypto_trend_v1', 'crypto_mom_v1', 'crypto_dca_v1']) for (const cash of [10_000_000, 1_000_000, 100_000]) {
    if (!byId[id]) continue;
    const r = runBacktest({ strategy: byId[id], series: data.crypto1d, initialCash: cash }), left = {};
    for (const f of r.fills) left[f.sym] = (left[f.sym] || R.Q.of(0))[f.side === 'BUY' ? 'add' : 'sub'](f.qty);
    for (const [sym, q] of Object.entries(left)) {
      const d = q.sub(Number((r.state.pos[sym]?.qty || 0).toFixed(8))).num();
      if (Math.abs(d) > 1e-12) off.push(`${id} ${cash}원 ${sym}: ${d.toFixed(8)}개 사라짐`);
    }
  }
  assert.deepEqual(off, []);
});

test('검산 차이 3: 선물 흉내의 거래 손익에 진입 수수료와 펀딩비가 빠져, 손해 본 거래가 이긴 거래로 세어진다', () => {
  const prices = [...Array(12).fill(100_000_000), 100_300_000, 100_300_000, 100_300_000]; // 0.3% 오른 뒤 청산
  const strategy = { id: 'x', market: 'crypto', timeframe: '1d', universe: ['KRW-BTC'], benchSym: 'KRW-BTC', params: { leverage: 2 }, createState: createFutState, stepper: stepFutures,
    decideFutures: (c) => (c.barIndex === 0 ? { order: { action: 'open', side: 1, size: 0.5, reason: '시험' } } : c.barIndex === 12 ? { order: { action: 'close', reason: '시험' } } : null) };
  const r = runBacktest({ strategy, series: { 'KRW-BTC': flat(prices) } });
  assert.equal(r.fills.length, 2);
  const real = Math.round(r.state.cash - r.state.initialCash); // 실제로 늘거나 준 현금
  assert.ok(real < 0, `실제로는 손해: ${real}원`);
  assert.deepEqual({ 손익: r.fills.at(-1).pnl, 이긴거래: r.state.wins }, { 손익: real, 이긴거래: 0 });
});

test('검산 차이 4: 구간을 이어 붙인 과거 검증에서 기준선 수익률이 구간 사이 하루씩 빠진다', () => {
  const prices = Array.from({ length: 100 }, (_, i) => 10000 * 1.01 ** i); // 날마다 1% 오르는 지수
  const strategy = { id: 'x', market: 'krx', timeframe: '1d', universe: ['A'], benchSym: 'A', params: {}, lookback: 10, decide: () => null };
  const wf = walkForward({ strategy, series: { A: flat(prices) }, grid: null, trainBars: 30, testBars: 20 }); // 시험 구간 3개
  assert.equal(wf.folds.length, 3);
  assert.equal(wf.oos.bench.totalReturn, Number((prices.at(-1) / prices[40] - 1).toFixed(4)));
});

test('검산 차이 5: 수수료까지 딱 맞는 현금이 있어도 한 주 덜 산다(아주 드묾)', () => {
  const price = 180_600, cash = price * 34 + R.fee(price * 34, 'stock').num(); // 34주와 수수료 921원
  assert.equal(cash, 6_141_321);
  assert.equal(affordableQty(cash, price, DEFAULT_COSTS.krx), 34);
});
