// เข้าสู่ระบบด้วย Google / Facebook — ผู้ให้บริการจำลองด้วย fakeServer (ไม่เรียกของจริง)
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { startServer, fakeServer, browser, member } = require('./helpers');

// ผู้ให้บริการจำลอง: code → โปรไฟล์ที่ตั้งไว้ · จดคำขอแลก code ไว้ตรวจ
async function fakeProviders() {
  const profiles = new Map(); // code → { sub|id, email, email_verified }
  const calls = [];
  const srv = await fakeServer((app) => {
    app.use(express.urlencoded({ extended: false }));
    // Google
    app.post('/google/token', (req, res) => {
      calls.push({ provider: 'google', body: req.body });
      if (!profiles.has(req.body.code)) return res.status(400).json({ error: 'invalid_grant' });
      res.json({ access_token: `g-${req.body.code}`, token_type: 'Bearer' });
    });
    app.get('/google/v1/userinfo', (req, res) => {
      const code = String(req.get('authorization') || '').replace(/^Bearer g-/, '');
      const p = profiles.get(code);
      return p ? res.json(p) : res.status(401).json({});
    });
    // Facebook
    app.get('/facebook/oauth/access_token', (req, res) => {
      calls.push({ provider: 'facebook', body: req.query });
      if (!profiles.has(req.query.code)) return res.status(400).json({ error: { message: 'bad code' } });
      res.json({ access_token: `f-${req.query.code}` });
    });
    app.get('/facebook/me', (req, res) => {
      const p = profiles.get(String(req.query.access_token || '').replace(/^f-/, ''));
      if (!p || !req.query.appsecret_proof) return res.status(400).json({});
      res.json(p);
    });
  });
  return { ...srv, profiles, calls };
}

// เริ่มเข้าสู่ระบบ → { state, location } (cookie koinz_oauth อยู่ใน jar ของ b)
async function start(b, provider, next = '/wallet.html') {
  const r = await b.open(`/api/auth/oauth/${provider}/start?next=${encodeURIComponent(next)}`);
  assert.equal(r.status, 302, r.text);
  const loc = new URL(r.headers.get('location'));
  return { state: loc.searchParams.get('state'), location: loc };
}

