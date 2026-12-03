// กระเป๋าเงินสมาชิก: ยอดเงิน, จ่ายออเดอร์ด้วยยอดเงิน, แอดมินปรับยอด/คืนเงิน (ไฟล์ JSON หรือ PostgreSQL)
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { ADMIN_PASSWORD, startServer, fakeServer, waitFor, mlOrder, browser, member } = require('./helpers');

const PRICE = 159; // mlOrder() = mobile-legends-3

async function adminHeaders(s) {
  const { token } = (await s.req('POST', '/api/admin/login', { password: ADMIN_PASSWORD })).body;
  return { authorization: `Bearer ${token}` };
}

// ใส่ยอดเงินให้สมาชิกผ่านหลังบ้าน → userId
async function topUp(s, admin, who, amount) {
  const found = await s.req('GET', `/api/admin/wallets?q=${encodeURIComponent(who.email)}`, undefined, admin);
  const userId = found.body.wallets[0].userId;
  if (amount) {
    const r = await s.req('POST', `/api/admin/wallets/${userId}/adjust`, { amount, reason: 'เติมเงินทดสอบ' }, admin);
    assert.equal(r.status, 200, r.text);
  }
  return userId;
}

const balanceOf = async (who) => (await who.get('/api/me/wallet')).body.balance;
const orderOf = async (s, id) => (await s.readData('orders')).find((o) => o.id === id);

describe('กระเป๋าเงิน — ยอดเงินและหลังบ้าน', () => {
  let s, admin;
  before(async () => {
    s = await startServer();
    admin = await adminHeaders(s);
  });
  after(() => s.stop());

  test('สมาชิกใหม่ยอด 0 · guest ดูไม่ได้ · ตอบ no-store', async () => {
    const a = await member(s);
    const r = await a.get('/api/me/wallet');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { balance: 0, entries: [] });
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal((await browser(s).get('/api/me/wallet')).status, 401);
  });

  test('แอดมินปรับยอด: ต้องมีเหตุผล · เพิ่ม/หักได้ · หักเกินยอดไม่ได้ · บันทึก audit', async () => {
    const a = await member(s);
    const userId = await topUp(s, admin, a, 0);
    const adjust = (body) => s.req('POST', `/api/admin/wallets/${userId}/adjust`, body, admin);

    assert.equal((await adjust({ amount: 100 })).status, 400);
    assert.equal((await adjust({ amount: 0, reason: 'ศูนย์บาท' })).status, 400);
    assert.equal((await adjust({ amount: 'abc', reason: 'ไม่ใช่ตัวเลข' })).status, 400);
    assert.equal((await adjust({ amount: 500.25, reason: 'โอนเข้าบัญชีร้าน' })).body.balance, 500.25);
    assert.equal((await adjust({ amount: -0.25, reason: 'ปัดเศษ' })).body.balance, 500);
    const over = await adjust({ amount: -501, reason: 'หักเกิน' });
    assert.equal(over.status, 409);
    assert.equal(over.body.error, 'หักเกินยอดคงเหลือของลูกค้าไม่ได้');
    assert.equal(await balanceOf(a), 500);

    const mine = (await a.get('/api/me/wallet')).body.entries;
    assert.deepEqual(mine.map((e) => [e.amount, e.balanceAfter, e.source]), [[-0.25, 500, 'admin'], [500.25, 500.25, 'admin']]);
    assert.ok(!('userId' in mine[0]) && !('ref' in mine[0]), 'ไม่ส่ง userId/ref ให้หน้าเว็บ');

    const audit = await s.readData('audit');
    assert.ok(audit.some((x) => x.action === 'wallet_adjust' && x.actor === 'admin' && x.note.includes('โอนเข้าบัญชีร้าน')));

    const detail = await s.req('GET', `/api/admin/wallets/${userId}`, undefined, admin);
    assert.equal(detail.body.balance, 500);
    assert.equal(detail.body.entries.length, 2);
    const list = await s.req('GET', '/api/admin/wallets', undefined, admin);
    assert.ok(list.body.total >= 500);
    assert.ok(list.body.wallets.some((w) => w.userId === userId && w.balance === 500));
  });

  test('หลังบ้าน: ต้องล็อกอิน · บัญชีที่ไม่มีอยู่ → 404', async () => {
    assert.equal((await s.req('GET', '/api/admin/wallets')).status, 401);
    const missing = '00000000-0000-4000-8000-000000000000';
    assert.equal((await s.req('GET', `/api/admin/wallets/${missing}`, undefined, admin)).status, 404);
    assert.equal((await s.req('POST', `/api/admin/wallets/${missing}/adjust`, { amount: 10, reason: 'ทดสอบ' }, admin)).status, 404);
    assert.equal((await s.req('GET', '/api/admin/wallets/not-a-uuid', undefined, admin)).status, 404);
  });

  test('ลบบัญชีไม่ได้ขณะยังมียอดเงิน', async () => {
    const a = await member(s);
    await topUp(s, admin, a, 10);
    const r = await a.post('/api/me/delete', { password: 'Coins-and-dragons-77' });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /ยอดเงินเหลือ/);
    assert.equal((await a.get('/api/me')).status, 200, 'บัญชียังอยู่');
  });
});

