// เติมเงินเข้ากระเป๋า: พร้อมเพย์ (QR ยอดรวมสตางค์ → webhook เงินเข้า) · คูปอง · เมนูบัญชี
const { test, expect, newMember, adminLogin, signWebhook } = require('../fixtures');

test('พร้อมเพย์: สร้าง QR ยอดมีสตางค์ → เงินเข้า (webhook) → หน้าเปลี่ยนเป็นเติมสำเร็จเอง', async ({ page, request }) => {
  await newMember(page);
  await page.goto('wallet.html?method=promptpay');
  await expect(page.getByRole('tab', { name: 'พร้อมเพย์' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: '100', exact: true }).click();
  await expect(page.getByLabel('จำนวนเงินที่ต้องการเติม (บาท)')).toHaveValue('100');
  await page.getByRole('button', { name: 'สร้าง QR พร้อมเพย์' }).click();

  const img = page.getByRole('img', { name: /^QR พร้อมเพย์ ยอด ฿100\.\d\d$/ });
  await expect(img).toBeVisible();
  const amount = Number((await img.getAttribute('alt')).match(/฿([\d.]+)$/)[1]);
  expect(amount).toBeGreaterThan(100);
  expect(amount).toBeLessThan(101);
  await expect(page.getByText('รอเงินเข้า…')).toBeVisible();

  const res = await request.post('/api/webhooks/bank-transfer', signWebhook({ amount, ref: `E2E-${Date.now()}` }));
  expect((await res.json()).status).toBe('credited');

  await expect(page.getByRole('heading', { name: 'เติมเงินสำเร็จ' })).toBeVisible({ timeout: 10000 });
  await expect(page.locator('.ok-amount')).toHaveText(`+฿${amount.toFixed(2)}`);
  await expect(page.locator('.w-history')).toContainText('เติมผ่านพร้อมเพย์');
});

test('คูปอง: แอดมินสร้าง → ลูกค้าใช้ (พิมพ์ตัวเล็กได้) → ใช้ซ้ำไม่ได้', async ({ page, request }) => {
  const token = await adminLogin(request);
  const made = await request.post('/api/admin/coupons', {
    data: { amount: 25, count: 1, note: 'E2E' }, headers: { authorization: `Bearer ${token}` },
  });
  expect(made.status()).toBe(201);
  const [coupon] = await made.json();

  await newMember(page);
  await page.goto('wallet.html?method=coupon');
  await page.getByLabel('รหัสคูปอง').fill(coupon.code.toLowerCase());
  await page.getByRole('button', { name: 'ใช้คูปอง' }).click();
  await expect(page.getByRole('heading', { name: 'เติมเงินสำเร็จ' })).toBeVisible();
  await expect(page.locator('.ok-amount')).toHaveText('+฿25.00');

  await page.getByRole('button', { name: 'เติมเงินอีกครั้ง' }).click();
  await page.getByLabel('รหัสคูปอง').fill(coupon.code);
  await page.getByRole('button', { name: 'ใช้คูปอง' }).click();
  await expect(page.getByRole('alert')).toHaveText('คุณใช้คูปองนี้ไปแล้ว');
});

test('เมนูบัญชี (คอม: วงกลมบัญชี · มือถือ: ☰): การ์ดยอดเงิน + ปุ่มเติมเงิน · Escape ปิด', async ({ page, isMobile }) => {
  await newMember(page);
  await page.goto('/');
  const avatar = isMobile ? page.getByRole('button', { name: 'เปิดเมนู' }) : page.getByRole('button', { name: 'บัญชีของฉัน' });
  await avatar.click();
  const menu = page.locator(isMobile ? '#hd-drawer' : '#hd-menu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('.hd-balnum')).toHaveText('฿0');
  await expect(menu.getByRole('link', { name: 'เติมเงิน', exact: true })).toHaveAttribute('href', 'wallet.html');
  if (!isMobile) await expect(menu.getByRole('link', { name: 'ประวัติเติมเงิน' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(avatar).toBeFocused();
});

test('ธีมมืด: สลับแล้วจำค่าไว้ · ตัวหนังสือหลักเปลี่ยนสีตาม', async ({ page, isMobile }) => {
  await page.goto('/');
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.evaluate(() => window.koinzTheme.set('light'));
  const light = await bg();
  if (isMobile) {
    await page.getByRole('button', { name: 'เปิดเมนู' }).click();
    await page.getByRole('switch', { name: 'ธีมมืด' }).click();
    await expect(page.getByRole('switch', { name: 'ธีมมืด' })).toHaveAttribute('aria-checked', 'true');
  } else {
    await page.getByRole('button', { name: 'เปลี่ยนเป็นธีมมืด' }).click();
    await expect(page.getByRole('button', { name: 'เปลี่ยนเป็นธีมสว่าง' })).toBeVisible();
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await bg()).not.toBe(light);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.evaluate(() => window.koinzTheme.set('light'));
});
