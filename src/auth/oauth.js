// เข้าสู่ระบบด้วย Google / Facebook (OAuth 2.0 authorization code) — ไม่ติดตั้งแพ็กเกจเพิ่ม ใช้ fetch + crypto
// /api/auth/oauth/:provider/start?next=/path → ไปหน้าผู้ให้บริการ → /callback?code&state → ตรวจ state → แลก code → อ่านโปรไฟล์
// state + PKCE verifier + next เก็บใน cookie koinz_oauth (HttpOnly, ลงลายเซ็น HMAC, อายุ 10 นาที, SameSite=Lax ให้กลับมาจากผู้ให้บริการได้)
// ผิดพลาดทุกกรณี → กลับไป login.html?oauth_error=<รหัส> (หน้าเว็บแปลงเป็นข้อความภาษาไทย) ไม่ส่งรายละเอียดภายในให้ลูกค้า
const crypto = require('crypto');
const config = require('../config');
const adapters = require('../adapters');
const session = require('./session');
const members = require('./members');

const COOKIE = 'koinz_oauth';
const TTL_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10000;

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (s) => crypto.createHmac('sha256', config.sessionSecret).update(s).digest('base64url');

// ปลายทางของผู้ให้บริการ (ตั้ง *_OAUTH_BASE_URL = ชี้ไปเซิร์ฟเวอร์จำลองตอนเทส)
const PROVIDERS = {
  google: {
    enabled: () => config.socialLogin.includes('google'),
    clientId: () => config.googleClientId,
    secret: () => config.googleClientSecret,
    authUrl: () => (config.googleOauthBaseUrl ? `${config.googleOauthBaseUrl}/o/oauth2/v2/auth` : 'https://accounts.google.com/o/oauth2/v2/auth'),
    tokenUrl: () => (config.googleOauthBaseUrl ? `${config.googleOauthBaseUrl}/token` : 'https://oauth2.googleapis.com/token'),
    profileUrl: () => (config.googleOauthBaseUrl ? `${config.googleOauthBaseUrl}/v1/userinfo` : 'https://openidconnect.googleapis.com/v1/userinfo'),
    authParams: { scope: 'openid email', prompt: 'select_account' },
    pkce: true,
  },
  facebook: {
    enabled: () => config.socialLogin.includes('facebook'),
    clientId: () => config.facebookAppId,
    secret: () => config.facebookAppSecret,
    authUrl: () => `${config.facebookOauthBaseUrl || 'https://www.facebook.com/v19.0'}/dialog/oauth`,
    tokenUrl: () => `${config.facebookOauthBaseUrl || 'https://graph.facebook.com/v19.0'}/oauth/access_token`,
    profileUrl: () => `${config.facebookOauthBaseUrl || 'https://graph.facebook.com/v19.0'}/me`,
    authParams: { scope: 'email' },
    pkce: false,
  },
};

const redirectUri = (name) => `${config.publicUrl}/api/auth/oauth/${name}/callback`;

// ?next= ได้เฉพาะ path ภายในเว็บ (กัน open redirect)
function safeNext(raw) {
  const v = String(raw || '');
  if (!/^\/(?![/\\])/.test(v) || /[\u0000-\u001f\\]/.test(v) || v.length > 300) return '/';
  return v;
}

function cookieHeader(value, maxAgeSec) {
  return [
    `${COOKIE}=${value}`,
    'Path=/api/auth/oauth',
    'HttpOnly',
    'SameSite=Lax',
    config.isProduction ? 'Secure' : '',
    `Max-Age=${maxAgeSec}`,
  ].filter(Boolean).join('; ');
}

function readCookie(req) {
  const raw = String(req.headers.cookie || '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) return null;
  const [body, sig] = raw.slice(COOKIE.length + 1).split('.');
  if (!body || !sig) return null;
  const expect = hmac(body);
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return Date.now() - data.t <= TTL_MS ? data : null;
  } catch {
    return null;
  }
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(`${new URL(url).host} ตอบ ${res.status}`);
  return data;
}

