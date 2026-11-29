// SHOP_INFO_SPEC Phase 3: หน้าเอกสารมีสารบัญ (บอร์ด DocDesktop) — คอมกับมือถือคนละแบบ
const { test, expect } = require('../fixtures');

const onlyOn = (name) => test.skip(test.info().project.name !== name, `เคสของจอ ${name}`);

const aside = (page) => page.locator('aside.doc-aside');
const chips = (page) => page.getByRole('navigation', { name: 'เอกสารของร้าน' });
const tocLinks = (page) => page.locator('aside .doc-toc a');
const topOf = (locator) => locator.evaluate((el) => Math.round(el.getBoundingClientRect().top));

const PAGES = [
  { path: 'terms.html', chip: 'เงื่อนไขการใช้งาน' },
  { path: 'privacy.html', chip: 'ความเป็นส่วนตัว' },
];

for (const { path, chip } of PAGES) {
  test(`${path} คอม: ชิปสลับเอกสาร + สารบัญ sticky ที่ไฮไลต์ตามหัวข้อ`, async ({ page }) => {
    onlyOn('desktop');
    await page.setViewportSize({ width: 1280, height: 600 }); // เตี้ยพอให้ต้องเลื่อน
    await page.goto(path);

    await expect(chips(page).getByRole('link')).toHaveText(['เงื่อนไขการใช้งาน', 'ความเป็นส่วนตัว', 'นโยบายคืนเงิน', 'เกี่ยวกับร้าน']);
    await expect(chips(page).locator('[aria-current="page"]')).toHaveText(chip);

    const headings = await page.locator('[data-doc] h2').allTextContents();
    expect(headings.length).toBeGreaterThan(3);
    await expect(tocLinks(page)).toHaveText(headings);
    await expect(tocLinks(page).first()).toHaveAttribute('aria-current', 'location');
    await expect(aside(page).getByRole('link', { name: 'ติดต่อร้าน', exact: true })).toHaveAttribute('href', 'about.html');

    const third = page.locator('[data-doc] h2').nth(2);
    await tocLinks(page).nth(2).click();
    await expect(page).toHaveURL(new RegExp(`#${await third.getAttribute('id')}$`));
    await expect(tocLinks(page).nth(2)).toHaveAttribute('aria-current', 'location');
    await expect(aside(page).locator('[aria-current="location"]')).toHaveCount(1);
    expect(await topOf(aside(page))).toBe(24); // ค้างอยู่กับจอ

    // หัวข้อท้าย ๆ เลื่อนไม่ถึงขอบบน — สุดหน้าต้องได้ข้อสุดท้าย
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(tocLinks(page).last()).toHaveAttribute('aria-current', 'location');
  });

  test(`${path} มือถือ: ไม่มีสารบัญข้าง มีกล่อง "สารบัญ" ใต้หัวข้อแทน`, async ({ page }) => {
    onlyOn('mobile');
    await page.goto(path);
    await expect(aside(page)).toBeHidden();
    await expect(chips(page)).toBeHidden();

    const box = page.locator('details.doc-toc-m');
    await expect(box.locator('summary')).toHaveText('สารบัญ');
    await expect(box.locator('a').first()).toBeHidden();
    await box.locator('summary').click();
    await expect(box.locator('a')).toHaveText(await page.locator('[data-doc] h2').allTextContents());
    await box.locator('a').nth(3).click();
    await expect(page.locator('[data-doc] h2').nth(3)).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });
}

test('terms ข้อ 4 ลิงก์ไปนโยบายคืนเงิน · privacy มีสรุปสั้น', async ({ page }) => {
  await page.goto('terms.html');
  await expect(page.locator('h2#refund + p').getByRole('link', { name: 'นโยบายคืนเงิน' })).toHaveAttribute('href', 'refund.html');
  await page.goto('privacy.html');
  await expect(page.locator('[data-doc] .doc-summary')).toContainText('ไม่ขายข้อมูลให้ใคร');
  await expect(page.locator('[data-doc] .doc-summary')).toBeVisible();
});

// ---------- คืนเงิน / เกี่ยวกับร้าน: เลย์เอาต์เดียวกันบนคอม · มือถือคงตามบอร์ดของตัวเอง ----------
const INFO_PAGES = [
  { path: 'refund.html', chip: 'นโยบายคืนเงิน', ask: 'about.html' },
  { path: 'about.html', chip: 'เกี่ยวกับร้าน', ask: '#contact' }, // หน้าติดต่อคือหน้านี้เอง
];
const background = (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);

for (const { path, chip, ask } of INFO_PAGES) {
  test(`${path} คอม: ชิป + สารบัญ + เนื้อหาในการ์ดขาว`, async ({ page }) => {
    onlyOn('desktop');
    await page.goto(path);
    await expect(chips(page).locator('[aria-current="page"]')).toHaveText(chip);
    await expect(tocLinks(page)).toHaveText(await page.locator('[data-doc] h2').allTextContents());
    await expect(aside(page).locator('.doc-ask a')).toHaveAttribute('href', ask);
    expect(await background(page.locator('[data-doc]'))).toBe('rgb(255, 255, 255)');
    expect(await topOf(page.locator('[data-doc]'))).toBe(await topOf(aside(page)));
  });

  test(`${path} มือถือ: ไม่มีสารบัญ ไม่มีการ์ดครอบ`, async ({ page }) => {
    onlyOn('mobile');
    await page.goto(path);
    await expect(page.locator('[data-doc]')).toBeVisible();
    await expect(aside(page)).toBeHidden();
    await expect(chips(page)).toBeHidden();
    await expect(page.locator('details.doc-toc-m')).toHaveCount(0);
    expect(await background(page.locator('[data-doc]'))).toBe('rgba(0, 0, 0, 0)');
  });
}

test('หน้าคืนเงิน: คอมใช้ "สรุปสั้น" มือถือใช้การ์ด 3 ใบ · ชั่วโมงมาจากค่าร้าน', async ({ page }) => {
  await page.route('**/api/config', async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    config.shop.refundHours = 36;
    await route.fulfill({ response, json: config });
  });
  await page.goto('refund.html');
  const summary = page.locator('[data-doc] .doc-summary');
  const cards = page.locator('.refund-sum');
  if (test.info().project.name === 'desktop') {
    await expect(summary).toContainText('คืนเงินเต็มจำนวนภายใน 36 ชั่วโมง ไปยังบัญชีที่ใช้โอน');
    await expect(cards).toBeHidden();
  } else {
    await expect(cards).toContainText('36 ชม.');
    await expect(summary).toBeHidden();
  }
});

// ---------- SHOP_PHONE ----------
test('เกี่ยวกับร้าน: การ์ด "โทร" กดโทรได้ · ร้านที่ไม่ตั้งเบอร์ไม่มีการ์ด', async ({ page }) => {
  await page.goto('about.html');
  const card = page.locator('main a[data-shop-tel="phone"]');
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('href', 'tel:0812345678');
  await expect(card).toContainText('081-234-5678');

  await page.goto((process.env.SHORT_TTL_URL || 'http://localhost:3101') + '/about.html');
  await expect(page.locator('[data-doc] h1')).toBeVisible();
  await expect(card).toBeHidden();
});
