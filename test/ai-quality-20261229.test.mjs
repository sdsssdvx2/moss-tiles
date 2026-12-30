// 2026-12-29 #F-050: 낮은 모델이 점수를 대신 확정하지 않게 · 못 받으면 쉬고 한 시간마다 다시 · 깨진 답 한 번 더 · 모델 이름 표시
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.mjs';
import { aiTask, aiDiscTask, aiNlTask, parseAiResponse, AI_SYMBOLS, AI_INTERVAL, AI_RETRY, effortOf, withTimeout } from '../src/jobs/ai.js';
import { scorecardTask } from '../src/jobs/ai-scorecard.js';
import { withAiScale } from '../src/strategies/research-set.js';
import * as lab from '../src/strategies/lab-20261118.js';

const NOW = 1_800_000_000;
const good = (v = 0.2) => JSON.stringify({ scores: AI_SYMBOLS.map((sym) => ({ sym, score: v, basis: ['trend'], reason: 'r' })), veto: { krx: 'NO_VETO', crypto: 'NO_VETO' } });
const env0 = (run) => { const DB = makeD1(); return { DB, AI: { run }, AI_PROVIDER: 'workers-ai', AI_MODEL: 'x/big', AI_CROSS_MODEL: 'off', AI_SAMPLES: '1' }; };
const latest = (DB, kind) => DB.raw.prepare('SELECT value FROM signals WHERE kind = ? ORDER BY t DESC, sym LIMIT 4').all(kind).map((r) => r.value);

test('실제로 온 깨진 답(칸 앞 따옴표 하나 더)은 읽고, 다른 깨짐은 실패로 둔다', () => {
  const bad = '{"scores":[{"sym":"278530","score":0.5,"basis":["trend"],"reason":"상승"},"{"sym":"379800","score":-0.2,"basis":["news"],"reason":"r"},"{"sym":"KRW-BTC","score":-1,"reason":"r"}],"veto":{"krx":"NO_VETO","crypto":"REDUCE_HALF"}}';
  const p = parseAiResponse(bad);
  assert.deepEqual(Object.entries(p.scores).map(([s, x]) => [s, x.score]), [['278530', 0.5], ['379800', -0.2], ['KRW-BTC', -1]]);
  assert.equal(p.veto.crypto, 0.5);
  assert.equal(parseAiResponse('{"scores":[{"sym":"278530","score":0.5'), null);
  const q = parseAiResponse('{"scores":[{"sym":"278530","score":0,"reason":"말 \\"{\\" 그대로"}],"veto":{}}');
  assert.match(q.scores['278530'].reason, /말 "\{" 그대로/); // 멀쩡한 답은 손대지 않음
});

test('못 받으면 안전 점수로 쉬고, 다음 차례가 아니라 한 시간 뒤 다시 · 차례 시각은 안 밀림', async () => {
  let up = false, calls = 0;
  const env = env0(async () => { calls++; if (!up) throw new Error('4006: daily free allocation'); return { response: good() }; });
  const kv = {};
  assert.equal(await aiTask(env, kv, NOW), true);
  assert.deepEqual(latest(env.DB, 'ai_score'), [-1, -1, -1, -1]);
  assert.equal(kv['ai:last'].ok, false); assert.equal(kv['ai:last'].model, null);
  assert.equal(calls, 1, '한도 오류는 같은 모델에 되풀이하지 않음');
  assert.equal(await aiTask(env, kv, NOW + AI_RETRY - 600), false);
  up = true;
  assert.equal(await aiTask(env, kv, NOW + AI_RETRY), true);
  assert.deepEqual(latest(env.DB, 'ai_score'), [0.2, 0.2, 0.2, 0.2]);
  assert.deepEqual([kv['ai:last'].ok, kv['ai:last'].model], [true, 'big']);
  assert.equal(await aiTask(env, kv, NOW + 2 * AI_RETRY), false, '되살아나면 더 부르지 않음');
  assert.equal(await aiTask(env, kv, NOW + AI_INTERVAL), true, '다음 차례는 원래 시각');
  assert.equal(kv['ai:slot'], NOW + AI_INTERVAL);
  // DB에 저장된 값만으로도 같은 판단(다음 회차는 kv를 새로 읽음)
  const kv2 = Object.fromEntries(env.DB.raw.prepare('SELECT k, v FROM kv').all().map((r) => [r.k, JSON.parse(r.v)]));
  assert.equal(await aiTask(env, kv2, NOW + AI_INTERVAL + AI_RETRY), false);
  assert.deepEqual(kv2['ai:models'].slice(1), [{ t: NOW + AI_RETRY, model: 'big' }]); assert.equal(kv2['ai:models'][0].model, 'gpt-oss-120b');
});

