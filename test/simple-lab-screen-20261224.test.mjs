// 2026-12-24: 첫 화면에서 '지금 얼마 · 무엇을 샀나 · 왜 · 내가 할 일'이 바로 보이게. 화면 글과 배치만 — 숫자는 받은 자료 그대로.
// 지키는 것: 가짜 돈임이 늘 보임, 고칠 것이 있거나 확인하지 못했으면 할 일이 위로, 접은 설명은 화면 어딘가에 남음.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { dashboardHtml } from '../src/ui/dashboard.js';

const NOW = Date.UTC(2026, 11, 23, 23, 44) / 1000;
const html = dashboardHtml();
const js = html.split('<script>')[1].split('</script>')[0];
function ctxOf(d) {
  const ctx = vm.createContext({ console, setInterval() {}, setTimeout() {}, clearTimeout() {}, Date: class extends Date { static now() { return (NOW + 60) * 1000; } },
    window: { addEventListener() {}, scrollTo() {} }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} }, AbortController,
    document: { addEventListener() {}, querySelector: () => ({ addEventListener() {}, innerHTML: '', style: {}, classList: { add() {}, remove() {} } }), querySelectorAll: () => [] },
    fetch: () => new Promise(() => {}) });
  vm.runInContext(js, ctx);
  ctx.d = d; vm.runInContext('DATA=d', ctx);
  return ctx;
}
const plain = '많이 흔들리는 ETF는 조금, 덜 흔들리는 ETF는 많이 사는 규칙. 한 달에 한 번, 매달 첫 거래일에 다시 맞춰요';
const follow = { id: 'e', name: 'ETF 변동성 목표 조절', plain };
const row = (x) => ({ id: 'a', label: '하나', linked: true, budgetText: '300만 원', equity: 2_993_383, diff: -6_617, held: [], bought: '아직 산 것 없음', why: "연구실에서 과거 검증을 통과한 'ETF 변동성 목표 조절'을 따라요", next: '', follow, ...x });
const data = (level, rows, changes = ['사고판 것은 없어요', '결론은 그대로예요: 지금은 실제 돈을 넣을 단계가 아니에요.']) => ({ now: NOW, cachedAt: NOW, strategies: [], familyNow: rows,
  glance: { level, state: '상태', stateLines: [], todo: '할일', todoLines: [], notes: [], changes } });
