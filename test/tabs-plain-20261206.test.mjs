// #F-021 ④ (2026-12-06): 다른 탭도 사람 말로 — 출처 id·오류 코드·모델 이름은 화면에서 풀어 쓰고(원래 값은 접힌 칸에),
// 코인 과열 신호 켜짐/해제 반복은 기록 탭에서 한 줄로 묶는다(저장 기록·신호 규칙은 그대로).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardHtml } from '../src/ui/dashboard.js';

const js = dashboardHtml().split('<script>')[1].split('</script>')[0];
const pick = (start, end) => { const i = js.indexOf(start); const j = js.indexOf(end, i); assert.ok(i >= 0 && j > i, start); return js.slice(i, j); };
const helpers = new Function(
  pick('const pct=', '\n') + '\n' + pick('const SRCN=', 'const won=').replace(/^const won=.*$/m, '') +
  '\n' + pick('function logRuns(E){', '\nfunction viewLog') + '\nreturn {srcName,errText,logRuns};'
)();

test('script still parses', () => { assert.doesNotThrow(() => new Function(js)); });

test('source ids and error codes read as words; unknown ones stay as they are', () => {
  assert.equal(helpers.srcName('krx:etf'), '국내 ETF 시세(KRX)');
  assert.equal(helpers.srcName('feed:newsletter:uppity.co.kr'), '뉴스레터(uppity.co.kr)');
  assert.equal(helpers.srcName('something:new'), 'something:new');
  assert.equal(helpers.errText('KRX_HTTP_524'), 'KRX 서버 응답 시간 초과(524)');
  assert.equal(helpers.errText('binance:BINANCE_HTTP_403'), '바이낸스 서버 접속 거부(403)');
  assert.equal(helpers.errText('UPBIT_RATE_LIMIT'), '업비트 요청이 너무 잦아 잠시 거절됨'); // 00:58 조언: 어느 거래소인지 붙임(이 세션에서 쓴 줄을 고침)
  assert.equal(helpers.errText('WEIRD_THING'), 'WEIRD_THING');
});

test('overheat on/off runs of 3+ collapse into one row; other events untouched', () => {
  const on = (t, v) => ({ t, message: `🌡️ 코인 시장 신호(테더 김프 +${v}%) → 코인 전략 새 매수 ×0.5` });
  const off = (t) => ({ t, message: '🌡️ 코인 시장 과열·이상 신호 해제 → 새 매수량 원래대로' });
  const other = (t) => ({ t, message: '🛡️ 코인 시장 신호: 에이다(업비트 주의) → 새로 사지 않음' });
  const E = [on(9, 4.9), off(8), on(7, 4.1), off(6), other(5), on(4, 3.3), off(3), other(2)];
  const out = helpers.logRuns(E);
  assert.equal(out.length, 5);
  assert.equal(out[0].run.length, 4);
  assert.equal(out[1].e.t, 5);
  assert.equal(out[2].e.t, 4); // 2줄짜리는 묶지 않음
  assert.equal(out[4].e.t, 2);
});

test('no raw model name, fingerprint or bare /probe text on screen; weekly table says when it was taken', () => {
  for (const w of ['다른 무료 모델(', '(지문 ', '출처 접속 시험: <a', 'RESEARCH_URL 미설정', "'켜짐 ('+esc(d.sources.ai)"]) assert.ok(!js.includes(w), w);
  for (const w of ['월요일 아침에 찍어 둔 숫자예요', '원래 이름·오류 코드 보기', '전체 기간 숫자 보기', '배율만 다른 BTC 선물 계좌', 'details[data-k][open]']) assert.ok(js.includes(w), w);
});

test('follow-up: no doubled "서버" in error words; only the newest overheat run says "지금"', () => {
  assert.equal(helpers.errText('NEWS_HTTP_503'), '뉴스 서버 일시 장애(503)');
  assert.ok(!/서버 [^(]*서버/.test(helpers.errText('KRX_HTTP_500')));
  assert.ok(js.includes("(isNow?'지금':'이 묶음 끝')"));
});

test('review follow-up: pass counts spelled out, why buy-and-hold numbers differ, what the allocation tab is for', () => {
  for (const w of ["개 중 '+n.passed+'개 통과", '12번이 필요한데 지금', '계좌마다 시작한 날과 비교 종목이 달라서', '과거 검증에서 시험해 본 규칙·변형 모두', '아직 기준을 넘은 전략이 없어서', '그래서 1단계에도 모의 수익이 보여요']) assert.ok(js.includes(w), w);
});

test('advisor follow-up: several reasons in one overheat line keep separate ranges; action text comes from the event', () => {
  const on = (t, m) => ({ t, message: `🌡️ 코인 시장 신호(${m}) → 코인 전략 새 매수 보류` });
  const off = (t) => ({ t, message: '🌡️ 코인 시장 과열·이상 신호 해제 → 새 매수량 원래대로' });
  const out = helpers.logRuns([on(5, '김프(USDT 기준) +5.2%, 테더 김프 +4.2%'), off(4), on(3, '테더 김프 +4.1%')]);
  assert.equal(out.length, 1);
  assert.ok(js.includes("esc(act||'새 매수 줄임')"));
  assert.ok(js.includes("m[1].split(/,\\s*/)"));
  for (const w of ['📖 낱말 풀이', '흔히 말하는 김프', '가짜 돈 계좌 ', '전부는 [가족] 탭']) assert.ok(js.includes(w), w);
});
