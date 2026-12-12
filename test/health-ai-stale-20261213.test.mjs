// 2026-12-13 #F-025 (무인운영 점검표 8번 보강): 무료 AI가 모두 실패하거나(한도·모델 내려감) 사라져도 장부는 안전 쪽으로 돌지만,
// 사람은 몰랐다. 마지막 성공 시각(kv ai:okAt)을 남기고, 36시간 넘게 성공이 없으면 /health 문제 목록(→ 서버 아침 건강 보고)에 뜨게 한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import { aiTask } from '../src/jobs/ai.js';
import { healthReport, HEALTH_KEYS } from '../src/jobs/health.js';
import { HOUR, latestFinalKrxDay, latestFinalCryptoDay, latestFinalHour, prevKrxBusinessDay, kstAt, dayT } from '../src/core/calendar.js';

const NOW = 1_800_000_000;
const okJson = JSON.stringify({ scores: ['278530', '379800', 'KRW-BTC', 'KRW-ETH'].map((sym) => ({ sym, score: 0, basis: ['trend'], reason: '보합' })), veto: { krx: 'NO_VETO', crypto: 'NO_VETO' } });

function env(run) {
  const DB = makeD1();
  DB.raw.prepare('INSERT INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES (?,?,?,?,?,?)').run('news_kr', NOW - 100, '*krx', 'headline', JSON.stringify({ title: '뉴스제목' }), NOW);
  return { DB, AI: { run }, AI_PROVIDER: 'workers-ai' };
}
const okAt = (DB) => DB.raw.prepare("SELECT v FROM kv WHERE k = 'ai:okAt'").get()?.v;

test('aiTask: a parsed answer records ai:okAt; an all-models failure does not', async () => {
  const good = env(async () => ({ response: okJson }));
  await aiTask(good, {}, NOW);
  assert.equal(Number(okAt(good.DB)), NOW);
  const bad = env(async () => { throw new Error('5007: No such model'); });
  await aiTask(bad, {}, NOW);
  assert.equal(okAt(bad.DB), undefined);
});

const T = kstAt(dayT('2026-12-16'), 9, 0); // 수요일
const fresh = {
  'tick:last': { t: T - 300 },
  'ready:krx:1d': prevKrxBusinessDay(latestFinalKrxDay(T)),
  'ready:crypto:1d': latestFinalCryptoDay(T),
  'ready:crypto:1h': latestFinalHour(T),
  'lc:at': T - 3600,
};

test('health: AI failing for more than 36h is a problem; fresh, never-succeeded or not-yet-retried is not', () => {
  assert.ok(HEALTH_KEYS.includes('ai:okAt') && HEALTH_KEYS.includes('ai:at'));
  const ok = healthReport({ ...fresh, 'ai:okAt': T - 5 * HOUR, 'ai:at': T - 5 * HOUR }, [], T);
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.checks.aiOkAgeHours, 5);
  const stale = healthReport({ ...fresh, 'ai:okAt': T - 40 * HOUR, 'ai:at': T - 2 * HOUR }, [], T);
  assert.deepEqual(stale.problems, ['ai:fail:40h']);
  assert.equal(stale.ok, false);
  // 배포 직후(성공 기록 없음)에는 거짓 경보를 내지 않음
  assert.deepEqual(healthReport({ ...fresh, 'ai:at': T - HOUR }, [], T).problems, []);
  // AI를 끈 경우(ai:at가 마지막 성공보다 앞) — 실패가 아니라 안 부른 것
  assert.deepEqual(healthReport({ ...fresh, 'ai:okAt': T - 40 * HOUR, 'ai:at': T - 40 * HOUR }, [], T).problems, []);
});

test('self-check (Telegram, plain words): AI failing 36h+ is told once a day; never-succeeded or AI off is not', async () => {
  const { selfCheckProblems } = await import('../src/jobs/selfcheck.js');
  const t = 1_800_000_000;
  const p = selfCheckProblems({ 'ai:okAt': t - 40 * HOUR, 'ai:at': t - HOUR }, t);
  assert.deepEqual(p.map((x) => x.key), ['ai']);
  assert.match(p[0].text, /40시간째 계속 실패/);
  assert.deepEqual(selfCheckProblems({ 'ai:at': t - HOUR }, t), []);
  assert.deepEqual(selfCheckProblems({ 'ai:okAt': t - 40 * HOUR, 'ai:at': t - 40 * HOUR }, t), []);
  assert.deepEqual(selfCheckProblems({ 'ai:okAt': t - 7 * HOUR, 'ai:at': t - HOUR }, t), []);
});

test('aiTask sets kv ai:okAt in memory too, so a self-check in the same tick after a recovery sees the fresh value', async () => {
  const good = env(async () => ({ response: okJson }));
  const kv = { 'ai:okAt': NOW - 50 * HOUR };
  await aiTask(good, kv, NOW);
  assert.equal(kv['ai:okAt'], NOW);
  const { selfCheckProblems } = await import('../src/jobs/selfcheck.js');
  assert.deepEqual(selfCheckProblems(kv, NOW + 60).filter((p) => p.key === 'ai'), []);
});
