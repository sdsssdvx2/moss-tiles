// 2026-12-24 #F-033·#F-034·#F-036: 첫 화면의 새 줄들.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { realProgress } from '../src/jobs/real-progress.js';
import { familyRow } from '../src/jobs/family-view.js';
import { dashboardHtml } from '../src/ui/dashboard.js';

const kst = (s) => Date.parse(`${s}+09:00`) / 1000;
const NOW = kst('2026-12-24T10:00:00');

const D = { verdict: 'not_ready', nearest: { id: 'a' }, candidates: [{ id: 'a', name: 'A. 변동성 조절(월간)', checks: [
  { ok: true, text: '과거 자료 검증 통과(보존 구간)' }, { ok: false, text: '운영 점검 통과(모의 장부가 백테스트와 똑같이 움직임)' }, { ok: false, text: '처음 보는 자료에서 실제 조정 2/12회' },
  { ok: false, text: '모의 수익 0.1% ≥ 같은 투자비율 기준 1.0%' }, { ok: false, text: '연구실 전체 시도 수 보정 실력 확률 36% (≥ 50%)' }, { ok: false, text: '모르는 새 조건' }] }] };
test('실제 돈까지 어디쯤: 넘은 수와 남은 것, 모르는 조건은 원래 글, 근거 없으면 줄도 없음', () => {
  assert.equal(realProgress(D), "조건 6개 중 1개 넘었어요(가장 앞선 연구실 시험 계좌 '변동성 조절'). 남은 것: 운영 점검 · 사고판 날 2번 → 12번 · 수익 0.1% → 1.0% 넘기 · 운이 아닐 확률 36% → 50% · 모르는 새 조건");
  assert.equal(realProgress(null), null);
  assert.equal(realProgress({ ...D, nearest: null }), null);
  assert.equal(realProgress({ ...D, verdict: 'ready' }), null);
});

const book = { id: 'family_self_v2', profile: '본인', follows: null, initialCash: 100000 };
const follow = { segs: [{ from: 1, id: 'etf_voltarget_v1', name: 'ETF 변동성 목표 조절', why: 'w', at: 1 }] };
const st = (o) => ({ initialCash: 100000, equity: 100000, lastT: 10, pos: {}, pending: [], fills: 0, lastPx: { 278530: 29340, 379800: 26000 }, lastTargets: { targets: { 278530: 0.07, 379800: 0.3 } }, ...o });
test('본인 계좌: 1주가 몫보다 비싸 빠진 종목이 있으면 사실상 1종목이라고 말함', () => {
  const r = familyRow(book, st({ pending: [{ sym: '379800', side: 'BUY', qty: 1 }] }), follow);
  assert.match(r.note, /^금액이 작아 사실상 1종목이에요: KODEX 200TR 1주 29,340원인데 이 계좌 몫은 7,000원$/);
  const both = familyRow(book, st({ equity: 1e6, pending: [{ sym: '379800', side: 'BUY', qty: 1 }, { sym: '278530', side: 'BUY', qty: 2 }] }), follow);
  assert.equal(both.note, '');
  assert.match(familyRow(book, st({ dist: { net: 1234 } }), follow).note, /받은 분배금 1,234원/);
});

test('화면: 금액은 이름 바로 옆, 같은 까닭은 한 번만, 뉴스 줄, 고장이면 할 일이 앞', () => {
  const js = [...dashboardHtml().matchAll(/<script(?![^>]*data-theme)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const el = () => ({ addEventListener() {}, classList: { toggle() {}, add() {}, remove() {} }, dataset: {}, style: {}, setAttribute() {}, querySelectorAll: () => [], getAttribute: () => null, innerHTML: '', textContent: '' });
  const ctx = vm.createContext({ console, URL, Date, Math, JSON, Intl, setTimeout() {}, clearTimeout() {}, setInterval() {}, fetch: async () => { throw new Error('x'); }, AbortController, location: { hash: '', href: 'http://x/' }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }), navigator: {}, window: { addEventListener() {}, scrollTo() {} }, document: { querySelector: el, querySelectorAll: () => [], addEventListener() {}, getElementById: el, documentElement: { ...el(), getAttribute: () => null }, body: el(), visibilityState: 'visible' } });
  vm.runInContext(js, ctx);
  const a = familyRow(book, st({ pending: [{ sym: '379800', side: 'BUY', qty: 1 }] }), follow);
  const b = familyRow({ ...book, id: 'family_mother_v2', profile: '어머니' }, st({ pos: { 379800: { qty: 1 } }, fills: 1, equity: 100000 }), follow);
  ctx.d = { familyNow: [a, b], news: { at: NOW, failing: false, everyH: 1 } };
  const h = vm.runInContext('DATA=d;famGlance()', ctx);
  assert.match(h, /<b>본인<\/b><span class="meta">가짜 돈 10만 원으로 시작 · 그대로/);
  assert.match(h, /다음 거래일 아침에<br>KODEX 미국S&amp;P500 1주 사요/);
  assert.match(h, /남은 현금 <span class="num">74,000원/);
  assert.equal(h.split("과거 검증을 통과한").length - 1, 1);
  assert.match(h, /사실상 1종목/);
  assert.match(vm.runInContext('newsLine()[0]', ctx), /^뉴스 제목은 12월 24일 10:00에 받았어요\(지금은 1시간마다\)$/);
});
