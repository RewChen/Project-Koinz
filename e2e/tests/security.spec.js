// E2E_TEST_SPEC Phase 4 — ความปลอดภัย
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { test, expect, inPage, newMember, adminLogin, openAdmin, createOrder, memberHeaders, sql, mock } = require('../fixtures');

const ROOT = path.join(__dirname, '..', '..');
const XSS = '<img src=x onerror=alert(1)>';
const EVIL = 'https://evil.example';
const BLOCKED = 'คำขอนี้ไม่ได้มาจากหน้าเว็บของร้าน กรุณาเปิดหน้าเว็บใหม่แล้วลองอีกครั้ง';
const TOO_MANY = 'ทำรายการถี่เกินไป รอสักครู่แล้วลองใหม่';

const uniqueUid = () => String(crypto.randomInt(1e11, 1e12));
const orderBody = (uid, extra = {}) => ({ gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid }, ...extra });
const placeOrder = async (page, uid) => (await inPage(page, 'api/orders', orderBody(uid))).body;
const sid = async (context) => (await context.cookies()).find((c) => c.name === 'koinz_sid').value;
const getOrder = async (request, { id, token }) => (await request.get(`/api/orders/${id}?t=${token}`)).json();

// route ที่ประกาศในซอร์ส — เพิ่ม route ใหม่แล้วลืมกัน เทสจะเห็นเอง
function routesIn(file, prefix) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const found = [...source.matchAll(/app\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)];
  return found.map(([, method, url]) => ({ method: method.toUpperCase(), url })).filter((r) => prefix.test(r.url));
}

async function newDevice(browser) {
  return (await browser.newContext()).newPage();
}

// ---------- 4.1 ----------
test('4.1 สมาชิกเปิดออเดอร์ของคนอื่นไม่ได้ ทั้ง API และหน้าเว็บ', async ({ page, browser }) => {
  const bob = page;
  await newMember(bob);
  const uid = uniqueUid();
  const order = await placeOrder(bob, uid);

  const alice = await newDevice(browser);
  await newMember(alice);
  for (const url of [`api/orders/${order.id}`, `api/orders/${order.id}?t=${'0'.repeat(32)}`, `api/orders/${order.id}/events`]) {
    expect((await inPage(alice, url)).status, url).toBe(404);
  }
  expect((await inPage(alice, `api/orders/${order.id}/notify`, {})).status).toBe(404);
  expect((await inPage(alice, 'api/me/orders')).body).toEqual([]);
  expect((await inPage(alice, 'api/me/players')).body).toEqual([]);
  await alice.goto(`order.html?id=${order.id}`);
  await expect(alice.getByRole('alert')).toContainText('ไม่พบออเดอร์');
  await expect(alice.locator('body')).not.toContainText(uid);

  const guest = await newDevice(browser);
  expect((await inPage(guest, `api/orders/${order.id}`)).status).toBe(404);

  // เจ้าของเปิดได้ (ยืนยันว่า 404 ข้างบนไม่ได้มาจากเลขออเดอร์ผิด) และสถานะไม่ถูกแตะ
  const mine = await inPage(bob, `api/orders/${order.id}`);
  expect([mine.status, mine.body.status]).toEqual([200, 'pending_payment']);
});

