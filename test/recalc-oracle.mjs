// 모의투자 계산 검산기 (2026-12-24). 시험에서만 쓴다.
// src/core 의 계산식을 보기 전에, 규칙 글(costs.js·engine.js·config.js 주석과 설정값)과 거래소·세금 자료만 보고 따로 짰다.
// 그래서 src/ 를 불러오지 않는다. 돈은 모두 분수(BigInt)로 세어 소수 오차가 없다.
const abs = (a) => (a < 0n ? -a : a);
const gcd = (a, b) => { a = abs(a); b = abs(b); while (b) [a, b] = [b, a % b]; return a || 1n; };
export class Q {
  constructor(n, d = 1n) { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d); this.n = n / g; this.d = d / g; }
  /** 숫자를 화면에 찍히는 십진수 그대로 읽는다(0.1 은 정확히 1/10). */
  static of(x) {
    if (x instanceof Q) return x;
    if (typeof x === 'bigint') return new Q(x);
    const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/.exec(String(x));
    if (!m) throw new Error(`숫자가 아님: ${x}`);
    const f = m[3] || '', e = Number(m[4] || 0) - f.length;
    const n = BigInt(m[1] + m[2] + f);
    return e >= 0 ? new Q(n * 10n ** BigInt(e)) : new Q(n, 10n ** BigInt(-e));
  }
  add(b) { b = Q.of(b); return new Q(this.n * b.d + b.n * this.d, this.d * b.d); }
  sub(b) { b = Q.of(b); return new Q(this.n * b.d - b.n * this.d, this.d * b.d); }
  mul(b) { b = Q.of(b); return new Q(this.n * b.n, this.d * b.d); }
  div(b) { b = Q.of(b); return new Q(this.n * b.d, this.d * b.n); }
  cmp(b) { b = Q.of(b); const x = this.n * b.d - b.n * this.d; return x < 0n ? -1 : x > 0n ? 1 : 0; }
  floor() { return this.n >= 0n ? this.n / this.d : -((-this.n + this.d - 1n) / this.d); }
  ceil() { return -new Q(-this.n, this.d).floor(); }
  /** 원 단위 반올림(0.5는 올림). */
  round() { return this.add(new Q(1n, 2n)).floor(); }
  num() { // 큰 분수도 안전하게 실수로
    const s = this.n < 0n ? -1 : 1, i = abs(this.n) / this.d, r = abs(this.n) % this.d;
    return s * (Number(i) + Number((r * 10n ** 25n) / this.d) / 1e25);
  }
}

// ── 호가 단위 (한국거래소 업무규정 2023-01-25 / ETF 2023-12, 업비트 공지 2025-07-31) ──
const KRX_STOCK = [[500000, 1000], [200000, 500], [50000, 100], [20000, 50], [5000, 10], [2000, 5], [0, 1]];
const KRX_ETF = [[2000, 5], [0, 1]];
const UPBIT = [['1000000', '1000'], ['500000', '500'], ['100000', '100'], ['50000', '50'], ['10000', '10'], ['5000', '5'], ['100', '1'],
  ['10', '0.1'], ['1', '0.01'], ['0.1', '0.001'], ['0.01', '0.0001'], ['0.001', '0.00001'], ['0.0001', '0.000001'], ['0.00001', '0.0000001'], ['0', '0.00000001']];
export function tick(price, kind) {
  const table = kind === 'coin' ? UPBIT : kind === 'etf' ? KRX_ETF : KRX_STOCK;
  for (const [from, unit] of table) if (Q.of(price).cmp(from) >= 0) return Q.of(unit);
  throw new Error('음수 가격');
}

// ── 비용 규칙(저장소 설정값) ──
export const RULES = {
  stock: { fee: '0.00015', sellTax: '0.0020', slip: '0.0005', step: '1', min: 1 },
  etf: { fee: '0.00015', sellTax: '0', slip: '0.0005', step: '1', min: 1 },
  coin: { fee: '0.0005', sellTax: '0', slip: '0.0012', step: '0.00000001', min: 5000 },
};
export const GAIN_TAX = '0.154';

