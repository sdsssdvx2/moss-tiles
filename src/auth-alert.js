// 2026-12-06 접속 통제(구역 F `계획-새기기알림.md`): 비밀번호 로그인이 처음 보는 기기에서 성공하거나,
// 틀린 비밀번호가 쌓여 잠금이 새로 걸리면 텔레그램으로 바로 알린다. 사용자 원문(11-30): "내 기기가 아닌 낯선
// 사람이 로그인 한 경우 알 수 있을테니까". 로그인 판정·쿠키·잠금 수치는 auth.js 그대로 — 여기 실패는 로그인에 안 번짐.
// 알림 글에는 기기 짐작(OS·브라우저)과 Cloudflare가 붙여 주는 대략 위치만. IP·비밀번호·쿠키·토큰은 안 넣음.
// 보내기는 10분 크론의 notifyPending이 맡음(eventRoute: security = 알림 설정과 상관없이 send) — 늦어야 10분.

export const DEVICES_KEY = 'auth:devices';
const LOCK_KEY = 'auth:lockAlertAt';
const MAX_DEVICES = 30, LOCK_ALERT_GAP = 30 * 60;

/** 기기 열쇠: user-agent에서 숫자(판 번호)를 뺀 글의 sha256 앞 16자리 — 브라우저가 판만 올라가면 같은 기기. */
export async function uaKey(ua) {
  const norm = String(ua || '').slice(0, 400).replace(/[\d._]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 400);
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(norm)));
  return [...h.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function uaLabel(ua) {
  const s = String(ua || '');
  const os = /Android/.test(s) ? 'Android' : /iPhone|iPad|iPod/.test(s) ? 'iPhone·iPad' : /Windows/.test(s) ? 'Windows' : /Macintosh|Mac OS X/.test(s) ? 'Mac' : /CrOS/.test(s) ? 'ChromeOS' : /Linux/.test(s) ? 'Linux' : '알 수 없는 기기';
  const br = /Edg\//.test(s) ? 'Edge' : /SamsungBrowser/.test(s) ? '삼성 인터넷' : /Firefox\//.test(s) ? 'Firefox' : /OPR\//.test(s) ? 'Opera' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : s ? '다른 프로그램' : '브라우저 정보 없음';
  return `${os} · ${br}`;
}

export function placeOf(request) {
  const c = request.cf || {};
  const parts = [c.country, c.city, c.asOrganization].filter(Boolean).map((x) => String(x).replace(/[\r\n]+/g, ' ').slice(0, 40));
  return parts.length ? parts.join(' · ') : '위치 모름';
}

const kstText = (t) => new Date((t + 9 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ');

async function readDevices(env) {
  const row = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(DEVICES_KEY).first();
  if (!row) return [];
  try { const v = JSON.parse(row.v); return Array.isArray(v) ? v : []; } catch { return []; } // 깨진 값 = 모두 처음 보는 쪽(알림이 줄지 않게)
}

/** 비밀번호 로그인이 성공할 때마다 부름(세션을 만들기 전). user-agent만으로는 같은 종류 기기를 가르지 못해서
 *  (12-06 레드팀: 모든 Windows 크롬이 같은 열쇠) 로그인마다 늘 알리고, '기기 종류+나라+통신사'를 전에 본 적 있는지만 붙인다.
 *  30일 세션이라 로그인은 드물어 시끄럽지 않음. 절대 throw 안 함. */
export async function noteLogin(request, env, now = Math.floor(Date.now() / 1000)) {
  try {
    const ua = String(request.headers.get('user-agent') || '').slice(0, 300);
    const c = request.cf || {};
    const k = await uaKey(`${ua}|${c.country || ''}|${c.asn || c.asOrganization || ''}`);
    const list = await readDevices(env);
    const known = list.find((d) => d.k === k);
    if (known) { known.last = now; known.n = (known.n || 0) + 1; } else list.push({ k, name: uaLabel(ua), first: now, last: now, n: 1 });
    list.sort((a, b) => b.last - a.last);
    try {
      await env.DB.prepare('INSERT INTO kv (k, v, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at')
        .bind(DEVICES_KEY, JSON.stringify(list.slice(0, MAX_DEVICES)), now).run();
    } catch { /* 기억 못 해도 알림은 보냄 */ }
    const tag = known ? `전에 로그인한 적 있는 기기 종류·통신사(${known.n}번째)` : '처음 보는 기기 종류·통신사';
    const text = `🔐 연구실에 로그인했어요 — ${tag}: ${uaLabel(ua)} · ${placeOf(request)} · ${kstText(now)}. 본인이 아니면 관리자 비밀번호를 바꿔야 해요(바꾸면 모든 기기가 바로 끊겨요).`;
    // 2026-12-06 #F-024 5③(메인): 본인 기기에서의 로그인은 알림 안 보냄 — '처음 보는 기기 종류+나라+통신망'일 때만 텔레그램.
    // 아는 쪽은 [기록] 탭에 남기기만(notified=1로 넣어 보내지 않음). 한계: 같은 통신사·같은 종류 기기의 다른 사람은 조용함.
    return await addSecurityEvent(env, now, text, known ? 1 : 0);
  } catch { return null; }
}

/** 잠금이 새로 걸린 실패 직후 부름. 30분에 한 번까지만(IP를 바꿔 가며 두드려도 알림이 쏟아지지 않게). 절대 throw 안 함. */
export async function noteLockout(request, env, now = Math.floor(Date.now() / 1000)) {
  try {
    const row = await env.DB.prepare('SELECT v FROM kv WHERE k = ?').bind(LOCK_KEY).first();
    const last = row ? Number(JSON.parse(row.v)) || 0 : 0;
    if (now - last < LOCK_ALERT_GAP) return null;
    await env.DB.prepare('INSERT INTO kv (k, v, updated_at) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at').bind(LOCK_KEY, JSON.stringify(now), now).run();
    const text = `🔐 연구실 로그인에 틀린 비밀번호가 여러 번 들어와 그 접속을 30분 잠갔어요: ${uaLabel(request.headers.get('user-agent'))} · ${placeOf(request)} · ${kstText(now)}. 본인이 아니면 그냥 두셔도 돼요(비밀번호를 모르면 못 들어와요). 이런 알림은 30분에 한 번까지만 보내요.`;
    return await addSecurityEvent(env, now, text);
  } catch { return null; }
}

async function addSecurityEvent(env, now, text, notified = 0) {
  const row = await env.DB.prepare("INSERT INTO events (t, kind, strategy_id, message, notified) VALUES (?, 'security', NULL, ?, ?) RETURNING id").bind(now, text.slice(0, 500), notified).first();
  return row ? { id: row.id, text } : null;
}