describe('กระเป๋าเงิน — จ่ายออเดอร์ด้วยยอดเงิน', () => {
  let s, admin;
  before(async () => {
    s = await startServer();
    admin = await adminHeaders(s);
  });
  after(() => s.stop());

  test('ยอดพอ → paid ทันที ตัดยอดครั้งเดียว · จ่ายซ้ำ → 409 ยอดไม่เปลี่ยน', async () => {
    const a = await member(s);
    await topUp(s, admin, a, 500);
    const { id } = (await a.post('/api/orders', mlOrder())).body;

    const r = await a.post(`/api/orders/${id}/pay-wallet`, {});
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.balance, 500 - PRICE);
    const order = await orderOf(s, id);
    assert.equal(order.status, 'paid');
    assert.equal(order.paidWith, 'wallet');
    assert.ok(order.paidAt);
    assert.deepEqual(order.history.map((h) => [h.status, h.by]), [['pending_payment', 'customer'], ['paid', 'customer']]);

    const again = await a.post(`/api/orders/${id}/pay-wallet`, {});
    assert.equal(again.status, 409);
    assert.equal(await balanceOf(a), 500 - PRICE);
    const entries = (await a.get('/api/me/wallet')).body.entries;
    assert.deepEqual(entries[0], { ...entries[0], amount: -PRICE, source: 'order', orderId: id });
    assert.equal(entries.filter((e) => e.source === 'order').length, 1);

    // หน้าออเดอร์เห็นว่าจ่ายด้วยยอดเงิน
    assert.equal((await a.get(`/api/orders/${id}`)).body.paidWith, 'wallet');
  });

  test('ยอดไม่พอ → 409 ภาษาไทย ออเดอร์ยังรอจ่าย ยอดไม่เปลี่ยน', async () => {
    const a = await member(s);
    await topUp(s, admin, a, 100);
    const { id } = (await a.post('/api/orders', mlOrder())).body;
    const r = await a.post(`/api/orders/${id}/pay-wallet`, {});
    assert.equal(r.status, 409);
    assert.equal(r.body.error, 'ยอดเงินไม่พอ เติมเงินก่อนแล้วลองใหม่อีกครั้ง');
    assert.equal((await orderOf(s, id)).status, 'pending_payment');
    assert.equal(await balanceOf(a), 100);
    assert.equal((await a.get('/api/me/wallet')).body.entries.length, 1);
  });

  test('จ่ายพร้อมกัน 2 ออเดอร์ แต่ยอดพอแค่ใบเดียว → สำเร็จใบเดียว ยอดไม่ติดลบ', async () => {
    const a = await member(s);
    await topUp(s, admin, a, PRICE);
    const o1 = (await a.post('/api/orders', mlOrder())).body;
    const o2 = (await a.post('/api/orders', mlOrder({ playerInputs: { uid: '987654321', zone: '4321' } }))).body;
    const results = await Promise.all([o1, o2].map((o) => a.post(`/api/orders/${o.id}/pay-wallet`, {})));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await balanceOf(a), 0);
    const statuses = [(await orderOf(s, o1.id)).status, (await orderOf(s, o2.id)).status].sort();
    assert.deepEqual(statuses, ['paid', 'pending_payment']);
  });

  test('ออเดอร์หมดเวลาแล้วก็จ่ายด้วยยอดเงินได้', async () => {
    const a = await member(s);
    await topUp(s, admin, a, 200);
    const { id } = (await a.post('/api/orders', mlOrder())).body;
    await s.mutate('orders', {
      json: (list) => { list.find((o) => o.id === id).status = 'expired'; },
      sql: "UPDATE orders SET status = 'expired' WHERE id = $1",
      params: [id],
    });
    const r = await a.post(`/api/orders/${id}/pay-wallet`, {});
    assert.equal(r.status, 200, r.text);
    assert.equal((await orderOf(s, id)).status, 'paid');
  });

  test('คนอื่น/guest จ่ายแทนไม่ได้ · ไม่มี Origin หรือข้ามเว็บ → 403', async () => {
    const a = await member(s);
    const b = await member(s);
    await topUp(s, admin, b, 500);
    const { id } = (await a.post('/api/orders', mlOrder())).body;
    assert.equal((await b.post(`/api/orders/${id}/pay-wallet`, {})).status, 404);
    assert.equal((await browser(s).post(`/api/orders/${id}/pay-wallet`, {})).status, 401);
    assert.equal((await b.post('/api/orders/KZNOTEXIST/pay-wallet', {})).status, 404);
    const cookie = `koinz_sid=${a.jar.koinz_sid}`;
    const noOrigin = await fetch(`${s.base}/api/orders/${id}/pay-wallet`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: '{}',
    });
    assert.equal(noOrigin.status, 403);
    const evil = await fetch(`${s.base}/api/orders/${id}/pay-wallet`, {
      method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: 'https://evil.example' }, body: '{}',
    });
    assert.equal(evil.status, 403);
    assert.equal(await balanceOf(b), 500);
    assert.equal((await orderOf(s, id)).status, 'pending_payment');
  });

  test('คืนเข้ายอดเงิน: เฉพาะออเดอร์ที่จ่ายด้วยยอดเงินและรอคืนเงิน · คืนครั้งเดียว', async () => {
    const a = await member(s);
    await topUp(s, admin, a, 300);
    const { id } = (await a.post('/api/orders', mlOrder())).body;
    await a.post(`/api/orders/${id}/pay-wallet`, {});
    const refund = () => s.req('POST', `/api/admin/orders/${id}/refund-wallet`, { note: 'เติมไม่เข้า' }, admin);

    assert.equal((await refund()).status, 409, 'ยังไม่ใช่ refund_needed');
    assert.equal(await balanceOf(a), 300 - PRICE);
    assert.equal((await s.req('POST', `/api/admin/orders/${id}/status`, { status: 'refund_needed' }, admin)).status, 200);
    const r = await refund();
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.balance, 300);
    assert.equal((await orderOf(s, id)).status, 'refunded');
    assert.equal((await refund()).status, 409);
    assert.equal(await balanceOf(a), 300);
    assert.deepEqual((await a.get('/api/me/wallet')).body.entries[0], {
      ...(await a.get('/api/me/wallet')).body.entries[0], amount: PRICE, source: 'refund', orderId: id,
    });

    // ออเดอร์ที่จ่ายด้วย QR คืนเข้ายอดเงินไม่ได้
    const qr = (await a.post('/api/orders', mlOrder())).body;
    await s.req('POST', `/api/admin/orders/${qr.id}/status`, { status: 'paid' }, admin);
    await s.req('POST', `/api/admin/orders/${qr.id}/status`, { status: 'refund_needed' }, admin);
    assert.equal((await s.req('POST', `/api/admin/orders/${qr.id}/refund-wallet`, {}, admin)).status, 400);
  });
});

