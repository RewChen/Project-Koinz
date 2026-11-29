// ตัวรัน E2E: ต้องลบ container ทุกกรณี, ไม่กลืนผลเทส และไม่ใช้ค่าจริงของร้าน
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { run, buildEnv } = require('../e2e/run');

// exec ปลอม: บันทึกคำสั่ง และให้ผลลัพธ์ตามชนิดคำสั่ง
function fakeExec(codes = {}) {
  const log = [];
  const exec = (cmd, args) => {
    const step = cmd === 'docker' ? ['down', 'up', 'logs'].find((s) => args.includes(s)) : 'test';
    log.push({ step, cmd, args });
    return codes[step] ?? 0;
  };
  return { exec, log, steps: () => log.map((l) => l.step) };
}
const go = (codes, args = []) => {
  const f = fakeExec(codes);
  const code = run({ args, exec: f.exec, env: {} });
  return { ...f, code };
};

describe('E2E runner', () => {
  test('ลำดับ: ลบของค้าง → เปิด → เทส → ลบ', () => {
    const r = go({}, ['--ui']);
    assert.equal(r.code, 0);
    assert.deepEqual(r.steps(), ['down', 'up', 'test', 'down']);
    assert.ok(r.log[1].args.includes('--wait'));
    assert.equal(r.log[2].args.at(-1), '--ui');
  });

  test('ทุกคำสั่ง docker ระบุโปรเจกต์ koinz-e2e (down -v ต้องไม่โดน volume ของ dev/prod)', () => {
    for (const l of go().log.filter((x) => x.cmd === 'docker')) {
      assert.deepEqual(l.args.slice(0, 5), ['compose', '-p', 'koinz-e2e', '-f', 'compose.e2e.yaml']);
    }
  });

  test('เทสพัง → คืน code ของ Playwright และยังลบ container', () => {
    const r = go({ test: 1 });
    assert.equal(r.code, 1);
    assert.equal(r.steps().at(-1), 'down');
  });

  test('เปิด stack ไม่ได้ → ไม่รันเทส แสดง log แล้วลบ', () => {
    const r = go({ up: 17 });
    assert.equal(r.code, 17);
    assert.deepEqual(r.steps(), ['down', 'up', 'logs', 'down']);
  });

  test('เทสผ่านแต่ลบ container ไม่ได้ → ไม่ถือว่าสำเร็จ', () => {
    let downs = 0;
    const code = run({ args: [], env: {}, exec: (cmd, args) => (args.includes('down') && ++downs === 2 ? 1 : 0) });
    assert.equal(code, 1);
  });

  test('ค่าลับสุ่มใหม่ทุกรัน และยาวพอสำหรับ production mode', () => {
    const a = buildEnv({}, '');
    const b = buildEnv({}, '');
    for (const k of ['E2E_SESSION_SECRET', 'E2E_ADMIN_PASSWORD', 'E2E_WEBHOOK_SECRET', 'E2E_DB_PASSWORD']) {
      assert.notEqual(a[k], b[k], k);
    }
    assert.ok(a.E2E_SESSION_SECRET.length >= 32);
    assert.ok(a.E2E_ADMIN_PASSWORD.length >= 12);
    assert.equal(a.BASE_URL, 'http://localhost:3100');
    assert.equal(a.MOCK_URL, 'http://localhost:4100');
    assert.equal(a.SHORT_TTL_URL, 'http://localhost:3101');
    assert.equal(a.RATE_LIMIT_URL, 'http://localhost:3102');
  });

  test('ลำดับความสำคัญ: env > e2e/.env.e2e > ค่าสุ่ม · BASE_URL จากข้างนอกไม่มีผล', () => {
    const file = '# คอมเมนต์\r\nE2E_APP_PORT=3200\r\nE2E_ADMIN_PASSWORD=from-file-123456\r\nPROMPTPAY_ID=0812345678\r\n';
    const env = buildEnv({ E2E_ADMIN_PASSWORD: 'from-env-1234567', BASE_URL: 'https://example.com' }, file);
    assert.equal(env.E2E_ADMIN_PASSWORD, 'from-env-1234567');
    assert.equal(env.BASE_URL, 'http://localhost:3200');
    assert.equal(buildEnv({ E2E_SHORTTTL_PORT: '3999', SHORT_TTL_URL: 'https://example.com' }, '').SHORT_TTL_URL, 'http://localhost:3999');
    assert.equal(buildEnv({ E2E_RATELIMIT_PORT: '3998', RATE_LIMIT_URL: 'https://example.com' }, '').RATE_LIMIT_URL, 'http://localhost:3998');
    assert.equal(env.PROMPTPAY_ID, undefined); // รับเฉพาะตัวแปร E2E_
  });

  test('compose.e2e.yaml ไม่อ่านค่าจาก .env จริง', () => {
    const yaml = fs.readFileSync(path.join(__dirname, '..', 'compose.e2e.yaml'), 'utf8');
    assert.doesNotMatch(yaml, /env_file/);
    const vars = [...yaml.matchAll(/\$\{([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    assert.ok(vars.length > 0);
    assert.deepEqual(vars.filter((v) => !v.startsWith('E2E_')), []);
    assert.match(yaml, /PROMPTPAY_ID: "0000000000"/);
  });
});