test('깨진 답은 같은 모델에 한 번 더 묻고, 끝내 안 되면 원문을 남긴다', async () => {
  const temps = [];
  const env = env0(async (_m, b) => { temps.push(b.temperature); return { response: temps.length === 1 ? '{"scores":[{"sym"' : good() }; });
  const kv = {};
  await aiTask(env, kv, NOW);
  assert.deepEqual(temps, [0, 0.3]); assert.equal(kv['ai:last'].ok, true);
  const env2 = env0(async () => ({ response: '깨진 답' }));
  await aiTask(env2, {}, NOW);
  const a = env2.DB.raw.prepare('SELECT ok, response, note FROM ai_audit').all();
  assert.deepEqual([a[0].ok, a[0].response], [0, '깨진 답']); assert.match(a[0].note, /PARSE/);
});

test('본 AI가 쉬는 동안 쌍둥이도 같은 안전 점수(AI 안 부름), 되살아나면 12시간을 안 기다리고 다시', async () => {
  let up = true, calls = 0;
  const env = env0(async () => { calls++; if (!up) throw new Error('4006'); return { response: good() }; });
  env.DB.raw.prepare('INSERT INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES (?,?,?,?,?,?)').run('dart', NOW - 60, '005930', 'disclosure', JSON.stringify({ corp: 'c', title: 't' }), NOW);
  const kv = {};
  await aiTask(env, kv, NOW); await aiDiscTask(env, kv, NOW + 600); await aiNlTask(env, kv, NOW + 1200);
  up = false;
  await aiTask(env, kv, NOW + AI_INTERVAL);
  const n = calls;
  assert.equal(await aiDiscTask(env, kv, NOW + AI_INTERVAL + 600), true);
  assert.equal(await aiNlTask(env, kv, NOW + AI_INTERVAL + 1200), true);
  assert.equal(calls, n);
  assert.deepEqual(latest(env.DB, 'ai_score_disc'), [-1, -1, -1, -1]); assert.deepEqual(latest(env.DB, 'ai_score_nl'), [-1, -1, -1, -1]);
  assert.equal(await aiDiscTask(env, kv, NOW + AI_INTERVAL + 1800), false, '같은 실패로 두 번 쓰지 않음');
  up = true;
  await aiTask(env, kv, NOW + AI_INTERVAL + AI_RETRY);
  assert.equal(await aiDiscTask(env, kv, NOW + AI_INTERVAL + AI_RETRY + 600), true);
  assert.equal(latest(env.DB, 'ai_score_disc')[0], 0.2);
});

test('반쪽 이모지가 섞여도 보내는 글은 온전한 글자', async () => {
  let sent = '';
  const env = env0(async (_m, b) => { sent = b.messages[1].content; return { response: good() }; });
  env.DB.raw.prepare('INSERT INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES (?,?,?,?,?,?)').run('n', NOW - 60, '*krx', 'headline', '{"title":"좋은 소식 \\ud83d"}', NOW);
  await aiTask(env, {}, NOW);
  assert.match(sent, /좋은 소식/); assert.ok(sent.isWellFormed());
});

