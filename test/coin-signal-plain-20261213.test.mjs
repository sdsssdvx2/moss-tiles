// #F-025 (2026-12-13, 계획-참고처대조 ②): 코인 시장 신호 줄 — 숫자마다 '짧은 뜻 → 연구실이 그래서 하는 일'.
// 화면 글만 바뀜: 문턱 값은 설정(config)에서 그대로 읽고, 매매 기준은 안 건드림. 기존 시험 줄은 안 고침.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { dashboardHtml } from '../src/ui/dashboard.js';
import { MKT_DEFAULTS } from '../src/data/market-signals.js';

const js = dashboardHtml().split('<script>')[1].split('</script>')[0];
function ctxWith(ms) {
  const ctx = vm.createContext({ console, setInterval() {}, setTimeout() {}, clearTimeout() {},
    window: { addEventListener() {}, scrollTo() {} }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} }, AbortController,
    document: { addEventListener() {}, querySelector: () => ({ addEventListener() {}, innerHTML: '', style: {}, classList: { add() {}, remove() {} } }), querySelectorAll: () => [] },
    fetch: () => new Promise(() => {}) });
  vm.runInContext(js, ctx);
  ctx.ms = ms;
  vm.runInContext('DATA={marketSignals:ms}', ctx);
  return ctx;
}
const cfg = { ...MKT_DEFAULTS };
const base = (guard) => ({ enabled: true, guard, config: cfg,
  premium: { premUsdt: 0.0001, tether: 0.0208, kimchi: 0.021, coinbase: -0.00016, foreignDev: 0.001, krDev: 0.001, foreignN: 3 },
  derivs: { oi: { totalUsd: 2.52e9, chg24h: 0.01 }, liq: { longShare: 0.22, usd: 1e6, hours: 2 } }, fearGreed: { value: 7, label: 'Extreme Fear' },
  notices: [], noticesOk: true, flags: [], flagCount: 0, bithumbWarnings: [], delist: [], wallet: [], walletCount: 0, groups: [] });

test('first-screen coin bar: what the lab did now + every shown number has a meaning and the lab action, thresholds from config', () => {
  const h = vm.runInContext('marketBar()', ctxWith(base({ coins: {}, damp: null })));
  assert.match(h, /지금 연구실이 한 일:<\/b> ✓ 시장 전체: 김프·거래소 가격 차이 이상 없음 → 새 매수량 그대로/);
  for (const k of ['김프(USDT 기준)', '테더 김프', '코인베이스 프리미엄', '미결제약정', '강제청산 롱 비중', '공포·탐욕']) assert.match(h, new RegExp('· <b>' + k.replace(/[()]/g, '\\$&') + ' [^<]+</b> — [^·]+· 연구실: '), k);
  assert.match(h, /테더 김프 \+2\.08%<\/b> — 높으면 국내에서 달러 코인\(테더\)을 사려는 수요가 몰림\(과열 신호\) · 연구실: \+4% 넘으면 새 매수 절반/);
  assert.match(h, /김프\(USDT 기준\) [^<]+<\/b> — [^·]+· 연구실: \+3% 넘으면 새 매수 절반, \+5% 넘으면 보류/);
  assert.match(h, /공포·탐욕 7<\/b> — 0 = 극단적 공포 ~ 100 = 극단적 탐욕 · 연구실: 참고만/);
  assert.match(h, /미결제약정 [^<]+<\/b> — [^·]+· 연구실: 아직 기록만\(처음 90일\)/);
});

test('coin bar when damped: says what was done (x0.5 / hold); data-tab grid also carries 뜻·연구실', () => {
  const ctx = ctxWith(base({ coins: {}, damp: { reason: '테더 김프 +4.1%', factor: 0.5 } }));
  assert.match(vm.runInContext('marketBar()', ctx), /🌡️ 시장 전체: 테더 김프 \+4\.1% → 코인 전략의 새 매수를 ×0\.5\./);
  ctx.ms.guard.damp = { reason: '김프 +5.2%', factor: 0 };
  assert.match(vm.runInContext('marketBar()', ctx), /새 매수를 보류\./);
  const card = vm.runInContext('marketCard()', ctx);
  assert.match(card, /뜻: 선물에 걸린 판돈 크기[^<]+· 연구실: 아직 기록만/);
  assert.match(card, /뜻: 거래소끼리 값이 벌어지면[^<]+· 연구실: \+2% 넘으면 새 매수 보류/);
});

test('coin bar "what the lab did" never says "unchanged" alone on an alt-hold or per-coin-limit day (matches the fold title)', () => {
  const ctx = ctxWith(base({ coins: { 'KRW-NEAR': { level: 'block', why: '입출금 중단' } }, damp: null, altHold: 'BTC 도미넌스 급등' }));
  const h = vm.runInContext('marketBar()', ctx);
  assert.match(h, /✓ 시장 전체: [^<]*→ 새 매수량 그대로\. ⚠️ BTC 도미넌스 급등 → 알트코인 새 매수 보류\(비트·이더는 그대로\)\. 🛡️ 우리 코인 중 1개는 경보·공지로 새로 안 삼\./);
  assert.match(vm.runInContext("mkState(DATA.marketSignals.guard)[0]", ctx), /알트 보류/);
});