describe('กระเป๋าเงิน — จ่ายแล้วเข้าคิวเติมเกมอัตโนมัติ', () => {
  test('pay-wallet → supplier → completed', async () => {
    const calls = [];
    const sup = await fakeServer((app) =>
      app.post('/topups', (req, res) => {
        calls.push(req.body);
        res.json({ status: 'success', reference: 'SUP-WALLET' });
      })
    );
    const s = await startServer({ SUPPLIER_API_URL: sup.url, SUPPLIER_API_KEY: 'sk_test' });
    try {
      const admin = await adminHeaders(s);
      const a = await member(s);
      await topUp(s, admin, a, 1000);
      const { id } = (await a.post('/api/orders', mlOrder())).body;
      assert.equal((await a.post(`/api/orders/${id}/pay-wallet`, {})).status, 200);
      const done = await waitFor(async () => (await orderOf(s, id)).status === 'completed', 8000);
      assert.ok(done, 'ออเดอร์ควรจบที่ completed');
      assert.equal(calls.length, 1);
      assert.equal(calls[0].reference, id);
      assert.equal(await balanceOf(a), 1000 - PRICE);
    } finally {
      await s.stop();
      await sup.close();
    }
  });
});

// ---------------------------------------------------------------------------
// ซองอั่งเปา TrueMoney (ใช้ TrueMoney จำลอง — ห้ามเรียกของจริงในเทส)
const SHOP_PHONE = '0800000000';
const giftLink = (code) => `https://gift.truemoney.com/campaign/?v=${code}`;

