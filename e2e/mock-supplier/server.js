// จำลอง API ของ supplier เติมเกม + ตรวจชื่อผู้เล่น สำหรับเทส E2E เท่านั้น
//   POST /__mode {mode}  ok | fail | fail-twice-then-ok | slow  (ล้างประวัติการเรียกด้วย)
//   GET  /__calls        ดูว่าโดนเรียกกี่ครั้ง ด้วย body อะไร
//   /lapak/api/*         จำลอง Lapakgaming ({ code, data } · path เดียวกับ src/suppliers/lapakgaming.js)
//   POST /__lapak {mode}          success | pending (ค่าเริ่มต้น pending: ออเดอร์ค้างจนกว่าจะสั่ง complete)
//   POST /__lapak/complete {ref}  ออเดอร์นี้สำเร็จที่ supplier แล้ว (ต่อจากนี้แอปค่อยรู้ผ่าน callback → เช็คสถานะ)
//   GET  /ip              IP ขาออกปลอม (OUTBOUND_IP_URL)
const express = require('express');

const MODES = ['ok', 'fail', 'fail-twice-then-ok', 'slow'];

function createMock({ slowMs = 3000 } = {}) {
  let mode = 'ok';
  let calls = [];
  let topups = 0;
  let lapakMode = 'pending';
  const lapakOrders = new Map(); // partner_reference_id → { tid, status }
  const LAPAK_KEY = 'Bearer e2e-lapak-key';
  const app = express();
  app.use(express.json());

  const record = (req) =>
    calls.push({
      path: req.baseUrl + req.path,
      body: req.body,
      idempotencyKey: req.get('idempotency-key') || null,
      authorization: req.get('authorization') || null,
    });

  app.post('/__mode', (req, res) => {
    const next = req.body && req.body.mode;
    if (!MODES.includes(next)) return res.status(400).json({ error: `mode ต้องเป็น ${MODES.join(', ')}` });
    mode = next;
    calls = [];
    topups = 0;
    res.json({ mode });
  });

  app.get('/__calls', (req, res) => res.json({ mode, calls }));

  // ---------- Lapakgaming จำลอง ----------
  app.post('/__lapak', (req, res) => {
    const next = req.body && req.body.mode;
    if (!['success', 'pending'].includes(next)) return res.status(400).json({ error: 'mode ต้องเป็น success หรือ pending' });
    lapakMode = next;
    res.json({ mode: lapakMode });
  });
  app.post('/__lapak/complete', (req, res) => {
    const o = lapakOrders.get(req.body && req.body.ref);
    if (!o) return res.status(404).json({ error: 'ไม่มีออเดอร์นี้' });
    o.status = 'success';
    res.json({ ref: req.body.ref, ...o });
  });
  app.get('/ip', (req, res) => res.json({ ip: '203.0.113.10' }));
  app.use('/lapak/api', (req, res, next) => {
    record(req);
    if (req.get('authorization') !== LAPAK_KEY) return res.status(401).json({ code: 'UNAUTHORIZED', data: {} });
    next();
  });
  app.get('/lapak/api/balance', (req, res) => res.json({ code: 'SUCCESS', data: { balance: 1000000, currency: 'IDR' } }));
  app.get('/lapak/api/all-products', (req, res) => res.json({
    code: 'SUCCESS',
    data: [{ code: 'AOV_E2E_40', name: 'Garena RoV 40 Coupons (E2E)', price: 29.5, currency: 'THB', group_product: 'AOV', country_code: 'TH' }],
  }));
  app.post('/lapak/api/order', (req, res) => {
    const ref = req.body && req.body.partner_reference_id;
    if (!ref) return res.json({ code: 'UNKNOWN_ERROR', data: {} });
    const o = { tid: `RAE2E${lapakOrders.size + 1}`, status: lapakMode === 'success' ? 'success' : 'pending' };
    lapakOrders.set(ref, o);
    res.json({ code: 'SUCCESS', data: { ...o, partner_reference_id: ref } });
  });
  app.get('/lapak/api/order_status', (req, res) => {
    const o = lapakOrders.get(req.query.partner_reference_id);
    if (!o) return res.json({ code: 'TID_NOT_FOUND', data: {} });
    res.json({ code: 'SUCCESS', data: { ...o, partner_reference_id: req.query.partner_reference_id } });
  });

  app.post('/topups', (req, res) => {
    record(req);
    topups++;
    if (mode === 'fail' || (mode === 'fail-twice-then-ok' && topups <= 2)) {
      return res.status(500).json({ error: 'mock: supplier ล่ม' });
    }
    const ok = () => res.json({ status: 'success', reference: `MOCK-${req.body.reference}` });
    if (mode === 'slow') return setTimeout(ok, slowMs);
    ok();
  });

  // uid 000000000 = ไม่พบผู้เล่น · 424242424 = ชื่อในเกมที่มีโค้ดแฝง (ข้อมูลจาก supplier เชื่อไม่ได้)
  app.post('/lookup', (req, res) => {
    record(req);
    const player = (req.body && req.body.player) || {};
    const id = player.uid || Object.values(player)[0];
    if (!id || id === '000000000') return res.status(404).json({ error: 'mock: ไม่พบผู้เล่น' });
    res.json({ nickname: id === '424242424' ? '<img src=x onerror=alert(1)>' : `E2E ${id}` });
  });

  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 4000;
  createMock().listen(port, () => console.log(`mock supplier ฟังที่ :${port}`));
}

module.exports = { createMock };
