// E2E_TEST_SPEC Phase 3 — สมาชิก
const crypto = require('node:crypto');
const { test, expect, inPage, newCredentials, newMember, createOrder, adminLogin, openAdmin, readMailLink, sql, dbDump } = require('../fixtures');

const MSG = {
  badLogin: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง ตรวจแล้วลองใหม่อีกครั้ง',
  locked: 'ลองผิดหลายครั้งเกินไป รอ 15 นาทีแล้วลองใหม่ หรือกด "ลืมรหัสผ่าน?"',
  signupFailed: 'สมัครไม่สำเร็จ ถ้าเคยสมัครด้วยอีเมลนี้แล้ว ลองเข้าสู่ระบบหรือกดลืมรหัสผ่าน',
  terms: 'ต้องยอมรับเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัวก่อนสมัคร',
  termsApi: 'กรุณายอมรับเงื่อนไขการใช้งานและนโยบายความเป็นส่วนตัวก่อนสมัคร',
};
const ACCOUNT = /\/account\.html$/;
const newPassword = () => `Np-${crypto.randomBytes(18).toString('base64url')}`;
const uniqueUid = () => String(crypto.randomInt(1e11, 1e12));

const sessionMember = async (page) => (await inPage(page, 'api/auth/session')).body.member;
const login = (page, email, password) => inPage(page, 'api/auth/login', { email, password });
const sessionCookie = async (context) => (await context.cookies()).find((c) => c.name === 'koinz_sid');
const placeOrder = async (page, uid) =>
  (await inPage(page, 'api/orders', { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid }, idempotencyKey: crypto.randomUUID() })).body;

async function fillLogin(page, { email, password }, query = '') {
  await page.goto(`login.html${query}`);
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('#go').click();
}

async function fillSignup(page, { email, password }, { terms = true, query = '' } = {}) {
  await page.goto(`signup.html${query}`);
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.locator('#terms').setChecked(terms);
  // ปุ่มเป็น aria-disabled ตอนข้อมูลยังไม่ครบ จึงส่งฟอร์มด้วย Enter (ทางของคีย์บอร์ด)
  await page.locator('#password').press('Enter');
}

// เครื่องที่สอง: context ใหม่ที่ล็อกอินบัญชีเดียวกัน
async function secondDevice(browser, who) {
  const context = await browser.newContext();
  const page = await context.newPage();
  expect((await login(page, who.email, who.password)).status).toBe(200);
  return page;
}

// ---------- 3.1 ----------
test('3.1 สมัคร → ออก → เข้า · cookie เป็น HttpOnly + Secure + SameSite', async ({ page, context }) => {
  const who = newCredentials();
  await fillSignup(page, who);
  await expect(page).toHaveURL(ACCOUNT);
  await expect(page.getByRole('heading', { name: 'บัญชีของฉัน' })).toBeVisible();
  expect(await sessionCookie(context)).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax' });
  expect(await page.evaluate(() => document.cookie)).not.toContain('koinz_sid');

  await page.getByRole('button', { name: 'ออกจากระบบ', exact: true }).click();
  await expect(page).toHaveURL('/');
  expect(await sessionCookie(context)).toBeUndefined();
  expect(await sessionMember(page)).toBeNull();

  await fillLogin(page, who);
  await expect(page).toHaveURL(ACCOUNT);
  expect(await sessionMember(page)).toEqual({ email: who.email });
});

// ---------- 3.2 ----------
test('3.2 รหัสอ่อน (สั้น / ยอดฮิต / มีชื่ออีเมล) → ปฏิเสธพร้อมข้อความชัด ทั้งหน้าเว็บและ API', async ({ page }) => {
  const { email } = newCredentials();
  for (const [password, message] of [
    ['Kz7!qp', 'รหัสผ่านต้องยาวอย่างน้อย 10 ตัว'],
    ['password123', 'รหัสผ่านนี้คนใช้กันบ่อย เดาง่าย ลองตั้งรหัสอื่น'],
    [`shopper-${crypto.randomBytes(6).toString('hex')}`, 'รหัสผ่านต้องไม่มีชื่ออีเมลอยู่ในรหัส'],
  ]) {
    await fillSignup(page, { email, password });
    await expect(page.locator('#err')).toHaveText(message);
    await expect(page).toHaveURL(/\/signup\.html$/);
    const api = await inPage(page, 'api/auth/signup', { email, password, acceptTerms: true });
    expect([api.status, api.body.error], password.slice(0, 8)).toEqual([400, message]);
  }
  expect(sql(`SELECT count(*) FROM users WHERE email = '${email}'`)).toBe('0');
});

