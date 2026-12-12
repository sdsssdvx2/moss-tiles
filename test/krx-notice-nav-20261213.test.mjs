// #F-026 (12-13): data.go.kr 키가 있으면 알림이 'NAV 쉼'이 아니라 '하루 늦게 이어 받음'이라고 말하는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { krxSwitchText } from '../src/jobs/collect.js';

test('키 있음: NAV는 공공데이터포털에서 하루 늦게 이어 받는다고 알림', () => {
  const t = krxSwitchText({ DATA_GO_KR_KEY: 'k' }, '끝났어요.');
  assert.match(t, /하루 늦게 이어 받아요/);
  assert.doesNotMatch(t, /쉬어요/);
  assert.doesNotMatch(t, /\bk\b/);
});
test('키 없음: 예전 문장 그대로(NAV만 쉼)', () => {
  const t = krxSwitchText({ ALLOW_UNOFFICIAL_NAVER: 'true' }, '끝났어요.');
  assert.match(t, /만 쉬어요/);
});