// code → { subject, email, emailVerified }
async function fetchProfile(name, code, verifier) {
  const p = PROVIDERS[name];
  const form = new URLSearchParams({
    client_id: p.clientId(), client_secret: p.secret(), code, grant_type: 'authorization_code', redirect_uri: redirectUri(name),
  });
  if (p.pkce) form.set('code_verifier', verifier);
  // Google: POST form · Facebook: GET query (ตามเอกสาร Graph API)
  const token = p.pkce
    ? await fetchJson(p.tokenUrl(), {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form,
    })
    : await fetchJson(`${p.tokenUrl()}?${form}`, { headers: { accept: 'application/json' } });
  if (!token.access_token) throw new Error('ไม่มี access_token');

  if (name === 'google') {
    const u = await fetchJson(p.profileUrl(), { headers: { authorization: `Bearer ${token.access_token}` } });
    return { subject: String(u.sub || ''), email: u.email, emailVerified: u.email_verified === true || u.email_verified === 'true' };
  }
  // Facebook: appsecret_proof ตามที่ Meta แนะนำ · ส่งอีเมลมาเฉพาะที่ยืนยันแล้ว
  const proof = crypto.createHmac('sha256', p.secret()).update(token.access_token).digest('hex');
  const qs = new URLSearchParams({ fields: 'id,email', access_token: token.access_token, appsecret_proof: proof });
  const u = await fetchJson(`${p.profileUrl()}?${qs}`);
  return { subject: String(u.id || ''), email: u.email, emailVerified: !!u.email };
}

function routes(app, { wrap }) {
  const fail = (res, code) => res.redirect(302, `/login.html?oauth_error=${encodeURIComponent(code)}`);

  app.get('/api/auth/oauth/:provider/start', (req, res) => {
    const name = req.params.provider;
    const p = PROVIDERS[name];
    if (!p || !p.enabled()) return res.status(404).json({ error: 'ร้านยังไม่เปิดเข้าสู่ระบบด้วยช่องทางนี้' });
    const state = b64url(crypto.randomBytes(24));
    const verifier = b64url(crypto.randomBytes(32));
    const body = b64url(JSON.stringify({ p: name, s: state, v: verifier, n: safeNext(req.query.next), t: Date.now() }));
    res.append('Set-Cookie', cookieHeader(`${body}.${hmac(body)}`, TTL_MS / 1000));
    const q = new URLSearchParams({
      client_id: p.clientId(), redirect_uri: redirectUri(name), response_type: 'code', state, ...p.authParams,
    });
    if (p.pkce) {
      q.set('code_challenge', b64url(crypto.createHash('sha256').update(verifier).digest()));
      q.set('code_challenge_method', 'S256');
    }
    res.redirect(302, `${p.authUrl()}?${q}`);
  });

  app.get('/api/auth/oauth/:provider/callback', wrap(async (req, res) => {
    const name = req.params.provider;
    const p = PROVIDERS[name];
    if (!p || !p.enabled()) return fail(res, 'disabled');
    const saved = readCookie(req);
    res.append('Set-Cookie', cookieHeader('', 0)); // ใช้ได้ครั้งเดียว
    const state = String(req.query.state || '');
    const good = saved && saved.p === name && state.length === saved.s.length
      && crypto.timingSafeEqual(Buffer.from(state), Buffer.from(saved.s));
    if (!good) return fail(res, 'expired'); // cookie หาย/หมดอายุ/ไม่ตรง (เช่น กดย้อนกลับ หรือลิงก์จากที่อื่น)
    if (req.query.error || !req.query.code) return fail(res, 'cancelled');

    let profile;
    try {
      profile = await fetchProfile(name, String(req.query.code), saved.v);
    } catch (e) {
      adapters.sendAlert(`⚠️ เข้าสู่ระบบด้วย ${name} ไม่สำเร็จ: ${e.message}`);
      return fail(res, 'provider');
    }
    if (!profile.subject) return fail(res, 'provider');

    let r;
    try {
      r = await members.socialLogin({ provider: name, ...profile });
    } catch (e) {
      if (e instanceof members.AuthError) return fail(res, e.message === 'no_email' || e.message === 'unverified' ? e.message : 'failed');
      throw e;
    }
    await session.start(req, res, r.user.id);
    res.redirect(302, saved.n);
  }));
}

module.exports = { routes, safeNext, PROVIDERS };
