// ตัวกัน: เทส E2E ต้องไม่ยิงใส่เว็บจริง
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertSafeBaseUrl } = require('../e2e/guard');

test('E2E guard: เครื่องตัวเองผ่าน', () => {
  for (const url of ['http://localhost:3100', 'http://127.0.0.1:3100', 'https://koinz.localhost']) {
    assert.equal(assertSafeBaseUrl(url, {}), url);
  }
});

test('E2E guard: โฮสต์อื่นและ URL หลอกตาต้อง throw', () => {
  for (const url of [
    'https://project-koinz-production.up.railway.app',
    'http://localhost.evil.com',
    'http://127.0.0.1.nip.io',
    'http://localhost@evil.com',
    'http://evillocalhost',
    'ftp://localhost',
    'localhost:3100',
    '',
    undefined,
  ]) {
    assert.throws(() => assertSafeBaseUrl(url, {}), /BASE_URL/, String(url));
  }
});

test('E2E guard: staging ต้องตั้ง E2E_ALLOW_STAGING=1 และโฮสต์มีคำว่า staging', () => {
  const staging = 'https://koinz-staging.up.railway.app';
  const allow = { E2E_ALLOW_STAGING: '1' };
  assert.throws(() => assertSafeBaseUrl(staging, {}), /BASE_URL/);
  assert.equal(assertSafeBaseUrl(staging, allow), staging);
  assert.throws(() => assertSafeBaseUrl('https://project-koinz-production.up.railway.app', allow), /BASE_URL/);
  assert.throws(() => assertSafeBaseUrl('https://evil.com/staging', allow), /BASE_URL/);
});
