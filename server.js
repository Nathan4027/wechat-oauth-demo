// WeChat website login (OAuth2, scope=snsapi_login) demo. Zero deps, Node >=18.
// Real mode: set WECHAT_APPID + WECHAT_SECRET (網站應用 from open.weixin.qq.com).
// Mock mode (no creds): simulates the scan->callback so the whole flow runs locally.
'use strict';
const http = require('http');
const crypto = require('crypto');
const { URL, URLSearchParams } = require('url');
const fs = require('fs');
const path = require('path');

// Minimal .env loader (zero-dep). Does not override vars already in the environment.
(function loadEnv() {
  try {
    const txt = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    for (let line of txt.split(/\r?\n/)) {
      line = line.trim();
      if (!line || line.startsWith('#')) continue;
      const i = line.indexOf('='); if (i < 0) continue;
      const k = line.slice(0, i).trim();
      let v = line.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      if (!(k in process.env)) process.env[k] = v;
    }
  } catch (e) { /* no .env: stay in MOCK unless env vars set */ }
})();

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || 'localhost';
const BASE = process.env.BASE_URL || `http://${HOST}:${PORT}`;
const APPID = process.env.WECHAT_APPID || '';
const SECRET = process.env.WECHAT_SECRET || '';
const REAL = Boolean(APPID && SECRET);
const REDIRECT = `${BASE}/callback`;

// state -> created ts. One-time, 10 min TTL. Guards against CSRF on the callback.
const states = new Map();
const STATE_TTL = 10 * 60 * 1000;
const newState = () => { const s = crypto.randomBytes(16).toString('hex'); states.set(s, Date.now()); return s; };
const useState = (s) => {
  const t = states.get(s); if (t === undefined) return false;
  states.delete(s); return Date.now() - t <= STATE_TTL;
};
setInterval(() => { const now = Date.now(); for (const [s, t] of states) if (now - t > STATE_TTL) states.delete(s); }, 60 * 1000).unref();

// --- server-side sessions: sid -> { user, created } ---
const SESS_COOKIE = 'sid';
const SESS_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days
const sessions = new Map();
const newSession = (user) => { const sid = crypto.randomBytes(24).toString('hex'); sessions.set(sid, { user, created: Date.now() }); return sid; };
const getSession = (req) => {
  const sid = parseCookies(req)[SESS_COOKIE];
  if (!sid) return null;
  const s = sessions.get(sid);
  if (!s) return null;
  if (Date.now() - s.created > SESS_TTL) { sessions.delete(sid); return null; }
  return { sid, ...s };
};
setInterval(() => { const now = Date.now(); for (const [k, v] of sessions) if (now - v.created > SESS_TTL) sessions.delete(k); }, 60 * 60 * 1000).unref();

