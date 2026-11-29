// รันผ่าน `npm run e2e` (e2e/run.js) — ตัวรันเปิด compose.e2e.yaml และส่ง BASE_URL + ค่าลับที่สุ่มให้
const { defineConfig, devices } = require('@playwright/test');
const { assertSafeBaseUrl } = require('./guard');

const baseURL = assertSafeBaseUrl(process.env.BASE_URL || 'http://localhost:3100');
const chrome = devices['Desktop Chrome'];

module.exports = defineConfig({
  testDir: './tests',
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
