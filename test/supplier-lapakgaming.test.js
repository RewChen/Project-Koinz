// ต่อ API Lapakgaming (LAUNCH_SUPPLIER_SPEC.md Part B) กับ API ปลอมรูปแบบ { code, data }
// พฤติกรรมของ API ปลอมเลือกจาก user_id (OpenID ของ RoV) ของแต่ละออเดอร์ — เทสรันขนานกันได้
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');

const { ADMIN_PASSWORD, startServer, fakeServer, waitFor } = require('./helpers');
const { ERRORS } = require('../src/suppliers/lapakgaming');

const SECRET = 'lapak-test-secret-0123456789abcdef';
const CB_TOKEN = 'cb-token-0123456789abcdefghijklmn';
const FAKE_IP = '203.0.113.7';

// user_id → พฤติกรรม
const ERROR_UIDS = {
  2000001: 'PRODUCT_NOT_FOUND', 2000002: 'PRODUCT_EMPTY', 2000003: 'PROVIDER_NOT_FOUND', 2000004: 'PROVIDER_INACTIVE',
  2000005: 'USER_ID_CONTAIN_SPACE', 2000006: 'USER_ID_EMPTY', 2000007: 'STOCK_NOT_FOUND', 2000008: 'NOT_ALLOWED',
  2000009: 'PRICE_NOT_MATCH',
};

function createFakeLapak() {
  const st = {
    orders: new Map(), // partner_reference_id → { tid, status, uid, checksLeft, final }
    calls: [],
    balance: 100,
    checkErrorRefs: new Set(),
    dropped: new Set(),
    seq: 0,
  };
  const setup = (app) => {
    app.use((req, res, next) => {
      st.calls.push({ method: req.method, path: req.path, query: req.query, body: req.body, auth: req.get('authorization') });
      if (req.path === '/ip') return next();
      if (req.get('authorization') !== `Bearer ${SECRET}`) return res.status(401).json({ code: 'UNAUTHORIZED', data: {} });
      next();
    });
    app.get('/ip', (req, res) => res.json({ ip: FAKE_IP }));
    app.get('/api/balance', (req, res) => res.json({ code: 'SUCCESS', data: { balance: st.balance, currency: 'IDR' } }));
    app.get('/api/all-products', (req, res) => res.json({
      code: 'SUCCESS',
      data: [
        { code: 'AOV_TH_40', name: 'Garena RoV 40 Coupons', price: 29.5, currency: 'THB', group_product: 'AOV', country_code: req.query.country_code },
        { code: 'AOV_TH_90', name: 'Arena of Valor 90 Coupons', price: 60, currency: 'THB', group_product: 'AOV', country_code: req.query.country_code },
        { code: 'ML78_8-S2', name: 'Mobile Legends 78+8 Diamonds', price: 40, currency: 'THB', group_product: 'ML' },
      ],
    }));
    app.post('/api/order', (req, res) => {
      const b = req.body || {};
      const uid = String(b.user_id || '');
      const ref = b.partner_reference_id;
      if (ERROR_UIDS[uid] && !ref.endsWith('-2')) return res.json({ code: ERROR_UIDS[uid], data: {} });
      if (uid === '3000001') return res.json({ code: 'INSUFFICIENT_BALANCE', data: {} });
      if (uid === '3000002') return res.status(401).json({ code: 'UNAUTHORIZED', data: {} });
      if (uid === '3000003') return res.json({ code: 'SYSTEM_ERROR', data: {} });
      if (uid === '3000004') return res.json({ code: 'UNKNOWN_ERROR', data: {} });
      const tid = `RA${Date.now()}${++st.seq}`;
      const o = { tid, uid, status: 'success', checksLeft: 0, final: 'success' };
      if (!ref.endsWith('-2')) {
        if (uid === '1000002') Object.assign(o, { status: 'pending', checksLeft: 2, final: 'success' });
        if (uid === '1000003') Object.assign(o, { status: 'pending', checksLeft: 1, final: 'failed' });
        if (uid === '1000004') Object.assign(o, { status: 'pending', checksLeft: Infinity });
      }
      // ตัดสายหลังรับคำสั่งแล้ว (เหมือน timeout): 1000005 = สั่งสำเร็จที่ supplier · 1000006 = ครั้งแรกไม่ถึง supplier
      if (uid === '1000006' && !st.dropped.has(ref)) {
        st.dropped.add(ref);
        return req.socket.destroy();
      }
      st.orders.set(ref, o);
      if (uid === '1000005') return req.socket.destroy();
      res.json({ code: 'SUCCESS', data: { tid, status: o.status, partner_reference_id: ref } });
    });
    app.get('/api/order_status', (req, res) => {
      const ref = req.query.partner_reference_id;
      if (st.checkErrorRefs.has(ref)) return res.json({ code: 'SYSTEM_ERROR', data: {} });
      const o = st.orders.get(ref);
      if (!o) return res.json({ code: 'TID_NOT_FOUND', data: {} });
      if (o.status === 'pending' && o.checksLeft !== Infinity) {
        o.checksLeft -= 1;
        if (o.checksLeft < 0) o.status = o.final;
      }
      res.json({ code: 'SUCCESS', data: { tid: o.tid, status: o.status, partner_reference_id: ref } });
    });
  };
  return { st, setup };
}

