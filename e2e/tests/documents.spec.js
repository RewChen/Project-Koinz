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
