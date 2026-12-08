// LAUNCH_SUPPLIER_SPEC Part A — เปิดขายแค่ RoV + VALORANT, เกมอื่นเป็นชิป "เร็ว ๆ นี้"
const { test, expect, openAdmin } = require('../fixtures');

test('หน้าแรก: 2 เกมที่เปิดขาย + ชิป "เร็ว ๆ นี้" กดไม่ได้', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#games .chip[data-slug]')).toHaveCount(2);
  const soon = page.locator('#games .chip.soon');
  await expect(soon).toHaveCount(4);
  for (const chip of await soon.all()) await expect(chip).toHaveAttribute('aria-disabled', 'true');
  await expect(page.locator('#title')).toHaveText(/^เติม /);
  const title = await page.locator('#title').textContent();
  await soon.filter({ hasText: 'Mobile Legends' }).click({ force: true }); // aria-disabled: Playwright ไม่ยอมคลิกเอง
  await expect(page.locator('#title')).toHaveText(title);
  await expect(page).not.toHaveURL(/mobile-legends/);
});

test('ลิงก์เก่า ?game=<เกมที่ปิด> → เปิด RoV พร้อมแถบแจ้ง ไม่ขึ้น error', async ({ page }) => {
  await page.goto('/?game=mobile-legends');
  await expect(page.locator('.game-closed')).toHaveText(/เกมนี้ยังไม่เปิดให้บริการ/);
  await expect(page.locator('#games .chip[data-slug="rov"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#title')).toHaveText('เติม Garena RoV');
  await expect(page).toHaveURL(/\?game=rov$/);
  await expect(page.getByRole('alert').filter({ hasText: /\S/ })).toHaveCount(0);
});

test('หลังบ้าน: สวิตช์เปิดขาย → หน้าแรกเห็นเกม · ปิดกลับ → หาย', async ({ page, context }) => {
  const admin = await openAdmin(context);
  await admin.getByRole('tab', { name: 'เกมและราคา' }).click();
  const sw = admin.getByRole('switch', { name: 'Free Fire: เปิดขาย' });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await sw.click();
  await expect(admin.getByRole('switch', { name: 'Free Fire: เปิดขาย' })).toHaveAttribute('aria-checked', 'true');
  try {
    await page.goto('/');
    await expect(page.locator('#games .chip[data-slug="free-fire"]')).toBeVisible();
    await expect(page.locator('#games .chip.soon', { hasText: 'Free Fire' })).toHaveCount(0);
  } finally {
    await admin.getByRole('switch', { name: 'Free Fire: เปิดขาย' }).click();
    await expect(admin.getByRole('switch', { name: 'Free Fire: เปิดขาย' })).toHaveAttribute('aria-checked', 'false');
  }
  await page.goto('/');
  await expect(page.locator('#games .chip[data-slug="free-fire"]')).toHaveCount(0);
  await expect(page.locator('#games .chip.soon', { hasText: 'Free Fire' })).toHaveCount(1);
});
