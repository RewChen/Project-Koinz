// รันผ่าน `npm run e2e` (e2e/run.js) — ตัวรันเปิด compose.e2e.yaml และส่ง BASE_URL + ค่าลับที่สุ่มให้
const { defineConfig, devices } = require('@playwright/test');
const { assertSafeBaseUrl } = require('./guard');

const baseURL = assertSafeBaseUrl(process.env.BASE_URL || 'http://localhost:3100');
// ทุกปลายทางที่เทสยิงใส่ต้องผ่านตัวกันเดียวกัน
for (const name of ['MOCK_URL', 'SHORT_TTL_URL', 'RATE_LIMIT_URL', 'LAPAK_URL']) if (process.env[name]) assertSafeBaseUrl(process.env[name]);
const chrome = devices['Desktop Chrome'];

module.exports = defineConfig({
  testDir: './tests',
  // ภาพอ้างอิงสร้างบน Windows — ฟอนต์เรนเดอร์ต่างระบบกัน จึงเทียบภาพเฉพาะ Windows (เคสอื่นรันทุกระบบ)
  snapshotPathTemplate: '{testDir}/../__screenshots__/{arg}-{projectName}{ext}',
  ignoreSnapshots: process.platform !== 'win32',
  outputDir: './test-results',
  workers: 1, // โหมดของ mock supplier เป็นค่ากลาง เทสขนานกันจะชนกัน
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'mobile', use: { ...chrome, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'desktop', use: { ...chrome, viewport: { width: 1440, height: 900 } } },
  ],
});