// ---------- 3.3 ----------
test('3.3 อีเมลซ้ำ → ข้อความไม่ยืนยันว่ามีบัญชี และบัญชีเดิมไม่ถูกแตะ', async ({ page, context }) => {
  const who = await newMember(page);
  await context.clearCookies();
  for (const email of [who.email, who.email.toUpperCase()]) {
    await fillSignup(page, { email, password: newPassword() });
    await expect(page.locator('#err')).toHaveText(MSG.signupFailed);
    await expect(page.locator('#err')).not.toContainText(/มีบัญชีอยู่แล้ว|ถูกใช้|ซ้ำ/);
    expect(await sessionMember(page)).toBeNull();
  }
  expect((await login(page, who.email, who.password)).status).toBe(200);
});

// ---------- 3.4 ----------
test('3.4 รหัสผิด 5 ครั้ง → ล็อก 15 นาทีแม้รหัสถูก · ตอบเหมือนอีเมลที่ไม่มีบัญชี', async ({ page, context }) => {
  const who = await newMember(page);
  await context.clearCookies();
  const ghost = newCredentials().email;
  const answer = async (email, password) => {
    const r = await login(page, email, password);
    return { status: r.status, error: r.body.error, retryAfter: r.body.retryAfter };
  };
  for (let i = 1; i <= 5; i++) {
    const real = await answer(who.email, `wrong-password-${i}`);
    const unknown = await answer(ghost, `wrong-password-${i}`);
    expect([real.status, real.error], `ครั้งที่ ${i}`).toEqual(i < 5 ? [401, MSG.badLogin] : [423, MSG.locked]);
    expect([unknown.status, unknown.error], `อีเมลไม่มีบัญชี ครั้งที่ ${i}`).toEqual([real.status, real.error]);
  }
  for (const email of [who.email, ghost]) {
    const sixth = await answer(email, who.password);
    expect([sixth.status, sixth.error]).toEqual([423, MSG.locked]);
    expect(sixth.retryAfter).toBeGreaterThan(14 * 60);
    expect(sixth.retryAfter).toBeLessThanOrEqual(15 * 60);
  }

  await fillLogin(page, who);
  await expect(page.locator('#err')).toHaveText(MSG.locked);
  await expect(page.locator('#go')).toHaveText(/ลองใหม่ได้ใน 1[45]:\d\d/);
  await expect(page.locator('#go')).toBeDisabled();
  expect(await sessionMember(page)).toBeNull();

  // ครบเวลาแล้วต้องเข้าได้ (เลื่อนเวลาในฐานข้อมูลแทนการรอ 15 นาที)
  sql(`UPDATE users SET locked_until = now() - interval '1 second' WHERE email = '${who.email}'`);
  expect((await login(page, who.email, who.password)).status).toBe(200);
});

// ---------- 3.5 ----------
test('3.5 ลืมรหัส → ลิงก์จากอีเมล → ตั้งใหม่ · ใช้ซ้ำไม่ได้ · ทุกเครื่องเดิมหลุด', async ({ page, browser }) => {
  const who = await newMember(page);
  const phone = await secondDevice(browser, who);

  const other = await (await browser.newContext()).newPage();
  await other.goto('login.html');
  await other.getByRole('link', { name: 'ลืมรหัสผ่าน?' }).click();
  await other.locator('#email').fill(who.email);
  await other.getByRole('button', { name: 'ส่งลิงก์ตั้งรหัสผ่านใหม่' }).click();
  await expect(other.getByRole('heading', { name: 'ตรวจอีเมลของคุณ' })).toBeVisible();
  const link = await readMailLink(who.email);

  const password = newPassword();
  await other.goto(link);
  await expect(other).not.toHaveURL(/token=/); // token ถูกลบจากแถบที่อยู่
  await other.locator('#password').fill(password);
  await other.getByRole('button', { name: 'บันทึกรหัสผ่านใหม่' }).click();
  await expect(other).toHaveURL(ACCOUNT);
  await expect(other.getByText('เปลี่ยนรหัสผ่านเรียบร้อยแล้ว')).toBeVisible();

  for (const device of [page, phone]) {
    expect((await inPage(device, 'api/me')).status).toBe(401);
    await device.goto('account.html');
    await expect(device).toHaveURL(/\/login\.html/);
  }

  const reuse = await (await browser.newContext()).newPage();
  await reuse.goto(link);
  await expect(reuse.getByRole('heading', { name: 'ลิงก์นี้ใช้ไม่ได้แล้ว' })).toBeVisible();
  expect((await login(reuse, who.email, who.password)).status).toBe(401);
  expect((await login(reuse, who.email, password)).status).toBe(200);
});

