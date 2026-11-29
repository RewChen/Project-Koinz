// จำลอง API ของ supplier เติมเกม + ตรวจชื่อผู้เล่น สำหรับเทส E2E เท่านั้น
//   POST /__mode {mode}  ok | fail | fail-twice-then-ok | slow  (ล้างประวัติการเรียกด้วย)
//   GET  /__calls        ดูว่าโดนเรียกกี่ครั้ง ด้วย body อะไร
const express = require('express');

const MODES = ['ok', 'fail', 'fail-twice-then-ok', 'slow'];

function createMock({ slowMs = 3000 } = {}) {
  let mode = 'ok';
  let calls = [];
  let topups = 0;
  const app = express();
  app.use(express.json());

  const record = (req) =>
    calls.push({
      path: req.path,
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
