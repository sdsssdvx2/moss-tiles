// 2026-12-06 #F-024: 봇에 한마디로 알림 방식 바꾸기 — '조용히'(하루 한 통) · '자세히'(예전처럼 전부) · '오늘' · '도움말'.
// 사용자 원문(12-06): "모의투자 연구실 봇이 보내는 알림은 너무 많고 사실 못알아먹겠어 난 잘. 더 간단하고 중요한 정보만(가상 수익률 등) 보내는게 어떨까?"
// 받는 길: 텔레그램 웹훅 POST /tg/hook (로그인 검사보다 앞 — 텔레그램은 쿠키가 없음).
//  - 헤더 X-Telegram-Bot-Api-Secret-Token이 kv에 둔 무작위 비밀과 같고(상수 시간 비교),
//  - 글이 주인 채팅(TELEGRAM_CHAT_ID, 1:1 채팅)에서 왔을 때만 무언가 함. 바꿀 수 있는 것은 알림 방식(style) 하나뿐.
//  - 늘 200으로 답함(텔레그램이 같은 글을 되풀이해 보내지 않게). 같은 update_id는 한 번만.
// 등록·해제는 주인 화면 세션으로만(/api/notify/hook). 토큰·비밀은 응답·글에 안 넣음.
import { sendTelegram, telegramReady, setNotifyStyle, dailyBriefText } from './notify.js';
import { kvSetStmt } from '../db/store.js';

export const HOOK_KEY = 'tg:hook';
export const REPLY_KEY = 'tg:reply';
const OK = () => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export const HELP_TEXT = [
  '🤖 모의투자봇 도움말 (가짜 돈으로 시험하는 연구실이에요)',
  '· 예전 주식봇 사이트: 이 연구실로 합쳐졌어요. PC 프로그램은 꺼 둔 채 보관 중이고, 옛 클라우드 화면은 11월 23일부터 멈춰 있어요(새 자료 없음).',
  '· 지금 모으는 것: 코인 시세 1시간마다 · 국내 ETF 시세 하루 한 번(장 마감 뒤) · 뉴스 제목 1시간마다(장 서는 날 8~16시, 그 밖 3시간마다) · 공시·뉴스레터·세계 지표 12시간마다 · 코인 거래소 경보·공지 1시간마다. AI가 6시간마다 읽고 판단해요.',
  '· 없는 것: 국내 장중 실시간 시세(무료 공식 자료가 없고, 지금 전략은 하루 한 번 값으로 정해요)와 실제 주문(가짜 돈 시험 단계라 일부러 안 만들었어요).',
  '명령: 오늘 · 조용히(하루 한 통만) · 자세히(예전처럼 전부) · 도움말',
].join('\n');

/** 받은 글 → 명령 이름(모르는 글은 null = 대답 안 함). */
export function commandOf(text) {
  const t = String(text || '').trim().replace(/^\//, '').replace(/@\w+$/, '').toLowerCase();
  if (['조용히', '간단히', 'quiet', 'simple'].includes(t)) return 'simple';
  if (['자세히', 'detail'].includes(t)) return 'detail';
  if (['오늘', 'today'].includes(t)) return 'today';
  if (['도움말', 'help', 'start'].includes(t)) return 'help';
  return null;
}

function sameText(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function readHook(env) {
  const row = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(HOOK_KEY).first();
  try { const v = row ? JSON.parse(row.v) : null; return v && typeof v === 'object' ? v : null; } catch { return null; }
}

/** POST /tg/hook. 절대 throw 안 함, 늘 200. 보낼 답은 ctx.waitUntil로(텔레그램 시간 초과·재전송 방지). */
export async function handleTgHook(request, env, ctx, now = Math.floor(Date.now() / 1000), fetcher = fetch) {
  try {
    if (!telegramReady(env)) return OK();
    const hook = await readHook(env);
    if (!hook?.secret || !sameText(request.headers.get('x-telegram-bot-api-secret-token'), hook.secret)) return OK();
    const body = await request.json().catch(() => null);
    const msg = body?.message;
    if (!msg || String(msg.chat?.id) !== String(env.TELEGRAM_CHAT_ID) || msg.chat?.type !== 'private') return OK();
    // 같은 update_id만 거름(최근 20개). '작다'로 거르면 안 됨 — 텔레그램은 일주일 넘게 조용하면 다음 번호를 무작위로 고름(Bot API Update 설명).
    const uid = Number(body.update_id);
    const seen = Array.isArray(hook.seen) ? hook.seen : [];
    if (!Number.isFinite(uid) || seen.includes(uid)) return OK();
    await env.DB.batch([kvSetStmt(env.DB, HOOK_KEY, { ...hook, lastUpdate: uid, seen: [...seen, uid].slice(-20) })]);
    const cmd = commandOf(msg.text);
    if (!cmd) return OK();
    const job = (async () => {
      let text;
      if (cmd === 'simple') { await setNotifyStyle(env, 'simple'); text = "알겠어요. 이제 하루 한 통('오늘 한 줄', 아침 8:40)과 월요일 주간 결론, 고장·보안 알림만 보낼게요. 예전처럼 전부 받으려면 '자세히'."; }
      else if (cmd === 'detail') { await setNotifyStyle(env, 'detail'); text = "알겠어요. 예전처럼 장부별 숫자와 모든 알림을 보낼게요. 줄이려면 '조용히'."; }
      else if (cmd === 'today') text = await dailyBriefText(env, now);
      else text = HELP_TEXT;
      let ok = false;
      try { ok = !!(await sendTelegram(env, text, fetcher)); } catch { /* 다음에 다시 물으면 됨 */ }
      // 2026-12-13 (#F-026): 답이 실제로 갔는지 남김(전엔 오류를 삼켜 '받았는데 답이 갔나'를 알 수 없었음). 토큰·글 내용은 안 남김.
      try { await env.DB.batch([kvSetStmt(env.DB, REPLY_KEY, { t: now, cmd, ok })]); } catch { /* 기록 실패는 무시 */ }
    })().catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(job); else await job;
    return OK();
  } catch { return OK(); }
}

const randomSecret = () => {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); // A-Za-z0-9_- 만
};

/** 주인 화면에서: 웹훅 걸기(on) / 풀기(off). 결과는 ok·설명만(토큰·비밀·주소 안 돌려줌). */
export async function setHook(env, on, origin, fetcher = fetch) {
  if (!env.TELEGRAM_BOT_TOKEN) return { ok: false, error: '텔레그램이 연결되지 않았어요' };
  const call = async (m, payload) => {
    const res = await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const j = await res.json().catch(() => null);
    return { ok: !!(res.ok && j?.ok), description: String(j?.description || res.status).replace(/bot[0-9]+:[A-Za-z0-9_-]+/g, 'bot***').slice(0, 120) };
  };
  if (!on) {
    const r = await call('deleteWebhook', { drop_pending_updates: false });
    if (r.ok) await env.DB.prepare('DELETE FROM kv WHERE k = ?').bind(HOOK_KEY).run();
    return r;
  }
  const prev = await readHook(env);
  const secret = randomSecret();
  await env.DB.batch([kvSetStmt(env.DB, HOOK_KEY, { secret, lastUpdate: Number(prev?.lastUpdate || 0), seen: Array.isArray(prev?.seen) ? prev.seen : [] })]);
  return call('setWebhook', { url: `${origin}/tg/hook`, secret_token: secret, allowed_updates: ['message'], drop_pending_updates: true });
}
