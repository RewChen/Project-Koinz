// E2E_TEST_SPEC Phase 2 — เคสผิดปกติ
const crypto = require('node:crypto');
const { test, expect, inPage, createOrder, memberHeaders, newMember, adminLogin, openAdmin, signWebhook, mock } = require('../fixtures');

const PLAYER = { uid: '123456789' };
const uniqueUid = () => String(crypto.randomInt(1e11, 1e12));
const newOrder = (request, uid = PLAYER.uid) => createOrder(request, 'rov', 'rov-1', { uid });
const orderPage = (order) => `order.html?id=${order.id}&t=${order.token}`;
const getOrder = async (request, { id, token }) => (await request.get(`/api/orders/${id}?t=${token}`)).json();
const waitStatus = (request, order, status) =>
  expect.poll(async () => (await getOrder(request, order)).status, { timeout: 15000 }).toBe(status);
const topups = async (order) => (await mock.calls()).filter((c) => c.path === '/topups' && c.body.reference === order.id);
const pay = (request, order, { amount = 35, paymentRef = crypto.randomUUID() } = {}) =>
  request.post('/api/webhooks/payment', signWebhook({ orderId: order.id, amount, paymentRef }));
const visible = (page, selector) => page.locator(selector).filter({ visible: true });
const heading = (page, name) => page.getByRole('heading', { name });

async function admin(request) {
  const headers = { authorization: `Bearer ${await adminLogin(request)}` };
  return {
    setStatus: (order, status) => request.post(`/api/admin/orders/${order.id}/status`, { headers, data: { status } }),
    search: async (q) => (await request.get(`/api/admin/orders?q=${q}`, { headers })).json(),
    audit: async (order) => (await request.get(`/api/admin/orders/${order.id}/audit`, { headers })).json(),
  };
}

// เปิดแผงรายละเอียดของออเดอร์ในหลังบ้าน (ตัวกรองตั้งต้นไม่ได้แสดงทุกสถานะ)
async function openDetail(adminPage, order) {
  await adminPage.locator('.filter', { hasText: 'ทั้งหมด' }).click();
  await adminPage.locator(`[data-open="${order.id}"]`).click();
  const detail = adminPage.locator('#detail');
  await expect(detail.getByRole('heading', { name: order.id })).toBeVisible();
  return detail;
}

// ปุ่มอันตรายของหลังบ้านต้องกดซ้ำ
async function clickDanger(detail, name) {
  await detail.getByRole('button', { name, exact: true }).click();
  await detail.getByRole('button', { name: `กดอีกครั้งเพื่อ${name}` }).click();
}

test.beforeEach(async () => mock.mode('ok'));

