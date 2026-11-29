// ออเดอร์และ UID ของสมาชิกผูกกับบัญชี ไม่ค้างในเครื่องที่ใช้ร่วมกัน
const crypto = require('node:crypto');
const { test, expect, inPage, newMember, createOrder, sql } = require('../fixtures');

const uniqueUid = () => String(crypto.randomInt(1e11, 1e12));
const openId = (page) => page.getByRole('textbox', { name: 'OpenID' });
const mine = (page) => page.locator('#mine-list');
const deviceData = (page) => page.evaluate(() => JSON.stringify(Object.entries(localStorage)));

async function orderByScreen(page, uid) {
  await page.goto('./?game=rov');
  await openId(page).fill(uid);
  await openId(page).press('Enter');
  await page.waitForURL(/order\.html\?id=/);
  await expect(page.locator('img[alt^="QR PromptPay"]').filter({ visible: true })).toBeVisible();
  return new URL(page.url()).searchParams;
}

async function logoutByScreen(page) {
  await page.goto('account.html');
  await page.locator('#logout').click();
  await page.waitForURL((u) => u.pathname === '/');
}

async function openHome(page) {
  await page.goto('./?game=rov');
  await expect(page.locator('.pack').first()).toBeVisible();
}

test('สมาชิกออกจากระบบแล้ว คนใช้เครื่องต่อไม่เห็นออเดอร์และ UID', async ({ page }) => {
  await newMember(page);
  const uid = uniqueUid();
  const params = await orderByScreen(page, uid);
  const id = params.get('id');
  expect(params.get('t'), 'ลิงก์ของสมาชิกไม่ต้องมี token (ประวัติเบราว์เซอร์จะได้เปิดต่อไม่ได้)').toBeNull();
  expect(await deviceData(page)).not.toContain(uid);
  expect(await deviceData(page)).not.toContain(id);
  await logoutByScreen(page);

  await openHome(page);
  await expect(mine(page)).toContainText('ยังไม่มีออเดอร์จากเครื่องนี้');
  await expect(openId(page)).toHaveValue('');
  await page.goto(`order.html?id=${id}`);
  await expect(page.getByRole('alert')).toContainText('ไม่พบออเดอร์');

  await newMember(page); // คนถัดไปล็อกอินในเครื่องเดียวกัน
  await openHome(page);
  await expect(mine(page)).toContainText('ยังไม่มีออเดอร์ในบัญชีนี้');
  await expect(openId(page)).toHaveValue('');
});

test('สมาชิกเห็นออเดอร์ในบัญชีที่หน้าแรก แม้เป็นเครื่องใหม่', async ({ page, browser }) => {
  const who = await newMember(page);
  const placed = (await inPage(page, 'api/orders', { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: uniqueUid() } })).body;

  const other = await (await browser.newContext()).newPage();
  await other.goto('/');
  expect((await inPage(other, 'api/auth/login', who)).status).toBe(200);
  await openHome(other);
  const link = mine(other).locator('a', { hasText: placed.id });
  await expect(link).toHaveAttribute('href', `order.html?id=${placed.id}`);
  await link.click();
  await expect(other.locator('img[alt^="QR PromptPay"]').filter({ visible: true })).toBeVisible();
  await other.context().close();
});

test('ข้อมูลที่ค้างจากก่อนแก้: ออเดอร์ของบัญชีหายจากเครื่อง แต่ของ guest ยังอยู่', async ({ page, request }) => {
  // ออเดอร์ guest เก่าในเครื่องนี้ (สั่งก่อนบังคับล็อกอิน) — ตอนนี้ guest สั่งไม่ได้ จึงสั่งแล้วล้างเจ้าของออก
  await page.goto('/');
  const guest = await createOrder(request, 'rov', 'rov-1', { uid: uniqueUid() });
  sql(`UPDATE orders SET user_id = NULL WHERE id = '${guest.id}'`);
  // ของสมาชิกที่โค้ดเดิมเก็บลงเครื่องไว้
  await newMember(page);
  const uid = uniqueUid();
  const own = (await inPage(page, 'api/orders', { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid } })).body;
  await page.evaluate(({ guest, own, uid }) => {
    const row = (o) => ({ id: o.id, token: o.token, gameName: 'Garena RoV', packageName: 'คูปอง 35', gameSlug: 'rov' });
    localStorage.setItem('koinz_orders', JSON.stringify([row(own), row(guest)]));
    localStorage.setItem('koinz_uid_rov', uid);
    localStorage.setItem('koinz_last_game', 'rov');
  }, { guest, own, uid });

  await logoutByScreen(page);
  await openHome(page);
  await expect(mine(page).locator('a', { hasText: guest.id })).toHaveCount(1);
  await expect(mine(page)).not.toContainText(own.id);
  await expect(openId(page)).toHaveValue('');
  expect(await deviceData(page)).not.toContain(own.token);
});

test('สมาชิกสร้างออเดอร์ใหม่จาก QR หมดอายุ ก็ไม่เก็บลงเครื่อง', async ({ page }) => {
  await newMember(page);
  const old = (await inPage(page, 'api/orders', { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: uniqueUid() } })).body;
  sql(`UPDATE orders SET expires_at = now() - interval '1 second' WHERE id = '${old.id}'`);
  await expect.poll(async () => (await inPage(page, `api/orders/${old.id}`)).body.status, { timeout: 10000 }).toBe('expired');
  await page.goto(`order.html?id=${old.id}`);
  await page.locator('#reorder').click();
  await page.waitForURL((u) => u.searchParams.get('id') !== old.id);
  await expect(page.locator('img[alt^="QR PromptPay"]').filter({ visible: true })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('t')).toBeNull();
  expect(await deviceData(page)).not.toContain(new URL(page.url()).searchParams.get('id'));
});

test('คนที่ไม่ได้ล็อกอินกดจ่าย → ไปหน้าเข้าสู่ระบบ ไม่มีออเดอร์เกิดขึ้นและไม่มีออเดอร์ในเครื่อง', async ({ page }) => {
  const uid = uniqueUid();
  await page.goto('./?game=rov');
  await openId(page).fill(uid);
  await openId(page).press('Enter');
  await page.waitForURL(/\/login\.html\?next=/);
  expect(sql(`SELECT count(*) FROM orders WHERE player_inputs->>'uid' = '${uid}'`)).toBe('0');
  expect(await deviceData(page)).not.toContain('koinz_orders');
});
