// แชทในออเดอร์ + ลิงก์ Discord (ORDER_CHAT_SPEC.md Part A + B)
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ADMIN_PASSWORD, startServer, fakeServer, member, waitFor, GOOD_PW } = require('./helpers');

const ROV = { gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: '1234567' } };
const REDACTED = '[ข้อความถูกลบตามคำขอลบบัญชี]';

async function adminAuth(s) {
  const { token } = (await s.req('POST', '/api/admin/login', { password: ADMIN_PASSWORD })).body;
  return { authorization: `Bearer ${token}` };
}

// ลูกค้า (สมาชิก) สั่ง 1 ออเดอร์ → { b (browser ของเจ้าของ), id, token }
async function newOrder(s, b) {
  b = b || (await member(s));
  const r = await b.post('/api/orders', ROV);
  assert.equal(r.status, 201, r.text);
  return { b, id: r.body.id, token: r.body.token };
}
const notify = (s, o) => s.req('POST', `/api/orders/${o.id}/notify`, { t: o.token });
const getMsgs = (s, o) => s.req('GET', `/api/orders/${o.id}/messages?t=${o.token}`);
const say = (s, o, body) => s.req('POST', `/api/orders/${o.id}/messages`, { t: o.token, body });
const bodies = (r, sender) => r.body.messages.filter((m) => !sender || m.sender === sender).map((m) => m.body);

