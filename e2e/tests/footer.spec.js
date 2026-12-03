// SHOP_INFO_SPEC Phase 3 / E2E_TEST_SPEC B1: footer เดียวกันทุกหน้าลูกค้า
const { test, expect, createOrder, newMember } = require('../fixtures');

const SHORT_TTL = process.env.SHORT_TTL_URL || 'http://localhost:3101'; // แอปที่ไม่ตั้งข้อมูลร้าน

const DOCS = [
  ['นโยบายคืนเงิน', 'refund.html'],
  ['เงื่อนไขการใช้งาน', 'terms.html'],
  ['ความเป็นส่วนตัว', 'privacy.html'],
  ['เกี่ยวกับร้าน / ติดต่อ', 'about.html'],
];

const footerOf = (page) => page.locator('footer.site-links');

async function expectFooter(page, path) {
  await page.goto(path);
  const footer = footerOf(page);
  await expect(footer, path).toHaveCount(1);
  for (const [name, href] of DOCS) await expect(footer.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  await expect(footer.getByRole('link', { name: 'LINE', exact: true })).toHaveAttribute('href', 'https://line.me/ti/p/~e2e-test');
  await expect(footer.getByRole('link', { name: 'Facebook', exact: true })).toHaveAttribute('href', 'https://facebook.com/koinz.e2e.test');
  await expect(footer).toContainText('ตอบแชท ทุกวัน 10:00–22:00');
  await expect(footer).toContainText(`© ${new Date().getFullYear()} Koinz`);
}

test('footer ครบทุกหน้าลูกค้า', async ({ page, request }) => {
  for (const path of ['./', 'login.html', 'signup.html', 'forgot.html', 'reset.html', 'about.html', 'refund.html', 'terms.html', 'privacy.html']) {
    await expectFooter(page, path);
  }
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  await expectFooter(page, `order.html?id=${order.id}&t=${order.token}`);
  await newMember(page);
  await expectFooter(page, 'account.html');
});

test('หน้าเอกสารปัจจุบันถูกทำเครื่องหมายใน footer', async ({ page }) => {
  await page.goto('privacy.html');
  await expect(footerOf(page).locator('[aria-current="page"]')).toHaveText('ความเป็นส่วนตัว');
});

test('ร้านที่ไม่ตั้งข้อมูลติดต่อ: ไม่มีแถว LINE / Facebook / เวลาเปล่า ๆ', async ({ page }) => {
  for (const path of ['/', '/about.html']) {
    await page.goto(SHORT_TTL + path);
    const footer = footerOf(page);
    await expect(footer.getByRole('link', { name: 'นโยบายคืนเงิน' })).toBeVisible();
    await expect(footer.getByText('LINE', { exact: true })).toBeHidden();
    await expect(footer.getByText('Facebook', { exact: true })).toBeHidden();
    await expect(footer.getByText('ตอบแชท')).toBeHidden();
  }
});

test('หน้าออเดอร์วาดใหม่หลังแจ้งโอน: footer ยังอยู่และมีอันเดียว', async ({ page, request }) => {
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  await page.goto(`order.html?id=${order.id}&t=${order.token}`);
  await page.locator('button.notify').filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: 'ได้รับแจ้งโอนแล้ว' })).toBeVisible();
  await expect(footerOf(page)).toHaveCount(1);
  await expect(footerOf(page)).toBeVisible();
});

// เลื่อนสุดหน้า แล้วคืนชื่อลิงก์ footer ที่จุดกลางถูกของอื่นทับ
async function coveredLinks(page) {
  await expect(footerOf(page).getByRole('link', { name: 'LINE', exact: true })).toBeVisible();
  await page.evaluate(() => {
    document.querySelector('.site-banner')?.remove();
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  return footerOf(page).locator('a').evaluateAll((links) =>
    links
      .filter((a) => a.getClientRects().length)
      .filter((a) => {
        const r = a.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !hit || !a.contains(hit);
      })
      .map((a) => a.textContent.trim())
  );
}

test('เลื่อนสุดหน้าแล้วลิงก์ footer ไม่ถูกปุ่มแชทหรือแถบล่างบัง', async ({ page, request }) => {
  await page.goto('./?game=rov');
  await expect(page.locator('.chat-launch')).toBeAttached();
  expect(await coveredLinks(page)).toEqual([]);
  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  await page.goto(`order.html?id=${order.id}&t=${order.token}`);
  await expect(page.locator('.chat-launch')).toBeAttached();
  expect(await coveredLinks(page)).toEqual([]);
});
