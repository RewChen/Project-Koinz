// E2E_TEST_SPEC Phase 1 — เส้นทางหลัก: ลูกค้าและแอดมินกดเว็บจริงตั้งแต่ต้นจนจบ
const crypto = require('node:crypto');
const { test, expect, createOrder, newMember, openAdmin, signWebhook, mock, setGameFlags } = require('../fixtures');
const { decodeQr, parseTlv, crc16 } = require('../qr');

// สั่งซื้อต้องล็อกอิน → ออเดอร์อยู่ในบัญชี เปิดด้วย session ไม่มี token ในลิงก์
const ORDER_URL = /\/order\.html\?id=KZ[^&]+$/;
const PASSWORD = () => `Pw-${crypto.randomBytes(18).toString('base64url')}`;

const orderIdOf = (page) => new URL(page.url()).searchParams.get('id');
// หน้า order วาดสองชุด (มือถือ/คอม) — เลือกชุดที่มองเห็นจริง
const visible = (page, selector) => page.locator(selector).filter({ visible: true });
// ปุ่มจ่ายบนมือถือเป็นวงกลมชื่อ "ไปหน้าชำระเงิน" บนคอมเป็น "ไปชำระเงิน"
const payButton = (page) => page.getByRole('button', { name: /^ไป(หน้า)?ชำระเงิน/ });
const getOrder = async (request, { id, token }) => (await request.get(`/api/orders/${id}?t=${token}`)).json();
const topups = async () => (await mock.calls()).filter((c) => c.path === '/topups');

async function openGame(page, slug) {
  await page.goto('/');
  await page.locator(`#games .chip[data-slug="${slug}"]`).click();
  await expect(page.locator(`#games .chip[data-slug="${slug}"]`)).toHaveAttribute('aria-pressed', 'true');
}

test.beforeEach(async () => mock.mode('ok'));

test('1.1 ลูกค้าซื้อ RoV: เลือกเกม → UID → ตรวจชื่อ → แพ็ก → ต้องเข้าสู่ระบบ → กลับมาที่เดิม → หน้า QR', async ({ page }) => {
  await openGame(page, 'rov');
  await page.getByRole('textbox', { name: 'OpenID' }).fill('123456789');
  await page.getByRole('button', { name: 'ตรวจสอบชื่อในเกม' }).click();
  await expect(page.locator('#help')).toContainText('ชื่อในเกม: E2E 123456789');

  await page.getByRole('radio', { name: /^คูปอง 70 ฿/ }).click();
  await expect(page.locator('#total')).toHaveText('฿69');
  // ยังไม่ได้ล็อกอิน → ไปหน้าเข้าสู่ระบบ (จำเกมไว้ใน ?next=)
  await payButton(page).click();
  await expect(page).toHaveURL(/\/login\.html\?next=%2F%3Fgame%3Drov$/);

  // สมัครสมาชิกจากหน้าเดียวกัน → กลับมาที่ RoV พร้อมแพ็กและ UID ที่เลือกไว้ (ไม่กดจ่ายแทน)
  await page.goto(`signup.html${new URL(page.url()).search}`);
  await page.locator('#email').fill(`shopper@${crypto.randomBytes(6).toString('hex')}.e2e.test`);
  await page.locator('#password').fill(PASSWORD());
  await page.locator('#terms').check();
  await page.locator('#go').click();
  await expect(page).toHaveURL(/\/\?game=rov$/);
  await expect(page.getByRole('radio', { name: /^คูปอง 70 ฿/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('textbox', { name: 'OpenID' })).toHaveValue('123456789');
  await expect(page.locator('#total')).toHaveText('฿69');
  await payButton(page).click();

  await expect(page).toHaveURL(ORDER_URL);
  const id = orderIdOf(page);
  await expect(visible(page, '.order-ref')).toHaveText(`ออเดอร์ ${id}`);
  await expect(visible(page, 'img[alt="QR PromptPay ยอด ฿69"]')).toBeVisible();
  await expect(visible(page, '.amount')).toHaveText('฿69');
  await expect(visible(page, '.uid-big')).toHaveText('123456789');
  await expect(page.getByText('ชื่อในเกม: E2E 123456789').filter({ visible: true })).toBeVisible();

  // นับถอยหลังเดินจริง
  const left = visible(page, '.left');
  await expect(left).toHaveText(/^[45]:\d\d$/); // QR อยู่ได้ 5 นาที
  const first = await left.textContent();
  await expect(left).not.toHaveText(first);
});

test('1.2 QR บนจอเป็น PromptPay ที่ถูกต้อง: ผู้รับ ยอด และ CRC', async ({ page, request }) => {
  expect(crc16('123456789')).toBe('29B1'); // ตัวคิด CRC ของเทสเองต้องถูกก่อน
  const order = await createOrder(request, 'rov', 'rov-2', { uid: '123456789' });
  await page.goto(`order.html?id=${order.id}&t=${order.token}`);

  const payload = await decodeQr(visible(page, 'img[alt^="QR PromptPay"]'));
  const tags = parseTlv(payload);
  expect(tags['00']).toBe('01');
  expect(tags['01']).toBe('12'); // QR ใช้ครั้งเดียว (มียอด)
  expect(parseTlv(tags['29'])).toEqual({ '00': 'A000000677010111', '01': '0066000000000' }); // PROMPTPAY_ID ทดสอบ 0000000000
  expect(tags['53']).toBe('764');
  expect(tags['54']).toBe('69.00');
  expect(tags['58']).toBe('TH');
  expect(payload.slice(-8, -4)).toBe('6304');
  expect(tags['63']).toBe(crc16(payload.slice(0, -4)));
});

test('1.3 แจ้งโอน → แอดมินยืนยัน → หน้าลูกค้าเปลี่ยนเองจนสำเร็จ', async ({ page, context, request }) => {
  await mock.mode('slow'); // เห็นสถานะ "กำลังเติม" คั่นก่อนสำเร็จ
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  await page.goto(`order.html?id=${order.id}&t=${order.token}`);
  await page.evaluate(() => (window.notReloaded = true));

  await visible(page, 'button.notify').click();
  await expect(page.getByRole('heading', { name: 'ได้รับแจ้งโอนแล้ว' })).toBeVisible();
  expect((await getOrder(request, order)).status).toBe('paid_pending_review');

  const admin = await openAdmin(context);
  await admin.locator(`#rows tr[data-row="${order.id}"]`).getByRole('button', { name: 'ยืนยันยอดเข้าแล้ว' }).click();
  await expect(admin.locator('#flash')).toContainText(order.id);

  // เวลารอสั้นกว่ารอบ poll สำรอง (10 วิ) — ต้องมาจาก SSE
  await expect(page.getByRole('heading', { name: 'กำลังเติมเข้าเกม' })).toBeVisible({ timeout: 2500 });
  await expect(page.getByRole('heading', { name: 'เติมสำเร็จแล้ว' })).toBeVisible({ timeout: 6000 });
  expect(await page.evaluate(() => window.notReloaded)).toBe(true);
  expect((await getOrder(request, order)).status).toBe('completed');
});

test('1.4 จ่ายผ่าน webhook → paid → เรียก supplier ครั้งเดียว → completed', async ({ request }) => {
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '987654321' });
  const res = await request.post('/api/webhooks/payment', signWebhook({ orderId: order.id, amount: 35, paymentRef: crypto.randomUUID() }));
  expect(res.status()).toBe(200);

  await expect.poll(async () => (await getOrder(request, order)).status, { timeout: 15000 }).toBe('completed');
  const history = (await getOrder(request, order)).history.map((h) => h.status);
  expect(history).toEqual(['pending_payment', 'paid', 'processing', 'completed']);

  const calls = await topups();
  expect(calls).toHaveLength(1);
  expect(calls[0].body).toEqual({ sku: 'ROV-1', player: { uid: '987654321' }, reference: order.id });
  expect(calls[0]).toMatchObject({ idempotencyKey: order.id, authorization: 'Bearer test-key' });
});

