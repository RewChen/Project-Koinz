// เช็คว่าสภาพแวดล้อมใช้ทดสอบได้จริง ก่อนเชื่อผลของเคสอื่น (cookie, อีเมลใน log) — webhook + mock อยู่ในเคส 1.4
const { test, expect, inPage, newMember, readMailLink } = require('../fixtures');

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
