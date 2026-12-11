// ORDER_CHAT_SPEC Part A + B — แชทในออเดอร์ (ลูกค้า ↔ แอดมิน) + ลิงก์ Discord ของร้าน
// ลูกค้าแจ้งโอน → พิมพ์ถาม → แอดมินเห็นในแท็บแชท → ตอบ → ลูกค้าเห็นทันที (SSE) → แอดมินเติมสำเร็จ → ข้อความระบบ
const path = require('node:path');
const { test, expect, createOrder, openAdmin, sql } = require('../fixtures');

const visible = (page, selector) => page.locator(selector).filter({ visible: true });
const orderUrl = (o) => `order.html?id=${o.id}&t=${o.token}`;
const XSS = '<img src=x onerror="window.__xss=1">ลิงก์ https://evil.example';

test.use({ contextOptions: { reducedMotion: 'reduce' } });

// เปิดแชท: มือถือกดปุ่มใต้การ์ดสถานะ (แผงเต็มจอ) · คอมอยู่คอลัมน์ขวาอยู่แล้ว
async function chatPanel(page, desktop) {
  if (!desktop) await visible(page, '.oc-open').click();
  const panel = page.locator('.ochat');
  await expect(panel).toBeVisible();
  return panel;
}

const shot = (page, locator, name) =>
  expect.soft(locator).toHaveScreenshot(`${name}.png`, {
    animations: 'disabled',
    stylePath: path.join(__dirname, 'screenshot.css'),
    mask: [page.locator('.ochat time'), page.locator('.oc-title small'), page.locator('.order-ref')],
    maskColor: '#c9c9c4',
    maxDiffPixelRatio: 0.002,
  });

test('A แชทในออเดอร์: ลูกค้าถาม → แอดมินตอบ → เห็นทันที → เติมสำเร็จ → ข้อความระบบ', async ({ page, context, request }, info) => {
  const desktop = info.project.name.includes('desktop');
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  await page.goto(orderUrl(order));

  // ยังไม่จ่าย → ไม่มีแชทในหน้า
  await expect(page.locator('.ochat, .oc-open')).toHaveCount(0);

  await visible(page, 'button.notify').click();
  await expect(page.getByRole('heading', { name: 'ได้รับแจ้งโอนแล้ว' })).toBeVisible();
  const panel = await chatPanel(page, desktop);
  await expect(panel.locator('.oc-msg.system').first()).toHaveText(/ได้รับแจ้งโอนแล้ว แอดมินกำลังตรวจยอด/);
  await expect(panel).toContainText('อย่าส่งรหัสผ่านหรือข้อมูลบัตรในแชท');

  // ตัวนับ + Enter ส่ง · Shift+Enter ขึ้นบรรทัด
  const input = panel.getByLabel('ข้อความถึงแอดมิน');
  await input.fill('โอนแล้วครับ');
  await expect(panel.locator('.oc-count')).toHaveText('11/500');
  await input.press('Shift+Enter');
  await input.pressSequentially('ช่วยเช็คให้หน่อย');
  await input.press('Enter');
  const mine = panel.locator('.oc-msg.me .oc-text');
  await expect(mine.last()).toHaveText('โอนแล้วครับ\nช่วยเช็คให้หน่อย');
  await expect(input).toHaveValue('');

  // ข้อความที่มีแท็ก HTML / ลิงก์ → แสดงเป็นตัวหนังสือ ไม่มีลิงก์ให้กด
  await input.fill(XSS);
  await panel.getByRole('button', { name: 'ส่งข้อความ' }).click();
  await expect(mine.last()).toHaveText(XSS);
  await expect(panel.locator('.oc-list img, .oc-list a')).toHaveCount(0);

  // แอดมิน: ตัวนับที่หัวแท็บ → เธรด → ตอบด้วยข้อความตอบด่วน
  const admin = await openAdmin(context);
  const tab = admin.getByRole('tab', { name: /แชท/ });
  await expect(admin.locator('#chat-count')).toBeVisible({ timeout: 15000 });
  await tab.click();
  const thread = admin.locator(`[data-thread="${order.id}"]`);
  await expect(thread.locator('.th-unread')).toHaveText('2');
  await expect(thread.locator('.th-last')).toHaveText(XSS);
  await thread.click();
  const msgs = admin.locator('#ca-msgs');
  await expect(msgs.locator('.oc-msg.admin .oc-text').last()).toHaveText(XSS);
  await expect(msgs.locator('img, a')).toHaveCount(0);
  await expect(thread.locator('.th-unread')).toHaveCount(0);
  await expect(admin.locator('#chat-count')).toBeHidden();
  expect(await admin.evaluate(() => window.__xss)).toBeUndefined();

  await admin.getByRole('button', { name: 'รับทราบครับ กำลังเติมให้ รอสักครู่' }).click();
  await admin.getByLabel('ข้อความตอบลูกค้า').press('Enter');
  await expect(msgs.locator('.oc-msg.me .oc-text').last()).toHaveText('รับทราบครับ กำลังเติมให้ รอสักครู่');

  // ลูกค้าเห็นคำตอบทันที (SSE — สั้นกว่ารอบ poll สำรอง 10 วิ) โดยไม่โหลดหน้าใหม่
  await page.evaluate(() => (window.notReloaded = true));
  await expect(panel.locator('.oc-msg.admin .oc-text').last()).toHaveText('รับทราบครับ กำลังเติมให้ รอสักครู่', { timeout: 3000 });
  await expect(panel.locator('.oc-msg.admin .oc-who').last()).toHaveText('แอดมิน');

  // แอดมินยืนยันยอดจากหน้าเธรด → เติมอัตโนมัติจนสำเร็จ → ข้อความระบบในแชทของลูกค้า
  await admin.locator('#ca-thread').getByRole('button', { name: 'ยืนยันยอดเข้าแล้ว' }).click();
  await expect(page.getByRole('heading', { name: 'เติมสำเร็จแล้ว' })).toBeVisible({ timeout: 15000 });
  const system = panel; // มือถือ: แผงยังเปิดค้างอยู่ระหว่างหน้าวาดสถานะใหม่
  await expect(system.locator('.oc-msg.system').filter({ hasText: 'ยืนยันยอดแล้ว กำลังเติมให้' })).toHaveCount(1);
  await expect(system.locator('.oc-msg.system').filter({ hasText: 'เติมเรียบร้อย ตรวจในเกมได้เลย' })).toHaveCount(1);
  expect(await page.evaluate(() => window.notReloaded)).toBe(true);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  // ออเดอร์จบแล้วแต่แชทยังเปิด (7 วัน) → ยังพิมพ์ได้
  await expect(system.getByLabel('ข้อความถึงแอดมิน')).toBeVisible();

  // ภาพหน้าจอ: ข้อความ "นอกเวลาทำการ" ขึ้นกับเวลาที่รันเทส → ลบทิ้งก่อนถ่าย
  sql(`DELETE FROM order_messages WHERE order_id = '${order.id}' AND kind = 'after_hours'`);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'เติมสำเร็จแล้ว' })).toBeVisible();
  const final = await chatPanel(page, desktop);
  await expect(final.locator('.oc-msg')).toHaveCount(6);
  await shot(page, desktop ? page.locator('.order-split') : final, 'chat-order');
  await admin.reload();
  await admin.getByRole('tab', { name: /แชท/ }).click();
  await admin.locator(`[data-thread="${order.id}"]`).click();
  await expect(admin.locator('#ca-msgs .oc-msg')).toHaveCount(6);
  if (desktop) {
    await admin.locator('#ca-input').blur();
    // เฉพาะเธรด (รายการซ้ายมีเธรดของโปรเจกต์มือถือที่รันก่อนด้วย ขึ้นกับลำดับเทส)
    await expect.soft(admin.locator('#ca-thread')).toHaveScreenshot('chat-admin.png', {
      animations: 'disabled',
      stylePath: path.join(__dirname, 'screenshot.css'),
      mask: [admin.locator('.ca-sum h2'), admin.locator('#ca-msgs time')],
      maskColor: '#c9c9c4',
      maxDiffPixelRatio: 0.002,
    });
  }
});