async function fakeTrueMoney() {
  const calls = [];
  const used = new Set();
  const state = { down: false };
  const srv = await fakeServer((app) =>
    app.post('/campaign/vouchers/:code/redeem', (req, res) => {
      const code = req.params.code;
      calls.push({ code, body: req.body });
      if (state.down || code.startsWith('DOWN')) return res.status(503).type('html').send('<html>busy</html>');
      if (code.startsWith('EXPIRED')) return res.status(400).json({ status: { code: 'VOUCHER_EXPIRED' } });
      if (used.has(code) || code.startsWith('USED')) return res.status(400).json({ status: { code: 'VOUCHER_OUT_OF_STOCK' } });
      used.add(code);
      const baht = code.startsWith('G250') ? '250.50' : '100.00';
      res.json({ status: { code: 'SUCCESS' }, data: { voucher: { amount_baht: baht }, my_ticket: { amount_baht: baht } } });
    })
  );
  return { ...srv, calls, used, state };
}

describe('เติมเงิน — ซองอั่งเปา TrueMoney', () => {
  let s, tm, admin;
  before(async () => {
    tm = await fakeTrueMoney();
    s = await startServer({ TRUEMONEY_GIFT_PHONE: '080-000-0000', TRUEMONEY_GIFT_API_URL: tm.url });
    admin = await adminHeaders(s);
  });
  after(async () => {
    await s.stop();
    await tm.close();
  });

  test('/api/config บอกว่าเปิดช่องทางนี้ แต่ไม่มีเบอร์ร้าน', async () => {
    const r = await s.req('GET', '/api/config');
    assert.deepEqual(r.body.topupMethods, ['truemoney', 'coupon']);
    assert.ok(!r.text.includes(SHOP_PHONE));
  });

  test('ซองใช้ได้ → เข้ายอดตามยอดที่ TrueMoney บอก · ส่งเบอร์ร้าน · ใช้ซองซ้ำไม่ได้ · ไม่เก็บรหัสซองไว้', async () => {
    const a = await member(s);
    const code = 'G250' + 'A1b2C3d4E5f6G7h8';
    const r = await a.post('/api/me/topups/truemoney', { link: giftLink(code) });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.body.status, 'credited');
    assert.equal(r.body.amount, 250.5);
    assert.equal(r.body.balance, 250.5);
    const call = tm.calls.find((c) => c.code === code);
    assert.deepEqual(call.body, { mobile: SHOP_PHONE, voucher_hash: code });

    const entry = (await a.get('/api/me/wallet')).body.entries[0];
    assert.deepEqual([entry.amount, entry.source], [250.5, 'truemoney']);

    const again = await a.post('/api/me/topups/truemoney', { link: code });
    assert.equal(again.status, 400);
    assert.match(again.body.error, /ถูกรับไปแล้ว/);
    assert.equal(await balanceOf(a), 250.5);
    assert.ok(!(await s.dumpAll()).includes(code), 'รหัสซองไม่ควรค้างในข้อมูลหลังจบ');
  });

  test('ลิงก์ผิด / เว็บอื่น → 400 ไม่เรียก TrueMoney · guest / ข้ามเว็บ → 401 / 403', async () => {
    const a = await member(s);
    const before = tm.calls.length;
    for (const link of ['', 'hello', 'https://evil.example/campaign/?v=AAAAAAAAAAAA', 'https://gift.truemoney.com/campaign/?v=<x>']) {
      const r = await a.post('/api/me/topups/truemoney', { link });
      assert.equal(r.status, 400, link);
    }
    assert.equal(tm.calls.length, before);
    assert.equal((await browser(s).post('/api/me/topups/truemoney', { link: 'AAAAAAAAAAAA' })).status, 401);
    const evil = await fetch(`${s.base}/api/me/topups/truemoney`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: `koinz_sid=${a.jar.koinz_sid}` },
      body: JSON.stringify({ link: 'AAAAAAAAAAAA' }),
    });
    assert.equal(evil.status, 403);
  });

  test('ซองหมดอายุ / ถูกใช้แล้ว → 400 ข้อความภาษาไทย ยอดไม่เปลี่ยน', async () => {
    const a = await member(s);
    const expired = await a.post('/api/me/topups/truemoney', { link: giftLink('EXPIRED0000000') });
    assert.equal(expired.status, 400);
    assert.match(expired.body.error, /หมดอายุ/);
    const used = await a.post('/api/me/topups/truemoney', { link: giftLink('USED0000000000') });
    assert.equal(used.status, 400);
    assert.equal(await balanceOf(a), 0);
  });

  test('TrueMoney ไม่ตอบ → 202 pending · แอดมินเห็น ลองใหม่จนเข้ายอด · ปฏิเสธได้', async () => {
    const a = await member(s);
    tm.state.down = true;
    const r = await a.post('/api/me/topups/truemoney', { link: giftLink('Pend1ng0000001') });
    assert.equal(r.status, 202, r.text);
    assert.equal(r.body.status, 'pending');
    assert.equal(await balanceOf(a), 0);

    let list = (await s.req('GET', '/api/admin/topups', undefined, admin)).body;
    const item = list.find((t) => t.id === r.body.id);
    assert.ok(item, 'แอดมินต้องเห็นรายการค้าง');
    assert.equal(item.email, a.email);
    assert.ok(!('secret' in item) && !('ref' in item), 'ไม่ส่งรหัสซองให้หลังบ้าน');
    assert.match(item.reason, /HTTP 503/);

    // ยังล่มอยู่ → ยัง pending
    assert.equal((await s.req('POST', `/api/admin/topups/${r.body.id}/retry`, {}, admin)).body.status, 'pending');
    tm.state.down = false;
    const ok = await s.req('POST', `/api/admin/topups/${r.body.id}/retry`, {}, admin);
    assert.equal(ok.status, 200, ok.text);
    assert.equal(ok.body.status, 'credited');
    assert.equal(await balanceOf(a), 100);
    assert.equal((await s.req('POST', `/api/admin/topups/${r.body.id}/retry`, {}, admin)).status, 409);

    // อีกรายการ: แอดมินปฏิเสธ
    tm.state.down = true;
    const p2 = (await a.post('/api/me/topups/truemoney', { link: giftLink('Pend1ng0000002') })).body;
    tm.state.down = false;
    assert.equal((await s.req('POST', `/api/admin/topups/${p2.id}/reject`, { reason: 'ซองไม่เข้าร้าน' }, admin)).status, 200);
    assert.equal((await s.req('POST', `/api/admin/topups/${p2.id}/reject`, {}, admin)).status, 409);
    list = (await s.req('GET', '/api/admin/topups', undefined, admin)).body;
    assert.ok(!list.some((t) => t.id === r.body.id || t.id === p2.id));
    assert.equal(await balanceOf(a), 100);
    assert.ok((await s.readData('audit')).some((x) => x.action === 'topup_reject'));
    assert.equal((await s.req('GET', '/api/admin/topups')).status, 401);
  });
});

