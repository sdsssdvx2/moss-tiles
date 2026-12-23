// 검산(2026-12-24): 저장소 계산과 따로 짠 계산(recalc-oracle.mjs)이 같은 입력에서 같은 값을 내는지.
// 여기는 '같다'고 확인한 것만 있다. 다른 것은 recalc-diff-20261224.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as R from './recalc-oracle.mjs';
import { DEFAULT_COSTS, fillPrice, feesFor, gainTaxFor, affordableQty } from '../src/core/costs.js';
import { runBacktest, buildOpts } from '../src/core/backtest.js';
import { Feed, createState, stepBar, timelineOf } from '../src/core/engine.js';
import { fixedMixCurve } from '../src/core/metrics.js';
import { FUT_DEFAULTS } from '../src/core/futures-sim.js';
import { premiums } from '../src/data/market-signals.js';
import { STRATEGIES } from '../src/strategies/index.js';
import { krxMeta, RULES_20261118_FROM } from '../src/config.js';
import { rng } from './helpers.mjs';

const { Q } = R;
const data = JSON.parse(readFileSync(new URL('./fixtures/market-fixture.json', import.meta.url), 'utf8')); // 실제 시세 사본(2026-11-15)
const KIND = { stock: [DEFAULT_COSTS.krx, {}], etf: [DEFAULT_COSTS.krx, { etf: true }], coin: [DEFAULT_COSTS.crypto, {}] };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: 저장소 ${a} / 검산 ${b}`);

test('검산: 체결가 — 주식·ETF·코인의 호가 구간을 모두 지나며 살 때와 팔 때', () => {
  const r = rng(11);
  for (const kind of ['stock', 'etf', 'coin']) {
    const opens = [];
    if (kind === 'coin') for (let i = 0; i < 20000; i++) { const p = Number((10 ** (r() * 13 - 5)).toPrecision(8)), u = R.tick(p, 'coin'); opens.push(u.mul(Q.of(p).div(u).round()).num()); }
    else for (let p = kind === 'etf' ? 2005 : 2; p < 1200000; p += R.tick(p, kind).num() * (p > 50000 ? 5 : 1)) opens.push(p);
    for (const open of opens) for (const side of ['BUY', 'SELL']) {
      const want = R.fill(side, open, kind).num();
      if (want > 0) near(fillPrice(side, open, ...KIND[kind]), want, want * 1e-12, `${kind} ${side} 시가 ${open}`);
    }
  }
});

test('검산: 세금 — 거래세 0.20%와 과세 ETF 차익 15.4%, 0원·손실·시작 날짜', () => {
  const r = rng(12);
  for (let i = 0; i < 40000; i++) {
    const gross = Math.floor(r() * 2e7), basis = Math.floor(r() * 3e6), net = basis + Math.floor((r() - 0.3) * (i % 2 ? 2000 : 500000));
    assert.equal(feesFor('SELL', gross, ...KIND.stock).tax, R.sellTax(gross, 'stock').num());
    assert.equal(feesFor('SELL', gross, ...KIND.etf).tax, 0);
    assert.equal(feesFor('BUY', gross, ...KIND.stock).tax, 0);
    assert.equal(gainTaxFor(0, net, basis, DEFAULT_COSTS.krx, { gainTax: true }), R.gainTax(net, basis).num(), `차익 ${net - basis}원`);
  }
  const paper = { ...DEFAULT_COSTS.krx, gainTaxFrom: RULES_20261118_FROM };
  assert.equal(gainTaxFor(RULES_20261118_FROM - 86400, 2000, 1000, paper, { gainTax: true }), 0, '시작 전날은 세금 없음');
  assert.equal(gainTaxFor(RULES_20261118_FROM, 2000, 1000, paper, { gainTax: true }), 154, '시작 날부터');
  assert.equal(gainTaxFor(RULES_20261118_FROM, 2000, 1000, paper, {}), 0, '국내 주식형 ETF는 비과세');
});

test('검산: 수수료 — 정확히 0.5원에 걸리지 않는 금액은 모두 같다', () => {
  const r = rng(13);
  for (const kind of ['stock', 'etf', 'coin']) for (let i = 0; i < 30000; i++) {
    const gross = Math.floor(r() * 3e7), exact = Q.of(gross).mul(R.RULES[kind].fee).mul(2);
    if (exact.d === 1n && exact.n % 2n) continue; // 0.5원 경계는 recalc-diff 시험
    assert.equal(feesFor('BUY', gross, ...KIND[kind]).fee, R.fee(gross, kind).num(), `${kind} ${gross}원`);
  }
});

/** 엔진이 낸 체결에서 언제·무엇을·몇 개만 가져와 장부를 처음부터 다시 센다. */
function recount(s, series, r) {
  const at = Object.fromEntries(Object.entries(series).map(([k, bars]) => [k, new Map(bars.map((b) => [b.t, b]))]));
  const book = new R.Ledger(r.state.initialCash), last = {}, equity = [];
  let i = 0, halves = 0;
  for (const p of r.points) {
    for (; i < r.fills.length && r.fills[i].t === p.t; i++) {
      const f = r.fills[i], m = krxMeta[f.sym] || {}, kind = s.market === 'crypto' ? 'coin' : m.etf ? 'etf' : 'stock';
      const x = book.trade({ side: f.side, qty: f.qty, open: at[f.sym].get(f.t).o, sym: f.sym, kind, taxed: !!m.gainTax });
      const label = `${s.id} ${f.side} ${f.sym} t=${f.t}`;
      near(f.price, x.price.num(), x.price.num() * 1e-12, `${label} 체결가`);
      if (f.fee !== x.fee.num()) { halves++; assert.equal(x.fee.num() - f.fee, 1, `${label} 수수료`); } // 0.5원 경계(recalc-diff)
      const off = 2 * halves + (kind === 'coin' ? 2 : 0); // 앞의 1원·코인 끝자리 차이가 원가에 남는 몫
      near(f.tax, x.tax.num(), off, `${label} 세금`);
      near(f.pnl, x.pnl.num(), off + 0.0051, `${label} 손익`);
    }
    for (const k of book.pos.keys()) { const b = at[k].get(p.t); if (b) last[k] = b.c; else if (last[k] == null) last[k] = series[k].findLast((y) => y.t <= p.t).c; }
    equity.push(book.value((k) => last[k]).num());
    near(p.equity, equity.at(-1), 0.0051 + halves + (s.market === 'crypto' ? 5 : 0), `${s.id} 평가액 t=${p.t}`);
  }
  assert.equal(i, r.fills.length);
  return equity;
}

const seriesOf = (s) => (s.market === 'krx' ? data.krx : s.timeframe === '1h' ? data.crypto1h : data.crypto1d);
test('검산: 모든 전략의 장부를 다시 세어 체결·현금·평가액·수익률이 같다', () => {
  let books = 0, fills = 0;
  for (const s of STRATEGIES.filter((x) => !x.external && !x.stepper)) for (const cash of [10_000_000, 1_000_000, 100_000]) {
    const series = seriesOf(s);
    const r = runBacktest({ strategy: s, series, meta: s.market === 'krx' ? krxMeta : {}, initialCash: cash });
    if (r.points.length < 30) continue;
    books++; fills += r.fills.length;
    const e = recount(s, series, r), m = r.metrics, tag = `${s.id} ${cash}`;
    near(m.totalReturn, R.totalReturn(e.map((x) => Number(x.toFixed(6)))), 0.00011, `${tag} 총수익률`);
    near(m.mdd, R.maxDrop(e), 0.00011, `${tag} 최대 낙폭`);
    const sh = R.sharpe(e, s.market === 'krx' ? 252 : s.timeframe === '1h' ? 8760 : 365);
    near(m.sharpe, Number.isFinite(sh) ? sh : 0, 0.002, `${tag} 샤프`);
    const b = (series[s.benchSym] || []).filter((x) => x.t >= m.from && x.t <= m.to);
    if (b.length) near(m.bench.totalReturn, b.at(-1).c / b[0].c - 1, 0.000051, `${tag} 기준선`);
  }
  assert.ok(books >= 30 && fills >= 300, `견준 장부 ${books}개, 체결 ${fills}건`);
});

test('검산: 부분 체결 — 돈이 모자라면 수수료까지 낼 수 있는 만큼만 산다', () => {
  const meta = { A: { etf: true } }, bars = [10000, 10000, 13000].map((p, i) => ({ t: (20000 + i) * 86400, o: p, h: p, l: p, c: p, v: 1 }));
  const strategy = { id: 'x', market: 'krx', universe: ['A'], params: {}, risk: { maxPositionWeight: 1, minCash: 0 }, decide: (c) => (c.barIndex === 1 ? { targets: { A: 1 } } : null) };
  const opts = buildOpts(strategy, { meta }), feed = new Feed({ A: bars }), st = createState(1_000_000), out = [];
  for (const t of timelineOf({ A: bars })) out.push(...stepBar(st, t, feed, opts).fills); // 100주 주문, 다음 날 시가가 30% 올라 76주만
  assert.equal(out.length, 1);
  assert.equal(out[0].qty, R.maxQty(1_000_000, R.fill('BUY', 13000, 'etf'), 'etf').num());
  assert.ok(out[0].qty < 100);
  const r = rng(14);
  for (let i = 0; i < 20000; i++) { const p = 2000 + 5 * Math.floor(r() * 60000), cash = 1 + Math.floor(r() * 1e7); assert.equal(affordableQty(cash, p, DEFAULT_COSTS.krx), R.maxQty(cash, p, 'etf').num(), `현금 ${cash} 가격 ${p}`); }
  assert.equal(affordableQty(0, 10000, DEFAULT_COSTS.krx), 0);
});

test('검산: 선물 흉내 — 수수료·펀딩비까지 다시 세면 현금과 평가액이 같다', () => {
  let trades = 0;
  for (const s of STRATEGIES.filter((x) => x.stepper)) {
    const series = seriesOf(s), r = runBacktest({ strategy: s, series }), P = { ...FUT_DEFAULTS, ...s.params }, bar = new Map(series[s.universe[0]].map((b) => [b.t, b]));
    let cash = r.state.initialCash, pos = null, i = 0;
    for (const p of r.points) {
      const b = bar.get(p.t); let paid = false;
      const funding = () => { if (pos && !paid) { pos.spent += pos.dir * P.fundingPer8h * 3 * pos.qty * b.o; paid = true; } };
      for (; i < r.fills.length && r.fills[i].t === p.t; i++) {
        const f = r.fills[i];
        if (f.phase === 'entry') { const dir = f.side === 'BUY' ? 1 : -1, px = b.o * (1 + dir * P.slippage); pos = { dir, px, qty: f.qty, spent: Math.round(px * f.qty * P.fee) }; continue; }
        const stopped = f.reason.includes('손절'); if (stopped) funding();
        const px = stopped ? f.price : b.o * (1 - pos.dir * P.slippage);
        cash += pos.dir * (px - pos.px) * pos.qty - pos.spent - Math.round(px * pos.qty * P.fee); pos = null; trades++;
        near(f.cash, cash, 2, `${s.id} 청산 뒤 현금`);
      }
      funding();
      near(p.equity, cash + (pos ? pos.dir * (b.c - pos.px) * pos.qty - pos.spent : 0), 2, `${s.id} 평가액 t=${p.t}`);
    }
  }
  assert.ok(trades >= 10, `견준 거래 ${trades}건`);
});

test('검산: 위험 맞춤 기준선과 환율을 쓰는 김치 프리미엄', () => {
  const a = data.krx['278530'], bond = new Map(data.krx['153130'].map((b) => [b.t, b.c])), w = 0.45;
  let v = 1, held = null, month = null, i = 0, pb = null;
  const out = fixedMixCurve(a.map((b) => b.t), a, data.krx['153130'], w);
  for (const b of a) { // 매월 첫 봉 종가에 다시 맞춘다
    pb = bond.get(b.t) ?? pb;
    if (held) v = held.v * (w * b.c / held.a + (1 - w) * pb / held.b);
    const m = new Date(b.t * 1000).toISOString().slice(0, 7);
    if (m !== month) { month = m; held = { v, a: b.c, b: pb }; }
    near(out[i++].equity, v, 1e-9, `위험 맞춤 t=${b.t}`);
  }
  const p = premiums({ upbitBtc: 143_000_000, upbitUsdt: 1432, bithumbUsdt: 1431, bithumbBtc: 143_100_000, binanceBtc: 100000, okxBtc: 100020, coinbaseBtc: 100100, hlBtc: 99990, fx: 1420.5 });
  near(p.kimchi, R.premium(143_000_000, 100010, 1420.5), 1e-12, '김프(달러 값은 네 거래소의 가운데 값)');
  near(p.tether, R.premium(1432, 1, 1420.5), 1e-12, '테더 김프');
  near(p.premUsdt, R.premium(143_000_000, 100000, 1432), 1e-12, '테더 기준 김프');
  assert.equal(premiums({ upbitBtc: 1, binanceBtc: 1, fx: null }).kimchi, null, '환율을 못 받으면 계산하지 않음');
});