// ---------- 1.5 เกมที่มีฟิลด์พิเศษ ----------
async function expectFieldError(page, field, message) {
  await payButton(page).click();
  await expect(page.locator('#co-err')).toHaveText(message);
  await expect(page.locator(`.capsule[data-field="${field}"]`)).toHaveClass(/invalid/);
  await expect(page).not.toHaveURL(/order\.html/);
}

async function expectOrdered(page, shown) {
  await payButton(page).click();
  await expect(page).toHaveURL(ORDER_URL);
  await expect(visible(page, '.uid-big')).toHaveText(shown);
}

// ร้านเปิดขายแค่ RoV + VALORANT: เคสช่องข้อมูลหลายแบบของ ML/Genshin เปิดสองเกมนี้เฉพาะช่วงเทส (workers: 1)
test.describe('1.5 เกมที่ปิดขายอยู่ (เปิดเฉพาะช่วงเทส)', () => {
  const GAMES = ['mobile-legends', 'genshin-impact'];
  test.beforeAll(async ({ playwright }, info) => {
    for (const slug of GAMES) await setGameFlags(playwright, info.project.use.baseURL, slug, { active: true });
  });
  test.afterAll(async ({ playwright }, info) => {
    for (const slug of GAMES) await setGameFlags(playwright, info.project.use.baseURL, slug, { active: false });
  });

  test('1.5 Mobile Legends: User ID + Zone ID', async ({ page }) => {
    await newMember(page);
    await openGame(page, 'mobile-legends');
    const uid = page.getByRole('textbox', { name: 'User ID' });
    const zone = page.getByRole('textbox', { name: 'Zone ID' });
    await uid.fill('12ab');
    await zone.fill('1234');
    await expectFieldError(page, 'uid', 'ใส่เฉพาะตัวเลข');
    await uid.fill('123456789');
    await zone.fill('12');
    await expectFieldError(page, 'zone', 'ใส่เฉพาะตัวเลข 3–6 หลัก');
    await zone.fill('1234');
    await expectOrdered(page, '123456789 (1234)');
  });

  test('1.5 Genshin Impact: UID + เซิร์ฟเวอร์แบบเลือก', async ({ page }) => {
    await newMember(page);
    await openGame(page, 'genshin-impact');
    const uid = page.getByRole('textbox', { name: 'UID' });
    await uid.fill('123');
    await expectFieldError(page, 'uid', 'UID ต้องเป็นตัวเลข 9–10 หลัก');
    await uid.fill('800000001');
    await expectFieldError(page, 'server', 'กรุณาเลือกเซิร์ฟเวอร์');
    await page.getByRole('combobox', { name: 'เซิร์ฟเวอร์' }).selectOption('Asia');
    await expectOrdered(page, '800000001 (Asia)');
  });
});

