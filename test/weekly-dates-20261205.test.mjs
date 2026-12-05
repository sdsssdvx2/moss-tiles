// #F-022 (2026-12-05): 주간 결론 글의 날짜 두 곳.
// ① 11-30 08:40 글에 '다음 점검: 11월 30일'(보낸 날 자신) — 결론은 그 전 전체 평가(6시간마다)에서 미리 계산돼 저장되기 때문.
// ② '빨라도 ~쯤'이 같은 1/12인데 한 주 만에 1월 17일 → 3월 20일 — 첫 매수 1번을 늘어나는 날수로 나눈 어림이라 거래 없는 날마다 밀림.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import { decide, decideAll, weeklyText, withNextCheck, earliestEstimate, nextWeeklyCheck } from '../src/core/decision.js';
import { kvSetStmt } from '../src/db/store.js';
import { weeklyDecisionTask } from '../src/jobs/tick.js';

const DAY = 86400;
const SENT_1130 = 1795995623; // 운영 D1 events id 69: 2026-11-30 08:40:23 KST
const kstDate = (t) => new Date((t + 9 * 3600) * 1000).toISOString().slice(0, 10);

const good = (over = {}) => ({
  id: 'g_v1', name: 'G', market: 'krx', stage: 'paper', cadence: 'slow',
  bt: { dsrLab: 0.99, sharpe: 1.2, mdd: 0.05 },
  paper: { startT: SENT_1130 - 12 * DAY, days: 10, rebalances: 1, ret: 0.01, rmRet: 0, mdd: 0.01, halted: false }, ...over,
});

test('#F-022 ①: a decision computed before Monday 08:40 is sent with NEXT Monday as "다음 점검"', async () => {
  const env = { DB: makeD1() };
  const d = decideAll([good()], { now: SENT_1130 - 70 * 60 }); // 11-30 07:30 KST 전체 평가
  const kv = { 'decision:current': d, 'decision:weeklyAt': SENT_1130 - 7 * DAY };
  await env.DB.batch([kvSetStmt(env.DB, 'decision:current', d)]);
  assert.equal(await weeklyDecisionTask(env, kv, SENT_1130), true);
  const msg = (await env.DB.prepare("SELECT message FROM events WHERE kind = 'decision_weekly' ORDER BY id").all()).results.at(-1).message;
  assert.match(msg, /다음 점검: 12월 7일/, msg);
  assert.ok(!/다음 점검: 11월 30일/.test(msg), msg);
});

test('#F-022 ①: even a decision stored with the old (send-day) value is corrected at send time', async () => {
  const env = { DB: makeD1() };
  const d = { ...decideAll([good()], { now: SENT_1130 - 70 * 60 }), nextCheck: '2026-11-30', nextCheckText: '11월 30일' }; // 옛 판이 저장한 값
  const kv = { 'decision:current': d, 'decision:weeklyAt': SENT_1130 - 7 * DAY };
  assert.equal(await weeklyDecisionTask(env, kv, SENT_1130), true);
  const msg = (await env.DB.prepare("SELECT message FROM events WHERE kind = 'decision_weekly' ORDER BY id").all()).results.at(-1).message;
  assert.match(msg, /다음 점검: 12월 7일/, msg);
});

test('#F-022 ①: screen/ask value is "the next Monday after now"; null passes through', () => {
  const sat = Date.UTC(2026, 11, 5, 13, 0) / 1000; // 12-05(토) 22:00 KST
  const d = withNextCheck({ verdict: 'not_ready', nextCheck: '2026-11-30', nextCheckText: '11월 30일' }, sat);
  assert.equal(d.nextCheck, '2026-12-07');
  assert.equal(d.nextCheckText, '12월 7일');
  assert.equal(withNextCheck(null, sat), null);
  assert.equal(kstDate(nextWeeklyCheck(SENT_1130)), '2026-12-07'); // 보낸 직후 → 다음 주
});

test('#F-022 ②: one trade (the first entry) never gives a date, so it cannot slide week to week', () => {
  const a = earliestEstimate({ days: 5, rebalances: 1 }, 12, SENT_1130);
  const b = earliestEstimate({ days: 10, rebalances: 1 }, 12, SENT_1130 + 7 * DAY);
  assert.equal(a.at, null); assert.equal(b.at, null);
  assert.match(a.note, /1번뿐/); assert.match(a.note, /12번/);
  // 매월 전략(첫 진입 + 12-01 조정 = 2번) — 예전 식은 '2월 28일'이라 했음(실제로는 10달 더 필요)
  assert.equal(earliestEstimate({ days: 17, rebalances: 2 }, 12, SENT_1130).at, null);
});

test('#F-022 ②: with >= 3 trades after the first entry the date uses that pace (first entry excluded)', () => {
  const e = earliestEstimate({ days: 100, rebalances: 5 }, 12, SENT_1130);
  assert.equal(e.note, null);
  assert.equal(e.at, SENT_1130 + Math.ceil((7 * 100) / 4) * DAY);
  assert.deepEqual(earliestEstimate({ days: 100, rebalances: 12 }, 12, SENT_1130), { at: SENT_1130, note: null });
});

test('#F-022 ②: the weekly text says why there is no date in plain words', () => {
  const d = decide([good()], { now: SENT_1130 });
  assert.equal(d.earliestText, null);
  const t = weeklyText(d);
  assert.match(t, /다음 점검: 12월 7일\n· 실제로 사고판 날이 아직 1번뿐이라/, t);
  assert.ok(!t.includes('빨라도'), t);
});
