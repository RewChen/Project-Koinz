// IP ลูกค้าเมื่อมี Cloudflare คั่นหน้า Railway (TRUST_CLOUDFLARE=1)
// เชื่อ CF-Connecting-IP เฉพาะเมื่อคนที่ต่อเข้ามาเป็น IP ของ Cloudflare จริง — ไม่งั้นคนที่ยิงตรงเข้าโดเมน Railway ปลอมได้
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { isCloudflare, cloudflareClientIp } = require('../src/client-ip');
const { startServer } = require('./helpers');

function run(ip, headers = {}) {
  const req = { ip, headers };
  let called = false;
  cloudflareClientIp(req, {}, () => (called = true));
  assert.ok(called, 'ต้องเรียก next()');
  return req.ip;
}

describe('IP ของ Cloudflare', () => {
  test('รู้จักช่วง IPv4 / IPv6 ของ Cloudflare และ IPv4 แบบ ::ffff:', () => {
    assert.equal(isCloudflare('173.245.48.1'), true);
    assert.equal(isCloudflare('104.16.0.1'), true);
    assert.equal(isCloudflare('2400:cb00::1'), true);
    assert.equal(isCloudflare('::ffff:162.158.1.2'), true);
  });

  test('IP อื่น / ค่าแปลก ๆ ไม่ใช่ Cloudflare', () => {
    for (const ip of ['198.51.100.7', '127.0.0.1', '::1', '2001:db8::1', '', 'abc', undefined]) {
      assert.equal(isCloudflare(ip), false, String(ip));
    }
  });
});

describe('cloudflareClientIp', () => {
  test('มาจาก Cloudflare → ใช้ CF-Connecting-IP', () => {
    assert.equal(run('173.245.48.1', { 'cf-connecting-ip': '203.0.113.9' }), '203.0.113.9');
    assert.equal(run('2606:4700::5', { 'cf-connecting-ip': '2001:db8::42' }), '2001:db8::42');
  });

  test('ไม่ได้มาจาก Cloudflare → ไม่เชื่อ header (กันปลอม IP)', () => {
    assert.equal(run('198.51.100.7', { 'cf-connecting-ip': '203.0.113.9' }), '198.51.100.7');
  });

  test('header ว่างหรือไม่ใช่ IP → ใช้ IP เดิม', () => {
    assert.equal(run('173.245.48.1', {}), '173.245.48.1');
    assert.equal(run('173.245.48.1', { 'cf-connecting-ip': 'not-an-ip' }), '173.245.48.1');
    assert.equal(run('173.245.48.1', { 'cf-connecting-ip': '1.2.3.4, 5.6.7.8' }), '173.245.48.1');
  });
});

describe('rate limit หลัง Cloudflare (เซิร์ฟเวอร์จริง)', () => {
  // TRUST_PROXY=1 → req.ip = ค่าท้ายสุดของ X-Forwarded-For (คนที่ต่อเข้า proxy ของ Railway)
  const login = (s, forwardedFor, clientIp) =>
    s.req('POST', '/api/admin/login', { password: 'wrong' }, { 'x-forwarded-for': forwardedFor, 'cf-connecting-ip': clientIp });

  test('ลูกค้าคนละคนผ่าน Cloudflare เดียวกัน → นับแยกกัน · คนเดิมครบ 5 ครั้ง → 429', async () => {
    const s = await startServer({ RATE_LIMIT_OFF: '0', TRUST_PROXY: '1', TRUST_CLOUDFLARE: '1' });
    try {
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push((await login(s, '173.245.48.1', '203.0.113.9')).status);
      assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
      assert.equal((await login(s, '173.245.48.1', '203.0.113.10')).status, 401, 'ลูกค้าอีกคนต้องไม่โดนบล็อกด้วย');
    } finally {
      await s.stop();
    }
  });

  test('ยิงตรงไม่ผ่าน Cloudflare แล้วเปลี่ยน CF-Connecting-IP ทุกครั้ง → ยังโดนนับเป็นคนเดียว', async () => {
    const s = await startServer({ RATE_LIMIT_OFF: '0', TRUST_PROXY: '1', TRUST_CLOUDFLARE: '1' });
    try {
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push((await login(s, '198.51.100.7', `203.0.113.${i}`)).status);
      assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
    } finally {
      await s.stop();
    }
  });

  test('ไม่ได้ตั้ง TRUST_CLOUDFLARE → ไม่สน CF-Connecting-IP', async () => {
    const s = await startServer({ RATE_LIMIT_OFF: '0', TRUST_PROXY: '1' });
    try {
      const codes = [];
      for (let i = 0; i < 6; i++) codes.push((await login(s, '173.245.48.1', `203.0.113.${i}`)).status);
      assert.deepEqual(codes, [401, 401, 401, 401, 401, 429]);
    } finally {
      await s.stop();
    }
  });
});