// ---------- 2.1 ----------
test.describe('2.1 QR หมดอายุ', () => {
  test.use({ baseURL: process.env.SHORT_TTL_URL || 'http://localhost:3101' });

  test('2.1 หน้าออเดอร์เปลี่ยนเป็นหมดอายุเอง และยังแจ้งโอนได้', async ({ page, request }) => {
    const order = await newOrder(request);
    await page.goto(orderPage(order));
    await expect(heading(page, 'QR หมดอายุแล้ว')).toBeVisible({ timeout: 12000 });
    await expect(page.locator('img[alt^="QR PromptPay"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'สร้างออเดอร์ใหม่ ฿35' })).toBeVisible();
    await waitStatus(request, order, 'expired');

    await page.getByRole('button', { name: 'ฉันโอนไปแล้วก่อนหมดเวลา' }).click();
    await expect(heading(page, 'ได้รับแจ้งโอนแล้ว')).toBeVisible();
    expect((await getOrder(request, order)).status).toBe('paid_pending_review');
  });

  test('2.1 ปุ่มสร้างออเดอร์ใหม่ได้ออเดอร์ใหม่ที่ใช้ UID และแพ็กเดิม', async ({ page, request }) => {
    const order = await newOrder(request);
    // เปิดลิงก์ออเดอร์แบบไม่ได้ล็อกอิน → กดสร้างใหม่ต้องเข้าสู่ระบบก่อน แล้วกลับมาหน้าเดิม
    await page.goto(orderPage(order));
    await page.getByRole('button', { name: 'สร้างออเดอร์ใหม่ ฿35' }).click({ timeout: 12000 });
    await expect(page).toHaveURL(/\/login\.html\?next=/);
    expect(decodeURIComponent(new URL(page.url()).searchParams.get('next'))).toContain(order.id);

    await newMember(page);
    await page.goto(orderPage(order));
    await page.getByRole('button', { name: 'สร้างออเดอร์ใหม่ ฿35' }).click({ timeout: 12000 });
    await expect(page).not.toHaveURL(new RegExp(order.id));
    await expect(page).toHaveURL(/order\.html\?id=KZ[^&]+$/); // ของสมาชิก: ไม่มี token ในลิงก์
    const id = new URL(page.url()).searchParams.get('id');
    expect((await inPage(page, `api/orders/${id}`)).body).toMatchObject({ packageId: 'rov-1', amount: 35, playerInputs: PLAYER });
  });
});

// ---------- 2.2 ----------
async function fillCheckout(page, uid) {
  await newMember(page); // สั่งซื้อต้องล็อกอิน
  await page.goto('./?game=rov');
  await page.getByRole('textbox', { name: 'OpenID' }).fill(uid);
  return page.getByRole('button', { name: /^ไป(หน้า)?ชำระเงิน/ });
}

test('2.2 ดับเบิลคลิกปุ่มจ่าย → ได้ออเดอร์เดียว', async ({ page, request }) => {
  const uid = uniqueUid();
  await (await fillCheckout(page, uid)).dblclick();
  await expect(page).toHaveURL(/order\.html\?id=KZ/);
  await page.waitForTimeout(1000); // เผื่อคำขอที่สองที่ยังค้าง
  expect(await (await admin(request)).search(uid)).toHaveLength(1);
});

test('2.2 เน็ตหลุดหลังเซิร์ฟเวอร์รับคำสั่งแล้ว: ข้อความเป็นภาษาไทย และกดซ้ำได้ออเดอร์เดิม', async ({ page, request }) => {
  const uid = uniqueUid();
  const button = await fillCheckout(page, uid);
  let lost = false;
  await page.route('**/api/orders', async (route) => {
    if (lost) return route.continue();
    lost = true;
    await route.fetch(); // เซิร์ฟเวอร์สร้างออเดอร์แล้ว แต่คำตอบไม่ถึงลูกค้า
    await route.abort('connectionfailed');
  });
  await button.click();
  await expect(page.locator('#co-err')).toHaveText('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง');
  await button.click();
  await expect(page).toHaveURL(/order\.html\?id=KZ/);
  const found = await (await admin(request)).search(uid);
  expect(found.map((o) => o.id)).toEqual([new URL(page.url()).searchParams.get('id')]);
});

test('2.2 ส่ง idempotency key เดียวกันพร้อมกัน 5 ครั้ง → ออเดอร์เดียว', async ({ request }) => {
  const uid = uniqueUid();
  const data = { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid }, idempotencyKey: crypto.randomUUID() };
  const headers = await memberHeaders(request);
  const responses = await Promise.all(Array.from({ length: 5 }, () => request.post('/api/orders', { data, headers })));
  const bodies = await Promise.all(responses.map((r) => r.json()));
  expect(responses.map((r) => r.status()).sort()).toEqual([200, 200, 200, 200, 201]);
  expect(new Set(bodies.map((b) => b.id)).size).toBe(1);
  expect(await (await admin(request)).search(uid)).toHaveLength(1);
});

// ---------- 2.3 / 2.4 ----------
test('2.3 supplier ล่ม: ลองครบ 3 ครั้ง สถานะไม่หาย แอดมินสั่งเติมใหม่จนสำเร็จ', async ({ context, request }) => {
  await mock.mode('fail');
  const order = await newOrder(request);
  expect((await pay(request, order)).status()).toBe(200);
  await waitStatus(request, order, 'refund_needed');
  expect(await topups(order)).toHaveLength(3);

  const adminPage = await openAdmin(context);
  await adminPage.locator('.filter', { hasText: 'ต้องคืนเงิน' }).click();
  const retry = adminPage.locator(`#rows tr[data-row="${order.id}"]`).getByRole('button', { name: 'เติมใหม่' });
  await expect(retry).toBeVisible();
  await mock.mode('ok');
  await retry.click();
  await waitStatus(request, order, 'completed');
  expect(await topups(order)).toHaveLength(1);
});

test('2.4 supplier ล่ม 2 ครั้งแล้วติด: สำเร็จเอง เรียก 3 ครั้งพอดี ไม่เติมซ้ำ', async ({ request }) => {
  await mock.mode('fail-twice-then-ok');
  const order = await newOrder(request);
  // ยืนยันยอดโดยแอดมิน: เข้าคิวได้ทั้งจาก route และจากตัวฟังสถานะ ต้องไม่กลายเป็นสองงาน
  expect((await (await admin(request)).setStatus(order, 'paid')).status()).toBe(200);
  await waitStatus(request, order, 'completed');
  await new Promise((r) => setTimeout(r, 2500)); // นานพอให้งานซ้ำ (ถ้ามี) ถูกหยิบมาทำ
  const calls = await topups(order);
  expect(calls).toHaveLength(3);
  expect(new Set(calls.map((c) => c.idempotencyKey))).toEqual(new Set([order.id]));
});

// ---------- 2.5 ----------
test('2.5 webhook ปลอม ถูกแก้ หรือยิงซ้ำ: ไม่เปลี่ยนสถานะ และ supplier ไม่โดนเรียกเพิ่ม', async ({ request }) => {
  const order = await newOrder(request);
  const paymentRef = crypto.randomUUID();
  const good = signWebhook({ orderId: order.id, amount: 35, paymentRef });
  const send = (data, headers) => request.post('/api/webhooks/payment', { data, headers });

  const forged = { ...good.headers, 'x-payment-signature': crypto.randomBytes(32).toString('hex') };
  expect((await send(good.data, forged)).status()).toBe(401);
  expect((await send(good.data, { 'content-type': 'application/json' })).status()).toBe(401);
  expect((await send(good.data.replace('"amount":35', '"amount":1'), good.headers)).status()).toBe(401);
  expect((await pay(request, order, { amount: 1 })).status()).toBe(409); // ลายเซ็นถูก แต่ยอดไม่ตรง
  expect((await getOrder(request, order)).status).toBe('pending_payment');
  expect(await topups(order)).toHaveLength(0);

  expect((await send(good.data, good.headers)).status()).toBe(200);
  await waitStatus(request, order, 'completed');
  const history = (await getOrder(request, order)).history;

  const replay = await send(good.data, good.headers);
  expect(await replay.json()).toEqual({ received: true, duplicate: true });
  await new Promise((r) => setTimeout(r, 1500));
  expect((await getOrder(request, order)).history).toEqual(history);
  expect(await topups(order)).toHaveLength(1);
});

// ---------- 2.6 ----------
test('2.6 คืนเงิน: แอดมินตั้งต้องคืนเงิน → คืนแล้ว · หน้าลูกค้าตาม และ audit ครบ', async ({ page, context, request }) => {
  const order = await newOrder(request);
  await pay(request, order);
  await waitStatus(request, order, 'completed');

  const adminPage = await openAdmin(context);
  const detail = await openDetail(adminPage, order);
  await detail.getByText('เปลี่ยนสถานะเอง').click();
  await detail.getByLabel('สถานะใหม่').selectOption('refund_needed');
  await detail.getByRole('button', { name: 'บันทึก' }).click();
  await waitStatus(request, order, 'refund_needed');

  await page.goto(orderPage(order));
  await expect(heading(page, 'เติมเข้าเกมไม่สำเร็จ')).toBeVisible();
  await expect(page.getByText('รอร้านคืนเงิน')).toBeVisible();
  await expect(page.getByRole('link', { name: 'ติดต่อร้านทาง LINE' })).toBeVisible();
  const policy = page.getByRole('link', { name: 'ดูนโยบายคืนเงิน', exact: true });
  await expect(policy).toHaveAttribute('href', 'refund.html');

  await clickDanger(detail, 'คืนเงินแล้ว');
  await expect(heading(page, 'คืนเงินเรียบร้อยแล้ว')).toBeVisible({ timeout: 6000 }); // มาจาก SSE
  await expect(policy).toHaveCount(0); // คืนแล้ว ไม่ต้องชี้ไปนโยบายอีก

  const log = await (await admin(request)).audit(order);
  expect(log.map((a) => [a.to, a.actor])).toEqual([
    ['pending_payment', 'customer'],
    ['paid', 'webhook'],
    ['processing', 'system'],
    ['completed', 'system'],
    ['refund_needed', 'admin'],
    ['refunded', 'admin'],
  ]);
});

// ---------- 2.7 ----------
test('2.7 แอดมินยกเลิกออเดอร์ที่ยังไม่จ่าย: ลูกค้าเห็นทันที และแจ้งโอนไม่ได้แล้ว', async ({ page, context, request }) => {
  const order = await newOrder(request);
  await page.goto(orderPage(order));
  await expect(visible(page, 'button.notify')).toBeVisible();

  const adminPage = await openAdmin(context);
  await clickDanger(await openDetail(adminPage, order), 'ยกเลิก');

  await expect(heading(page, 'ออเดอร์ถูกยกเลิก')).toBeVisible({ timeout: 6000 });
  await expect(page.locator('button.notify')).toHaveCount(0);
  const notify = await request.post(`/api/orders/${order.id}/notify`, { data: { t: order.token } });
  expect(notify.status()).toBe(400);
  expect((await notify.json()).error).toContain('ไม่อยู่ในสถานะที่แจ้งโอนได้');
  expect((await pay(request, order)).status()).toBe(409);
  expect((await getOrder(request, order)).status).toBe('cancelled');
  expect(await topups(order)).toHaveLength(0);
});

// ---------- 2.8 ----------
test('2.8 เปลี่ยนสถานะผิดทางผ่าน API แอดมิน → ถูกปฏิเสธ', async ({ request }) => {
  const api = await admin(request);
  const done = await newOrder(request);
  await pay(request, done);
  await waitStatus(request, done, 'completed');
  const cancelled = await newOrder(request);
  expect((await api.setStatus(cancelled, 'cancelled')).status()).toBe(200);

  for (const [order, to, stays] of [
    [done, 'pending_payment', 'completed'],
    [done, 'paid', 'completed'],
    [done, 'no-such-status', 'completed'],
    [cancelled, 'paid', 'cancelled'],
    [cancelled, 'completed', 'cancelled'],
  ]) {
    const res = await api.setStatus(order, to);
    expect(res.status(), `${stays} → ${to}`).toBe(400);
    expect((await res.json()).error).toMatch(/สถานะ/);
    expect((await getOrder(request, order)).status).toBe(stays);
  }
});

// ---------- 2.9 ----------
// ดักคำขอของหน้าออเดอร์: ค้าง SSE ไว้แล้วตัดเมื่อสั่ง และจำลองเน็ตหลุดได้
async function controlNetwork(page) {
  const net = { offline: false, sse: null };
  await page.route('**/api/orders/**', (route) => {
    if (route.request().url().includes('/events')) {
      if (net.sse) return route.abort('connectionfailed');
      net.sse = route;
      return undefined;
    }
    return net.offline ? route.abort('internetdisconnected') : route.continue();
  });
  return net;
}

test('2.9 SSE หลุดอย่างเดียว: หน้ายังอัปเดตได้', async ({ page, request }) => {
  const net = await controlNetwork(page);
  const order = await newOrder(request);
  await page.goto(orderPage(order));
  await expect.poll(() => !!net.sse).toBe(true);
  await net.sse.abort('connectionfailed');

  await (await admin(request)).setStatus(order, 'paid');
  await expect(heading(page, 'เติมสำเร็จแล้ว')).toBeVisible({ timeout: 15000 });
});

test('2.9 เน็ตหลุดทั้งหมดชั่วคราว (เช่นสลับไปแอปธนาคาร): QR ไม่หาย และกลับมาอัปเดตเอง', async ({ page, request }) => {
  test.slow();
  const net = await controlNetwork(page);
  const order = await newOrder(request);
  await page.goto(orderPage(order));
  const qr = visible(page, 'img[alt^="QR PromptPay"]');
  await expect(qr).toBeVisible();
  await expect.poll(() => !!net.sse).toBe(true);

  net.offline = true;
  const failed = page.waitForEvent('requestfailed', (r) => !r.url().includes('/events'));
  await net.sse.abort('connectionfailed');
  await failed;
  await page.waitForTimeout(1000);
  await expect(qr).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);

  net.offline = false;
  await (await admin(request)).setStatus(order, 'paid');
  await expect(heading(page, 'เติมสำเร็จแล้ว')).toBeVisible({ timeout: 15000 });
});

test('2.9 โหลดข้อมูลพลาดครั้งเดียวตอนสถานะเปลี่ยน (SSE ยังต่ออยู่): ลองใหม่เอง', async ({ page, request }) => {
  const order = await newOrder(request);
  let failNext = false;
  await page.route(`**/api/orders/${order.id}?*`, (route) => {
    if (!failNext) return route.continue();
    failNext = false;
    return route.abort('connectionfailed');
  });
  const connected = page.waitForResponse((r) => r.url().includes('/events'));
  await page.goto(orderPage(order));
  await connected;

  failNext = true;
  await (await admin(request)).setStatus(order, 'cancelled'); // มี event เดียว ไม่มีรอบถัดไปมาช่วย
  await expect(heading(page, 'ออเดอร์ถูกยกเลิก')).toBeVisible({ timeout: 12000 });
});
