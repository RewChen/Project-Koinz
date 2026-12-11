// บั๊กที่เจอใน Phase 1: ปุ่มแชทลอยบังข้อความเตือน/ปุ่มบนมือถือในตำแหน่งที่เลื่อนหนีไม่ได้
// แก้โดย (เจ้าของร้านเลือก) มือถือย้ายปุ่มขึ้นแถบหัวเป็นไอคอน · จอคอมลอยมุมขวาล่างเหมือนเดิม
const { test, expect, createOrder, newMember } = require('../fixtures');

// ปุ่มแชทลอย (หน้าออเดอร์ที่จ่ายแล้วมีปุ่ม "แชทกับแอดมิน" ใต้การ์ดสถานะอีกปุ่ม — คนละปุ่มกัน)
const launcherOf = (page) => page.getByRole('button', { name: 'แชทกับแอดมิน', exact: true }).and(page.locator('.chat-launch'));

async function newOrderPage(page, request) {
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  await page.goto(`order.html?id=${order.id}&t=${order.token}`);
  return order;
}

// เลื่อนสุดหน้า แล้วคืนพื้นที่ (px²) ที่ปุ่มแชททับ element · ข้อความวัดเฉพาะตัวอักษร ปุ่ม/ลิงก์วัดทั้งปุ่ม
async function coveredByChat(page, locator) {
  await expect(locator).toBeVisible();
  await expect(page.locator('.chat-launch')).toBeAttached();
  // แถบ E2E ไม่มีบนเว็บจริง เอาออกก่อนวัด
  await page.evaluate(() => {
    document.querySelector('.site-banner')?.remove();
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  return locator.evaluate((el) => {
    const chat = document.querySelector('.chat-launch').getBoundingClientRect();
    let rects = [el.getBoundingClientRect()];
    if (!el.matches('a, button')) {
      const range = document.createRange();
      range.selectNodeContents(el);
      rects = [...range.getClientRects()];
    }
    return rects.reduce((sum, r) => {
      const w = Math.min(r.right, chat.right) - Math.max(r.left, chat.left);
      const h = Math.min(r.bottom, chat.bottom) - Math.max(r.top, chat.top);
      return sum + (w > 1 && h > 1 ? Math.round(w * h) : 0);
    }, 0);
  });
}

// แถบหัวหน้าร้านบนมือถือ: ปุ่มแชทซ่อนอยู่ในเมนู ☰ · ☰ อยู่แถวเดียวกับโลโก้/ยอดเงิน กดง่าย ไม่ล้นจอ
async function expectChatInBurger(page) {
  const burger = page.getByRole('button', { name: 'เปิดเมนู' });
  await expect(burger).toBeVisible();
  const layout = await burger.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const others = [...el.closest('.hd-in').querySelectorAll('a, button')]
      .filter((x) => x !== el && x.getBoundingClientRect().width > 0).map((x) => x.getBoundingClientRect());
    return {
      size: Math.min(box.width, box.height),
      oneRow: others.every((r) => r.top < box.bottom && r.bottom > box.top),
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(layout).toMatchObject({ oneRow: true, pageOverflow: 0 });
  expect(layout.size).toBeGreaterThanOrEqual(44);
  await expect(page.locator('.chat-launch')).toHaveCount(1);
  await burger.click();
  await page.getByRole('button', { name: 'แชทกับแอดมิน' }).click();
  const panel = page.getByRole('dialog', { name: 'แชทกับแอดมิน' });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
}

// มือถือ: อยู่แถวเดียวกับหัวหน้าจอ ไม่ลอย กดง่าย (≥44px) ไม่ล้นจอ และยังเปิด/ปิดแผงได้
async function expectInHeader(page) {
  await expect(page.locator('header .chat-launch')).toBeVisible(); // ย้ายปุ่มเกิดหลัง event ปรับจอ/วาดใหม่
  const launcher = launcherOf(page);
  await expect(launcher).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  const layout = await launcher.evaluate((el) => {
    const header = el.closest('header');
    if (!header) return null;
    const box = el.getBoundingClientRect();
    const others = [...header.querySelectorAll('a, button, .order-ref')]
      .filter((x) => x !== el && x.getBoundingClientRect().width > 0)
      .map((x) => x.getBoundingClientRect());
    return {
      position: getComputedStyle(el).position,
      size: Math.min(box.width, box.height),
      oneRow: others.every((r) => r.top < box.bottom && r.bottom > box.top),
      overlaps: others.filter((r) => r.left < box.right - 1 && r.right > box.left + 1).length,
      inScreen: box.left >= 0 && box.right <= document.documentElement.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(layout, 'ปุ่มแชทต้องอยู่ใน <header>').not.toBeNull();
  expect(layout).toMatchObject({ position: 'static', oneRow: true, overlaps: 0, inScreen: true, pageOverflow: 0 });
  expect(layout.size).toBeGreaterThanOrEqual(44);
  await expect(page.locator('.chat-launch')).toHaveCount(1);

  await launcher.click();
  const panel = page.getByRole('dialog', { name: 'แชทกับแอดมิน' });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(launcher).toBeFocused();
}

const PHONES = [{ width: 390, height: 844 }, { width: 360, height: 640 }];

for (const size of PHONES) {
  test.describe(`มือถือ ${size.width}×${size.height}`, () => {
    test.skip(({ isMobile }) => !isMobile, 'ขนาดจอมือถือทดสอบใน project mobile');
    test.use({ viewport: size });

    test('ข้อความเตือนตอนกรอกผิดไม่ถูกบัง', async ({ page }) => {
      await page.goto('./?game=valorant');
      await page.getByRole('textbox', { name: 'Riot ID' }).fill('Koinz');
      await page.getByRole('textbox', { name: 'Riot ID' }).press('Enter');
      const error = page.locator('#co-err');
      await expect(error).toHaveText('กรอกในรูปแบบ ชื่อ#แท็ก เช่น Koinz#TH1');
      expect(await coveredByChat(page, error)).toBe(0);
    });

    test('คำแนะนำท้ายหน้าจ่ายไม่ถูกบัง', async ({ page, request }) => {
      await newOrderPage(page, request);
      expect(await coveredByChat(page, page.locator('.pay-m .o-note'))).toBe(0);
    });

    test('ปุ่มติดต่อร้านในหน้าสถานะไม่ถูกบัง', async ({ page, request }) => {
      await newOrderPage(page, request);
      await page.locator('.pay-m .notify').click();
      expect(await coveredByChat(page, page.getByRole('link', { name: 'ติดต่อร้านทาง LINE' }))).toBe(0);
    });

    test('หน้าแรก: แชทอยู่ในเมนู ☰ (ดีไซน์เมนูเบอร์เกอร์)', async ({ page }) => {
      await page.goto('/');
      await expectChatInBurger(page);
    });

    test('หน้าแรกตอนล็อกอิน: โลโก้ · ยอดเงิน · ☰ แถวเดียว ไม่ล้นจอ', async ({ page }) => {
      await newMember(page);
      await page.goto('/');
      await expect(page.getByRole('link', { name: /^ยอดเงิน ฿/ })).toBeVisible();
      await expectChatInBurger(page);
    });

    test('หน้าออเดอร์: ปุ่มแชทยังอยู่ในแถบหัวหลังสถานะเปลี่ยน (หน้าวาดใหม่)', async ({ page, request }) => {
      const order = await newOrderPage(page, request);
      await expectInHeader(page);
      await page.locator('.pay-m .notify').click();
      await expect(page.getByRole('heading', { name: 'ได้รับแจ้งโอนแล้ว' })).toBeVisible();
      await expectInHeader(page);
      await launcherOf(page).click();
      await expect(page.getByRole('dialog', { name: 'แชทกับแอดมิน' })).toContainText(order.id);
    });

    test('หน้าออเดอร์ที่เปิดไม่ได้: ยังมีปุ่มแชทให้ติดต่อร้าน', async ({ page }) => {
      await page.goto('order.html?id=KZNOTFOUND&t=x');
      await expect(page.getByRole('alert')).toBeVisible();
      await expectInHeader(page);
    });
  });
}

test.describe('จอคอม', () => {
  test.skip(({ isMobile }) => isMobile, 'project desktop');

  const expectFloating = async (page) => {
    const launcher = launcherOf(page);
    await expect(launcher).toContainText('แชทกับแอดมิน');
    await expect(launcher.getByText('แชทกับแอดมิน')).toBeVisible();
    expect(await launcher.evaluate((el) => ({
      fixed: getComputedStyle(el.closest('.chat-widget') || el).position,
      inHeader: !!el.closest('header'),
    }))).toEqual({ fixed: 'fixed', inHeader: false });
  };

  test('หน้าแรก: ปุ่มแชทอยู่ในแถบหัวเป็นไอคอนกลม (ดีไซน์ navbar)', async ({ page }) => {
    await page.goto('/');
    await expectInHeader(page);
  });

  test('ปุ่มแชทลอยมุมขวาล่างเหมือนเดิม และย้ายตามเมื่อปรับขนาดจอ', async ({ page, request }) => {
    await newOrderPage(page, request);
    await expectFloating(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectInHeader(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expectFloating(page);
    await expect(page.locator('.chat-launch')).toHaveCount(1);
  });
});