describe('Lapakgaming', () => {
  let s, lapak, fake, alerts, alertSrv, auth;

  before(async () => {
    fake = createFakeLapak();
    lapak = await fakeServer(fake.setup);
    alerts = [];
    alertSrv = await fakeServer((app) => app.post('/', (req, res) => {
      alerts.push(req.body.content);
      res.json({ ok: true });
    }));
    s = await startServer({
      SUPPLIER_PROVIDER: 'lapakgaming',
      LAPAK_BASE_URL: lapak.url,
      LAPAK_SECRET_KEY: SECRET,
      LAPAK_CALLBACK_TOKEN: CB_TOKEN,
      LAPAK_CHECK_SCHEDULE: '0.3',
      FULFILL_ATTEMPTS: '3',
      FULFILL_RETRY_BASE_SECONDS: '0',
      ADMIN_ALERT_WEBHOOK: alertSrv.url,
      OUTBOUND_IP_URL: `${lapak.url}/ip`,
    }, { games: 'seed' });
    const { token } = (await s.req('POST', '/api/admin/login', { password: ADMIN_PASSWORD })).body;
    auth = { authorization: `Bearer ${token}` };
    const r = await s.req('POST', '/api/admin/games/rov/packages/rov-1/supplier',
      { code: 'AOV_TH_40', price: 29.5, currency: 'THB', groupProduct: 'AOV' }, auth);
    assert.equal(r.status, 200, r.text);
  });
  after(async () => {
    await s.stop();
    await lapak.close();
    await alertSrv.close();
  });

  const order = async (id) => (await s.readData('orders')).find((o) => o.id === id);
  const statusIs = (id, status, ms = 8000) => waitFor(async () => (await order(id)).status === status, ms);
  const creates = (ref) => fake.st.calls.filter((c) => c.path === '/api/order' && c.body.partner_reference_id === ref);
  const checks = (ref) => fake.st.calls.filter((c) => c.path === '/api/order_status' && c.query.partner_reference_id === ref);
  const alertFor = (id, re) => waitFor(() => alerts.find((a) => a.includes(id) && re.test(a)), 8000);
  const jobFor = async (id) => (await s.readData('jobs')).filter((j) => j.orderId === id).at(-1);

  async function paid(uid, packageId = 'rov-1') {
    const r = await s.buy({ gameSlug: 'rov', packageId, playerInputs: { uid } });
    assert.equal(r.status, 201, r.text);
    assert.equal((await s.req('POST', `/api/admin/orders/${r.body.id}/status`, { status: 'paid' }, auth)).status, 200);
    return r.body;
  }

  test('สำเร็จ: เช็คก่อน (ไม่พบ) → สั่ง 1 ครั้ง → completed เก็บ tid · ส่งข้อมูลครบ', async () => {
    const o = await paid('1000001');
    assert.ok(await statusIs(o.id, 'completed'));
    assert.equal(checks(o.id).length, 1);
    const sent = creates(o.id);
    assert.equal(sent.length, 1);
    assert.match((await order(o.id)).supplierRef, /^RA\d+/);
    assert.equal(sent[0].auth, `Bearer ${SECRET}`);
    const b = sent[0].body;
    assert.equal(b.product_code, 'AOV_TH_40');
    assert.equal(b.user_id, '1000001');
    assert.equal(b.partner_reference_id, o.id);
    assert.equal(b.country_code, 'TH');
    assert.equal(b.price, 29.5);
    assert.equal(b.group_product, 'AOV');
    assert.match(b.override_callback_url, /\/api\/webhooks\/supplier\/lapakgaming\/cb-token-/);
    // ไม่เติมซ้ำ
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(creates(o.id).length, 1);
  });

  test('pending → ยังเป็น processing → checkOrder ยืนยันสำเร็จ → completed (ไม่นับเป็นความล้มเหลว)', async () => {
    const o = await paid('1000002');
    assert.ok(await waitFor(() => creates(o.id).length === 1));
    assert.ok(await statusIs(o.id, 'processing'));
    assert.ok(await statusIs(o.id, 'completed'));
    assert.equal(creates(o.id).length, 1);
    assert.ok(checks(o.id).length >= 3);
  });

  test('pending → failed → refund_needed + แจ้งแอดมิน · แอดมินกดเติมใหม่ → ใช้เลขอ้างอิงใหม่ -2', async () => {
    const o = await paid('1000003');
    assert.ok(await statusIs(o.id, 'refund_needed'));
    assert.ok(await alertFor(o.id, /ต้องคืนเงิน/));
    assert.equal(creates(o.id).length, 1);

    assert.equal((await s.req('POST', `/api/admin/orders/${o.id}/retry`, {}, auth)).status, 200);
    assert.ok(await statusIs(o.id, 'completed'));
    assert.equal(creates(o.id).length, 1); // เลขเดิมไม่สั่งซ้ำ
    assert.equal(creates(`${o.id}-2`).length, 1);
  });

  test('error ที่ล้มเหลวแน่ชัด → ไม่ลองใหม่ → refund_needed + เหตุผลภาษาไทย', async () => {
    const list = await Promise.all(Object.keys(ERROR_UIDS).map((uid) => paid(uid)));
    for (const [i, o] of list.entries()) {
      const code = Object.values(ERROR_UIDS)[i];
      assert.ok(await statusIs(o.id, 'refund_needed'), code);
      assert.equal(creates(o.id).length, 1, code);
      const a = await alertFor(o.id, /ต้องคืนเงิน/);
      assert.ok(a && a.includes(ERRORS[code].th), `${code}: ${a}`);
    }
    const price = alerts.find((a) => a.includes(list[8].id));
    assert.match(price, /ดึงรายการสินค้าจาก supplier/);
  });

  test('INSUFFICIENT_BALANCE → ค้าง processing ไม่คืนเงินเอง + แจ้ง "เติมเงิน deposit แล้วกดลองใหม่"', async () => {
    const o = await paid('3000001');
    assert.ok(await alertFor(o.id, /deposit/));
    assert.equal((await order(o.id)).status, 'processing');
    assert.equal(creates(o.id).length, 1);
    assert.match((await jobFor(o.id)).result, /^on_hold:INSUFFICIENT_BALANCE/);
  });

  test('UNAUTHORIZED → ค้าง processing + แจ้งว่า key/IP ไม่อยู่ใน whitelist พร้อม IP ปัจจุบัน', async () => {
    const o = await paid('3000002');
    const a = await alertFor(o.id, /whitelist/);
    assert.ok(a.includes(FAKE_IP), a);
    assert.equal((await order(o.id)).status, 'processing');
  });

  test('SYSTEM_ERROR / UNKNOWN_ERROR → ลองใหม่ครบ FULFILL_ATTEMPTS โดยเช็คก่อนทุกครั้ง แล้วค้างให้แอดมินดู', async () => {
    for (const uid of ['3000003', '3000004']) {
      const o = await paid(uid);
      assert.ok(await alertFor(o.id, /ไม่สำเร็จครบ 3 ครั้ง/), uid);
      assert.equal(creates(o.id).length, 3);
      assert.ok(checks(o.id).length >= 3);
      assert.equal((await order(o.id)).status, 'processing');
    }
  });

  test('ส่งคำสั่งแล้วสายหลุด แต่ supplier รับไปแล้ว → เช็คพบว่าสำเร็จ → ไม่สั่งซ้ำ', async () => {
    const o = await paid('1000005');
    assert.ok(await statusIs(o.id, 'completed'));
    assert.equal(creates(o.id).length, 1);
  });

  test('ส่งคำสั่งแล้วสายหลุด และ supplier ไม่ได้รับ → เช็คพบว่าไม่มี → สั่งใหม่ได้', async () => {
    const o = await paid('1000006');
    assert.ok(await statusIs(o.id, 'completed'));
    assert.equal(creates(o.id).length, 2);
  });

  test('เช็คสถานะไม่ได้ → ห้ามสั่ง + แจ้งแอดมิน', async () => {
    const r = await s.buy({ gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: '1000001' } });
    fake.st.checkErrorRefs.add(r.body.id);
    await s.req('POST', `/api/admin/orders/${r.body.id}/status`, { status: 'paid' }, auth);
    assert.ok(await alertFor(r.body.id, /เช็คสถานะกับ supplier ไม่ได้/));
    await new Promise((x) => setTimeout(x, 800));
    assert.equal(creates(r.body.id).length, 0);
    assert.equal((await order(r.body.id)).status, 'processing');
    fake.st.checkErrorRefs.delete(r.body.id);
    assert.ok(await statusIs(r.body.id, 'completed'));
    assert.equal(creates(r.body.id).length, 1);
  });

  test('callback: token ผิด → 404 · ถูกแต่ไม่รู้จักออเดอร์ → 200 · บอกสำเร็จแต่ checkOrder ยัง pending → เชื่อ checkOrder · ยิงซ้ำไม่เติมซ้ำ', async () => {
    const cb = (token, body) => s.req('POST', `/api/webhooks/supplier/lapakgaming/${token}`, body);
    assert.equal((await cb('wrong-token-0123456789abcdefgh', { partner_reference_id: 'x' })).status, 404);
    assert.equal((await cb(CB_TOKEN, { partner_reference_id: 'KZNOPE', status: 'success' })).status, 200);

    const o = await paid('1000004');
    assert.ok(await waitFor(() => creates(o.id).length === 1));
    let r = await cb(CB_TOKEN, { partner_reference_id: o.id, tid: 'FAKE', status: 'success' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { received: true });
    await new Promise((x) => setTimeout(x, 300));
    assert.equal((await order(o.id)).status, 'processing');

    fake.st.orders.get(o.id).status = 'success';
    const tid = fake.st.orders.get(o.id).tid;
    r = await cb(CB_TOKEN, { data: { tid, partner_reference_id: o.id, status: 'success' } });
    assert.equal(r.status, 200);
    assert.ok(await statusIs(o.id, 'completed', 3000));
    assert.equal((await order(o.id)).supplierRef, tid);
    assert.equal((await cb(CB_TOKEN, { partner_reference_id: o.id, status: 'success' })).status, 200);
    assert.equal(creates(o.id).length, 1);
    const audit = (await s.readData('audit')).filter((a) => a.orderId === o.id && a.action === 'supplier_callback');
    assert.ok(audit.length >= 2);
  });

  test('ยอด deposit ต่ำกว่า LAPAK_LOW_BALANCE_ALERT → แจ้งเตือน · หลังบ้านเห็นยอด และ IP ขาออก', async () => {
    assert.ok(await waitFor(() => alerts.find((a) => /deposit.*เหลือน้อย/.test(a)), 8000));
    const info = (await s.req('GET', '/api/admin/supplier', undefined, auth)).body;
    assert.equal(info.provider, 'lapakgaming');
    assert.equal(info.autoFulfill, true);
    assert.deepEqual({ amount: info.balance.amount, currency: info.balance.currency }, { amount: 100, currency: 'IDR' });
    assert.match(info.callbackUrl, /\/api\/webhooks\/supplier\/lapakgaming\//);
    assert.equal((await s.req('GET', '/api/admin/supplier')).status, 401);
    const ip = await s.req('GET', '/api/admin/outbound-ip', undefined, auth);
    assert.deepEqual(ip.body, { ip: FAKE_IP, viaProxy: false });
    assert.equal((await s.req('GET', '/api/admin/outbound-ip')).status, 401);
  });

  test('หลังบ้าน: ดึงสินค้าเฉพาะเกม + จับคู่แพ็ก (ราคาบาท → อัปเดต cost) + ยกเลิกจับคู่', async () => {
    let r = await s.req('GET', '/api/admin/supplier/products?game=rov', undefined, auth);
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.body.products.map((p) => p.code), ['AOV_TH_40', 'AOV_TH_90']);
    assert.equal(r.body.products[0].countryCode, 'TH');
    r = await s.req('GET', '/api/admin/supplier/products?game=valorant', undefined, auth);
    assert.deepEqual(r.body.products, []);

    r = await s.req('POST', '/api/admin/games/rov/packages/rov-2/supplier', { code: 'AOV_TH_90', price: 60, currency: 'THB' }, auth);
    assert.equal(r.status, 200);
    let pkg = (await s.req('GET', '/api/admin/games', undefined, auth)).body.find((g) => g.slug === 'rov').packages.find((p) => p.id === 'rov-2');
    assert.deepEqual([pkg.sku, pkg.supplier, pkg.supplierPrice, pkg.cost], ['AOV_TH_90', 'lapakgaming', 60, 60]);
    // ลูกค้าไม่เห็นข้อมูล supplier
    const pub = JSON.stringify((await s.req('GET', '/api/games/rov')).body);
    assert.ok(!/AOV_TH|supplier|cost/.test(pub), pub);
    assert.equal((await s.req('POST', '/api/admin/games/rov/packages/rov-2/supplier', { code: 'bad code!', price: 1 }, auth)).status, 400);
    r = await s.req('POST', '/api/admin/games/rov/packages/rov-2/supplier', { clear: true }, auth);
    pkg = r.body;
    assert.equal(pkg.supplier, undefined);
    const notes = (await s.readData('audit')).filter((a) => a.action === 'package_supplier').map((a) => a.note);
    assert.ok(notes.some((n) => n.includes('AOV_TH_90')));
  });

  test('แพ็กที่ยังไม่จับคู่สินค้า → ไม่ส่งไป supplier ออเดอร์รอแอดมินเติมเอง', async () => {
    const o = await paid('1000001', 'rov-3');
    assert.ok(await alertFor(o.id, /ยังไม่ได้จับคู่สินค้า/));
    assert.equal((await order(o.id)).status, 'paid');
    assert.equal(creates(o.id).length, 0);
  });

  test('ไม่มี secret key หรือ token ของ callback ใน audit, ข้อมูลที่เก็บ หรือ log', async () => {
    const audit = (await s.readData('audit')).filter((a) => /^supplier_/.test(a.action));
    assert.ok(audit.length > 10);
    assert.ok(audit.some((a) => a.note.includes('override_callback_url')));
    const all = (await s.dumpAll()) + s.log() + alerts.join('\n');
    assert.ok(!all.includes(SECRET), 'secret key หลุด');
    assert.ok(!all.includes(CB_TOKEN), 'token callback หลุด');
  });
});

