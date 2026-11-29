// เช็คว่าสภาพแวดล้อมใช้ทดสอบได้จริง ก่อนเชื่อผลของเคสอื่น (cookie, อีเมลใน log, webhook, mock)
const crypto = require('node:crypto');
const { test, expect, inPage, newMember, createOrder, signWebhook, readMailLink, mock } = require('../fixtures');

test('เบราว์เซอร์เก็บ cookie Secure ของสมาชิกบน http://localhost', async ({ page, context }) => {
  const { email } = await newMember(page);
  const sid = (await context.cookies()).find((c) => c.name === 'koinz_sid');
  expect(sid).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax' });
  const session = await page.evaluate(async () => (await fetch('api/auth/session')).json());
  expect(session.member).toEqual({ email });
});

test('อ่านลิงก์ตั้งรหัสใหม่จาก log ของแอปได้', async ({ page, baseURL }) => {
  const { email } = await newMember(page);
  expect((await inPage(page, 'api/auth/forgot', { email })).status).toBe(200);
  expect(await readMailLink(email)).toContain(`${baseURL}/reset.html#token=`);
});

test('สั่ง → webhook → mock supplier ถูกเรียกครั้งเดียว → completed', async ({ request }) => {
  await mock.mode('ok');
  const { id, token } = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  const paid = await request.post('/api/webhooks/payment', signWebhook({ orderId: id, amount: 35, paymentRef: crypto.randomUUID() }));
  expect(paid.status()).toBe(200);

  await expect
    .poll(async () => (await (await request.get(`/api/orders/${id}?t=${token}`)).json()).status, { timeout: 15000 })
    .toBe('completed');

  const topups = (await mock.calls()).filter((c) => c.path === '/topups');
  expect(topups).toHaveLength(1);
  expect(topups[0].body).toEqual({ sku: 'ROV-1', player: { uid: '123456789' }, reference: id });
});
