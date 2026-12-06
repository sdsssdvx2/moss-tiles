// #F-021 ③ (2026-12-06): 첫 화면 줄이기·탭 7→5·알파벳 이름표 떼기·계좌 수를 한 곳에서 세기.
// 분리 검토(검토-20261206-화면낱말.md) 남은 지적을 고친 것. 기존 시험 줄은 안 고치고 이 파일만 더함.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { makeD1 } from './helpers.mjs';
import { overview } from '../src/api.js';
import { dashboardHtml } from '../src/ui/dashboard.js';

const NOW = Date.UTC(2026, 11, 6, 13, 0) / 1000;
const html = dashboardHtml();
const js = html.split('<script>')[1].split('</script>')[0];

function vmCtx() {
  const ctx = vm.createContext({ console, setInterval() {}, setTimeout() {}, clearTimeout() {},
    window: { addEventListener() {}, scrollTo() {} }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} }, AbortController,
    document: { addEventListener() {}, querySelector: () => ({ addEventListener() {}, innerHTML: '', style: {}, classList: { add() {}, remove() {} } }), querySelectorAll: () => [] },
    fetch: () => new Promise(() => {}) });
  vm.runInContext(js, ctx);
  return ctx;
}

test('nav has 5 tabs; lifecycle/allocation/data sit under [자세히] with a sub-menu', () => {
  const nav = html.split('<nav>')[1].split('</nav>')[0];
  assert.equal((nav.match(/data-tab="/g) || []).length, 5);
  for (const t of ['rank', 'rules', 'family', 'log', 'more']) assert.ok(nav.includes(`data-tab="${t}"`), t);
  for (const t of ['life', 'alloc', 'data']) assert.ok(!nav.includes(`data-tab="${t}"`), t);
  assert.ok(js.includes("const MORE=['more','life','alloc','data']"));
});

test('every <details> has a data-k so the 2-minute refresh keeps it open', () => {
  const all = js.match(/<details[^>]*>/g) || [];
  assert.ok(all.length >= 9);
  for (const d of all) assert.match(d, /data-k=/, d);
});

test('all views render from a real overview() payload; first screen = status, two answers, conclusion, top account, then folds', async () => {
  const d = await overview({ DB: makeD1() }, NOW);
  const ctx = vmCtx();
  ctx.raw = d;
  vm.runInContext('DATA=plainData(raw)', ctx);
  for (const v of ['viewRank', 'viewRules', 'viewFamily', 'viewLife', 'viewAlloc', 'viewData', 'viewLog', 'viewMore', 'subNav']) assert.doesNotThrow(() => vm.runInContext(v + '()', ctx), v);
  const h = vm.runInContext('viewRank()', ctx);
  const i = (w) => { const k = h.indexOf(w); assert.ok(k >= 0, w); return k; };
  assert.ok(i('지금 상태') < i('실제 돈은 어디서 켜나요?'));
  assert.ok(i('실제 돈은 어디서 켜나요?') < i('예전 주식봇(PC 화면)은요?'));
  assert.ok(i('data-k="weekly"') < i('data-k="allacc"'));
  assert.ok(!h.includes('가족 장부 지금'), 'family summary is not repeated on the first screen');
  assert.ok(!h.includes('나중 실거래 한도'), 'aggressive slot is not a real-money target (v3.2 #8)');
  // 첫 화면에서 접히지 않은 부분에는 전략 카드가 없다
  const open = h.split('<details data-k="weekly"')[0];
  assert.ok(!open.includes('class="card strat"'));
  assert.match(open, /국내 3만 원·코인 2만 원/);
});

test('plainData: alphabet tags off, "(A와 같은" named, 백테스트 미통과·DANGER·WARNING in plain words; keys and ids untouched', () => {
  const ctx = vmCtx();
  ctx.raw = { strategies: [
    { id: 'a1', name: 'A. ETF 200일선 추세 + 변동성 조절', label: '백테스트 미통과' },
    { id: 'a2', name: 'A. ETF 200일선 추세 + 변동성 조절 + 뉴스 거부권' },
    { id: 'c1', name: 'C. 비트·이더 일봉 추세 (BTC 200일 필터)' },
    { id: 'ai', name: 'AI 단독: 비트·이더 (C와 같은 종목·주기)' },
    { id: 'e1', name: 'E. ETF 변동성 목표 조절 (매월)' },
  ], decision: { nearest: { name: 'E. ETF 변동성 목표 조절 (매월)' } },
  events: [{ message: "E. ETF 변동성 목표 조절: '백테스트 중 → 백테스트 미통과'" }],
  marketSignals: { guard: { warnings: ['KRW-XYZ 빗썸 DANGER', 'KRW-ABC WARNING'], DANGER: 1 } } };
  const out = JSON.parse(vm.runInContext('JSON.stringify(plainData(raw))', ctx));
  assert.deepEqual(out.strategies.map((s) => s.name), ['ETF 200일선 추세 + 변동성 조절', 'ETF 200일선 추세 + 변동성 조절 + 뉴스 거부권', '비트·이더 일봉 추세 (BTC 200일 필터)', 'AI 단독: 비트·이더 (비트·이더 일봉 추세 전략과 같은 종목·주기)', 'ETF 변동성 목표 조절 (매월)']);
  assert.deepEqual(out.strategies.map((s) => s.id), ['a1', 'a2', 'c1', 'ai', 'e1']);
  assert.equal(out.strategies[0].label, '과거 검증 못 넘음');
  assert.equal(out.decision.nearest.name, 'ETF 변동성 목표 조절 (매월)');
  assert.equal(out.events[0].message, "ETF 변동성 목표 조절: '백테스트 중 → 과거 검증 못 넘음'");
  assert.deepEqual(out.marketSignals.guard.warnings, ['KRW-XYZ 빗썸 위험', 'KRW-ABC 경고']);
  assert.equal(out.marketSignals.guard.DANGER, 1, 'object keys are not rewritten');
  assert.equal(vm.runInContext("PLAIN('E. ETF 변동성 목표 조절은 아직이에요')", ctx), 'ETF 변동성 목표 조절은 아직이에요');
});

test('counts(): one place counts accounts; distinct strategies ≠ failed-backtest count, and the parts add up', () => {
  const ctx = vmCtx();
  const P = { ret: 0, fills: 0 };
  const S = (id, x = {}) => ({ id, name: id, stage: 'bt_failed', paper: P, ...x });
  ctx.d = { strategies: [
    S('a'), S('b', { stage: 'paper' }), S('c', { stage: 'paper' }),
    S('l1', { ruleGroup: 'g' }), S('l2', { ruleGroup: 'g' }), S('l3', { ruleGroup: 'g' }),
    S('fam1', { memberKey: 'self', stage: 'paper' }),
    S('bh', { benchmarkOnly: true, stage: 'benchmark' }), S('dca', { benchmarkOnly: true, stage: 'benchmark' }),
    S('old', { stage: 'retired' }), S('gone', { closed: true, memberKey: 'm' }), S('nopaper', { paper: null }),
  ], decision: { passedCount: 0, nearest: null, nextCheckText: '12월 14일' } };
  const c = JSON.parse(vm.runInContext('DATA=d; JSON.stringify(counts())', ctx));
  assert.deepEqual(c, { all: 9, acc: 6, strat: 4, grp: 3, fam: 1, bench: 2 });
  assert.equal(c.all, c.acc + c.fam + c.bench);
  const failed = ctx.d.strategies.filter((s) => s.stage === 'bt_failed' && s.paper).length;
  assert.notEqual(c.strat, failed);
  const line = vm.runInContext('countLine()', ctx);
  assert.equal(line, '가짜 돈 계좌 9개 = 전략 4개(배율만 다른 BTC 선물 계좌 3개를 1개로 셈 — 계좌로는 6개) + 가족 장부 1개 + 비교용 그냥 보유·적립 2개');
  assert.match(vm.runInContext('statusCard()', ctx), /4개 전략을 가짜 돈으로 시험 중 — 배율만 다른 BTC 선물 계좌 3개는 1개로 셈/);
});

test('reviewer follow-up: next-check date shown once, zero stage-3/halted counts hidden, coin signal title in plain words', () => {
  const ctx = vmCtx();
  assert.equal(vm.runInContext("mkPlain('새 매수 ×0.5')", ctx), '코인을 새로 살 때 평소의 ×0.5만');
  assert.equal(vm.runInContext("mkPlain('새 매수 보류')", ctx), '코인 새로 사기 잠시 멈춤');
  assert.ok(!js.includes('(시스템이 매주 다시 계산해요)'));
  assert.ok(js.includes("(cand?'<div><div class=\"k\">3단계"));
});