function parseCookies(req) {
  const out = {}; const h = req.headers.cookie; if (!h) return out;
  for (const part of h.split(';')) { const i = part.indexOf('='); if (i < 0) continue; out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}
const SECURE = BASE.startsWith('https://');
const setCookie = (res, name, val, maxAgeMs) => {
  const bits = [`${name}=${encodeURIComponent(val)}`, 'HttpOnly', 'Path=/', 'SameSite=Lax', `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (SECURE) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
};
const clearCookie = (res, name) => res.setHeader('Set-Cookie', `${name}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${SECURE ? '; Secure' : ''}`);

const send = (res, code, type, body) => { res.writeHead(code, { 'Content-Type': type }); res.end(body); };
const sendFile = (res, rel, type) => {
  fs.readFile(path.join(__dirname, 'public', rel), (e, buf) => e ? send(res, 404, 'text/plain', 'not found') : send(res, 200, type, buf));
};

// --- WeChat API calls (real mode) ---
async function getToken(code) {
  const u = 'https://api.weixin.qq.com/sns/oauth2/access_token?' + new URLSearchParams({
    appid: APPID, secret: SECRET, code, grant_type: 'authorization_code' });
  const r = await fetch(u); const j = await r.json();
  if (j.errcode) throw new Error(`token errcode ${j.errcode}: ${j.errmsg}`);
  return j; // { access_token, openid, refresh_token, scope, unionid? }
}
async function getUser(access_token, openid) {
  const u = 'https://api.weixin.qq.com/sns/userinfo?' + new URLSearchParams({
    access_token, openid, lang: 'zh_TW' });
  const r = await fetch(u); const j = await r.json();
  if (j.errcode) throw new Error(`userinfo errcode ${j.errcode}: ${j.errmsg}`);
  return j; // { openid, nickname, headimgurl, ... }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  const p = url.pathname;

  if (p === '/') return sendFile(res, 'index.html', 'text/html; charset=utf-8');

  if (p === '/config') return send(res, 200, 'application/json', JSON.stringify({ real: REAL, appid: APPID ? APPID.slice(0, 4) + '***' : null }));

  // Who am I? Reads the session cookie.
  if (p === '/me') {
    const s = getSession(req);
    return send(res, 200, 'application/json', JSON.stringify({ user: s ? s.user : null }));
  }

  // Logout: destroy session + clear cookie.
  if (p === '/logout') {
    const s = getSession(req);
    if (s) sessions.delete(s.sid);
    clearCookie(res, SESS_COOKIE);
    if ((req.headers.accept || '').includes('application/json')) return send(res, 200, 'application/json', '{"ok":true}');
    res.writeHead(302, { Location: '/' }); return res.end();
  }

  // Step 1: start login -> redirect to WeChat QR page (real) or mock scan page.
  if (p === '/login') {
    const state = newState();
    if (REAL) {
      const q = new URLSearchParams({ appid: APPID, redirect_uri: REDIRECT, response_type: 'code', scope: 'snsapi_login', state });
      const to = `https://open.weixin.qq.com/connect/qrconnect?${q}#wechat_redirect`;
      res.writeHead(302, { Location: to }); return res.end();
    }
    // mock: a fake QR page that, when "scanned", hits /callback with a fake code.
    res.writeHead(302, { Location: `/mock-scan?state=${state}` }); return res.end();
  }

  // Mock scan screen (mock mode only).
  if (p === '/mock-scan') {
    const state = url.searchParams.get('state') || '';
    const html = `<!doctype html><meta charset=utf-8><title>模擬掃碼</title>
<body style="font-family:system-ui;max-width:480px;margin:60px auto;text-align:center">
<h2>🟢 模擬微信掃碼</h2>
<p>真實環境這裡是微信 QR 碼。本機 mock：直接按下方按鈕當作掃碼確認。</p>
<p><a href="/callback?code=MOCK_CODE_${Date.now()}&state=${encodeURIComponent(state)}"
 style="display:inline-block;padding:12px 24px;background:#07c160;color:#fff;border-radius:8px;text-decoration:none">✅ 確認登入</a></p>
</body>`;
    return send(res, 200, 'text/html; charset=utf-8', html);
  }

  // Step 2: WeChat redirects back with ?code=&state=
  if (p === '/callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state') || '';
    if (!code) return send(res, 400, 'text/plain; charset=utf-8', '缺少 code（使用者可能取消授權）');
    if (!useState(state)) return send(res, 400, 'text/plain; charset=utf-8', 'state 無效或過期，請重新登入');

    let user;
    try {
      if (REAL) {
        const tok = await getToken(code);
        user = await getUser(tok.access_token, tok.openid);
      } else {
        user = { openid: 'mock_' + crypto.randomBytes(6).toString('hex'), nickname: '測試用戶', headimgurl: '', sex: 0, _mock: true };
      }
    } catch (e) {
      return send(res, 502, 'text/plain; charset=utf-8', '登入失敗：' + e.message);
    }
    const sid = newSession(user);
    setCookie(res, SESS_COOKIE, sid, SESS_TTL);
    res.writeHead(302, { Location: '/' }); return res.end();
  }

  send(res, 404, 'text/plain', 'not found');
});

server.listen(PORT, HOST, () => {
  console.log(`[wechat-demo] ${BASE}  mode=${REAL ? 'REAL' : 'MOCK'}`);
  if (!REAL) console.log('[wechat-demo] MOCK mode: set WECHAT_APPID + WECHAT_SECRET for real WeChat login.');
});