describe('เติมเงิน — ตั้งค่า TrueMoney', () => {
  test('ไม่ตั้งเบอร์ = ปิดช่องทาง (404) · เบอร์ผิดรูปแบบ = ไม่ยอม start', async () => {
    const s = await startServer();
    try {
      assert.deepEqual((await s.req('GET', '/api/config')).body.topupMethods, ['coupon']);
      const a = await member(s);
      assert.equal((await a.post('/api/me/topups/truemoney', { link: 'AAAAAAAAAAAA' })).status, 404);
    } finally {
      await s.stop();
    }
    await assert.rejects(startServer({ TRUEMONEY_GIFT_PHONE: '12345' }), /TRUEMONEY_GIFT_PHONE/);
  });
});

// ---------------------------------------------------------------------------
// พร้อมเพย์อัตโนมัติ: QR ยอดรวมสตางค์ → webhook bank-transfer จับคู่ยอด / แอดมินยืนยันเอง
const nodeCrypto = require('node:crypto');
const WH_SECRET = 'whsec_wallet_test';

async function bankTransfer(s, payload, secret = WH_SECRET) {
  const raw = JSON.stringify(payload);
  const sig = nodeCrypto.createHmac('sha256', secret).update(raw).digest('hex');
  return s.req('POST', '/api/webhooks/bank-transfer', raw, { 'x-payment-signature': sig });
}