const text = (h) => h.replace(/<br>|<\/p>|<\/div>/g, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

test('사람마다 지금 얼마·산 것·왜·다음이 이름 바로 옆에, 산 것과 남은 현금을 더하면 지금 얼마', () => {
  const held = [{ sym: 'x', name: 'KODEX 200TR', qty: 9, value: 363_375 }, { sym: 'y', name: 'KODEX 미국S&P500TR', qty: 7, value: 321_566 }];
  const h = vm.runInContext('glanceCard()', ctxOf(data('ok', [row({ held, bought: 'x' })])));
  const t = text(h);
  assert.match(h, /<b>하나<\/b><span class="num big">2,993,383원<\/span>/);
  assert.match(t, /산 것 KODEX 200TR 9주 363,375원 KODEX 미국S&amp;P500TR 7주 321,566원 남은 현금 2,308,442원/);
  assert.equal(363_375 + 321_566 + 2_308_442, 2_993_383);
  assert.match(t, /왜 많이 흔들리는 ETF는 조금, 덜 흔들리는 ETF는 많이 사는 규칙을 따라요/);
  assert.match(t, /다음 한 달에 한 번, 매달 첫 거래일에 다시 맞춰요/);
  assert.match(t, /300만 원으로 시작 · −6,617원/);
  const two = text(vm.runInContext('glanceCard()', ctxOf(data('ok', [row({}), row({ label: '두리' })]))));
  assert.equal(two.split('매달 첫 거래일').length - 1, 1, '다음이 같으면 한 번만');
  const diff = text(vm.runInContext('glanceCard()', ctxOf(data('ok', [row({}), row({ label: '두리', next: '다음 거래일 아침에 KODEX 200TR 1주 사요' })]))));
  assert.match(diff, /매달 첫 거래일[\s\S]*다음 거래일 아침에 KODEX 200TR 1주 사요/);
});

test('못 산 까닭은 숫자와 함께, 쉬는 계좌와 모르는 전략은 서버가 준 글 그대로', () => {
  const g = (x) => text(vm.runInContext('glanceCard()', ctxOf(data('ok', [row(x)]))));
  assert.match(g({ why: '1주 값이 이 계좌 몫보다 비싸 못 샀어요: KODEX 200TR 1주 40,375원 > 쓸 수 있는 돈 18,700원, KODEX 골드 1주 9,000원 > 쓸 수 있는 돈 500원' }),
    /왜 1주 값이 이 계좌 몫보다 비싸 못 샀어요 KODEX 200TR 40,375원 · 몫 18,700원 KODEX 골드 9,000원 · 몫 500원/);
  const rest = g({ why: '정해 둔 손실 한도에 닿아 모두 팔고 쉬는 중이에요', next: '20거래일 쉰 뒤 저절로 다시 시작해요' });
  assert.match(rest, /왜 정해 둔 손실 한도에 닿아 모두 팔고 쉬는 중이에요 다음 20거래일 쉰 뒤/);
  assert.match(g({ follow: { id: 'z', name: '새 전략', plain: null }, why: "연구실에서 과거 검증을 통과한 '새 전략'을 따라요" }), /왜 연구실에서 과거 검증을 통과한 &#39;새 전략&#39;을 따라요/);
  assert.doesNotMatch(g({ follow: null, why: '' }), /undefined|null|NaN|왜/);
});

test('할 일: 잘 돌면 가족 계좌 바로 아래, 고칠 것·볼 것이 있거나 확인하지 못했으면 가족 계좌보다 위', () => {
  const at = (level) => { const h = vm.runInContext('glanceCard()', ctxOf(data(level, [row({})]))); return [h.indexOf('내가 할 일</div>'), h.indexOf('가족 계좌</div>')]; };
  for (const l of ['ok', 'watch', 'wait']) { const [todo, fam] = at(l); assert.ok(todo > fam && fam > 0, l); }
  for (const l of ['act', 'look']) { const [todo, fam] = at(l); assert.ok(todo > 0 && todo < fam, l); }
  const c = ctxOf(data('ok', [row({})])); vm.runInContext('FAILS=1', c);
  const h = vm.runInContext('glanceCard()', c);
  assert.ok(h.indexOf('내가 할 일</div>') < h.indexOf('가족 계좌</div>'));
  assert.match(h, /data-level="unknown"/); assert.match(h, /아직 알 수 없어요/); assert.match(h, /마지막으로 받은 값이에요/);
  assert.doesNotMatch(h, /<\/i>없어요/);
});

test("'결론은 그대로예요'만 바뀐 것에서 빠지고, 바뀌었거나 새로 계산하지 못한 결론은 보인다", () => {
  const g = (c) => vm.runInContext('glanceCard()', ctxOf(data('ok', [], c)));
  assert.doesNotMatch(g(['사고판 것은 없어요', '결론은 그대로예요: 가']), /결론은 그대로/);
  assert.match(g(['결론이 바뀌었어요: 가']), /결론이 바뀌었어요: 가/);
  assert.match(g(['결론을 오늘 새로 계산하지 못했어요. 마지막 결론: 가']), /새로 계산하지 못했어요/);
});

test('가짜 돈이라는 말은 접히지 않은 곳에 늘 있다: 머리말, 맨 위 칸, 가장 높은 모의 계좌', () => {
  assert.match(html.split('<nav>')[0], /가짜 돈 · 실제 주문 없음/);
  const c = ctxOf({ ...data('ok', [row({})]), strategies: [{ id: 's', name: '전략 가', stage: 'paper', paper: { ret: 0.2, benchRet: 0.3, fills: 3, initial: 1e7, startT: NOW - 36 * 86400 } }] });
  assert.match(vm.runInContext('glanceCard()', c), /가짜 돈 연습이에요\. 실제 돈은 들어가 있지 않아요/);
  const open = vm.runInContext('hero()', c).replace(/<details[\s\S]*?<\/details>/g, '');
  assert.match(text(open), /\+20\.0% 전략 가 가짜 돈 · 36일 · 거래 3번 · 아직 운일 수 있음 같은 기간 그냥 들고 있었으면 \+30\.0%/);
});

test('접은 설명은 지우지 않았다', () => {
  for (const w of ['실제로 맡겼을 때의 수익이나 과거 최고 기록이 아니라', '30일·거래 10번은 넘어야', '증권사·거래소로 주문을 보내는 기능이 아예 없어요', '왜 숫자가 잘 안 바뀌나요?', '숫자 읽는 법', '같은 투자비율 기준', '강제 청산 = 그 증거금 전액 손실', '몇 달~몇 년의 처음 보는 자료로만', '이전 계좌는 기록으로 남고', '낱말 풀이']) assert.ok(js.includes(w), w);
});

test('단은 1000px부터만: 폰과 좁은 창에는 .cols 규칙이 없다', () => {
  const css = html.split('<style>')[1].split('</style>')[0];
  const i = css.indexOf('@media (min-width:1000px){');
  assert.ok(i > 0);
  assert.ok(!css.slice(0, i).includes('.cols'));
  let depth = 0, j = css.indexOf('{', i); do { depth += css[j] === '{' ? 1 : css[j] === '}' ? -1 : 0; j++; } while (depth);
  assert.ok(!css.slice(j).includes('.cols'));
});