test('A แชทปิดแล้ว (เกิน 7 วัน) → อ่านได้อย่างเดียว + ปุ่ม LINE/Discord', async ({ page, request }, info) => {
  const desktop = info.project.name.includes('desktop');
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  await page.goto(orderUrl(order));
  await visible(page, 'button.notify').click();
  await expect(page.getByRole('heading', { name: 'ได้รับแจ้งโอนแล้ว' })).toBeVisible();
  // ย้อนเวลาสถานะสุดท้ายในฐานข้อมูล (ไม่มีทางรอจริง 7 วัน)
  const old = new Date(Date.now() - 8 * 86400e3).toISOString();
  sql(`UPDATE orders SET status = 'completed', updated_at = '${old}' WHERE id = '${order.id}';
       INSERT INTO order_history (order_id, status, at, by) VALUES ('${order.id}', 'completed', '${old}', 'admin')`);
  await page.reload();
  const panel = await chatPanel(page, desktop);
  await expect(panel.locator('.oc-closed')).toContainText('แชทของออเดอร์นี้ปิดแล้ว ติดต่อทาง LINE/Discord');
  await expect(panel.getByLabel('ข้อความถึงแอดมิน')).toBeHidden();
  await expect(panel.getByRole('link', { name: 'ติดต่อร้านทาง LINE' })).toHaveAttribute('href', 'https://line.me/ti/p/~e2e-test');
  await expect(panel.getByRole('link', { name: 'Discord ร้าน' })).toHaveAttribute('href', 'https://discord.gg/e2etest');
});

test('B ลิงก์ Discord ร้าน: footer · หน้าเกี่ยวกับร้าน · ปุ่มแชทลอย', async ({ page }) => {
  await page.goto('about.html');
  await expect(page.locator('a.contact-card', { hasText: 'Discord ร้าน' })).toHaveAttribute('href', 'https://discord.gg/e2etest');
  await expect(page.locator('footer').getByRole('link', { name: 'Discord ร้าน' })).toHaveAttribute('href', 'https://discord.gg/e2etest');
  // แผงของปุ่มแชทลอย (มือถือปุ่มอยู่ในเมนู ☰ — ดูแค่ลิงก์ในแผง)
  await page.goto('./');
  const link = page.locator('#chat-panel .chat-discord');
  await expect(link).toHaveAttribute('href', 'https://discord.gg/e2etest');
  await expect(link).not.toHaveAttribute('hidden', '');
  await expect(link).toHaveText('เข้า Discord ร้าน');
});
