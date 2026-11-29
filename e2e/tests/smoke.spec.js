const { test, expect } = require('../fixtures');

test('หน้าแรกเปิดได้: เห็น 6 เกม และกองเหรียญ', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#games .chip')).toHaveCount(6);
  await expect(page.locator('#pile polygon').first()).toBeVisible();
});