/** 체결가: 시가에서 불리한 쪽으로 미끄러진 뒤, 불리한 쪽 호가로 맞춘다(살 때 올림, 팔 때 내림). */
export function fill(side, open, kind, rule = RULES[kind]) {
  const buy = side === 'BUY';
  const p = Q.of(open).mul(buy ? Q.of(1).add(rule.slip) : Q.of(1).sub(rule.slip));
  const u = tick(p, kind);
  const k = p.div(u);
  return u.mul(buy ? k.ceil() : k.floor());
}
export const fee = (gross, kind, rule = RULES[kind]) => Q.of(Q.of(gross).mul(rule.fee).round());        // 원 단위 반올림
export const sellTax = (gross, kind, rule = RULES[kind]) => Q.of(Q.of(gross).mul(rule.sellTax).floor()); // 원 미만 버림
/** 매매차익 과세 ETF: 비용을 뺀 이익의 15.4%, 손실이면 0, 원 미만 버림. */
export function gainTax(net, basis) {
  const g = Q.of(net).sub(basis);
  return g.cmp(0) > 0 ? Q.of(g.mul(GAIN_TAX).floor()) : Q.of(0);
}
/** 가진 현금으로 수수료까지 내고 살 수 있는 가장 많은 수량. */
export function maxQty(cash, price, kind, rule = RULES[kind]) {
  const step = Q.of(rule.step), cost = (k) => { const g = Q.of(price).mul(step.mul(k)); return g.add(fee(g, kind, rule)); };
  if (Q.of(cash).cmp(0) <= 0) return Q.of(0);
  let lo = 0n, hi = Q.of(cash).div(Q.of(price).mul(step)).floor() + 1n;
  while (hi - lo > 1n) { const m = (lo + hi) / 2n; if (cost(m).cmp(cash) <= 0) lo = m; else hi = m; }
  return step.mul(lo);
}

/** 장부 다시 세기: 체결 목록(언제·무엇을·몇 개)과 시가·종가만 받아 체결가·비용·현금·손익·평가액을 처음부터 계산한다. */
export class Ledger {
  constructor(cash) { this.cash = Q.of(cash); this.pos = new Map(); }
  trade({ side, qty, open, sym, kind, taxed = false }) {
    const q = Q.of(qty), price = fill(side, open, kind), gross = price.mul(q), f = fee(gross, kind);
    const p = this.pos.get(sym) || { qty: Q.of(0), cost: Q.of(0) };
    let tax = Q.of(0), pnl = Q.of(0);
    if (side === 'BUY') {
      this.cash = this.cash.sub(gross).sub(f);
      p.qty = p.qty.add(q); p.cost = p.cost.add(gross).add(f);          // 산 값 = 대금 + 매수 수수료, 이동평균
    } else {
      const basis = p.cost.mul(q).div(p.qty);
      tax = sellTax(gross, kind);
      const net = gross.sub(f).sub(tax);
      if (taxed) tax = tax.add(gainTax(net, basis));
      pnl = gross.sub(f).sub(tax).sub(basis);
      this.cash = this.cash.add(gross).sub(f).sub(tax);
      p.qty = p.qty.sub(q); p.cost = p.cost.sub(basis);
    }
    if (p.qty.cmp(0) === 0) this.pos.delete(sym); else this.pos.set(sym, p);
    return { price, gross, fee: f, tax, pnl, cash: this.cash };
  }
  value(closeOf) { let v = this.cash; for (const [s, p] of this.pos) v = v.add(p.qty.mul(closeOf(s))); return v; }
}

// ── 수익률 ──
export const totalReturn = (e) => Q.of(e.at(-1)).div(e[0]).sub(1).num();
export const cagr = (a, b, days) => Math.exp(Math.log(Q.of(b).div(a).num()) * 365 / days) - 1;
export function maxDrop(e) { // 앞의 어떤 날과 견줘도 가장 크게 떨어진 비율. 일부러 모든 쌍을 본다.
  let w = 0; for (let i = 0; i < e.length; i++) for (let j = i; j < e.length; j++) w = Math.max(w, 1 - e[j] / e[i]); return w;
}
export function sharpe(e, perYear) { // 표본 표준편차
  const r = e.slice(1).map((x, i) => x / e[i] - 1), m = r.reduce((a, b) => a + b, 0) / r.length;
  return m / Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * Math.sqrt(perYear);
}

// ── 선물 흉내(격리 증거금): 증거금 + 평가손익 = 유지증거금율 × 그때의 명목가가 되는 값 ──
export const liquidation = (entry, dir, lev, mmr) => Q.of(entry).mul(Q.of(1).sub(Q.of(dir).div(lev))).div(Q.of(1).sub(Q.of(dir).mul(mmr)));
// ── 환율: 원화 값 ÷ (달러 값 × 원/달러) − 1 ──
export const premium = (krw, usd, fx = 1) => Q.of(krw).div(Q.of(usd).mul(fx)).sub(1).num();