describe('แชทในออเดอร์ — ลูกค้า', () => {
  let s, auth, alerts, hook;
  before(async () => {
    alerts = [];
    hook = await fakeServer((app) => app.post('/alert', (req, res) => { alerts.push(req.body.content); res.json({ ok: true }); }));
    s = await startServer({ ADMIN_ALERT_WEBHOOK: `${hook.url}/alert`, SHOP_HOURS: '' });
    auth = await adminAuth(s);
  });
  after(async () => {
    await s.stop();
    await hook.close();
  });

  test('ยังไม่จ่าย (pending_payment) → อ่านได้ แต่ canSend false และส่งไม่ได้ (403)', async () => {
    const o = await newOrder(s);
    const r = await getMsgs(s, o);
    assert.equal(r.status, 200);
    assert.deepEqual({ canSend: r.body.canSend, state: r.body.state, n: r.body.messages.length }, { canSend: false, state: 'not_paid', n: 0 });
    const p = await say(s, o, 'สวัสดี');
    assert.equal(p.status, 403);
    assert.match(p.body.error, /LINE\/Discord/);
  });

  test('แจ้งโอนแล้ว → ข้อความระบบ "ได้รับแจ้งโอนแล้ว" + ส่งได้ทั้งด้วย token และ session เจ้าของ', async () => {
    const o = await newOrder(s);
    assert.equal((await notify(s, o)).status, 200);
    let r = await waitFor(async () => {
      const x = await getMsgs(s, o);
      return x.body.messages.length ? x : null;
    });
    assert.deepEqual(bodies(r), ['ได้รับแจ้งโอนแล้ว แอดมินกำลังตรวจยอด']);
    assert.equal(r.body.messages[0].sender, 'system');
    assert.equal(r.body.canSend, true);

    const p = await say(s, o, 'โอนไปแล้วนะครับ');
    assert.equal(p.status, 201);
    assert.deepEqual(Object.keys(p.body.message).sort(), ['body', 'createdAt', 'id', 'sender']);
    // เจ้าของเปิดด้วย session (ไม่มี token) — ต้องมาจากหน้าเว็บของร้าน
    const q = await o.b.post(`/api/orders/${o.id}/messages`, { body: 'ทักจากบัญชี' });
    assert.equal(q.status, 201, q.text);
    r = await o.b.get(`/api/orders/${o.id}/messages`);
    assert.deepEqual(bodies(r, 'customer'), ['โอนไปแล้วนะครับ', 'ทักจากบัญชี']);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    // session แต่ไม่มี Origin ของร้าน (CSRF) → 403
    const csrf = await o.b.post(`/api/orders/${o.id}/messages`, { body: 'x' }, { origin: 'https://evil.example' });
    assert.equal(csrf.status, 403);
  });

  test('ลูกค้า A อ่าน/ส่งในออเดอร์ของ B ไม่ได้ · token ผิด → 404', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    const other = await member(s);
    assert.equal((await other.get(`/api/orders/${o.id}/messages`)).status, 404);
    assert.equal((await other.post(`/api/orders/${o.id}/messages`, { body: 'แอบส่ง' })).status, 404);
    assert.equal((await other.post(`/api/orders/${o.id}/messages/read`, {})).status, 404);
    assert.equal((await s.req('GET', `/api/orders/${o.id}/messages?t=${'0'.repeat(32)}`)).status, 404);
    assert.equal((await s.req('POST', `/api/orders/${o.id}/messages`, { t: 'wrong', body: 'x' })).status, 404);
    assert.equal((await s.req('GET', `/api/orders/${o.id}/messages`)).status, 404);
    assert.ok(!bodies(await getMsgs(s, o), 'customer').length);
  });

  test('ความยาว: ว่าง/ช่องว่าง → 400 · 501 ตัว → 400 · 500 ตัวผ่าน · ตัดอักขระควบคุม เก็บขึ้นบรรทัด', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    for (const bad of ['', '   \n  ', 123, null]) assert.equal((await say(s, o, bad)).status, 400, String(bad));
    const long = await say(s, o, 'ก'.repeat(501));
    assert.equal(long.status, 400);
    assert.match(long.body.error, /500/);
    assert.equal((await say(s, o, 'ข'.repeat(500))).status, 201);
    const r = await say(s, o, 'บรรทัด1\r\n\u0000บรรทัด2‮gnp.exe\n\n\n\nจบ');
    assert.equal(r.status, 201);
    assert.equal(r.body.message.body, 'บรรทัด1\nบรรทัด2gnp.exe\n\nจบ');
    // HTML เก็บเป็นตัวอักษรตามที่พิมพ์ (หน้าเว็บแสดงด้วย textContent)
    const x = await say(s, o, '<img src=x onerror=alert(1)>');
    assert.equal(x.body.message.body, '<img src=x onerror=alert(1)>');
  });

  test('ข้อความระบบตอนเปลี่ยนสถานะ: ยืนยันยอด → เติมเรียบร้อย (ครั้งเดียวต่อสถานะ)', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    for (const status of ['paid', 'processing', 'completed']) {
      assert.equal((await s.req('POST', `/api/admin/orders/${o.id}/status`, { status }, auth)).status, 200);
    }
    const r = await waitFor(async () => {
      const x = await getMsgs(s, o);
      return x.body.messages.length >= 3 ? x : null;
    });
    assert.deepEqual(bodies(r, 'system'), [
      'ได้รับแจ้งโอนแล้ว แอดมินกำลังตรวจยอด', 'ยืนยันยอดแล้ว กำลังเติมให้', 'เติมเรียบร้อย ตรวจในเกมได้เลย',
    ]);
    // ยังส่งได้หลังเติมเสร็จ (ภายใน 7 วัน)
    assert.equal((await say(s, o, 'ได้รับแล้ว ขอบคุณครับ')).status, 201);
  });

  test('เติมไม่สำเร็จ → ข้อความระบบ · คืนเงินแล้ว → ข้อความระบบ', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    for (const status of ['paid', 'refund_needed', 'refunded']) {
      assert.equal((await s.req('POST', `/api/admin/orders/${o.id}/status`, { status }, auth)).status, 200);
    }
    const r = await waitFor(async () => {
      const x = await getMsgs(s, o);
      return x.body.messages.length >= 4 ? x : null;
    });
    const sys = bodies(r, 'system');
    assert.match(sys[2], /เติมเข้าเกมไม่สำเร็จ/);
    assert.match(sys[3], /คืนเงินเรียบร้อยแล้ว/);
  });

  test('เกิน 7 วันหลังสถานะสุดท้าย → อ่านได้อย่างเดียว (closed) · ยกเลิก → ไม่เปิดแชท', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    await s.req('POST', `/api/admin/orders/${o.id}/status`, { status: 'paid' }, auth);
    await s.req('POST', `/api/admin/orders/${o.id}/status`, { status: 'completed' }, auth);
    const old = new Date(Date.now() - 8 * 24 * 3600 * 1000).toISOString();
    await s.mutate('orders', {
      json: (list) => list.filter((x) => x.id === o.id).forEach((x) => x.history.forEach((h) => { h.at = old; })),
      sql: 'UPDATE order_history SET at = $2 WHERE order_id = $1', params: [o.id, old],
    });
    const r = await getMsgs(s, o);
    assert.deepEqual([r.body.canSend, r.body.state], [false, 'closed']);
    assert.ok(r.body.messages.length >= 1, 'ข้อความเก่ายังอ่านได้');
    const p = await say(s, o, 'ยังอยู่ไหม');
    assert.equal(p.status, 403);
    assert.match(p.body.error, /ปิดแล้ว/);

    const c = await newOrder(s);
    await s.req('POST', `/api/admin/orders/${c.id}/status`, { status: 'cancelled' }, auth);
    assert.equal((await getMsgs(s, c)).body.state, 'not_paid');
    assert.equal((await say(s, c, 'x')).status, 403);
  });

  test('พิมพ์ว่าจะส่งสลิป → ระบบตอบ "ไม่ต้องส่งสลิป" ครั้งเดียว', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    await say(s, o, 'จะส่งสลิปให้ได้ยังไงครับ');
    await say(s, o, 'ส่ง slip ทางไหน');
    const r = await getMsgs(s, o);
    assert.equal(bodies(r, 'system').filter((b) => b === 'ไม่ต้องส่งสลิป แอดมินตรวจจากบัญชีธนาคารโดยตรง').length, 1);
  });

  test('แจ้งเตือนแอดมิน 1 ครั้ง/ออเดอร์/5 นาที · ไม่มี token ลิงก์ · ต้นข้อความ 30 ตัว', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    const before = alerts.length;
    const first = 'ช่วยเช็คออเดอร์ให้หน่อยครับ รอนานแล้ว ขอบคุณมากครับ';
    await say(s, o, first);
    await say(s, o, 'ข้อความที่สอง');
    await say(s, o, 'ข้อความที่สาม');
    const mine = await waitFor(() => {
      const x = alerts.slice(before).filter((a) => a.includes('💬'));
      return x.length ? x : null;
    });
    await new Promise((r) => setTimeout(r, 300));
    const chatAlerts = alerts.slice(before).filter((a) => a.includes('💬') && a.includes(o.id));
    assert.equal(chatAlerts.length, 1, JSON.stringify(mine));
    assert.match(chatAlerts[0], new RegExp(`ลูกค้าทักในออเดอร์ ${o.id} · Garena RoV`));
    assert.ok(chatAlerts[0].endsWith(`: ${[...first].slice(0, 30).join('')}…`), chatAlerts[0]);
    assert.ok(!chatAlerts[0].includes(o.token));
  });

  test('ข้อความลูกค้าสูงสุด 100 ข้อความต่อออเดอร์', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    for (let i = 0; i < 100; i++) assert.equal((await say(s, o, `ข้อความ ${i}`)).status, 201);
    const r = await say(s, o, 'ข้อความที่ 101');
    assert.equal(r.status, 429);
  });

  test('ลบบัญชี → ข้อความของลูกค้าเปลี่ยนเป็น "[ข้อความถูกลบตามคำขอลบบัญชี]" (ของแอดมิน/ระบบอยู่ครบ)', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    await o.b.post(`/api/orders/${o.id}/messages`, { body: 'เบอร์ผม 0812345678' });
    await s.req('POST', `/api/admin/orders/${o.id}/messages`, { body: 'รับทราบครับ' }, auth);
    assert.equal((await o.b.post('/api/me/delete', { password: GOOD_PW })).status, 200);
    const r = await s.req('GET', `/api/admin/orders/${o.id}/messages`, undefined, auth);
    assert.deepEqual(bodies(r, 'customer'), [REDACTED]);
    assert.deepEqual(bodies(r, 'admin'), ['รับทราบครับ']);
    assert.ok(bodies(r, 'system').length >= 1);
    assert.ok(!(await s.dumpAll()).includes('0812345678'), 'ข้อความเดิมต้องไม่เหลือในที่เก็บข้อมูล');
  });

  test('SSE เดิม: ข้อความใหม่มาเป็น event message ทันที (ไม่เปิด connection ใหม่)', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    const ac = new AbortController();
    const res = await fetch(`${s.base}/api/orders/${o.id}/events?t=${o.token}`, { signal: ac.signal });
    const reader = res.body.getReader();
    let text = '';
    const read = (async () => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        text += Buffer.from(value).toString('utf8');
      }
    })().catch(() => {});
    await waitFor(() => text.includes('event: status'));
    await s.req('POST', `/api/admin/orders/${o.id}/messages`, { body: 'แอดมินตอบแล้ว <b>' }, auth);
    const got = await waitFor(() => text.includes('แอดมินตอบแล้ว'), 3000);
    ac.abort();
    await read;
    assert.ok(got, text);
    const ev = text.split('\n\n').find((x) => x.startsWith('event: message') && x.includes('แอดมินตอบแล้ว'));
    const data = JSON.parse(ev.split('\ndata: ')[1]);
    assert.deepEqual({ sender: data.sender, body: data.body }, { sender: 'admin', body: 'แอดมินตอบแล้ว <b>' });
    assert.ok(!('readByAdminAt' in data));
  });
});

