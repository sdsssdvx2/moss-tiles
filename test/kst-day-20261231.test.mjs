// 2026-12-31: 화면의 날짜 함수 day()가 세계 표준시라 한국 0~9시에 생긴 일(모델 바꾼 날, 배분 기록)이 하루 앞으로 나왔다
import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardHtml } from '../src/ui/dashboard.js';
test('화면 날짜는 한국 시각, 일봉처럼 UTC 0시에 맞춘 값은 그대로', () => {
  const src = dashboardHtml().match(/const day=t=>\{.*?\};/)[0];
  const day = new Function(`${src} return day;`)();
  assert.equal(day(Date.parse('2026-12-30T21:00:23Z') / 1000), '2026-12-31'); // 12-31 06:00 KST
  assert.equal(day(Date.parse('2026-12-29T00:00:00Z') / 1000), '2026-12-29'); // 일봉
  assert.equal(day(0), '-');
});