describe('เข้าสู่ระบบด้วย Google / Facebook', () => {
  let s, fake;
  let n = 0;
  const uniq = () => `u${Date.now()}${++n}`;
  before(async () => {
    fake = await fakeProviders();
    s = await startServer({
      GOOGLE_CLIENT_ID: 'g-client', GOOGLE_CLIENT_SECRET: 'g-secret', GOOGLE_OAUTH_BASE_URL: `${fake.url}/google`,
      FACEBOOK_APP_ID: 'f-app', FACEBOOK_APP_SECRET: 'f-secret', FACEBOOK_OAUTH_BASE_URL: `${fake.url}/facebook`,
    });
  });
  after(async () => {
    await s.stop();
    await fake.close();
  });

  test('/api/config บอกปุ่มที่เปิด แต่ไม่ส่ง id/secret', async () => {
    const r = await s.req('GET', '/api/config');
    assert.deepEqual(r.body.socialLogin, ['google', 'facebook']);
    assert.ok(!r.text.includes('g-secret') && !r.text.includes('f-secret'));
  });

  test('Google: start ส่ง state + PKCE ไปหน้าผู้ให้บริการ → callback สร้างบัญชีใหม่ ล็อกอิน แล้วไปหน้า next', async () => {
    const b = browser(s);
    const { state, location } = await start(b, 'google');
    assert.equal(location.pathname, '/google/o/oauth2/v2/auth');
    assert.equal(location.searchParams.get('client_id'), 'g-client');
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
    assert.match(location.searchParams.get('redirect_uri'), /\/api\/auth\/oauth\/google\/callback$/);
    assert.ok(state && state.length >= 20);

    const email = `${uniq()}@gmail.test`;
    fake.profiles.set('code-g1', { sub: 'g-sub-1', email, email_verified: true });
    const cb = await b.open(`/api/auth/oauth/google/callback?code=code-g1&state=${state}`);
    assert.equal(cb.status, 302);
    assert.equal(cb.headers.get('location'), '/wallet.html');
    const sent = fake.calls.find((c) => c.body.code === 'code-g1').body;
    assert.equal(sent.client_secret, 'g-secret');
    assert.ok(sent.code_verifier, 'ต้องส่ง PKCE verifier');

    const me = await b.get('/api/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.email, email);
    assert.equal(me.body.hasPassword, false);
    // บัญชี Google ล็อกอินด้วยรหัสผ่านไม่ได้
    assert.equal((await browser(s).login(email, '!oauth')).status, 401);
    // ครั้งต่อไปด้วยบัญชี Google เดิม = บัญชีเดิม
    const again = browser(s);
    const st2 = (await start(again, 'google')).state;
    fake.profiles.set('code-g2', { sub: 'g-sub-1', email: 'changed@gmail.test', email_verified: true });
    await again.open(`/api/auth/oauth/google/callback?code=code-g2&state=${st2}`);
    assert.equal((await again.get('/api/me')).body.email, email);
  });

  test('อีเมลตรงกับบัญชีที่สมัครด้วยรหัสผ่าน → รวมเข้าบัญชีเดิม (ยังล็อกอินด้วยรหัสได้)', async () => {
    const old = await member(s);
    const b = browser(s);
    const { state } = await start(b, 'facebook');
    fake.profiles.set('code-f1', { id: 'fb-1', email: old.email.toUpperCase() });
    const cb = await b.open(`/api/auth/oauth/facebook/callback?code=code-f1&state=${state}`);
    assert.equal(cb.status, 302);
    const me = await b.get('/api/me');
    assert.equal(me.body.email, old.email);
    assert.equal(me.body.hasPassword, true);
    const audit = await s.readData('audit');
    assert.ok(audit.some((a) => a.action === 'member_link_social' && a.note.endsWith('· facebook')));
  });

  test('Google ยังไม่ยืนยันอีเมล / Facebook ไม่ให้อีเมล → ไม่สร้างบัญชี กลับหน้า login พร้อมรหัสผิดพลาด', async () => {
    const b = browser(s);
    let { state } = await start(b, 'google');
    fake.profiles.set('code-uv', { sub: 'g-uv', email: `${uniq()}@gmail.test`, email_verified: false });
    let cb = await b.open(`/api/auth/oauth/google/callback?code=code-uv&state=${state}`);
    assert.equal(cb.headers.get('location'), '/login.html?oauth_error=unverified');
    assert.equal((await b.get('/api/me')).status, 401);

    ({ state } = await start(b, 'facebook'));
    fake.profiles.set('code-ne', { id: 'fb-noemail' });
    cb = await b.open(`/api/auth/oauth/facebook/callback?code=code-ne&state=${state}`);
    assert.equal(cb.headers.get('location'), '/login.html?oauth_error=no_email');
  });

  test('state ผิด / ไม่มี cookie / ใช้ซ้ำ / ลูกค้ากดยกเลิก / code ผิด → ไม่ล็อกอิน', async () => {
    const b = browser(s);
    const { state } = await start(b, 'google');
    fake.profiles.set('code-x', { sub: 'g-x', email: `${uniq()}@gmail.test`, email_verified: true });
    const bad = await b.open('/api/auth/oauth/google/callback?code=code-x&state=wrong-state-value-xxxxxxxx');
    assert.equal(bad.headers.get('location'), '/login.html?oauth_error=expired');
    // cookie ถูกใช้แล้ว (ล้างทิ้ง) → state ถูกก็ใช้ไม่ได้
    const reused = await b.open(`/api/auth/oauth/google/callback?code=code-x&state=${state}`);
    assert.equal(reused.headers.get('location'), '/login.html?oauth_error=expired');
    // อีกคนไม่มี cookie ของเรา
    const other = await browser(s).open(`/api/auth/oauth/google/callback?code=code-x&state=${state}`);
    assert.equal(other.headers.get('location'), '/login.html?oauth_error=expired');

    const c = browser(s);
    let st = (await start(c, 'google')).state;
    const cancel = await c.open(`/api/auth/oauth/google/callback?error=access_denied&state=${st}`);
    assert.equal(cancel.headers.get('location'), '/login.html?oauth_error=cancelled');
    st = (await start(c, 'google')).state;
    const badCode = await c.open(`/api/auth/oauth/google/callback?code=nope&state=${st}`);
    assert.equal(badCode.headers.get('location'), '/login.html?oauth_error=provider');
    assert.equal((await c.get('/api/me')).status, 401);
  });

  test('next ต้องเป็น path ภายในเว็บ (กัน open redirect)', async () => {
    for (const next of ['https://evil.example/', '//evil.example', '/\\evil.example']) {
      const b = browser(s);
      const { state } = await start(b, 'google', next);
      const code = `code-n${uniq()}`;
      fake.profiles.set(code, { sub: `g-${code}`, email: `${uniq()}@gmail.test`, email_verified: true });
      const cb = await b.open(`/api/auth/oauth/google/callback?code=${code}&state=${state}`);
      assert.equal(cb.headers.get('location'), '/', next);
    }
  });

  test('บัญชีที่สมัครผ่าน Google ลบบัญชีด้วยการพิมพ์อีเมล · ลบแล้วเข้าด้วย Google เดิมได้บัญชีใหม่', async () => {
    const b = browser(s);
    const email = `${uniq()}@gmail.test`;
    let { state } = await start(b, 'google');
    fake.profiles.set('code-del', { sub: 'g-del', email, email_verified: true });
    await b.open(`/api/auth/oauth/google/callback?code=code-del&state=${state}`);
    assert.equal((await b.post('/api/me/delete', { password: 'wrong@x.test' })).status, 400);
    assert.equal((await b.post('/api/me/delete', { password: email })).status, 200);

    const b2 = browser(s);
    ({ state } = await start(b2, 'google'));
    fake.profiles.set('code-del2', { sub: 'g-del', email, email_verified: true });
    await b2.open(`/api/auth/oauth/google/callback?code=code-del2&state=${state}`);
    const me = await b2.get('/api/me');
    assert.equal(me.body.email, email);
  });
});

describe('เข้าสู่ระบบด้วย Google / Facebook — ไม่ได้ตั้งค่า', () => {
  test('ไม่มีปุ่ม · start → 404 · ตั้งไม่ครบคู่ → ไม่ยอม start', async () => {
    const s = await startServer();
    try {
      assert.deepEqual((await s.req('GET', '/api/config')).body.socialLogin, []);
      assert.equal((await browser(s).open('/api/auth/oauth/google/start')).status, 404);
    } finally {
      await s.stop();
    }
    await assert.rejects(startServer({ GOOGLE_CLIENT_ID: 'only-id' }), /GOOGLE_CLIENT_SECRET/);
  });
});