describe('แชทในออเดอร์ — หลังบ้าน', () => {
  let s, auth;
  before(async () => {
    s = await startServer();
    auth = await adminAuth(s);
  });
  after(() => s.stop());

  test('ไม่ใช่แอดมิน → 401 ทุก endpoint', async () => {
    const o = await newOrder(s);
    for (const [m, url, body] of [
      ['GET', '/api/admin/messages'], ['GET', `/api/admin/orders/${o.id}/messages`],
      ['POST', `/api/admin/orders/${o.id}/messages`, { body: 'x' }], ['POST', `/api/admin/orders/${o.id}/messages/read`, {}],
    ]) assert.equal((await s.req(m, url, body)).status, 401, url);
  });

  test('inbox เรียงตามข้อความล่าสุด + จำนวนที่ยังไม่อ่าน · อ่านแล้ว → 0 · ตอบ → ลูกค้าเห็น และ audit', async () => {
    const a = await newOrder(s);
    const b = await newOrder(s);
    await notify(s, a);
    await notify(s, b);
    await say(s, a, 'A1');
    await say(s, a, 'A2');
    await say(s, b, 'B1');
    let r = await s.req('GET', '/api/admin/messages', undefined, auth);
    assert.equal(r.status, 200);
    const first = r.body.threads.slice(0, 2);
    assert.deepEqual(first.map((t) => [t.orderId, t.unread, t.last.body]), [[b.id, 1, 'B1'], [a.id, 2, 'A2']]);
    assert.equal(first[1].gameName, 'Garena RoV');
    assert.ok(r.body.unread >= 3);

    // ลูกค้ายังไม่ทัก (มีแค่ข้อความระบบ) → ไม่อยู่ใน inbox
    const quiet = await newOrder(s);
    await notify(s, quiet);
    r = await s.req('GET', '/api/admin/messages', undefined, auth);
    assert.ok(!r.body.threads.some((t) => t.orderId === quiet.id));

    assert.equal((await s.req('POST', `/api/admin/orders/${a.id}/messages/read`, {}, auth)).body.read, 2);
    r = await s.req('GET', '/api/admin/messages', undefined, auth);
    assert.equal(r.body.threads.find((t) => t.orderId === a.id).unread, 0);

    const reply = await s.req('POST', `/api/admin/orders/${a.id}/messages`, { body: 'รับทราบครับ กำลังเติมให้ รอสักครู่' }, auth);
    assert.equal(reply.status, 201);
    const thread = await s.req('GET', `/api/admin/orders/${a.id}/messages`, undefined, auth);
    assert.equal(thread.body.order.id, a.id);
    assert.ok(!('token' in thread.body.order));
    assert.ok(thread.body.messages.find((m) => m.body === 'A1').readByAdminAt);
    const seen = await getMsgs(s, a);
    assert.deepEqual(bodies(seen, 'admin'), ['รับทราบครับ กำลังเติมให้ รอสักครู่']);
    const audit = await s.readData('audit');
    assert.ok(audit.some((x) => x.orderId === a.id && x.action === 'chat_reply' && !x.note.includes('รับทราบ')));

    // ลูกค้าอ่านแล้ว → readByCustomerAt
    assert.equal((await s.req('POST', `/api/orders/${a.id}/messages/read`, { t: a.token })).status, 200);
    const after = await s.req('GET', `/api/admin/orders/${a.id}/messages`, undefined, auth);
    assert.ok(after.body.messages.find((m) => m.sender === 'admin').readByCustomerAt);
  });

  test('แอดมินส่งในออเดอร์ที่ยังไม่จ่าย → 400 · ข้อความว่าง/ยาวเกิน → 400 · ไม่มีออเดอร์ → 404', async () => {
    const o = await newOrder(s);
    assert.equal((await s.req('POST', `/api/admin/orders/${o.id}/messages`, { body: 'x' }, auth)).status, 400);
    await notify(s, o);
    assert.equal((await s.req('POST', `/api/admin/orders/${o.id}/messages`, { body: ' ' }, auth)).status, 400);
    assert.equal((await s.req('POST', `/api/admin/orders/${o.id}/messages`, { body: 'x'.repeat(501) }, auth)).status, 400);
    assert.equal((await s.req('POST', '/api/admin/orders/KZNOPE/messages', { body: 'x' }, auth)).status, 404);
  });
});

