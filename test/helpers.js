// ตัวช่วยเทสที่ใช้ร่วมกัน: เปิด server.js เป็น process แยก พร้อมที่เก็บข้อมูลชั่วคราวของตัวเอง
//   npm test                → ไฟล์ JSON ในโฟลเดอร์ชั่วคราว
//   TEST_DATABASE_URL=…     → PostgreSQL: สร้างฐานข้อมูลใหม่ต่อ 1 เซิร์ฟเวอร์ แล้วลบทิ้ง (npm run test:pg)
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

const ROOT = path.join(__dirname, '..');
const GAMES = path.join(ROOT, 'docs', 'games.v2.json');
const ADMIN_PASSWORD = 'test-password-1234';

// ค่า env ที่เกี่ยวข้องทั้งหมด ตั้งเป็นค่าว่างไว้ก่อน กันค่าจาก .env ของเครื่องหลุดเข้ามา
const BASE_ENV = {
  PORT: '0',
  NODE_ENV: 'test',
  ADMIN_PASSWORD,
  RATE_LIMIT_OFF: '1',
  ORDER_TTL_MINUTES: '5',
  PROMPTPAY_ID: '', // ไม่ตั้ง = ปิดเติมเงินผ่านพร้อมเพย์ (QR ออเดอร์ใช้เบอร์ตัวอย่าง)
  SHOP_LINE_URL: '',
  SHOP_LINE_ID: '',
  SHOP_FACEBOOK_URL: '',
  SHOP_FACEBOOK_NAME: '',
  SHOP_DISCORD_URL: '',
  SHOP_HOURS: '',
  SHOP_LEGAL_NAME: '',
  SHOP_DBD_ID: '',
  FULFILL_TARGET_MINUTES: '',
  REFUND_HOURS: '',
  STUCK_ORDER_HOURS: '',
  PAYMENT_WEBHOOK_SECRET: '',
  SUPPLIER_API_URL: '',
  SUPPLIER_API_KEY: '',
  FULFILL_ATTEMPTS: '',
  FULFILL_RETRY_BASE_SECONDS: '',
  SUPPLIER_PROVIDER: '',
  LAPAK_BASE_URL: '',
  LAPAK_SECRET_KEY: '',
  LAPAK_COUNTRY_CODE: '',
  LAPAK_CALLBACK_TOKEN: '',
  LAPAK_LOW_BALANCE_ALERT: '',
  LAPAK_PROXY_URL: '',
  LAPAK_CHECK_SCHEDULE: '',
  OUTBOUND_IP_URL: '',
  LOOKUP_API_URL: '',
  LOOKUP_API_KEY: '',
  LOOKUP_MOCK: '0',
  ADMIN_ALERT_WEBHOOK: '',
  FRONTEND_ORIGIN: '',
  TRUST_PROXY: '',
  DATABASE_URL: '',
  SESSION_SECRET: '',
  TERMS_VERSION: '',
  SITE_BANNER: '',
  LINE_LOGIN_ENABLED: '',
  MAIL_PROVIDER: '',
  RESEND_API_KEY: '',
  RESEND_API_URL: '',
  MAIL_FROM: '',
  MAIL_LOG_LINKS: '',
  PUBLIC_URL: '',
  RAILWAY_PUBLIC_DOMAIN: '',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PG_ADMIN_URL = process.env.TEST_DATABASE_URL || '';

// PostgreSQL: สร้างฐานข้อมูลว่างใหม่ → { url, drop }
async function createTestDatabase() {
  const { Client } = require('pg');
  const name = 'koinz_t_' + require('node:crypto').randomBytes(5).toString('hex');
  const admin = new Client({ connectionString: PG_ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(PG_ADMIN_URL);
  url.pathname = '/' + name;
  return {
    url: url.toString(),
    async drop() {
      const c = new Client({ connectionString: PG_ADMIN_URL });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}

// games: 'all' (ค่าเริ่มต้น) = เปิดทุกเกมในแคตตาล็อก ให้เทสเดิมที่ใช้ ML/Genshin/Free Fire ใช้ได้ต่อ
//        'seed' = ใช้ค่าตามจริงจาก docs/games.v2.json + migration (เปิดขายแค่ RoV กับ VALORANT)
async function startServer(env = {}, { games = 'all' } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koinz-test-'));
  fs.copyFileSync(GAMES, path.join(dataDir, 'games.json'));
  const db = PG_ADMIN_URL ? await createTestDatabase() : null;
  const proc = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: { ...process.env, ...BASE_ENV, KOINZ_DATA_DIR: dataDir, ...(db ? { DATABASE_URL: db.url } : {}), ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const base = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server ไม่ start:\n' + log)), 10000);
    const onData = (d) => {
      log += d;
      const m = log.match(/http:\/\/localhost:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(`http://127.0.0.1:${m[1]}`);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', (d) => (log += d));
    proc.on('exit', (code) => reject(new Error(`server ปิดตัว (code ${code}):\n${log}`)));
  });

  async function req(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ไม่ใช่ JSON */ }
    return { status: res.status, headers: res.headers, text, body: json };
  }

  // อ่านข้อมูลที่เซิร์ฟเวอร์บันทึก (รูปแบบเดียวกันทั้งไฟล์ JSON และ PostgreSQL)
  let pgRepo = null;
  async function readData(name) {
    if (!db) {
      try { return JSON.parse(fs.readFileSync(path.join(dataDir, `${name}.json`), 'utf8')); } catch { return null; }
    }
    pgRepo = pgRepo || require('../src/repo/pg').createPgRepo(db.url);
    const fn = { orders: 'listAllOrders', jobs: 'listJobs', audit: 'listAudit', games: 'listGames' }[name];
    if (fn) return pgRepo[fn]();
    // ตารางสมาชิก: คืนแถวดิบ (snake_case) ตามที่เก็บจริง
    if (!['users', 'sessions', 'password_resets', 'saved_players'].includes(name)) throw new Error(`ไม่รู้จัก ${name}`);
    return (await pgRepo.pool.query(`SELECT * FROM ${name}`)).rows;
  }

  // ข้อมูลทั้งหมดที่เก็บไว้เป็นข้อความเดียว (ไว้ค้นว่ามีค่าลับหลุดไปเก็บหรือไม่)
  async function dumpAll() {
    if (!db) {
      return fs.readdirSync(dataDir).filter((f) => f.endsWith('.json'))
        .map((f) => fs.readFileSync(path.join(dataDir, f), 'utf8')).join('\n');
    }
    pgRepo = pgRepo || require('../src/repo/pg').createPgRepo(db.url);
    const tables = (await pgRepo.pool.query(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public'"
    )).rows.map((r) => r.tablename);
    const out = [];
    for (const t of tables) out.push(JSON.stringify((await pgRepo.pool.query(`SELECT * FROM ${t}`)).rows));
    return out.join('\n');
  }

  async function stop() {
    if (proc.exitCode === null) {
      proc.kill();
      await new Promise((r) => proc.once('exit', r));
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
    if (pgRepo) await pgRepo.close();
    if (db) await db.drop();
  }

  // แก้ข้อมูลที่เก็บไว้ตรง ๆ (เช่น ทำให้ลิงก์หมดอายุ): json(list) แก้ไฟล์ data/<name>.json / pg รัน SQL
  async function mutate(name, { json, sql, params = [] }) {
    if (!db) {
      const file = path.join(dataDir, `${name}.json`);
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      json(list);
      fs.writeFileSync(file, JSON.stringify(list, null, 2));
      return;
    }
    pgRepo = pgRepo || require('../src/repo/pg').createPgRepo(db.url);
    await pgRepo.pool.query(sql, params);
  }

  if (games === 'all') {
    await mutate('games', {
      json: (list) => list.forEach((g) => { g.active = true; }),
      sql: 'UPDATE games SET active = true',
    });
  }

  const s = { base, req, readData, dumpAll, mutate, stop, dataDir, isPg: !!db, log: () => log };
  // สั่งซื้อต้องล็อกอิน: buy() สมัครสมาชิกให้ 1 คนต่อเซิร์ฟเวอร์ (ครั้งแรกที่เรียก) แล้ว POST /api/orders ด้วย cookie นั้น
  let buyer = null;
  s.buy = async (body, headers) => {
    buyer = buyer || member(s);
    return (await buyer).post('/api/orders', body, headers);
  };
  return s;
}

// เบราว์เซอร์จำลอง: เก็บ cookie koinz_sid และส่ง Origin ของเว็บตัวเองทุกครั้ง
// body เป็น string = ส่งตามนั้น (ใช้ทดสอบ JSON เสีย)
const GOOD_PW = 'Coins-and-dragons-77';
let seq = 0;
const newEmail = () => `member${Date.now().toString(36)}${seq++}@example.com`;

function browser(s) {
  const jar = {};
  async function call(method, url, body, headers = {}, opts = {}) {
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(s.base + url, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(method === 'GET' ? {} : { origin: s.base }),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      ...opts,
    });
    const setCookies = res.headers.getSetCookie();
    for (const c of setCookies) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i);
      const v = pair.slice(i + 1);
      if (/Max-Age=0/i.test(c) || !v) delete jar[k];
      else jar[k] = v;
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* ไม่ใช่ JSON */ }
    return { status: res.status, headers: res.headers, setCookies, text, body: json };
  }
  return {
    jar,
    get: (url, headers) => call('GET', url, undefined, headers),
    // ไม่ตาม redirect (เทส OAuth: ดู Location ที่เซิร์ฟเวอร์ส่งกลับ)
    open: (url) => call('GET', url, undefined, {}, { redirect: 'manual' }),
    post: (url, body = {}, headers) => call('POST', url, body, headers),
    signup: (email, pw = GOOD_PW, extra = {}) =>
      call('POST', '/api/auth/signup', { email, password: pw, acceptTerms: true, ...extra }),
    login: (email, pw = GOOD_PW) => call('POST', '/api/auth/login', { email, password: pw }),
  };
}

// สมาชิกที่สมัครและล็อกอินแล้ว → browser พร้อม .email
async function member(s, email = newEmail(), pw = GOOD_PW) {
  const b = browser(s);
  const r = await b.signup(email, pw);
  if (r.status !== 201) throw new Error(`สมัครสมาชิกไม่สำเร็จ (${r.status}): ${r.text}`);
  b.email = email;
  return b;
}

// เปิด Express ปลอม (supplier / lookup / alert) → { url, close }
function fakeServer(setup) {
  const app = express();
  app.use(express.json());
  setup(app);
  return new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () =>
      resolve({ url: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => s.close(r)) })
    );
  });
}

async function waitFor(fn, ms = 5000, step = 100) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return v;
    await sleep(step);
  }
}

const mlOrder = (extra = {}) => ({
  gameSlug: 'mobile-legends',
  packageId: 'mobile-legends-3',
  playerInputs: { uid: '123456789', zone: '1234' },
  ...extra,
});

module.exports = {
  ROOT, GAMES, ADMIN_PASSWORD, BASE_ENV, PG_ADMIN_URL, sleep, createTestDatabase, startServer, fakeServer, waitFor, mlOrder,
  GOOD_PW, newEmail, browser, member,
};