test('1.5 VALORANT: Riot ID แบบ ชื่อ#แท็ก', async ({ page }) => {
  await newMember(page);
  await openGame(page, 'valorant');
  const riot = page.getByRole('textbox', { name: 'Riot ID' });
  await riot.fill('Koinz');
  await expectFieldError(page, 'riotId', 'กรอกในรูปแบบ ชื่อ#แท็ก เช่น Koinz#TH1');
  await riot.fill('Koinz#TH1');
  await expectOrdered(page, 'Koinz#TH1');
});

test('1.6 สมาชิกซื้อ: ออเดอร์เข้าบัญชี ผู้เล่นถูกบันทึก และเติม UID ให้ครั้งถัดไป', async ({ page }) => {
  await page.goto('signup.html');
  await page.locator('#email').fill(`shopper@${crypto.randomBytes(6).toString('hex')}.e2e.test`);
  await page.locator('#password').fill(PASSWORD());
  await page.locator('#terms').check();
  await page.locator('#go').click();
  await expect(page).toHaveURL(/account\.html/);

  await openGame(page, 'rov');
  await expect(page.getByRole('link', { name: /^ยอดเงิน ฿/ })).toBeVisible(); // ล็อกอินแล้ว: แถบหัวแสดงยอดเงิน
  await page.getByRole('textbox', { name: 'OpenID' }).fill('555666777');
  await page.getByRole('radio', { name: /^คูปอง 35 ฿/ }).click();
  await payButton(page).click();
  await expect(page).toHaveURL(/\/order\.html\?id=KZ[^&]+$/); // สมาชิก: เปิดด้วย session ไม่มี token ในลิงก์
  const id = orderIdOf(page);

  await page.goto('account.html');
  await expect(page.locator(`a[href*="${id}"]`).filter({ visible: true })).toContainText('Garena RoV · คูปอง 35');
  await expect(page.locator('.player')).toHaveCount(1);
  await expect(page.locator('.player')).toContainText('555666777');

  // ล้างความจำในเครื่อง: ค่าที่เติมให้ต้องมาจากบัญชี ไม่ใช่ localStorage
  await page.evaluate(() => localStorage.clear());
  await page.goto('./?game=rov');
  await expect(page.getByRole('textbox', { name: 'OpenID' })).toHaveValue('555666777');
});

// ---------- 1.7 ปุ่มแชทลอย ----------
async function checkChat(page) {
  const launcher = page.getByRole('button', { name: 'แชทกับแอดมิน', exact: true });
  const panel = page.getByRole('dialog', { name: 'แชทกับแอดมิน' });
  await expect(panel).toBeHidden();
  await launcher.click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('link', { name: 'เริ่มแชทกับแอดมิน' })).toHaveAttribute('href', 'https://line.me/ti/p/~e2e-test');
  return { launcher, panel };
}

async function expectEscCloses(page, { launcher, panel }) {
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(launcher).toBeFocused();
}

test('1.7 ปุ่มแชทหน้าแรก: เปิด → ลิงก์ LINE → Esc ปิดและโฟกัสกลับ', async ({ page, isMobile }) => {
  await page.goto('/');
  if (!isMobile) return expectEscCloses(page, await checkChat(page));
  // มือถือ: แชทอยู่ในเมนู ☰ (ดีไซน์เมนูเบอร์เกอร์) · ปิดแผงแล้วโฟกัสกลับที่ปุ่ม ☰
  const burger = page.getByRole('button', { name: 'เปิดเมนู' });
  await burger.click();
  const panel = await (async () => {
    await page.getByRole('button', { name: 'แชทกับแอดมิน', exact: true }).click();
    const p = page.getByRole('dialog', { name: 'แชทกับแอดมิน' });
    await expect(p).toBeVisible();
    await expect(p.getByRole('link', { name: 'เริ่มแชทกับแอดมิน' })).toHaveAttribute('href', 'https://line.me/ti/p/~e2e-test');
    return p;
  })();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(burger).toBeFocused();
});

test('1.7 ปุ่มแชทลอยหน้าออเดอร์: แสดงเลขออเดอร์ในแผง', async ({ page, request }) => {
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  await page.goto(`order.html?id=${order.id}&t=${order.token}`);
  const chat = await checkChat(page);
  await expect(chat.panel).toContainText(order.id);
  await expectEscCloses(page, chat);
});
