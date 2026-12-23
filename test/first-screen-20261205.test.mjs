// #F-021·#F-023 (2026-12-05): 첫 화면이 '가장 잘하는 전략 N%'를 '맡겼으면 벌었을 돈'으로 읽히게 하지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardHtml } from '../src/ui/dashboard.js';

const js = dashboardHtml().split('<script>')[1].split('</script>')[0];

test('#F-023: the top-return box says what the number is (fake money, days, trades, luck) and never "가장 잘하는 전략"', () => {
  assert.doesNotThrow(() => new Function(js));
  assert.ok(!js.includes('가장 잘하는 전략'));
  for (const w of ['지금 수익률이 가장 높은 모의 계좌', '가짜 돈', '일 · 거래 ', '아직 운일 수 있음', '같은 판단에 배율만 다른 계좌', '실제로 맡겼을 때의 수익이나 과거 최고 기록이 아니라']) assert.ok(js.includes(w), w);
});

test('#F-021: status lines, real-money and old-PC-bot answers come before the conclusion card', () => {
  // 2026-12-24: 물음들을 한 칸에 모음(접힌 줄). 두 물음의 답이 결론보다 앞이라는 약속은 그대로.
  const m = js.match(/realMoneyCard\(\)\+oldBotCard\(\)\+statusCard\(\)[^;]*conclusionCard\(\)[^;]*hero\(\)/);
  assert.ok(m, 'first-screen order');
  for (const w of ['그대로인 까닭', '실제 돈은 어디서 켜나요?', '예전 주식봇(PC 화면)은요?', 'PC에 꺼 둔 채 보관', '낱말 풀이']) assert.ok(js.includes(w), w);
});
