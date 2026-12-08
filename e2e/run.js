// npm run e2e — สุ่มค่าลับ → เปิด compose.e2e.yaml → รัน Playwright → ลบ container + volume ทุกกรณี
// ส่งตัวเลือกของ Playwright ต่อท้ายได้ เช่น `npm run e2e -- smoke --project=mobile`
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// -p กำหนดชื่อโปรเจกต์ตายตัว: กัน COMPOSE_PROJECT_NAME พา `down -v` ไปลบ volume ของ dev/prod
const COMPOSE = ['compose', '-p', 'koinz-e2e', '-f', 'compose.e2e.yaml'];

const random = () => crypto.randomBytes(32).toString('base64url');

// ค่าจาก env > e2e/.env.e2e > สุ่ม · รับเฉพาะตัวแปร E2E_
function buildEnv(env, fileText) {
  const fromFile = {};
  for (const line of String(fileText).split(/\r?\n/)) {
    const m = line.match(/^\s*(E2E_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2]) fromFile[m[1]] = m[2];
  }
  const out = {
    E2E_APP_PORT: '3100',
    E2E_MOCK_PORT: '4100',
    E2E_SHORTTTL_PORT: '3101',
    E2E_RATELIMIT_PORT: '3102',
    E2E_LAPAK_PORT: '3103',
    E2E_LAPAK_CALLBACK_TOKEN: random(),
    E2E_DB_PASSWORD: random(),
    E2E_SESSION_SECRET: random(),
    E2E_ADMIN_PASSWORD: random(),
    E2E_WEBHOOK_SECRET: random(),
    ...fromFile,
    ...env,
  };
  out.BASE_URL = `http://localhost:${out.E2E_APP_PORT}`;
  out.MOCK_URL = `http://localhost:${out.E2E_MOCK_PORT}`;
  out.SHORT_TTL_URL = `http://localhost:${out.E2E_SHORTTTL_PORT}`; // แอปที่ QR หมดอายุใน 3 วินาที (เคส 2.1)
  out.RATE_LIMIT_URL = `http://localhost:${out.E2E_RATELIMIT_PORT}`; // แอปที่เปิด rate limit จริง (เคส 4.7)
  out.LAPAK_URL = `http://localhost:${out.E2E_LAPAK_PORT}`; // แอปที่เติมผ่าน Lapakgaming จำลอง
  return out;
}

function spawn(cmd, args, env) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env, stdio: 'inherit' });
  if (r.error) console.error(`เรียก ${cmd} ไม่ได้: ${r.error.message}`);
  return r.status ?? 1;
}

function readEnvFile() {
  try {
    return fs.readFileSync(path.join(__dirname, '.env.e2e'), 'utf8');
  } catch {
    return '';
  }
}

function run({ args = [], exec = spawn, env = process.env } = {}) {
  const full = buildEnv(env, readEnvFile());
  const compose = (...rest) => exec('docker', [...COMPOSE, ...rest], full);
  const down = () => compose('down', '-v', '--remove-orphans');
  let code = 1;
  try {
    down(); // ของค้างจากรอบก่อน
    code = compose('up', '-d', '--build', '--wait');
    if (code !== 0) compose('logs', '--no-color', '--tail', '100');
    else code = exec(process.execPath, [require.resolve('@playwright/test/cli'), 'test', '-c', 'e2e', ...args], full);
  } finally {
    const cleanup = down();
    if (code === 0) code = cleanup;
  }
  return code;
}

if (require.main === module) {
  // Ctrl+C: ให้ docker/playwright รับสัญญาณเอง ส่วนตัวรันอยู่ต่อเพื่อลบ container
  process.on('SIGINT', () => {});
  process.exitCode = run({ args: process.argv.slice(2) });
}

module.exports = { run, buildEnv, COMPOSE };
