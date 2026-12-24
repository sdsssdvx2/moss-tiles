// 검산(2026-12-24)에서 저장소 계산과 따로 짠 계산이 달랐던 다섯 곳. 고치기 전 코드에서는 앞의 다섯 시험이 모두 실패했다.
// 모의 장부는 RULES_20270104_FROM 봉부터 새 끝자리 계산을 쓰고, 그 전에 저장된 체결은 옛 계산으로 똑같이 재생된다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from './recalc-oracle.mjs';
import { DEFAULT_COSTS, feesFor, affordableQty, snapQty, costsAt } from '../src/core/costs.js';
import { runBacktest, walkForward } from '../src/core/backtest.js';
import { createFutState, stepFutures } from '../src/core/futures-sim.js';
import { byId } from '../src/strategies/index.js';
import { createState } from '../src/core/engine.js';
import { advanceRun } from '../src/jobs/paper.js';
import { candleStmts } from '../src/db/store.js';
import { RULES_20270104_FROM } from '../src/config.js';
import { makeD1 } from './helpers.mjs';

const data = JSON.parse(readFileSync(new URL('./fixtures/market-fixture.json', import.meta.url), 'utf8'));
const DAY = 86400;
const flat = (prices) => prices.map((p, i) => ({ t: (20000 + i) * DAY, o: p, h: p, l: p, c: p, v: 1 }));

test('검산 고침 1: 수수료가 정확히 0.5원에 걸리면 올림한다', () => {
  const got = {}, want = {};
  for (const gross of [90_000, 190_000, 330_000, 13_090_000]) { got[gross] = feesFor('BUY', gross, DEFAULT_COSTS.krx).fee; want[gross] = R.fee(gross, 'stock').num(); }
  assert.deepEqual(got, want); // 90,000원 × 0.015% = 13.5원 → 14원
});