// ---------- 3.6 ----------
test('3.6 ?next= ไปได้เฉพาะหน้าในเว็บ', async ({ page, context }) => {
  const who = await newMember(page);
  for (const [next, lands] of [
    ['/account.html', '/account.html'],
    ['/terms.html', '/terms.html'],
    ['https://evil.example', '/account.html'],
    ['//evil.example', '/account.html'],
    ['/\\evil.example', '/account.html'],
    ['javascript:alert(1)', '/account.html'],
  ]) {
    await context.clearCookies();
    await fillLogin(page, who, `?next=${encodeURIComponent(next)}`);
    await expect(page, next).toHaveURL(lands);
  }
  // หน้าสมัครใช้กฎเดียวกัน
  for (const [next, lands] of [['/terms.html', '/terms.html'], ['//evil.example', '/account.html']]) {
    await context.clearCookies();
    await fillSignup(page, newCredentials(), { query: `?next=${next}` });
    await expect(page, next).toHaveURL(lands);
  }
});

// ---------- 3.7 ----------
test('3.7 ล็อกอินอยู่แล้วเปิดหน้าเข้าสู่ระบบ/สมัคร → เด้งไปบัญชี', async ({ page }) => {
  await newMember(page);
  for (const url of ['login.html', 'signup.html', 'login.html?next=//evil.example']) {
    await page.goto(url);
    await expect(page, url).toHaveURL('/account.html');
    await expect(page.getByRole('heading', { name: 'บัญชีของฉัน' })).toBeVisible();
  }
});

// ---------- 3.8 ----------
test('3.8 ออกจากทุกอุปกรณ์ → อีกเครื่องหลุดด้วย', async ({ page, browser }) => {
  const who = await newMember(page);
  const phone = await secondDevice(browser, who);
  await phone.goto('account.html');
  await expect(phone.getByRole('heading', { name: 'บัญชีของฉัน' })).toBeVisible();
  // จำนวนอุปกรณ์แสดงเฉพาะจอกว้าง (ดีไซน์) จึงเช็คจาก API
  expect((await inPage(phone, 'api/me')).body.sessionCount).toBe(2);

  await page.goto('account.html');
  await page.getByRole('button', { name: 'ออกจากระบบทุกอุปกรณ์' }).click();
  await expect(page).toHaveURL(/\/login\.html$/);

  expect((await inPage(phone, 'api/me')).status).toBe(401);
  await phone.reload();
  await expect(phone).toHaveURL(/\/login\.html/);
});

// ---------- 3.9 ----------
test('3.9 ลบบัญชี (PDPA): ข้อมูลส่วนตัวหาย ออเดอร์ยังอยู่ในหลังบ้านโดยไม่มีอีเมล', async ({ page, browser, context, request }) => {
  const who = await newMember(page);
  const phone = await secondDevice(browser, who);
  const uid = uniqueUid();
  const order = await placeOrder(page, uid);
  const userId = sql(`SELECT id FROM users WHERE email = '${who.email}'`);
  const count = (table) => sql(`SELECT count(*) FROM ${table} WHERE user_id = '${userId}'`);
  expect([count('saved_players'), count('orders')]).toEqual(['1', '1']);

  await page.goto('account.html');
  await expect(page.locator('#players-slot')).toContainText(uid);
  await page.getByRole('button', { name: 'ลบบัญชี', exact: true }).click();
  await page.locator('#del-pw').fill('not-the-password-1');
  await page.getByRole('button', { name: 'ลบบัญชีถาวร' }).click();
  await expect(page.locator('#del-err')).toHaveText('รหัสผ่านไม่ถูกต้อง');
  expect(await sessionMember(page)).toEqual({ email: who.email });

  await page.locator('#del-pw').fill(who.password);
  await page.getByRole('button', { name: 'ลบบัญชีถาวร' }).click();
  await expect(page).toHaveURL('/');

  expect(await sessionMember(page)).toBeNull();
  expect((await inPage(phone, 'api/me')).status).toBe(401);
  const again = await login(page, who.email, who.password);
  expect([again.status, again.body.error]).toEqual([401, MSG.badLogin]);
  expect([count('saved_players'), count('sessions'), count('password_resets'), count('orders')]).toEqual(['0', '0', '0', '0']);
  expect(dbDump()).not.toContain(who.email); // ไม่เหลืออีเมลเต็มในตารางไหนเลย

  const headers = { authorization: `Bearer ${await adminLogin(request)}` };
  const found = await (await request.get(`/api/admin/orders?q=${uid}`, { headers })).json();
  expect(found.map((o) => o.id)).toEqual([order.id]);
  expect(found[0].userId ?? null).toBeNull();
  const audit = await (await request.get(`/api/admin/orders/${order.id}/audit`, { headers })).json();
  expect(JSON.stringify([found, audit])).not.toContain(who.email);

  const admin = await openAdmin(context);
  await admin.locator('.filter', { hasText: 'ทั้งหมด' }).click();
  await admin.locator(`[data-open="${order.id}"]`).click();
  await expect(admin.locator('#detail')).toContainText(uid);
  await expect(admin.locator('#detail')).not.toContainText('@');
});