describe('Lapakgaming: proxy ขาออก + ค่าตั้งค่า', () => {
  test('LAPAK_PROXY_URL: คำขอวิ่งผ่าน proxy แบบ CONNECT (พร้อม Proxy-Authorization)', async () => {
    const fake = createFakeLapak();
    const lapak = await fakeServer(fake.setup);
    const tunnels = [];
    const proxy = http.createServer();
    proxy.on('connect', (req, socket, head) => {
      tunnels.push({ target: req.url, auth: req.headers['proxy-authorization'] });
      const [host, port] = req.url.split(':');
      const up = net.connect(Number(port), host, () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        up.write(head);
        up.pipe(socket);
        socket.pipe(up);
      });
      up.on('error', () => socket.destroy());
    });
    await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
    const s = await startServer({
      SUPPLIER_PROVIDER: 'lapakgaming',
      LAPAK_BASE_URL: lapak.url,
      LAPAK_SECRET_KEY: SECRET,
      LAPAK_PROXY_URL: `http://user:p%40ss@127.0.0.1:${proxy.address().port}`,
      OUTBOUND_IP_URL: `${lapak.url}/ip`,
    });
    try {
      const { token } = (await s.req('POST', '/api/admin/login', { password: ADMIN_PASSWORD })).body;
      const auth = { authorization: `Bearer ${token}` };
      const info = (await s.req('GET', '/api/admin/supplier?fresh=1', undefined, auth)).body;
      assert.equal(info.balance.amount, 100);
      assert.equal(info.proxy, true);
      assert.deepEqual((await s.req('GET', '/api/admin/outbound-ip', undefined, auth)).body, { ip: FAKE_IP, viaProxy: true });
      assert.ok(tunnels.length >= 2);
      assert.equal(tunnels[0].auth, 'Basic ' + Buffer.from('user:p@ss').toString('base64'));
    } finally {
      await s.stop();
      await lapak.close();
      await new Promise((r) => proxy.close(r));
    }
  });

  test('ค่าผิด → ไม่ start บอกเหตุผล · ไม่ตั้ง key = ปิดเติมอัตโนมัติ · callback ปิด = 404', async () => {
    await assert.rejects(startServer({ SUPPLIER_PROVIDER: 'nope' }), /SUPPLIER_PROVIDER/);
    await assert.rejects(startServer({ SUPPLIER_PROVIDER: 'lapakgaming', LAPAK_CALLBACK_TOKEN: 'short' }), /LAPAK_CALLBACK_TOKEN/);
    const s = await startServer({ SUPPLIER_PROVIDER: 'lapakgaming' });
    try {
      assert.equal((await s.req('GET', '/api/config')).body.autoFulfill, false);
      assert.equal((await s.req('POST', '/api/webhooks/supplier/lapakgaming/anything-at-all-0123456789', {})).status, 404);
    } finally {
      await s.stop();
    }
  });
});
