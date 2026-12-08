// helper กลางของเทส E2E — spec ทุกไฟล์ require จากที่นี่
// ค่าลับมาจาก e2e/run.js (สุ่มใหม่ทุกรัน) ห้ามเขียนรหัส/คีย์ลงในเทส
const { test, expect } = require('@playwright/test');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { COMPOSE } = require('./run');

function need(name) {
  if (!process.env[name]) throw new Error(`ไม่มีตัวแปร ${name} — รันเทสผ่าน npm run e2e`);
  return process.env[name];
}

const hex = (bytes) => crypto.randomBytes(bytes).toString('hex');

async function json(res) {
  expect(res.ok(), `${res.url()} → ${res.status()}`).toBe(true);
  return res.json();
}

// เรียก API "จากในหน้าเว็บ" → cookie และ Origin เป็นของเบราว์เซอร์จริง · ไม่ส่ง body = GET
async function inPage(page, url, body) {
  if (page.url() === 'about:blank') await page.goto('/');
  return page.evaluate(
    async ({ url, body }) => {
      const post = { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
      const res = await fetch(url, body === undefined ? {} : post);
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    { url, body }
  );
}

// โดเมนสุ่มต่อบัญชี: log อีเมลปิดเป็น s***@โดเมน จึงต้องแยกกันด้วยโดเมน
const newCredentials = () => ({
  email: `shopper@${hex(6)}.e2e.test`,
  password: `Pw-${crypto.randomBytes(18).toString('base64url')}`,
});

// สมัครสมาชิกใหม่และล็อกอินใน context ของ page → { email, password }
async function newMember(page) {
  const { email, password } = newCredentials();
  const r = await inPage(page, 'api/auth/signup', { email, password, acceptTerms: true });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { email, password };
}

// → token ของหลังบ้าน (ส่งเป็น Authorization: Bearer)
async function adminLogin(request) {
  const res = await request.post('/api/admin/login', { data: { password: need('E2E_ADMIN_PASSWORD') } });
  return (await json(res)).token;
}

// เปิดหลังบ้านในแท็บใหม่และล็อกอินผ่านหน้าจอ
async function openAdmin(context) {
  const admin = await context.newPage();
  await admin.goto('admin.html');
  await admin.getByLabel('รหัสผ่าน').fill(need('E2E_ADMIN_PASSWORD'));
  await admin.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(admin.locator('#rows')).toBeAttached();
  return admin;
}

// สั่งซื้อต้องล็อกอิน: สมัครสมาชิกให้ 1 คนต่อ request context (ครั้งแรกที่สั่ง) แล้วใช้ cookie นั้นต่อ
// ส่ง cookie และ Origin เอง — แอปเป็น production (cookie Secure) แต่เทสคุยผ่าน http://localhost
const buyers = new WeakMap();

async function buyerFor(request) {
  if (!buyers.has(request)) {
    buyers.set(request, (async () => {
      const origin = new URL((await request.get('/api/config')).url()).origin;
      const { email, password } = newCredentials();
      const res = await request.post('/api/auth/signup', {
        data: { email, password, acceptTerms: true },
        headers: { origin },
      });
      expect(res.status(), await res.text()).toBe(201);
      const sid = res.headersArray().find((h) => h.name.toLowerCase() === 'set-cookie' && h.value.startsWith('koinz_sid='));
      expect(sid, 'ไม่ได้ cookie koinz_sid หลังสมัครสมาชิก').toBeTruthy();
      return { email, headers: { origin, cookie: sid.value.split(';')[0] } };
    })());
  }
  return buyers.get(request);
}

// สั่งผ่าน API ตรง ๆ (ในนามสมาชิก) สำหรับเคสที่ไม่ได้ทดสอบหน้าสั่งซื้อ → { id, token, owned }
// ลิงก์ ?t=token ยังเปิดได้จากเครื่องไหนก็ได้ เหมือนลูกค้าที่ได้ลิงก์ออเดอร์
async function createOrder(request, gameSlug, packageId, playerInputs) {
  const { headers } = await buyerFor(request);
  return json(await request.post('/api/orders', { data: { gameSlug, packageId, playerInputs }, headers }));
}

// header ของสมาชิกใน request context นี้ (cookie + Origin) — ใช้กับเคสที่ยิง POST /api/orders เอง
const memberHeaders = async (request) => (await buyerFor(request)).headers;

// ลายเซ็นคิดจาก byte ที่ส่งจริง จึงต้องส่ง data เป็นสตริงเดียวกัน
function signWebhook(body) {
  const data = JSON.stringify(body);
  const sig = crypto.createHmac('sha256', need('E2E_WEBHOOK_SECRET')).update(data).digest('hex');
  return { data, headers: { 'content-type': 'application/json', 'x-payment-signature': sig } };
}

const compose = (...args) =>
  execFileSync('docker', [...COMPOSE, ...args], {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });

const appLogs = () => compose('logs', '--no-log-prefix', '--no-color', 'app');

// ดูฐานข้อมูลของ stack ทดสอบโดยตรง (ไม่เพิ่ม endpoint สำหรับเทสในแอป) — ใส่ค่าได้เฉพาะที่เทสสร้างเอง
const sql = (query) => compose('exec', '-T', 'db', 'psql', '-U', 'koinz', '-d', 'koinz', '-v', 'ON_ERROR_STOP=1', '-tAc', query).trim();
const dbDump = () => compose('exec', '-T', 'db', 'pg_dump', '-U', 'koinz', '--data-only', 'koinz');

// ลิงก์ตั้งรหัสใหม่ล่าสุดที่ส่งถึง email (อ่านจาก log ของ container — ไม่มี endpoint พิเศษในแอป)
async function readMailLink(email) {
  const [local, domain] = email.split('@');
  const to = `ถึง ${local[0]}***@${domain} ·`;
  let link = null;
  await expect
    .poll(
      () => {
        const mail = appLogs().split('📧 [mail:log] ').filter((m) => m.startsWith(to)).pop();
        link = mail?.match(/https?:\/\/\S+\/reset\.html#token=\S+/)?.[0] ?? null;
        return link;
      },
      { message: `ไม่พบลิงก์ใน log ของ ${email}`, timeout: 15000 }
    )
    .not.toBeNull();
  return link;
}

// ควบคุม mock supplier
const mock = {
  async mode(mode) {
    const res = await fetch(`${need('MOCK_URL')}/__mode`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
    expect(res.ok).toBe(true);
  },
  async calls() {
    return (await (await fetch(`${need('MOCK_URL')}/__calls`)).json()).calls;
  },
};

// เปิด/ปิดขายเกมผ่านสวิตช์หลังบ้าน (ร้านเปิดขายแค่ RoV + VALORANT — เคสที่ใช้เกมอื่นเปิดเฉพาะช่วงเทส)
// ใช้ใน beforeAll/afterAll ได้: สร้าง request context ของตัวเอง
async function setGameFlags(playwright, baseURL, slug, flags) {
  const request = await playwright.request.newContext({ baseURL });
  try {
    const token = await adminLogin(request);
    const res = await request.post(`/api/admin/games/${slug}/flags`, { data: flags, headers: { authorization: `Bearer ${token}` } });
    return await json(res);
  } finally {
    await request.dispose();
  }
}

module.exports = { test, expect, inPage, newCredentials, newMember, sql, dbDump, adminLogin, openAdmin, createOrder, memberHeaders, signWebhook, readMailLink, mock, setGameFlags };