test('기록만 하는 견줌: 본 점수는 그대로, 바꾸기 전 모델 점수는 따로 남고 쌍둥이 장부가 읽는다', async () => {
  const DB = makeD1(), calls = [];
  const env = { DB, AI_PROVIDER: 'workers-ai', AI_MODEL: 'x/new', AI_CROSS_MODEL: 'x/old', AI_CROSS_MODE: 'record', AI_SAMPLES: '1',
    AI: { run: async (m) => { calls.push(m); return { response: good(m === 'x/old' ? -0.8 : 0.4) }; } } };
  DB.raw.prepare('INSERT INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES (?,?,?,?,?,?)').run('dart', NOW - 60, '005930', 'disclosure', JSON.stringify({ corp: 'c', title: 't' }), NOW);
  const kv = {};
  await aiTask(env, kv, NOW);
  assert.deepEqual(latest(DB, 'ai_score'), [0.4, 0.4, 0.4, 0.4]); // 엇갈려도 절반으로 안 줄임
  assert.deepEqual(latest(DB, 'ai_score_prev'), [-0.8, -0.8, -0.8, -0.8]);
  assert.deepEqual([kv['ai:last'].model, kv['ai:last'].cross], ['new', 'old']);
  await aiDiscTask(env, kv, NOW + 600);
  assert.deepEqual(calls, ['x/new', 'x/old', 'x/new'], '쌍둥이에서는 견줌 모델을 부르지 않음');
  const base = { family: 'x', version: 1, name: 'n', description: 'd', decide: () => ({ targets: { A: 1 } }) };
  const ctx = { weights: {}, t: NOW, signals: { aiRequired: true, ai: { A: { score: 1 } }, aiPrev: { A: { score: -1 } } } };
  assert.equal(withAiScale(base).decide(ctx).targets.A, 1);
  assert.equal(withAiScale(base, { prev: true }).decide(ctx).targets.A, 0.5);
  assert.equal(withAiScale(base, { prev: true }).id, 'x_aiprev_v1');
});

test('성적표: 모델을 바꾼 날부터만 "네 성적"으로 세고, 바꾸기 전 모델은 따로', async () => {
  const DB = makeD1(), DAY = 86400, T = Math.floor(NOW / DAY) * DAY;
  const sig = DB.raw.prepare('INSERT INTO signals (sym, t, kind, value, note) VALUES (?,?,?,?,?)');
  const bar = DB.raw.prepare("INSERT INTO candles (market, tf, sym, t, o, h, l, c, v, src) VALUES ('crypto','1d','KRW-BTC',?,1,1,1,?,1,'t')");
  for (let d = 45; d >= 1; d--) bar.run(T - d * DAY, 100 + (45 - d)); // 계속 오름
  const sw = T - 20 * DAY;
  for (let d = 40; d >= 10; d--) { const t = T - d * DAY + 100; sig.run('KRW-BTC', t, 'ai_score', t < sw ? -0.9 : 0.5, ''); if (t >= sw) sig.run('KRW-BTC', t, 'ai_score_prev', -0.9, ''); }
  const kv = { 'ai:models': [{ t: 1, model: 'old' }, { t: sw, model: 'new' }] };
  const sc = await scorecardTask({ DB }, kv, T, ['KRW-BTC']);
  assert.equal(sc.model, 'new'); assert.equal(sc.hit, 1); assert.ok(sc.n >= 8 && sc.n <= 12);
  assert.equal(sc.prev.model, 'old'); assert.equal(sc.prev.hit, 0); assert.ok(sc.prev.n > sc.n); assert.equal(sc.prev.same.n, sc.n);
  const one = await scorecardTask({ DB }, {}, T, ['KRW-BTC']); // 바꾼 적이 없으면 예전처럼 모두 셈
  assert.equal(one.prev, undefined); assert.ok(one.n > 25);
});

test('깨진 답이 종일 이어져도 부르는 횟수가 묶인다(1→2→4→6시간, 다시 물을 때는 한 번만)', async () => {
  let calls = 0; const kv = {};
  const env = env0(async () => { calls++; return { response: '깨진 답' }; });
  for (let t = NOW; t < NOW + 86400; t += 600) await aiTask(env, kv, t);
  assert.ok(calls <= 9, `하루 ${calls}번`); assert.ok(calls >= 5);
});

