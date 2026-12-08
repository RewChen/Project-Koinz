const { test, expect } = require('../fixtures');

test('หน้าแรกเปิดได้: เห็น 2 เกมที่เปิดขาย และกองเหรียญ', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#games .chip[data-slug]')).toHaveCount(2);
  await expect(page.locator('#pile polygon').first()).toBeVisible();
});