// ---------- 3.10 ----------
test('3.10 ออเดอร์ guest เก่าในเครื่อง → สมัคร → ผูกเข้าบัญชีได้เฉพาะของตัวเอง', async ({ page, browser, request }) => {
  // ตอนนี้สั่งซื้อต้องล็อกอิน: จำลองออเดอร์ guest ที่สั่งไว้ก่อนเปลี่ยน (ไม่มีเจ้าของ + อยู่ใน localStorage แบบโค้ดเดิม)
  const placed = await createOrder(request, 'rov', 'rov-1', { uid: uniqueUid() });
  sql(`UPDATE orders SET user_id = NULL WHERE id = '${placed.id}'`);
  const order = { id: placed.id, token: placed.token };
  await page.goto('./?game=rov');
  await page.evaluate((o) => {
    localStorage.setItem('koinz_orders', JSON.stringify([{ ...o, gameName: 'Garena RoV', packageName: 'คูปอง 35', gameSlug: 'rov' }]));
  }, order);

  const stranger = await (await browser.newContext()).newPage();
  await newMember(stranger);
  const claim = async (device, item) => (await inPage(device, 'api/me/orders/claim', { orders: [item] })).body.claimed;
  const myOrderIds = async (device) => (await inPage(device, 'api/me/orders')).body.map((o) => o.id);
  // รู้เลขออเดอร์แต่ไม่มี token → ผูกไม่ได้ (ทั้งที่ยังไม่มีเจ้าของ)
  expect(await claim(stranger, { id: order.id, token: crypto.randomBytes(16).toString('hex') })).toEqual([]);

  await fillSignup(page, newCredentials());
  await expect(page).toHaveURL(ACCOUNT);
  await expect(page.getByText('พบ 1 ออเดอร์ที่สั่งจากเครื่องนี้ก่อนเข้าสู่ระบบ')).toBeVisible();
  expect(await myOrderIds(page)).toEqual([]);
  await page.getByRole('button', { name: 'เพิ่มเข้าบัญชี' }).click();
  await expect(page.locator('#live')).toHaveText('เพิ่ม 1 ออเดอร์เข้าบัญชีแล้ว');
  await expect(page.locator('#claim')).toHaveCount(0);
  expect(await myOrderIds(page)).toEqual([order.id]);

  // มีเจ้าของแล้ว: ถึง token ถูกก็แย่งไม่ได้
  expect(await claim(stranger, order)).toEqual([]);
  expect(await myOrderIds(stranger)).toEqual([]);
  expect((await inPage(stranger, `api/orders/${order.id}`)).status).not.toBe(200);
});

// ---------- 3.11 ----------
test('3.11 ไม่ติ๊กยอมรับเงื่อนไข → สมัครไม่ได้ · บัญชีเก็บ TERMS_VERSION', async ({ page }) => {
  const who = newCredentials();
  await fillSignup(page, who, { terms: false });
  await expect(page.locator('#err')).toHaveText(MSG.terms);
  await expect(page).toHaveURL(/\/signup\.html$/);
  for (const acceptTerms of [undefined, false, 'true', 1]) {
    const r = await inPage(page, 'api/auth/signup', { ...who, acceptTerms });
    expect([r.status, r.body.error], String(acceptTerms)).toEqual([400, MSG.termsApi]);
  }
  expect(sql(`SELECT count(*) FROM users WHERE email = '${who.email}'`)).toBe('0');

  await page.locator('#terms').check();
  await page.locator('#go').click();
  await expect(page).toHaveURL(ACCOUNT);
  expect(sql(`SELECT terms_version, terms_accepted_at IS NOT NULL FROM users WHERE email = '${who.email}'`)).toBe('2026-11|t');
});