test('저장이 실패하거나 회차가 끊겨도 10분마다 다시 부르지 않는다(시각을 먼저 저장)', async () => {
  let calls = 0;
  const env = env0(async () => { calls++; throw new Error('x'); });
  const real = env.DB.batch.bind(env.DB); let n = 0;
  env.DB.batch = async (s) => { if (++n >= 2) throw new Error('D1 down'); return real(s); }; // 결과 저장만 실패
  await assert.rejects(aiTask(env, {}, NOW));
  const kv = Object.fromEntries(env.DB.raw.prepare('SELECT k, v FROM kv').all().map((r) => [r.k, JSON.parse(r.v)]));
  assert.equal(kv['ai:at'], NOW);
  assert.equal(await aiTask(env, kv, NOW + 600), false); assert.equal(calls, 1);
  assert.equal(await aiDiscTask(env, kv, NOW + 600), false, '본 점수를 못 남긴 차례면 쌍둥이 점수도 안 건드림');
  assert.equal(latest(env.DB, 'ai_score_disc').length, 0);
});

test('쌍둥이만 실패하면 한 시간 뒤 한 번 더, 또 안 되면 12시간 차례로', async () => {
  let bad = false, calls = 0;
  const env = env0(async () => { calls++; if (bad) throw new Error('3040'); return { response: good() }; });
  env.DB.raw.prepare('INSERT INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES (?,?,?,?,?,?)').run('dart', NOW - 60, '005930', 'disclosure', JSON.stringify({ corp: 'c', title: 't' }), NOW);
  const kv = {};
  await aiTask(env, kv, NOW); bad = true;
  assert.equal(await aiDiscTask(env, kv, NOW + 600), true); assert.equal(latest(env.DB, 'ai_score_disc')[0], -1);
  assert.equal(await aiDiscTask(env, kv, NOW + 1200), false);
  const c = calls; assert.equal(await aiDiscTask(env, kv, NOW + 600 + AI_RETRY), true); assert.equal(calls, c + 1);
  assert.equal(await aiDiscTask(env, kv, NOW + 600 + 2 * AI_RETRY), false, '두 번째 실패 뒤에는 12시간 차례');
  const kv2 = {}; bad = false; const env2 = { ...env, DB: makeD1() };
  env2.DB.raw.prepare('INSERT INTO feed_items (source, t, sym, type, payload, fetched_at) VALUES (?,?,?,?,?,?)').run('dart', NOW - 60, '005930', 'disclosure', JSON.stringify({ corp: 'c', title: 't' }), NOW);
  await aiTask(env2, kv2, NOW); bad = true; await aiDiscTask(env2, kv2, NOW + 600); bad = false;
  await aiDiscTask(env2, kv2, NOW + 600 + AI_RETRY);
  assert.equal(latest(env2.DB, 'ai_score_disc')[0], 0.2); assert.equal(kv2['ai:disc:fails'], 0);
});

test('AI 단독 장부: 실패(-1 안전 점수)는 파는 신호가 아니라 지금 비중 유지, 진짜 -1은 0%', () => {
  const S = Object.values(lab).find((s) => s?.aiSolo && s.market === 'crypto'), sym = S.universe[0];
  const run = (a) => S.decide({ t: NOW, barIndex: 5, weights: { [sym]: 0.3 }, signals: { aiRequired: true, ai: { [sym]: a } } }).targets[sym];
  assert.equal(run({ score: -1, reason: 'AI 결과 없음: 신규 매수 0.5배' }), 0.3);
  assert.equal(run({ score: -1, reason: '하락 추세' }), 0);
});