describe('แชท — rate limit และนอกเวลาทำการ', () => {
  let s;
  // ช่วงเวลาทำการที่ไม่รวม "ตอนนี้" (เวลาไทย)
  const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
  const nowMin = (() => { const d = new Date(Date.now() + 7 * 3600000); return d.getUTCHours() * 60 + d.getUTCMinutes(); })();
  const HOURS = `ทุกวัน ${hhmm(nowMin + 120)}–${hhmm(nowMin + 180)}`;
  before(async () => { s = await startServer({ RATE_LIMIT_OFF: '0', SHOP_HOURS: HOURS }); });
  after(() => s.stop());

  test('ข้อความแรกนอกเวลาทำการ → ข้อความระบบบอกเวลาทำการ (ครั้งเดียวต่อออเดอร์)', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    await say(s, o, 'สวัสดีครับ');
    await say(s, o, 'ยังอยู่ไหม');
    const r = await getMsgs(s, o);
    const after = bodies(r, 'system').filter((b) => b.startsWith('ตอนนี้นอกเวลาทำการ'));
    assert.deepEqual(after, [`ตอนนี้นอกเวลาทำการ (${HOURS}) แอดมินจะตอบโดยเร็วที่สุด`]);
  });

  test('เกิน 6 ข้อความ/นาที/ออเดอร์ → 429', async () => {
    const o = await newOrder(s);
    await notify(s, o);
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await say(s, o, `ข้อความ ${i}`)).status);
    assert.deepEqual(codes.slice(0, 6), [201, 201, 201, 201, 201, 201]);
    assert.equal(codes[6], 429);
  });
});

