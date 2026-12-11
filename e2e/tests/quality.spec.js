// E2E_TEST_SPEC Phase 5 — หน้าจอและคุณภาพ
const crypto = require('node:crypto');
const path = require('node:path');
const AxeBuilder = require('@axe-core/playwright').default;
const { test, expect, inPage, newMember, memberHeaders, adminLogin, openAdmin, readMailLink, sql, mock } = require('../fixtures');

const UID = '123456789'; // ค่าคงที่ ภาพจะได้ซ้ำได้
const orderUrl = (o) => `order.html?id=${o.id}&t=${o.token}`;

async function newOrder(request) {
  const res = await request.post('/api/orders', { data: { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: UID } }, headers: await memberHeaders(request) });
  expect(res.status()).toBe(201);
  return res.json();
}
const getStatus = async (request, o) => (await (await request.get(`/api/orders/${o.id}?t=${o.token}`)).json()).status;
const setStatus = async (request, o, status) => {
  const headers = { authorization: `Bearer ${await adminLogin(request)}` };
  expect((await request.post(`/api/admin/orders/${o.id}/status`, { headers, data: { status } })).status()).toBe(200);
};

// เก็บ error ใน console, exception และ CSP violation ของทุกหน้าที่เปิด
async function watch(page) {
  const problems = [];
  page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
  page.on('pageerror', (e) => problems.push(`exception: ${e.message}`));
  await page.exposeFunction('__cspViolation', (text) => problems.push(`CSP: ${text}`));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => window.__cspViolation(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return problems;
}

// แต่ละมุมมอง: url() เตรียมข้อมูลแล้วบอกว่าจะเปิดหน้าไหน · ready = สิ่งที่บอกว่าวาดเสร็จ · mask = ส่วนที่เปลี่ยนทุกรอบ
const VIEWS = [
  { name: 'index', url: () => './?game=rov', ready: '.pack' },
  { name: 'game', url: () => 'game.html?game=rov', ready: '.pack' }, // redirect ไปหน้าแรก
  {
    name: 'order-pay', ready: 'img[alt^="QR PromptPay"]', mask: ['.order-ref', '.timer'],
    url: async ({ request }) => orderUrl(await newOrder(request)),
  },
  {
    name: 'order-status', ready: '.timeline', mask: ['.order-ref', 'time', '.oc-title small'],
    url: async ({ request }) => {
      const o = await newOrder(request);
      expect((await request.post(`/api/orders/${o.id}/notify`, { data: { t: o.token } })).status()).toBe(200);
      return orderUrl(o);
    },
  },
  {
    name: 'order-expired', ready: '.expired-card', mask: ['.order-ref'],
    url: async ({ request }) => {
      const o = await newOrder(request);
      sql(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = '${o.id}'`);
      await expect.poll(() => getStatus(request, o), { timeout: 10000 }).toBe('expired');
      return orderUrl(o);
    },
  },
  {
    name: 'order-refund', ready: '.refund-hero', mask: ['.order-ref', 'time', '.oc-title small'],
    url: async ({ request }) => {
      await mock.mode('fail');
      const o = await newOrder(request);
      await setStatus(request, o, 'paid');
      await expect.poll(() => getStatus(request, o), { timeout: 20000 }).toBe('refund_needed');
      await mock.mode('ok');
      return orderUrl(o);
    },
  },
  { name: 'login', url: () => 'login.html', ready: '#go' },
  { name: 'signup', url: () => 'signup.html', ready: '#terms' },
  { name: 'forgot', url: () => 'forgot.html', ready: '#email' },
  {
    name: 'reset', ready: '#password', mask: ['.auth-head b'],
    url: async ({ page: p }) => {
      const { email } = await newMember(p);
      await p.context().clearCookies();
      expect((await inPage(p, 'api/auth/forgot', { email })).status).toBe(200);
      return readMailLink(email);
    },
  },
  {
    name: 'account', ready: '.acct-main', mask: ['.acct-head p', '.since', '.orders-m small', '.orders-d small'],
    url: async ({ page: p }) => {
      await newMember(p);
      await inPage(p, 'api/orders', { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: UID }, idempotencyKey: crypto.randomUUID() });
      return 'account.html';
    },
  },
  { name: 'about', url: () => 'about.html', ready: 'main [data-shop-row="hours"]' },
  { name: 'refund', url: () => 'refund.html', ready: 'h1' },
  { name: 'terms', url: () => 'terms.html', ready: 'h1' },
  { name: 'privacy', url: () => 'privacy.html', ready: 'h1' },
  { name: 'admin-login', url: () => 'admin.html', ready: 'input[type="password"]' },
];

async function settle(page, ready) {
  await expect(page.locator(ready).filter({ visible: true }).first()).toBeVisible();
  await page.waitForLoadState('load');
  await page.evaluate(() => document.fonts.ready);
}

async function expectNoSidewaysScroll(page) {
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width, 'มี scroll แนวนอน').toBeLessThanOrEqual(page.viewportSize().width);
}

async function expectAccessible(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const bad = violations
    .filter((v) => ['serious', 'critical'].includes(v.impact))
    .map((v) => `${v.impact} ${v.id}: ${v.nodes.map((n) => n.target.join(' ')).slice(0, 5).join(' | ')}`);
  expect(bad).toEqual([]);
}

const shot = (page, name, mask = [], options = {}) =>
  expect.soft(page).toHaveScreenshot(`${name}.png`, {
    fullPage: true,
    animations: 'disabled',
    stylePath: path.join(__dirname, 'screenshot.css'),
    mask: mask.map((s) => page.locator(s)),
    maskColor: '#c9c9c4', // ส่วนที่เปลี่ยนทุกรอบ (เลขออเดอร์ เวลา อีเมล)
    maxDiffPixelRatio: 0.002,
    ...options,
  });

test.use({ contextOptions: { reducedMotion: 'reduce' }, timezoneId: 'Asia/Bangkok' });

for (const view of VIEWS) {
  test(`5 ${view.name}: ไม่มี error/CSP, ไม่ล้นจอ, ผ่าน axe, ภาพตรงเดิม`, async ({ page, request }) => {
    await mock.mode('ok');
    const problems = await watch(page);
    const url = await view.url({ page, request });
    // ตัวช่วยเตรียมข้อมูลอาจเปิดหน้าอื่นมาก่อน เริ่มจากหน้าว่างแล้วเก็บ error เฉพาะหน้าปลายทาง
    await page.goto('about:blank');
    problems.length = 0;
    await page.goto(url);
    await settle(page, view.ready);
    await page.waitForTimeout(500);

    expect(problems).toEqual([]);
    await expectNoSidewaysScroll(page);
    await expectAccessible(page);
    expect(await page.evaluate(() => document.fonts.check('16px Anuphan')), 'โหลดฟอนต์ Anuphan ไม่ได้ (ต้องต่อเน็ต)').toBe(true);
    await shot(page, view.name, view.mask);
  });
}

const AT = '2026-01-15T05:30:00.000Z';
const FIXED_ORDER = {
  id: 'KZE2E000000001', status: 'paid_pending_review', gameSlug: 'rov', gameName: 'Garena RoV', packageName: 'คูปอง 35', amount: 35,
  playerInputs: { uid: UID }, playerLabel: UID, playerNickname: 'E2E ' + UID, lineId: '@e2e-customer', contact: '',
  customerNote: 'โอนแล้วครับ', paymentRef: '', supplierRef: '', createdAt: AT, updatedAt: AT, expiresAt: '2026-01-15T05:45:00.000Z',
};

async function fixedAdminData(page) {
  const json = (body) => (route) => route.fulfill({ json: body });
  await page.route(/\/api\/admin\/stats$/, json({
    byStatus: { paid_pending_review: 1, paid: 0, processing: 0, refund_needed: 0, completed: 12 },
    revenueToday: 1280, webhookEnabled: true, autoFulfill: true, lookupEnabled: true,
  }));
  await page.route(/\/api\/admin\/orders(\?|$)/, json([FIXED_ORDER]));
  await page.route(/\/api\/admin\/orders\/[^/]+\/audit$/, json([{ at: AT, action: 'create', to: 'pending_payment', actor: 'customer' }]));
}

test('5 admin หลังล็อกอิน: ไม่มี error/CSP, ไม่ล้นจอ, ผ่าน axe, ภาพตรงเดิม', async ({ context, request }) => {
  const order = await newOrder(request);
  const admin = await openAdmin(context);
  const problems = await watch(admin);
  await admin.reload();
  await admin.locator('.filter', { hasText: 'ทั้งหมด' }).click();
  await admin.locator('#q').fill(order.id);
  await expect(admin.locator('#count')).toHaveText('1 รายการ');
  await admin.locator(`[data-open="${order.id}"]`).click();
  await expect(admin.locator('#detail').getByRole('heading', { name: order.id })).toBeVisible();
  await admin.evaluate(() => document.fonts.ready);

  expect(problems).toEqual([]);
  await expectNoSidewaysScroll(admin);
  await expectAccessible(admin);

  // ภาพอ้างอิงใช้ข้อมูลคงที่: ตัวเลขสรุปและความกว้างตารางของข้อมูลจริงเปลี่ยนตามเทสก่อนหน้า
  await fixedAdminData(admin);
  await admin.reload();
  await expect(admin.locator('#detail').getByRole('heading', { name: FIXED_ORDER.id })).toBeVisible();
  await admin.evaluate(() => document.fonts.ready);
  await shot(admin, 'admin');
});

// ---------- คีย์บอร์ด ----------
// กด Tab จนโฟกัสถึง target · ทุกจุดที่โฟกัสผ่านต้องเห็นกรอบโฟกัส
async function tabTo(page, target) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => {
      const el = document.activeElement;
      const ringed = (node) => {
        if (!node) return false;
        const s = getComputedStyle(node);
        return s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2;
      };
      return {
        body: el === document.body,
        ring: ringed(el) || ringed(el.closest('.capsule')),
        what: `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || el.name || '').trim().slice(0, 40)}"`,
      };
    });
    if (focus.body) continue;
    expect(focus.ring, `ไม่เห็นกรอบโฟกัสที่ ${focus.what}`).toBe(true);
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error(`กด Tab 40 ครั้งแล้วยังไปไม่ถึง ${target}`);
}

