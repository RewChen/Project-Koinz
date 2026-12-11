// ORDER_CHAT_SPEC Part C — รูปเกมที่แอดมินอัปโหลด แสดงทุกจุดที่บอกว่าเป็นเกมอะไร (ตาราง C2)
// ใช้รูปทดสอบที่สร้างเอง (สี่เหลี่ยมสีล้วน) · ลบรูปทิ้งตอนจบ ภาพหน้าจอของเทสอื่นจะไม่เปลี่ยน
const path = require('node:path');
const { test, expect, inPage, newMember, memberHeaders, adminLogin, openAdmin, sql, mock } = require('../fixtures');
const { solidPng } = require('../../test/png');

const UID = '123456789';
const orderUrl = (o) => `order.html?id=${o.id}&t=${o.token}`;
const SLUGS = ['rov', 'valorant', 'free-fire'];

async function adminHeaders(request) {
  return { authorization: `Bearer ${await adminLogin(request)}` };
}
async function putCover(request, slug, rgb) {
  const res = await request.put(`/api/admin/games/${slug}/cover`, {
    headers: { ...(await adminHeaders(request)), 'content-type': 'application/octet-stream' },
    data: solidPng(64, rgb),
  });
  expect(res.status(), await res.text()).toBe(200);
}
async function newOrder(request) {
  const res = await request.post('/api/orders', { data: { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: UID } }, headers: await memberHeaders(request) });
  expect(res.status()).toBe(201);
  return res.json();
}
const getStatus = async (request, o) => (await (await request.get(`/api/orders/${o.id}?t=${o.token}`)).json()).status;
const setStatus = async (request, o, status) => {
  expect((await request.post(`/api/admin/orders/${o.id}/status`, { headers: await adminHeaders(request), data: { status } })).status()).toBe(200);
};

// รูปในกล่องนี้โหลดสำเร็จจริง (ไม่ใช่ตัวอักษรสำรอง)
async function expectLoaded(locator) {
  const img = locator.locator('.gicon img, .cover img').filter({ visible: true }).first();
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
}

const shot = (locator, name) =>
  expect.soft(locator).toHaveScreenshot(`${name}.png`, {
    animations: 'disabled',
    stylePath: path.join(__dirname, 'screenshot.css'),
    maxDiffPixelRatio: 0.002,
  });

test.use({ contextOptions: { reducedMotion: 'reduce' } });