test('생각하는 모델은 짧게 생각하기로 부르고, 답이 안 오면 시간 제한에 걸린다', async () => {
  assert.deepEqual(effortOf('@cf/qwen/qwen3.8-27b'), { reasoning_effort: 'low' });
  assert.deepEqual(effortOf('@cf/openai/gpt-oss-120b'), { reasoning_effort: 'low' });
  assert.deepEqual(effortOf('@cf/meta/llama-4-scout-17b-16e-instruct'), {});
  await assert.rejects(withTimeout(new Promise(() => {}), 20), /TIMEOUT/);
  assert.equal(await withTimeout(Promise.resolve(3), 20), 3);
});

test('견줌 모델은 자기 성적만 읽는다(첫 차례에 남의 성적이 안 섞임)', async () => {
  const DB = makeD1(), seen = {};
  const env = { DB, AI_PROVIDER: 'workers-ai', AI_MODEL: 'x/new', AI_CROSS_MODEL: '@cf/openai/gpt-oss-120b', AI_CROSS_MODE: 'record', AI_SAMPLES: '1',
    AI: { run: async (m, b) => { seen[m] = b.messages[1].content; return { response: good() }; } } };
  const rec = { at: NOW, model: 'gpt-oss-120b', n: 50, nDir: 50, hit: 0.4, meanScore: -0.6, meanRet: 0.01, ic: 0, bySym: {} };
  await aiTask(env, { 'ai:scorecard': rec }, NOW);
  assert.doesNotMatch(seen['x/new'], /track record/i);
  assert.match(seen['@cf/openai/gpt-oss-120b'], /track record/i);
});

// 2026-12-31 (#F-050 2단계): qwen3.8은 생각을 끄고 부른다(짧게로도 토큰이 5~8배) — 본 판단과 질문 답 모두, 견줌 모델은 전과 같음
test('qwen3.8은 생각을 끄고, gpt-oss는 짧게 생각하기로 실제 호출된다', async () => {
  const { thinkOpts } = await import('../src/jobs/ai.js');
  assert.deepEqual(thinkOpts('@cf/qwen/qwen3.8-27b'), { chat_template_kwargs: { enable_thinking: false } });
  assert.deepEqual(thinkOpts('@cf/openai/gpt-oss-120b'), { reasoning_effort: 'low' });
  const DB = makeD1(), sent = {};
  const env = { DB, AI_PROVIDER: 'workers-ai', AI_MODEL: '@cf/qwen/qwen3.8-27b', AI_CROSS_MODEL: '@cf/openai/gpt-oss-120b', AI_CROSS_MODE: 'record', AI_SAMPLES: '1',
    AI: { run: async (m, b) => { sent[m] = b; return { response: good(), usage: { prompt_tokens: 3000, completion_tokens: 340 } }; } } };
  await aiTask(env, {}, NOW);
  assert.equal(sent['@cf/qwen/qwen3.8-27b'].max_tokens, 1200); assert.equal(sent['@cf/openai/gpt-oss-120b'].max_tokens, 3000);
  assert.match(DB.raw.prepare('SELECT note FROM ai_audit ORDER BY rowid LIMIT 1').get().note, /토큰 3000\+340/);
  assert.deepEqual(sent['@cf/qwen/qwen3.8-27b'].chat_template_kwargs, { enable_thinking: false });
  assert.equal('reasoning_effort' in sent['@cf/qwen/qwen3.8-27b'], false);
  assert.equal(sent['@cf/openai/gpt-oss-120b'].reasoning_effort, 'low');
  assert.equal('chat_template_kwargs' in sent['@cf/openai/gpt-oss-120b'], false);
});

test('질문 답은 AI_ASK_MODEL로만 묻는다(판단 모델을 바꿔도 안 견준 질문 답은 그대로), 없으면 판단 모델', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/jobs/ask.js', import.meta.url), 'utf8');
  assert.match(src, /env\.AI_ASK_MODEL \? \[String\(env\.AI_ASK_MODEL\)\] : aiModels\(env\)/);
  const cfg = (await import('node:fs')).readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(cfg, /"AI_ASK_MODEL": "@cf\/openai\/gpt-oss-120b"/);
});