test('5 สั่งซื้อด้วยคีย์บอร์ดอย่างเดียวจนถึงหน้า QR และเห็นกรอบโฟกัส', async ({ page }) => {
  await newMember(page); // สั่งซื้อต้องล็อกอิน
  await page.goto('./');
  await expect(page.locator('.pack').first()).toBeVisible();

  await tabTo(page, page.locator('.chip[data-slug="rov"]'));
  await page.keyboard.press('Enter');
  const pack = page.locator('.pack', { hasText: /^\s*คูปอง 70\s/ });
  await tabTo(page, pack);
  await page.keyboard.press('Enter');
  await expect(pack).toHaveAttribute('aria-checked', 'true');
  await tabTo(page, page.getByRole('textbox', { name: 'OpenID' }));
  await page.keyboard.type(UID);
  await tabTo(page, page.getByRole('button', { name: /^ไป(หน้า)?ชำระเงิน/ }));
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/order\.html\?id=KZ/);
  await expect(page.locator('img[alt^="QR PromptPay"]').filter({ visible: true })).toBeVisible();
  await expect(page.locator('body')).toContainText('฿69');
});

// ---------- หน้าเกี่ยวกับร้าน ----------
// เฉพาะเนื้อหาหน้า — footer ก็มีแถว LINE / Facebook / เวลาเหมือนกัน
const row = (page, name) => page.locator(`main [data-shop-row="${name}"]`);

