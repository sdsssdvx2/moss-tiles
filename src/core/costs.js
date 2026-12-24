// Trading cost models. All amounts in KRW.
// KRX: 위탁수수료 0.015% (온라인 기준, 증권사마다 다름) 양방향,
//      매도 시 증권거래세+농특세 (2026년 코스피 합계 0.20% 가정; 2024년 0.18%),
//      국내 ETF 매도세는 출처마다 설명이 달라 설정값(sellTaxEtf, 기본 0 = 면제 가정)으로 둠.
//      슬리피지는 시가 대비 불리한 방향으로 가정. 수수료(commission)는 증권사(KIS 등)에 맞게 조정.
// Upbit: KRW 마켓 수수료 0.05% 양방향, 최소 주문 5,000원.

export const DEFAULT_COSTS = {
  krx: {
    commission: 0.00015,
    sellTaxStock: 0.0020,
    sellTaxEtf: 0,
    etfGainTax: 0.154,          // 해외주식형·채권형 ETF 매매차익 배당소득세(지방세 포함). meta.gainTax 인 종목만
    gainTaxFrom: -Infinity,     // 모의 장부는 jobs/paper.js 가 RULES_20261118_FROM 으로 바꿔 넣음(저장 체결 재생 호환)
    exactFrom: -Infinity,       // 끝자리 계산을 고친 규칙이 적용되는 첫 봉. 모의 장부는 jobs/paper.js 가 RULES_20270104_FROM 으로 바꿔 넣음
    slippage: 0.0005,
    integerQty: true,
    tickRound: 'krx',
    minOrderKrw: 1,
  },
  crypto: {
    commission: 0.0005,
    sellTaxStock: 0,
    sellTaxEtf: 0,
    slippage: 0.0012,
    integerQty: false,
    tickRound: 'upbit',
    minOrderKrw: 5000,
    qtyDecimals: 8,
  },
};

/** KRX 호가단위 (2023-01 개편 기준, 주식). ETF/ETN 은 5원 단위. */
export function krxTick(price, isEtf) {
  if (isEtf) return 5;
  if (price < 2000) return 1;
  if (price < 5000) return 5;
  if (price < 20000) return 10;
  if (price < 50000) return 50;
  if (price < 200000) return 100;
  if (price < 500000) return 500;
  return 1000;
}

// Upbit KRW 마켓 호가단위 (공개 문서 기준 사실 정보; upbit-strategy-toolkit market_rules.json 과 동일 값).
const UPBIT_KRW_TICKS = [[1000000, 1000], [500000, 500], [100000, 100], [50000, 50], [10000, 10], [5000, 5], [100, 1],
  [10, 0.1], [1, 0.01], [0.1, 0.001], [0.01, 0.0001], [0.001, 0.00001], [0.0001, 0.000001], [0.00001, 0.0000001], [0, 0.00000001]];
export function upbitTick(price) {
  for (const [min, tick] of UPBIT_KRW_TICKS) if (price >= min) return tick;
  return 0.00000001;
}

/** Fill price after slippage, rounded to a valid tick against the trader. */
export function fillPrice(side, refPrice, cost, meta = {}) {
  const raw = side === 'BUY' ? refPrice * (1 + cost.slippage) : refPrice * (1 - cost.slippage);
  if (!cost.tickRound) return raw;
  const tick = cost.tickRound === 'upbit' ? upbitTick(raw) : krxTick(raw, !!meta.etf);
  const p = side === 'BUY' ? Math.ceil(raw / tick - 1e-9) * tick : Math.floor(raw / tick + 1e-9) * tick;
  return Math.max(Number(p.toPrecision(12)), tick);
}

export function roundQty(qty, cost) {
  if (qty <= 0) return 0;
  if (cost.integerQty) return Math.floor(qty + 1e-9);
  const f = 10 ** (cost.qtyDecimals ?? 8);
  return Math.floor(qty * f) / f;
}

/** 이미 거래 단위에 맞는 두 수량을 더하거나 뺀 값. 소수 오차 때문에 끝자리(코인 1억분의 1개)가 사라지지 않게 가장 가까운 단위로 맞춘다. */
export function snapQty(qty, cost) {
  if (cost.oldRounding) return roundQty(qty, cost);
  if (qty <= 0) return 0;
  const f = cost.integerQty ? 1 : 10 ** (cost.qtyDecimals ?? 8);
  return Math.round(qty * f) / f;
}

/**
 * 2026-12-24 검산에서 찾은 끝자리 차이(수수료 0.5원 올림·코인 수량·살 수 있는 수량)를 고친 규칙을 봉 t에 쓸지.
 * t < cost.exactFrom 이면 옛 끝자리 그대로(저장된 모의 체결을 다시 돌려도 1:1). 과거 검증은 처음부터 새 규칙.
 */
export function costsAt(t, cost) {
  return cost && t < (cost.exactFrom ?? -Infinity) ? { ...cost, oldRounding: true } : cost;
}

/** Fee and tax for a fill. Commission rounded to won; tax truncated (won). */
export function feesFor(side, gross, cost, meta = {}) {
  const raw = gross * cost.commission; // 90,000원 × 0.015% = 13.5원이 13.4999…로 계산되므로 12자리에서 맞춘 뒤 반올림
  const fee = Math.round(cost.oldRounding ? raw : Number(raw.toPrecision(12)));
  let tax = 0;
  if (side === 'SELL') tax = Math.floor(gross * (meta.etf ? cost.sellTaxEtf : cost.sellTaxStock));
  return { fee, tax };
}

/** 매매차익 과세 ETF의 매도 차익 세금(원 단위 절사). 손실이면 0. t < cost.gainTaxFrom 이면 0(옛 체결 재생 호환). */
export function gainTaxFor(t, net, basis, cost, meta = {}) {
  if (!meta.gainTax || !(cost.etfGainTax > 0) || !(t >= (cost.gainTaxFrom ?? -Infinity))) return 0;
  return Math.max(0, Math.floor((net - basis) * cost.etfGainTax));
}

/** Max quantity purchasable with `cash` at `price` including commission. */
export function affordableQty(cash, price, cost) {
  if (price <= 0 || cash <= 0) return 0;
  const q = roundQty(cash / (price * (1 + cost.commission)), cost);
  // 수수료가 원 단위로 내려가면 한 주 더 살 수 있는 때가 있다
  if (cost.integerQty && !cost.oldRounding && (q + 1) * price + feesFor('BUY', (q + 1) * price, cost).fee <= cash + 1e-9) return q + 1;
  // B09: the real fee is rounded to whole won; re-cap so gross + rounded fee always fits in cash
  const fee = feesFor('BUY', q * price, cost).fee;
  if (q * price + fee <= cash + 1e-9) return q;
  return Math.max(0, roundQty((cash - fee) / price, cost));
}

export function mergeCosts(market, overrides = {}) {
  return { ...DEFAULT_COSTS[market], ...(overrides[market] || {}) };
}

/** Cost stress (research G1: costs x2). */
export function stressCosts(cost, k = 2) {
  return { ...cost, commission: cost.commission * k, slippage: cost.slippage * k, sellTaxStock: cost.sellTaxStock, sellTaxEtf: cost.sellTaxEtf, stress: (cost.stress || 1) * k };
}