describe('ลิงก์ Discord ของร้าน (Part B)', () => {
  const cases = [
    ['https://discord.gg/AbC123', 'https://discord.gg/AbC123'],
    ['https://discord.com/invite/koinz-shop', 'https://discord.com/invite/koinz-shop'],
    ['https://www.discord.com/invite/koinz', 'https://discord.com/invite/koinz'],
    ['https://discord.gg/AbC123/', 'https://discord.gg/AbC123'],
    ['http://discord.gg/AbC123', ''],
    ['https://discord.gg.evil.com/abc', ''],
    ['https://evil.com/discord.gg/abc', ''],
    ['https://discord.com/channels/1/2', ''],
    ['javascript:alert(1)', ''],
    ['https://discord.gg/abc?x=<script>', ''],
    ['', ''],
  ];
  for (const [input, expected] of cases) {
    test(`SHOP_DISCORD_URL=${JSON.stringify(input)} → ${JSON.stringify(expected)}`, () => {
      const env = { ...process.env, SHOP_DISCORD_URL: input };
      const out = require('node:child_process').execFileSync(process.execPath,
        ['-e', "process.stdout.write(require('./src/config').shopDiscordUrl)"],
        { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' });
      assert.equal(out, expected);
    });
  }

  test('/api/config ส่ง shop.discordUrl', async () => {
    const s = await startServer({ SHOP_DISCORD_URL: 'https://discord.gg/koinz' });
    try {
      assert.equal((await s.req('GET', '/api/config')).body.shop.discordUrl, 'https://discord.gg/koinz');
    } finally {
      await s.stop();
    }
  });
});

describe('แชท — ฟังก์ชันภายใน', () => {
  let chat, repo;
  before(() => {
    process.env.DATABASE_URL = '';
    process.env.KOINZ_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'koinz-chat-'));
    chat = require('../src/chat');
    repo = require('../src/repo');
  });

  test('isAfterHours: ช่วงปกติ / ข้ามเที่ยงคืน / อ่านไม่ออก = ไม่เตือน', () => {
    const at = (h, m) => Date.UTC(2026, 0, 1, h - 7, m); // เวลาไทย h:m
    assert.equal(chat.isAfterHours('ทุกวัน 10:00–22:00', at(9, 59)), true);
    assert.equal(chat.isAfterHours('ทุกวัน 10:00–22:00', at(10, 0)), false);
    assert.equal(chat.isAfterHours('09:00-22:00 น.', at(22, 0)), true);
    assert.equal(chat.isAfterHours('18:00 ถึง 02:00', at(1, 30)), false);
    assert.equal(chat.isAfterHours('18:00 ถึง 02:00', at(3, 0)), true);
    assert.equal(chat.isAfterHours('ตลอด 24 ชั่วโมง', at(3, 0)), false);
    assert.equal(chat.isAfterHours('', at(3, 0)), false);
  });

  test('ลบข้อความเก่ากว่า 180 วัน (job cleanup)', async () => {
    const old = new Date(Date.now() - 181 * 24 * 3600 * 1000).toISOString();
    const recent = new Date(Date.now() - 179 * 24 * 3600 * 1000).toISOString();
    await repo.insertMessage({ id: 'M1', orderId: 'KZX', sender: 'customer', body: 'เก่า', createdAt: old });
    await repo.insertMessage({ id: 'M2', orderId: 'KZX', sender: 'customer', body: 'ใหม่', createdAt: recent });
    assert.equal(await chat.cleanup(), 1);
    assert.deepEqual((await repo.listMessages('KZX')).map((m) => m.body), ['ใหม่']);
  });
});