async function fakeAlerts() {
  const alerts = [];
  const srv = await fakeServer((app) => app.post('/alert', (req, res) => { alerts.push(req.body); res.status(204).end(); }));
  return { alerts, url: srv.url + '/alert', close: srv.close };
}

describe('เติมเงิน — พร้อมเพย์อัตโนมัติ', () => {
  let s, admin, alert;
  before(async () => {
    alert = await fakeAlerts();
    s = await startServer({
      PROMPTPAY_ID: '0812345678', PAYMENT_WEBHOOK_SECRET: WH_SECRET, ORDER_TTL_MINUTES: '0.03',
      WALLET_TOPUP_MIN: '10', WALLET_TOPUP_MAX: '5000', ADMIN_ALERT_WEBHOOK: alert.url,
    });
    admin = await adminHeaders(s);
  });
  after(async () => {
    await s.stop();
    await alert.close();
  });

  test('/api/config เปิดพร้อมเพย์เมื่อตั้ง PROMPTPAY_ID', async () => {
    assert.deepEqual((await s.req('GET', '/api/config')).body.topupMethods, ['promptpay', 'coupon']);
  });

  test('สร้าง QR: ยอดมีสตางค์ 1–99 ไม่ซ้ำกันระหว่างรายการที่รอโอน · จำนวนต้องเป็นบาทเต็มในช่วงที่ร้านตั้ง', async () => {
    const a = await member(s);
    for (const bad of [9, 5001, 10.5, 'abc', undefined]) {
      const r = await a.post('/api/me/topups/promptpay', { amount: bad });
      assert.equal(r.status, 400, String(bad));
      assert.match(r.body.error, /บาทเต็ม/);
    }
    const made = [];
    for (let i = 0; i < 5; i++) made.push((await a.post('/api/me/topups/promptpay', { amount: 100 })).body);
    for (const t of made) {
      assert.ok(t.amount > 100 && t.amount < 101, String(t.amount));
      assert.match(t.qr, /^data:image\/png;base64,/);
      assert.equal(t.status, 'pending');
      assert.ok(Date.parse(t.expiresAt) > Date.now());
    }
    assert.equal(new Set(made.map((t) => t.amount)).size, 5, 'สตางค์ห้ามซ้ำกัน');
    assert.equal((await browser(s).post('/api/me/topups/promptpay', { amount: 100 })).status, 401);
  });

  test('ยอดเดียวกันจองครบ 99 ช่อง → 409 ให้ลองจำนวนอื่น', async () => {
    const a = await member(s);
    const results = [];
    for (let i = 0; i < 99; i++) results.push((await a.post('/api/me/topups/promptpay', { amount: 4321 })).status);
    assert.ok(results.every((x) => x === 201), results.join(','));
    const full = await a.post('/api/me/topups/promptpay', { amount: 4321 });
    assert.equal(full.status, 409);
    assert.match(full.body.error, /จำนวนอื่น/);
  });

  test('เงินเข้าตรงยอด → เข้ายอดทันที · ref ซ้ำ → duplicate · ลายเซ็นผิด → 401 · ลูกค้าเห็นสถานะ credited', async () => {
    const a = await member(s);
    const t = (await a.post('/api/me/topups/promptpay', { amount: 250 })).body;
    assert.equal((await bankTransfer(s, { amount: t.amount, ref: 'BANK-A1' }, 'wrong')).status, 401);
    assert.equal((await a.get(`/api/me/topups/${t.id}`)).body.status, 'pending');

    const r = await bankTransfer(s, { amount: t.amount, ref: 'BANK-A1', paidAt: new Date().toISOString() });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.body.status, r.body.topupId], ['credited', t.id]);
    assert.equal(await balanceOf(a), t.amount);

    const again = await bankTransfer(s, { amount: t.amount, ref: 'BANK-A1' });
    assert.equal(again.body.status, 'duplicate');
    assert.equal(await balanceOf(a), t.amount);

    const seen = (await a.get(`/api/me/topups/${t.id}`)).body;
    assert.deepEqual([seen.status, seen.balance], ['credited', t.amount]);
    const entry = (await a.get('/api/me/wallet')).body.entries[0];
    assert.deepEqual([entry.amount, entry.source], [t.amount, 'promptpay']);

    const other = await member(s);
    assert.equal((await other.get(`/api/me/topups/${t.id}`)).status, 404, 'ดูรายการของคนอื่นไม่ได้');
  });

  test('ยอดไม่ตรงรายการไหน → 202 unmatched + แจ้งเตือนแอดมิน ไม่เข้ายอดใคร', async () => {
    const before = alert.alerts.length;
    const r = await bankTransfer(s, { amount: 777.77, ref: 'BANK-NOPE' });
    assert.equal(r.status, 202);
    assert.equal(r.body.status, 'unmatched');
    await waitFor(() => alert.alerts.length > before);
    assert.match(JSON.stringify(alert.alerts.at(-1)), /777\.77/);
    assert.equal((await bankTransfer(s, { amount: 0, ref: 'X' })).status, 400);
  });

  test('QR หมดเวลาแล้วเงินมาช้า → ยังเข้ายอด · แอดมินยืนยันเองได้ · ยืนยันซ้ำไม่ได้', async () => {
    const a = await member(s);
    const late = (await a.post('/api/me/topups/promptpay', { amount: 60 })).body;
    await waitFor(async () => (await a.get(`/api/me/topups/${late.id}`)).body.status === 'expired', 6000);
    assert.equal((await bankTransfer(s, { amount: late.amount, ref: 'BANK-LATE' })).body.status, 'credited');

    const manual = (await a.post('/api/me/topups/promptpay', { amount: 70 })).body;
    const listed = (await s.req('GET', '/api/admin/topups', undefined, admin)).body.find((x) => x.id === manual.id);
    assert.deepEqual([listed.method, listed.amount], ['promptpay', manual.amount]);
    const ok = await s.req('POST', `/api/admin/topups/${manual.id}/approve`, {}, admin);
    assert.equal(ok.status, 200, ok.text);
    assert.equal(await balanceOf(a), Math.round((late.amount + manual.amount) * 100) / 100);
    assert.equal((await s.req('POST', `/api/admin/topups/${manual.id}/approve`, {}, admin)).status, 409);
    assert.ok((await s.readData('audit')).some((x) => x.action === 'topup_approve'));
    // รายการที่เข้ายอดแล้ว เงินที่ยอดเดียวกันเข้ามาอีก → ไม่จับคู่ซ้ำ
    assert.equal((await bankTransfer(s, { amount: manual.amount, ref: 'BANK-AGAIN' })).body.status, 'unmatched');
  });
});