// ---------- 4.2 / 4.3 ----------
const adminRoutes = () => routesIn('src/app.js', /^\/api\/admin\//);
// login = ทางเข้า · logout เรียกโดยไม่ล็อกอินได้ (ไม่มีผลอะไร เช็คแยกด้านล่าง)
const OPEN = ['POST /api/admin/login', 'POST /api/admin/logout'];

test('4.2 ไม่ล็อกอิน → API แอดมินทุกเส้นตอบ 401', async ({ request }) => {
  const order = await createOrder(request, 'rov', 'rov-1', { uid: uniqueUid() });
  const guarded = adminRoutes().filter((r) => !OPEN.includes(`${r.method} ${r.url}`));
  expect(guarded.length).toBeGreaterThanOrEqual(7);
  for (const { method, url } of guarded) {
    for (const authorization of [undefined, 'Bearer ', `Bearer ${crypto.randomBytes(24).toString('hex')}`]) {
      const res = await request.fetch(url.replace(':id', order.id), {
        method,
        headers: authorization === undefined ? {} : { authorization },
        ...(method === 'GET' ? {} : { data: { status: 'cancelled' } }),
      });
      expect(res.status(), `${method} ${url} (${authorization === undefined ? 'ไม่มี header' : 'token ปลอม'})`).toBe(401);
    }
  }
  expect((await getOrder(request, order)).status).toBe('pending_payment');

  // logout แบบไม่มี token ต้องไม่เตะแอดมินตัวจริง
  const token = await adminLogin(request);
  expect((await request.post('/api/admin/logout')).status()).toBe(200);
  expect((await request.get('/api/admin/stats', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200);
});

test('4.2 admin.html ไม่โชว์ข้อมูลถ้าไม่ได้ล็อกอิน แม้มี token ปลอมในเครื่อง', async ({ page, request }) => {
  const uid = uniqueUid();
  await createOrder(request, 'rov', 'rov-1', { uid });
  const expectLoginOnly = async () => {
    await expect(page.getByLabel('รหัสผ่าน')).toBeVisible();
    await expect(page.locator('#rows')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(uid);
  };
  await page.goto('admin.html');
  await expectLoginOnly();
  await page.evaluate(() => sessionStorage.setItem('koinz_admin', 'f'.repeat(48)));
  await page.reload();
  await expectLoginOnly();
});

test('4.3 session สมาชิกใช้เข้าหลังบ้านไม่ได้', async ({ page, context }) => {
  await newMember(page);
  const token = await sid(context);
  for (const url of ['api/admin/stats', 'api/admin/orders', 'api/admin/games']) {
    expect((await inPage(page, url)).status, `cookie → ${url}`).toBe(401);
    const asBearer = await page.request.get(url, { headers: { authorization: `Bearer ${token}` } });
    expect(asBearer.status(), `Bearer = koinz_sid → ${url}`).toBe(401);
  }
  await page.goto('admin.html');
  await expect(page.getByLabel('รหัสผ่าน')).toBeVisible();
  await expect(page.locator('#rows')).toHaveCount(0);
});

// ---------- 4.4 ----------
test('4.4 XSS: ข้อความจากลูกค้าและ supplier แสดงเป็นตัวอักษร ไม่กลายเป็น HTML', async ({ page, context, request }) => {
  await mock.mode('ok');
  const dialogs = [];
  const watch = (p) => p.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
  watch(page);
  context.on('page', watch);
  const noInjected = (p) => expect(p.locator('img[src="x"]')).toHaveCount(0);

  // UID ที่มีแท็กถูกปฏิเสธตั้งแต่สั่ง
  const headers = await memberHeaders(request);
  const rejected = await request.post('/api/orders', { data: orderBody(XSS), headers });
  expect([rejected.status(), (await rejected.json()).error]).toEqual([400, expect.stringContaining('อักขระที่ใช้ไม่ได้')]);

  // ชื่อในเกม (มาจาก supplier) + ช่องติดต่อ
  const order = await (await request.post('/api/orders', { data: orderBody('424242424', { contact: XSS }), headers })).json();
  expect((await getOrder(request, order)).playerNickname).toBe(XSS);
  await page.goto(`order.html?id=${order.id}&t=${order.token}`);
  await expect(page.locator('#app')).toContainText(XSS);
  await noInjected(page);

  // หมายเหตุ/LINE ID ตอนแจ้งโอน + UID แบบที่หลุดเข้าฐานข้อมูลมา (เช่น ข้อมูลเก่า/นำเข้า)
  const notify = await request.post(`/api/orders/${order.id}/notify`, { data: { t: order.token, note: XSS, lineId: XSS } });
  expect(notify.status()).toBe(200);
  sql(`UPDATE orders SET player_inputs = jsonb_build_object('uid', '${XSS}'), player_label = '${XSS}' WHERE id = '${order.id}'`);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'ได้รับแจ้งโอนแล้ว' })).toBeVisible();
  await expect(page.locator('.status-hero')).toContainText(`UID ${XSS}`);
  await noInjected(page);

  const admin = await openAdmin(context);
  const row = admin.locator(`#rows tr[data-row="${order.id}"]`);
  await expect(row).toContainText(XSS);
  await row.locator('[data-open]').click();
  const detail = admin.locator('#detail');
  for (const label of ['LINE', 'ติดต่อ', 'หมายเหตุลูกค้า']) {
    await expect(detail.locator('dt', { hasText: new RegExp(`^${label}$`) }).locator('+ dd'), label).toContainText(XSS);
  }
  await expect(detail).toContainText(`ชื่อในเกม: ${XSS}`);
  await noInjected(admin);
  expect(dialogs).toEqual([]);
});

// ---------- 4.5 ----------
test('4.5 CSRF: คำขอเปลี่ยนข้อมูลจาก Origin อื่น → 403 ทุกเส้นของสมาชิก', async ({ page, context, request, baseURL }) => {
  const who = await newMember(page);
  const order = await placeOrder(page, uniqueUid());
  const cookie = `koinz_sid=${await sid(context)}`;
  const routes = routesIn('src/auth/routes.js', /^\/api\/(auth|me)\//).filter((r) => r.method !== 'GET');
  expect(routes.length).toBeGreaterThanOrEqual(10);
  routes.push({ method: 'POST', url: `/api/orders/${order.id}/notify` }); // แจ้งโอนด้วย session (ไม่มี token)

  const send = ({ method, url }, origin) =>
    request.fetch(url.replace(':gameSlug', 'rov'), {
      method,
      headers: { cookie, ...(origin === undefined ? {} : { origin }) },
      ...(method === 'DELETE' ? {} : { data: { password: who.password, logoutOthers: true } }),
    });
  for (const route of routes) {
    for (const origin of [EVIL, 'null', undefined]) {
      const res = await send(route, origin);
      expect([res.status(), (await res.json()).error], `${route.method} ${route.url} · Origin ${origin}`).toEqual([403, BLOCKED]);
    }
  }
  // ไม่มีอะไรถูกเปลี่ยน
  expect((await inPage(page, 'api/me')).status).toBe(200);
  expect((await inPage(page, 'api/me/players')).body).toHaveLength(1);
  expect((await inPage(page, `api/orders/${order.id}`)).body.status).toBe('pending_payment');
  // คำขอเดียวกันจาก Origin ของร้านผ่าน (ยืนยันว่า 403 มาจาก Origin จริง)
  expect((await send({ method: 'POST', url: '/api/auth/logout' }, new URL(baseURL).origin)).status()).toBe(200);
});

// เว็บปลอมเป็นเซิร์ฟเวอร์จริงที่ 127.0.0.1 (คนละ site กับ localhost)
// ห้ามใช้ page.route: เมื่อเปิดการดักคำขอ Playwright จะตอบ preflight แทนร้าน เทสจะไม่ได้วัดตัวกันจริง
async function evilSite(html) {
  const server = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

test('4.5 CSRF ในเบราว์เซอร์จริง: เว็บอื่นสั่งออเดอร์/ออกจากระบบ/อ่านข้อมูลแทนลูกค้าไม่ได้', async ({ page, request, baseURL }) => {
  await newMember(page);
  const shop = new URL(baseURL).origin;
  const site = await evilSite(
    `<form method="post" enctype="text/plain" action="${shop}/api/auth/logout"><input name="x" value="1"><button>go</button></form>`
  );
  await page.goto(site.url);
  site.close();

  const uid = uniqueUid();
  const tried = await page.evaluate(async ({ shop, uid }) => {
    const attempt = (url, init) => fetch(shop + url, init).then((r) => `ได้คำตอบ ${r.type}`, () => 'ถูกบล็อก');
    return {
      reachable: await attempt('/api/config', { mode: 'no-cors' }), // ตัวคุม: คำขอไปถึงร้านได้จริง
      read: await attempt('/api/me', { credentials: 'include' }),
      order: await attempt('/api/orders', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid } }),
      }),
    };
  }, { shop, uid });
  expect(tried).toEqual({ reachable: 'ได้คำตอบ opaque', read: 'ถูกบล็อก', order: 'ถูกบล็อก' });
  const headers = { authorization: `Bearer ${await adminLogin(request)}` };
  expect(await (await request.get(`/api/admin/orders?q=${uid}`, { headers })).json()).toEqual([]);

  // ฟอร์มข้ามเว็บส่งถึงร้าน แต่ถูกปฏิเสธ
  const response = page.waitForResponse(`${shop}/api/auth/logout`);
  await page.getByRole('button', { name: 'go' }).click();
  expect((await response).status()).toBe(403);
  await page.goto('/');
  expect((await inPage(page, 'api/me')).status).toBe(200);
});