test('5 about: แสดง LINE / Facebook / เวลาทำการจาก env', async ({ page }) => {
  await page.goto('about.html');
  await expect(row(page, 'lineUrl')).toHaveAttribute('href', 'https://line.me/ti/p/~e2e-test');
  await expect(row(page, 'lineUrl')).toContainText('@e2e-test');
  await expect(row(page, 'facebookUrl')).toHaveAttribute('href', 'https://facebook.com/koinz.e2e.test');
  await expect(row(page, 'facebookUrl')).toContainText('KOINZ E2E');
  await expect(row(page, 'hours')).toContainText('ทุกวัน 10:00–22:00');
});

test.describe('ร้านที่ยังไม่ตั้งข้อมูลติดต่อ', () => {
  test.use({ baseURL: process.env.SHORT_TTL_URL || 'http://localhost:3101' });

  test('5 about: ซ่อนแถวที่ไม่ได้ตั้ง', async ({ page }) => {
    const config = page.waitForResponse('**/api/config');
    await page.goto('about.html');
    await config;
    await expect(page.getByRole('heading', { name: 'คำถามที่พบบ่อย' })).toBeVisible();
    for (const name of ['lineUrl', 'facebookUrl', 'hours']) await expect(row(page, name), name).toBeHidden();
  });
});