describe('เติมเงิน — พร้อมเพย์ปิด / webhook ปิด', () => {
  test('ไม่ตั้ง PROMPTPAY_ID → 404 · ไม่ตั้ง secret → webhook 404', async () => {
    const s = await startServer();
    try {
      const a = await member(s);
      assert.equal((await a.post('/api/me/topups/promptpay', { amount: 100 })).status, 404);
      assert.equal((await bankTransfer(s, { amount: 1, ref: 'x' })).status, 404);
    } finally {
      await s.stop();
    }
  });
});

// ---------------------------------------------------------------------------
describe('เติมเงิน — คูปอง', () => {
  let s, admin;
  const create = (body) => s.req('POST', '/api/admin/coupons', body, admin);
  before(async () => {
    s = await startServer();
    admin = await adminHeaders(s);
  });
  after(() => s.stop());

  test('แอดมินสร้างคูปอง: ตรวจค่า · รหัส XXXX-XXXX-XXXX ไม่ซ้ำ · บันทึก audit · ต้องล็อกอิน', async () => {
    assert.equal((await s.req('POST', '/api/admin/coupons', { amount: 50 })).status, 401);
    for (const bad of [{ amount: 0 }, { amount: 10.555 }, { amount: 50, count: 0 }, { amount: 50, count: 201 },
      { amount: 50, maxUses: 0 }, { amount: 50, expiresAt: '2000-01-01' }, { amount: 50, expiresAt: 'xx' }]) {
      assert.equal((await create(bad)).status, 400, JSON.stringify(bad));
    }
    const r = await create({ amount: 50, count: 20, note: 'แจกไลฟ์' });
    assert.equal(r.status, 201, r.text);
    assert.equal(r.body.length, 20);
    assert.ok(r.body.every((k) => /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(k.code)));
    assert.equal(new Set(r.body.map((k) => k.code)).size, 20);
    assert.ok(r.body.every((k) => k.amount === 50 && k.maxUses === 1 && k.usedCount === 0 && k.active));
    const list = (await s.req('GET', '/api/admin/coupons', undefined, admin)).body;
    assert.ok(list.length >= 20);
    assert.ok((await s.readData('audit')).some((x) => x.action === 'coupon_create'));
  });

  test('ใช้คูปอง: เข้ายอด · คนเดิมใช้ซ้ำไม่ได้ · ใช้ครบแล้วใช้ไม่ได้ · พิมพ์ตัวเล็ก/ไม่มีขีดก็ได้', async () => {
    const [k] = (await create({ amount: 35.5, maxUses: 2 })).body;
    const a = await member(s);
    const b = await member(s);
    const c = await member(s);
    const ra = await a.post('/api/me/topups/coupon', { code: k.code.toLowerCase().replace(/-/g, ' ') });
    assert.equal(ra.status, 200, ra.text);
    assert.deepEqual(ra.body, { amount: 35.5, balance: 35.5 });
    const again = await a.post('/api/me/topups/coupon', { code: k.code });
    assert.equal(again.status, 409);
    assert.equal(again.body.error, 'คุณใช้คูปองนี้ไปแล้ว');
    assert.equal((await b.post('/api/me/topups/coupon', { code: k.code })).status, 200);
    const full = await c.post('/api/me/topups/coupon', { code: k.code });
    assert.equal(full.status, 409);
    assert.equal(full.body.error, 'คูปองนี้ถูกใช้ครบจำนวนแล้ว');
    assert.equal(await balanceOf(c), 0);
    const entry = (await a.get('/api/me/wallet')).body.entries[0];
    assert.deepEqual([entry.amount, entry.source], [35.5, 'coupon']);
    const listed = (await s.req('GET', '/api/admin/coupons', undefined, admin)).body.find((x) => x.id === k.id);
    assert.equal(listed.usedCount, 2);
  });

  test('รหัสผิด / ปิดแล้ว / หมดอายุ → ข้อความภาษาไทย ยอดไม่เปลี่ยน · guest → 401', async () => {
    const a = await member(s);
    const bad = await a.post('/api/me/topups/coupon', { code: 'AAAA-BBBB-CCCC' });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /ไม่พบรหัสคูปอง/);
    assert.equal((await a.post('/api/me/topups/coupon', { code: 'สั้น' })).status, 400);

    const [off] = (await create({ amount: 20 })).body;
    const dis = await s.req('POST', `/api/admin/coupons/${off.id}/active`, { active: false }, admin);
    assert.equal(dis.body.active, false);
    assert.equal((await a.post('/api/me/topups/coupon', { code: off.code })).body.error, 'คูปองนี้ถูกปิดใช้งานแล้ว');

    const [soon] = (await create({ amount: 20, expiresAt: new Date(Date.now() + 1500).toISOString() })).body;
    await new Promise((r) => setTimeout(r, 1700));
    assert.equal((await a.post('/api/me/topups/coupon', { code: soon.code })).body.error, 'คูปองนี้หมดอายุแล้ว');
    assert.equal(await balanceOf(a), 0);
    assert.equal((await browser(s).post('/api/me/topups/coupon', { code: off.code })).status, 401);
  });

  test('สองคนใช้คูปองใบสุดท้ายพร้อมกัน → สำเร็จคนเดียว', async () => {
    const [k] = (await create({ amount: 99 })).body;
    const people = await Promise.all([member(s), member(s), member(s)]);
    const results = await Promise.all(people.map((p) => p.post('/api/me/topups/coupon', { code: k.code })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
    const balances = await Promise.all(people.map(balanceOf));
    assert.equal(balances.reduce((x, y) => x + y, 0), 99);
  });
});