test('검산 고침 2: 코인 장부의 수량은 산 수량에서 판 수량을 뺀 값과 같다', () => {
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

test('검산 고침 3: 선물 흉내의 거래 손익은 진입 수수료와 펀딩비까지 뺀 실제 현금 변화다', () => {
  const prices = [...Array(12).fill(100_000_000), 100_300_000, 100_300_000, 100_300_000]; // 0.3% 오른 뒤 청산
  const strategy = { id: 'x', market: 'crypto', timeframe: '1d', universe: ['KRW-BTC'], benchSym: 'KRW-BTC', params: { leverage: 2 }, createState: createFutState, stepper: stepFutures,
    decideFutures: (c) => (c.barIndex === 0 ? { order: { action: 'open', side: 1, size: 0.5, reason: '시험' } } : c.barIndex === 12 ? { order: { action: 'close', reason: '시험' } } : null) };
  const r = runBacktest({ strategy, series: { 'KRW-BTC': flat(prices) } });
  assert.equal(r.fills.length, 2);
  const real = Math.round(r.state.cash - r.state.initialCash); // 실제로 늘거나 준 현금
  assert.ok(real < 0, `실제로는 손해: ${real}원`);
  assert.deepEqual({ 손익: r.fills.at(-1).pnl, 이긴거래: r.state.wins }, { 손익: real, 이긴거래: 0 });
});

test('검산 고침 4: 구간을 이어 붙인 과거 검증의 기준선은 처음부터 끝까지 들고 있은 값이다', () => {
  const prices = Array.from({ length: 100 }, (_, i) => 10000 * 1.01 ** i); // 날마다 1% 오르는 지수
  const strategy = { id: 'x', market: 'krx', timeframe: '1d', universe: ['A'], benchSym: 'A', params: {}, lookback: 10, decide: () => null };
  const wf = walkForward({ strategy, series: { A: flat(prices) }, grid: null, trainBars: 30, testBars: 20 }); // 시험 구간 3개
  assert.equal(wf.folds.length, 3);
  assert.equal(wf.oos.bench.totalReturn, Number((prices.at(-1) / prices[40] - 1).toFixed(4)));
});

test('검산 고침 5: 수수료까지 딱 맞는 현금이면 그만큼 다 산다', () => {
  const price = 180_600, cash = price * 34 + R.fee(price * 34, 'stock').num(); // 34주와 수수료 921원
  assert.equal(cash, 6_141_321);
  assert.equal(affordableQty(cash, price, DEFAULT_COSTS.krx), 34);
});

test('검산 고침: 시작 봉 전에는 옛 끝자리, 그 봉부터 새 끝자리', () => {
  const c = { ...DEFAULT_COSTS.krx, exactFrom: RULES_20270104_FROM }, coin = { ...DEFAULT_COSTS.crypto, exactFrom: RULES_20270104_FROM };
  const before = costsAt(RULES_20270104_FROM - DAY, c), from = costsAt(RULES_20270104_FROM, c);
  assert.equal(feesFor('BUY', 90_000, before).fee, 13);
  assert.equal(feesFor('BUY', 90_000, from).fee, 14);
  assert.equal(affordableQty(6_141_321, 180_600, before), 33);
  assert.equal(affordableQty(6_141_321, 180_600, from), 34);
  assert.equal(snapQty(4.80022027, costsAt(RULES_20270104_FROM - DAY, coin)), 4.80022026);
  assert.equal(snapQty(4.80022027, costsAt(RULES_20270104_FROM, coin)), 4.80022027);
  assert.equal(costsAt(0, DEFAULT_COSTS.krx), DEFAULT_COSTS.krx, '과거 검증은 처음부터 새 계산');
});

test('검산 고침: 모의 장부(advanceRun)는 2027-01-04 봉부터, 과거 검증은 처음부터 새 수수료', async () => {
  const strategy = { id: 'x_v1', family: 'x', version: 1, name: 'x', cadence: 'slow', market: 'krx', timeframe: '1d', universe: ['069500'], benchSym: '069500', params: {}, lookback: 1,
    risk: { maxPositionWeight: 1, minCash: 0, rebalanceBand: 0 }, decide: (c) => ({ targets: { '069500': c.positions['069500'] ? 0 : 0.0095 } }) }; // 9주를 하루걸러 사고판다
  const fees = async (mode, first) => {
    const DB = makeD1(), bars = [0, 1, 2].map((i) => ({ t: first + i * DAY, o: i === 1 ? 9995 : 10010, h: 10010, l: 9990, c: 10000, v: 1 })); // 사고팔 때 모두 10,000원 × 9주 = 90,000원
    await DB.batch(candleStmts(DB, 'krx', '1d', '069500', bars, 'naver'));
    const r = await advanceRun({ DB }, {}, strategy, { id: `x_v1:${mode}`, mode, state: createState(10_000_000), start_after: first - 1, last_t: null }, first + 2 * DAY, 10);
    return r.fills.map((f) => [f.side, f.gross, f.fee]);
  };
  assert.deepEqual(await fees('paper', RULES_20270104_FROM - 2 * DAY), [['BUY', 90_000, 13], ['SELL', 90_000, 14]], '1월 3일 봉은 옛 계산, 4일 봉은 새 계산');
  assert.deepEqual(await fees('bt', RULES_20270104_FROM - 2 * DAY), [['BUY', 90_000, 14], ['SELL', 90_000, 14]]);
});

test('검산 고침: 고치기 전에 열려 저장된 선물 자리도 그대로 닫힌다', () => {
  const state = createFutState(10_000_000);
  state.cash = 4_995_000; state.lastPx = {}; state.pending = { action: 'close', reason: '시험' };
  state.pos = { sym: 'KRW-BTC', side: 1, qty: 0.1, entry: 100_000_000, margin: 5_000_000, lev: 2, stop: null, liq: 50_500_000, t: 0 }; // margin0·fee0 없음
  const r = runBacktest({ strategy: { id: 'x', market: 'crypto', timeframe: '1d', universe: ['KRW-BTC'], benchSym: 'KRW-BTC', params: {}, createState: () => state, stepper: stepFutures, decideFutures: () => null }, series: { 'KRW-BTC': flat([100_000_000]) } });
  assert.equal(r.fills[0].pnl, -5_000 - 4_998); // 미끄러짐 5,000원 + 청산 수수료 4,998원
  assert.equal(Number.isFinite(r.state.cash), true);
});