// ---------- 4.6 ----------
test('4.6 ทุกหน้ามี CSP (ไม่มี unsafe-inline สำหรับสคริปต์), HSTS, X-Frame-Options, Referrer-Policy', async ({ request }) => {
  const pages = fs.readdirSync(path.join(ROOT, 'public')).filter((f) => f.endsWith('.html'));
  expect(pages.length).toBeGreaterThanOrEqual(10);
  for (const url of ['/', ...pages.map((p) => `/${p}`), '/js/common.js', '/css/style.css', '/api/config']) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(200);
    const h = res.headers();
    const csp = h['content-security-policy'] || '';
    expect(/(?:^|;)\s*script-src ([^;]*)/.exec(csp)?.[1].trim(), `${url} script-src`).toBe("'self'");
    expect(csp, url).toContain("frame-ancestors 'none'");
    expect(Number(/max-age=(\d+)/.exec(h['strict-transport-security'] || '')?.[1]), `${url} HSTS`).toBeGreaterThanOrEqual(15552000);
    expect(h['x-frame-options'], url).toBe('DENY');
    expect(h['referrer-policy'], url).toBe('same-origin');
  }
});

// ---------- 4.7 ----------
test.describe('4.7 rate limit', () => {
  const base = process.env.RATE_LIMIT_URL || 'http://localhost:3102';
  test.use({ baseURL: base });
  // IP ใหม่ต่อเคส: ตัวนับของรอบก่อน (อีกขนาดจอ / retry) จะได้ไม่ปน
  const newIp = () => `10.${crypto.randomInt(256)}.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
  const post = (request, url, data, forwardedFor) =>
    request.post(url, { data, headers: { origin: base, 'x-forwarded-for': forwardedFor } });

  for (const [name, url, max, body] of [
    ['แอดมินล็อกอิน', '/api/admin/login', 5, () => ({ password: 'wrong-password' })],
    ['สมาชิกล็อกอิน', '/api/auth/login', 10, () => ({ email: `u${uniqueUid()}@ratelimit.e2e.test`, password: 'wrong-password' })],
    ['สมัครสมาชิก', '/api/auth/signup', 5, () => ({ email: 'not-an-email', password: 'x' })],
    ['ตรวจชื่อในเกม', '/api/player/lookup', 30, () => ({ gameSlug: 'rov', playerInputs: { uid: '123456789' } })],
    ['สร้างออเดอร์', '/api/orders', 20, () => orderBody(uniqueUid())],
  ]) {
    test(`4.7 ${name} เกิน ${max} ครั้ง → 429 ภาษาไทย`, async ({ request }) => {
      const ip = newIp();
      for (let i = 1; i <= max; i++) {
        expect((await post(request, url, body(), ip)).status(), `ครั้งที่ ${i}`).not.toBe(429);
      }
      const over = await post(request, url, body(), ip);
      expect([over.status(), (await over.json()).error]).toEqual([429, TOO_MANY]);
      expect(Number(over.headers()['retry-after'])).toBeGreaterThan(0);
      // ปลอม X-Forwarded-For ข้างหน้าไม่ช่วย (ใช้ค่าที่ proxy ตัวหน้าเติมท้าย) · คนอื่นยังใช้ได้
      expect((await post(request, url, body(), `${newIp()}, ${ip}`)).status()).toBe(429);
      expect((await post(request, url, body(), newIp())).status()).not.toBe(429);
    });
  }

  test('4.7 หน้าเข้าสู่ระบบบอกเป็นภาษาไทย และให้รอก่อนกดใหม่', async ({ page, context, request }) => {
    const ip = newIp();
    for (let i = 0; i < 10; i++) {
      await post(request, '/api/auth/login', { email: `u${uniqueUid()}@ratelimit.e2e.test`, password: 'wrong-password' }, ip);
    }
    await context.setExtraHTTPHeaders({ 'x-forwarded-for': ip });
    await page.goto('login.html');
    await page.locator('#email').fill('someone@ratelimit.e2e.test');
    await page.locator('#password').fill('wrong-password');
    await page.locator('#go').click();
    await expect(page.locator('#err')).toHaveText(TOO_MANY);
    await expect(page.locator('#go')).toBeDisabled();
    await expect(page.locator('#go')).toHaveText(/ลองใหม่ได้ใน \d+:\d\d/);
  });
});

// ---------- 4.8 ----------
test('4.8 ไฟล์ของระบบเปิดผ่านเว็บไม่ได้', async ({ request }) => {
  const migration = fs.readdirSync(path.join(ROOT, 'db', 'migrations'))[0];
  for (const url of [
    '/.env', '/.env.example', '/.git/config',
    '/data/orders.json', '/data/games.json', '/data/common-passwords.txt',
    '/src/app.js', '/src/config.js', '/server.js', '/package.json', `/db/migrations/${migration}`,
    '/docs/railway.env.example', '/wireframe.html', '/compose.yaml', '/Dockerfile', '/test/helpers.js',
    '/..%2fserver.js', '/js/..%2f..%2fserver.js', '/js/%2e%2e%2f%2e%2e%2fpackage.json', '/..%5cserver.js',
  ]) {
    const res = await request.get(url);
    expect(res.status(), url).toBe(404);
    expect(await res.text(), url).not.toMatch(/require\(|"dependencies"|CREATE TABLE|PROMPTPAY/);
  }
});