test.describe.serial('รูปเกม', () => {
  test.afterAll(async ({ playwright, baseURL }) => {
    const request = await playwright.request.newContext({ baseURL });
    const headers = await adminHeaders(request);
    for (const slug of SLUGS) await request.delete(`/api/admin/games/${slug}/cover`, { headers });
    await request.dispose();
  });

  test('C1 แอดมินอัปโหลดรูปจากหน้าเกมและราคา เห็นตัวอย่าง · ไฟล์ SVG ถูกปฏิเสธ', async ({ context }) => {
    const admin = await openAdmin(context);
    await admin.getByRole('tab', { name: 'เกมและราคา' }).click();
    const row = admin.locator('#gcovers li', { hasText: 'Garena RoV' });
    await expect(row).toContainText('ยังไม่มีรูป');

    await row.getByLabel('อัปโหลดรูปเกม Garena RoV').setInputFiles({
      name: 'rov.svg', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    });
    await expect(admin.locator('#gcerr')).toHaveText('รองรับเฉพาะไฟล์ PNG, JPEG หรือ WebP');

    await row.getByLabel('อัปโหลดรูปเกม Garena RoV').setInputFiles({ name: 'rov.png', mimeType: 'image/png', buffer: solidPng(64, [200, 40, 60]) });
    await expect(admin.locator('#gcerr')).toHaveText('อัปโหลดรูป Garena RoV แล้ว');
    await expect(row).toContainText('PNG');
    await expectLoaded(row);
  });

  test('C2 หน้าแรก: ชิปเลือกเกม · หัวหน้าเติมเกม (คอม) · สรุปก่อนจ่าย · ชิป "เร็ว ๆ นี้"', async ({ page, request }) => {
    await putCover(request, 'valorant', [30, 80, 200]);
    await putCover(request, 'free-fire', [240, 150, 30]);
    await page.goto('./?game=rov');
    await expect(page.locator('.pack').first()).toBeVisible();
    await expectLoaded(page.locator('.chip[data-slug="rov"]'));
    await expectLoaded(page.locator('.chip[data-slug="valorant"]'));
    await expectLoaded(page.locator('.co-sum'));
    await expect(page.locator('.chip.soon', { hasText: 'Free Fire' }).locator('.cover img')).toBeVisible();
    const desktop = page.viewportSize().width >= 900;
    if (desktop) await expectLoaded(page.locator('.title-row'));
    await page.evaluate(() => document.fonts.ready);
    await shot(page.locator('#games'), 'cover-chips');
    await shot(page.locator('.co-sum'), 'cover-summary');
    if (desktop) await shot(page.locator('.title-row'), 'cover-title');
  });

  test('C2 หน้าออเดอร์ทุกสถานะ: รอจ่าย · หมดเวลา · กำลังเติม · เติมไม่สำเร็จ', async ({ page, request }) => {
    await putCover(request, 'rov', [200, 40, 60]);
    const desktop = page.viewportSize().width >= 900;
    let o = await newOrder(request);
    await page.goto(orderUrl(o));
    const pay = page.locator(desktop ? '.uid-panel' : '.uid-card');
    await expectLoaded(pay);
    await shot(pay.locator(desktop ? '.kv' : '.g-line').first(), 'cover-order-pay');

    o = await newOrder(request);
    sql(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = '${o.id}'`);
    await expect.poll(() => getStatus(request, o), { timeout: 10000 }).toBe('expired');
    await page.goto(orderUrl(o));
    await expectLoaded(page.locator('.sum-card'));
    await shot(page.locator('.sum-card .g-line'), 'cover-order-expired');

    o = await newOrder(request);
    expect((await request.post(`/api/orders/${o.id}/notify`, { data: { t: o.token } })).status()).toBe(200);
    await page.goto(orderUrl(o));
    await expectLoaded(page.locator('.status-hero'));
    await shot(page.locator('.hero-game'), 'cover-order-status');

    await mock.mode('fail');
    try {
      o = await newOrder(request);
      await setStatus(request, o, 'paid');
      await expect.poll(() => getStatus(request, o), { timeout: 20000 }).toBe('refund_needed');
    } finally {
      await mock.mode('ok');
    }
    await page.goto(orderUrl(o));
    await expectLoaded(page.locator('.info-card'));
    await shot(page.locator('.info-card .kv').first(), 'cover-order-refund');
  });

  // ใส่รูปเองทุกเทสหลัง C1: เทสก่อนหน้าล้ม → Playwright เริ่ม worker ใหม่ → afterAll ลบรูปไปแล้ว
  test('C2 ออเดอร์ของฉันในหน้าบัญชี', async ({ page, request }) => {
    await putCover(request, 'rov', [200, 40, 60]);
    await newMember(page);
    const r = await inPage(page, 'api/orders', { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: UID } });
    expect(r.status).toBe(201);
    await page.goto('account.html');
    const list = page.locator(page.viewportSize().width >= 900 ? '.orders-d' : '.orders-m');
    await expectLoaded(list);
    await shot(list.locator('.gicon').first(), 'cover-account');
  });

  test('C2 รายการออเดอร์และรายละเอียดในหลังบ้าน', async ({ context, request }) => {
    await putCover(request, 'rov', [200, 40, 60]);
    const o = await newOrder(request);
    const admin = await openAdmin(context);
    await admin.locator('.filter', { hasText: 'ทั้งหมด' }).click();
    await admin.locator('#q').fill(o.id);
    await expect(admin.locator('#count')).toHaveText('1 รายการ');
    await expectLoaded(admin.locator(`tr[data-row="${o.id}"]`));
    await admin.locator(`[data-open="${o.id}"]`).click();
    await expectLoaded(admin.locator('#detail .player-box'));
  });

  test('รูปโหลดไม่ได้ → ตัวอักษรบนสีเกม · ลบรูปแล้วกลับเป็นตัวอักษร', async ({ page, request }) => {
    await page.route(/\/img\/games\/rov\?v=/, (route) => route.fulfill({ status: 404, body: '' }));
    await page.goto('./?game=rov');
    const chip = page.locator('.chip[data-slug="rov"] .cover');
    await expect(chip.locator('b')).toHaveText('G');
    await expect(chip.locator('img')).toHaveCount(0);
    await expect(page.locator('.co-sum .gicon img')).toHaveCount(0);
    await page.unroute(/\/img\/games\/rov\?v=/);

    expect((await request.delete('/api/admin/games/rov/cover', { headers: await adminHeaders(request) })).status()).toBe(200);
    await page.goto('./?game=rov');
    await expect(page.locator('.pack').first()).toBeVisible();
    await expect(page.locator('.chip[data-slug="rov"] .cover img')).toHaveCount(0);
  });
});
