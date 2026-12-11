// งานเบื้องหลัง: คิวเติมเกมผ่าน supplier (+retry) และกวาดออเดอร์หมดอายุ
// คิวเก็บใน data/jobs.json หรือตาราง jobs จึงทำต่อได้หลังรีสตาร์ท
//   generic      → สั่งแล้วรอผลทันที ไม่สำเร็จ = ลองใหม่ ครบ FULFILL_ATTEMPTS → refund_needed (พฤติกรรมเดิม)
//   lapakgaming  → เช็คสถานะกับ supplier ก่อนสั่งทุกครั้ง (กันเติมซ้ำ) · pending = รอเช็คซ้ำ · ดู runChecked()
const crypto = require('crypto');
const config = require('./config');
const repo = require('./repo');
const orders = require('./orders');
const catalog = require('./catalog');
const adapters = require('./adapters');
const topups = require('./topups');
const suppliers = require('./suppliers');

const SWEEP_MS = 2000;
const TICK_MS = 500;
const LEASE_MS = 60000; // จองงานไว้ 60 วิ (supplier timeout 20 วิ × เช็ค + สั่ง) — ถ้าเซิร์ฟเวอร์ดับ งานจะถูกหยิบใหม่เอง
const CLEANUP_MS = 60 * 60 * 1000;
const KEEP_DONE_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_MAX_MS = 24 * 60 * 60 * 1000; // supplier ยังไม่จบเกิน 24 ชม. → ให้แอดมินดู
const MAX_REF_GEN = 5; // แอดมินกดเติมใหม่หลัง supplier ปฏิเสธ → ใช้เลขอ้างอิงใหม่ KZ…-2, -3 … ได้ไม่เกินนี้
const BALANCE_CHECK_MS = 15 * 60 * 1000;
const BALANCE_ALERT_EVERY_MS = 60 * 60 * 1000;

const nowIso = () => new Date().toISOString();
const baht = (n) => '฿' + Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });
const orderLine = (o) => `ออเดอร์ ${o.id} · ${o.gameName} ${o.packageName} · ${o.playerLabel} · ${baht(o.amount)}`;
// เลขอ้างอิงที่ส่งให้ supplier: ครั้งแรก = เลขออเดอร์ · ครั้งต่อไป (หลังถูกปฏิเสธแล้วแอดมินกดเติมใหม่) = เลขออเดอร์-2, -3 …
const refFor = (orderId, gen) => (gen <= 1 ? orderId : `${orderId}-${gen}`);
const orderIdFromRef = (ref) => String(ref || '').replace(/-\d{1,2}$/, '');

// เข้าคิวเติมเกม (ถ้ามีงานของออเดอร์นี้ค้างอยู่แล้วจะไม่สร้างซ้ำ) → { job, created }
// manual: แอดมินกด "เติมใหม่" — ถ้า supplier ปฏิเสธเลขอ้างอิงเดิมไปแล้ว ให้สั่งด้วยเลขใหม่ได้
async function enqueueFulfill(orderId, { manual = false } = {}) {
  const result = await repo.enqueueJob({
    id: 'JB' + crypto.randomBytes(6).toString('hex').toUpperCase(),
    type: 'fulfill',
    orderId,
    attempts: 0,
    runAt: nowIso(),
    lastError: null,
    done: false,
    result: null,
    createdAt: nowIso(),
    meta: manual ? { manual: true } : {},
  });
  setImmediate(tick);
  return result;
}

const finish = (job, result, patch = {}) => repo.updateJob(job.id, { done: true, result, finishedAt: nowIso(), ...patch });

// แพ็กเกจปัจจุบันของออเดอร์ (เกมที่ปิดขายแล้วก็หาได้)
async function packageOf(order) {
  const game = await catalog.findGame(order.gameSlug, { includeInactive: true });
  const pkg = game && (game.packages || []).find((p) => p.id === order.packageId);
  return { game, pkg };
}

// job.attempts ถูกนับเพิ่มแล้วตอนจองงาน (นับก่อนเรียก supplier เผื่อเซิร์ฟเวอร์ดับกลางทาง)
async function runFulfill(job) {
  let order = await orders.find(job.orderId);
  if (!order) return finish(job, 'order_missing');
  const supplier = suppliers.current();
  const { game, pkg } = await packageOf(order);

  // Lapakgaming: แพ็กที่ยังไม่จับคู่สินค้า → แอดมินเติมเอง (ออเดอร์อยู่ "ยืนยันยอดแล้ว" ตามเดิม)
  if (supplier.canCheck && order.status === 'paid' && !(pkg && pkg.supplier === supplier.name && pkg.sku)) {
    adapters.sendAlert(`✋ แพ็กนี้ยังไม่ได้จับคู่สินค้า ${supplier.name} — แอดมินเติมเอง: ${orderLine(order)}`);
    return finish(job, 'manual:not_mapped');
  }

  try {
    if (order.status === 'paid') {
      order = await orders.transition(order.id, 'processing', 'system', { from: 'paid' });
    }
  } catch (e) {
    if (e instanceof orders.TransitionError) return finish(job, `skipped:${e.message}`);
    throw e;
  }
  if (order.status !== 'processing') return finish(job, `skipped:${order.status}`);

  if (supplier.canCheck) return runChecked(job, order, supplier, game, pkg);
  return runGeneric(job, order, supplier, pkg);
}

// ---------- generic: พฤติกรรมเดิม ----------
async function runGeneric(job, order, supplier, pkg) {
  // sku ณ ตอนสั่ง (ถ้าออเดอร์เก่าไม่มี ใช้จากแคตตาล็อกปัจจุบัน)
  const sku = order.sku || (pkg && pkg.sku);
  const attempts = job.attempts;
  try {
    if (!sku) throw new Error('แพ็กเกจนี้ไม่มี sku สำหรับ supplier');
    const { supplierRef } = await supplier.createOrder(order, { ...(pkg || {}), sku });
    await orders.transition(order.id, 'completed', 'system', { from: 'processing', patch: { supplierRef } });
    await finish(job, 'completed', { lastError: null, supplierRef });
  } catch (e) {
    if (e instanceof orders.TransitionError) return finish(job, `skipped:${e.message}`);
    const lastError = String(e.message || e).slice(0, 300);
    if (attempts >= config.fulfillAttempts) {
      try {
        await orders.transition(order.id, 'refund_needed', 'system', { from: 'processing', note: lastError });
      } catch (te) {
        if (!(te instanceof orders.TransitionError)) throw te;
      }
      await finish(job, 'failed', { lastError });
      adapters.sendAlert(`❌ เติมไม่สำเร็จครบ ${attempts} ครั้ง ต้องคืนเงิน: ${orderLine(order)} · ${lastError}`);
    } else {
      const delay = config.fulfillRetryBaseSeconds * 1000 * 2 ** (attempts - 1); // 3, 6, 12 วิ…
      await repo.updateJob(job.id, { lastError, runAt: new Date(Date.now() + delay).toISOString() });
    }
  }
}

// ---------- supplier ที่เช็คสถานะได้ (Lapakgaming) ----------
// บันทึกทุก request/response ลง audit ของออเดอร์ (ตัด secret key และ token ของ callback ออกแล้ว)
async function logSupplier(orderId, action, ref, r, supplier) {
  const summary = `${ref} → ${r.code}${r.state ? ` (${r.state})` : ''}${r.supplierRef ? ` · tid ${r.supplierRef}` : ''}`;
  const detail = supplier.redact ? supplier.redact(r.log) : JSON.stringify(r.log);
  await orders.audit({ orderId, action, actor: 'system', note: `${summary} · ${detail}`.slice(0, 2000) });
}

// จบงานด้วยผลที่ supplier ยืนยันแล้ว: success → completed · failed → refund_needed + แจ้งแอดมิน
async function settle(job, order, r, ref, reason = '') {
  const supplierRef = r.supplierRef || ref;
  try {
    if (r.state === 'success') {
      await orders.transition(order.id, 'completed', 'system', { from: 'processing', patch: { supplierRef } });
      if (job) await finish(job, 'completed', { lastError: null, supplierRef });
      return 'completed';
    }
    const why = reason || r.reason || `supplier แจ้งว่าเติมไม่สำเร็จ (${r.code})`;
    await orders.transition(order.id, 'refund_needed', 'system', { from: 'processing', note: why, patch: { supplierRef } });
    if (job) await finish(job, 'failed', { lastError: why, supplierRef });
    adapters.sendAlert(`❌ เติมไม่สำเร็จ ต้องคืนเงิน: ${orderLine(order)} · ${why}`);
    return 'refund_needed';
  } catch (e) {
    if (!(e instanceof orders.TransitionError)) throw e;
    if (job) await finish(job, `skipped:${e.message}`);
    return 'skipped';
  }
}

// ค้างไว้ที่ processing ให้แอดมินดู (ไม่คืนเงินเอง) — แอดมินแก้แล้วกด "เติมใหม่" (เช็คสถานะก่อนเสมอ)
async function hold(job, order, code, message) {
  let text = message;
  if (code === 'UNAUTHORIZED') {
    const ip = await suppliers.outboundIp().then((x) => x.ip).catch(() => 'ดูไม่ได้');
    text = `key หรือ IP ไม่อยู่ใน whitelist ของ Lapakgaming (IP ขาออกตอนนี้: ${ip})`;
  }
  await finish(job, `on_hold:${code}`, { lastError: text.slice(0, 300), meta: job.meta });
  adapters.sendAlert(`⏸️ เติมค้างอยู่ ต้องให้แอดมินดู: ${orderLine(order)} · ${text}`);
}

function nextCheckDelayMs(checks) {
  const list = config.lapakCheckSchedule;
  return list[Math.min(Math.max(checks - 1, 0), list.length - 1)] * 1000;
}

// supplier ยังไม่จบ → ยังเป็น processing แล้วเช็คซ้ำ (1 → 2 → 5 → ทุก 10 นาที สูงสุด 24 ชม.) ไม่นับเป็นความล้มเหลว
async function waitPending(job, order, r) {
  const meta = job.meta;
  meta.pendingSince = meta.pendingSince || nowIso();
  if (r.supplierRef) meta.tid = r.supplierRef;
  meta.checks = (meta.checks || 0) + 1;
  if (Date.now() - Date.parse(meta.pendingSince) > PENDING_MAX_MS) {
    return hold(job, order, 'PENDING_TIMEOUT', `supplier ยังไม่ยืนยันผลเกิน 24 ชั่วโมง (tid ${meta.tid || '-'}) — ตรวจกับ Lapakgaming แล้วกดเติมสำเร็จ/ต้องคืนเงินเอง`);
  }
  await repo.updateJob(job.id, {
    meta, supplierRef: meta.tid || null, lastError: null,
    runAt: new Date(Date.now() + nextCheckDelayMs(meta.checks)).toISOString(),
  });
  return 'pending';
}

// เช็คสถานะไม่ได้ (เครือข่าย/ระบบ supplier) → ห้ามสั่งใหม่ รอเช็คอีกรอบ · แจ้งแอดมินครั้งแรก · เกิน 24 ชม. → hold
async function waitCheckError(job, order, r) {
  const meta = job.meta;
  if (r.code === 'UNAUTHORIZED') return hold(job, order, r.code, r.reason);
  meta.errorSince = meta.errorSince || nowIso();
  meta.errors = (meta.errors || 0) + 1;
  if (!meta.alerted) {
    meta.alerted = true;
    adapters.sendAlert(`⚠️ เช็คสถานะกับ supplier ไม่ได้ (ยังไม่สั่งซ้ำ จะลองเช็คใหม่เอง): ${orderLine(order)} · ${r.reason || r.code}`);
  }
  if (Date.now() - Date.parse(meta.errorSince) > PENDING_MAX_MS) return hold(job, order, r.code, r.reason || r.code);
  await repo.updateJob(job.id, {
    meta, lastError: String(r.reason || r.code).slice(0, 300),
    runAt: new Date(Date.now() + nextCheckDelayMs(meta.errors)).toISOString(),
  });
  return 'check_error';
}

// แอดมินพาออเดอร์จาก "ต้องคืนเงิน" กลับมาเติมใหม่ (ปุ่มเติมใหม่ หรือเปลี่ยนสถานะเอง) — ประวัติมี refund_needed ก่อน paid ล่าสุด
function retriedAfterRefund(order) {
  const h = order.history || [];
  const lastPaid = h.map((x) => x.status).lastIndexOf('paid');
  return lastPaid > 0 && h.slice(0, lastPaid).some((x) => x.status === 'refund_needed');
}

async function runChecked(job, order, supplier, game, pkg) {
  job.meta = { ...(job.meta || {}) };
  const meta = job.meta;

  // B4: เช็คกับ supplier ก่อนสั่งเสมอ (คำขอก่อนหน้าอาจถึงแล้วแม้ timeout / เซิร์ฟเวอร์ดับกลางคัน / แอดมินกดเติมใหม่)
  let gen = meta.gen || 1;
  for (;;) {
    const ref = refFor(order.id, gen);
    const c = await supplier.checkOrder(order, { ref, tid: gen === meta.gen ? meta.tid : null });
    await logSupplier(order.id, 'supplier_check', ref, c, supplier);
    if (c.state === 'success') return settle(job, order, c, ref);
    if (c.state === 'pending') {
      meta.gen = gen;
      return waitPending(job, order, c);
    }
    if (c.state === 'error') return waitCheckError(job, order, c);
    if (c.state === 'failed') {
      // แอดมินกดเติมใหม่หลัง supplier ปฏิเสธ → ข้ามเลขอ้างอิงที่ล้มเหลวไปแล้ว (งานนี้ยังไม่ได้สั่งเลขไหน)
      if ((meta.manual || retriedAfterRefund(order)) && !meta.gen && gen < MAX_REF_GEN) {
        gen += 1;
        continue;
      }
      return settle(job, order, c, ref);
    }
    // not_found: ยังไม่มีออเดอร์นี้ที่ supplier
    if (meta.pendingSince) {
      return hold(job, order, 'TID_NOT_FOUND', `supplier เคยตอบว่ากำลังเติม แต่ตอนนี้หาออเดอร์ไม่เจอ (${ref}) — ตรวจกับ Lapakgaming ก่อนกดเติมใหม่`);
    }
    meta.gen = gen;
    break;
  }

  const ref = refFor(order.id, meta.gen);
  if (!(pkg && pkg.supplier === supplier.name && pkg.sku)) {
    return hold(job, order, 'NOT_MAPPED', `แพ็กนี้ยังไม่ได้จับคู่สินค้า ${supplier.name} — จับคู่ในหลังบ้านแล้วกดเติมใหม่ หรือเติมเองแล้วกดเติมสำเร็จ`);
  }
  meta.creates = meta.creates || 0;
  if (meta.creates >= config.fulfillAttempts) {
    return hold(job, order, 'GAVE_UP', `สั่งเติมไม่สำเร็จครบ ${meta.creates} ครั้ง (${job.lastError || '-'}) — ตรวจกับ supplier แล้วกดเติมใหม่ หรือเปลี่ยนเป็นต้องคืนเงิน`);
  }
  meta.creates += 1;
  meta.sentAt = nowIso();
  await repo.updateJob(job.id, { meta }); // บันทึกก่อนส่ง: ดับกลางทาง → รอบหน้าเช็คก่อนเสมอ

  const r = await supplier.createOrder(order, pkg, game, { ref });
  await logSupplier(order.id, 'supplier_create', ref, r, supplier);
  if (r.state === 'success') return settle(job, order, r, ref);
  if (r.state === 'pending') return waitPending(job, order, r);
  if (r.action === 'refund') return settle(job, order, r, ref, r.reason);
  if (r.action === 'hold') return hold(job, order, r.code, r.reason);
  // retry (เครือข่าย / SYSTEM_ERROR / UNKNOWN_ERROR / code ที่ไม่รู้จัก) — รอบหน้าเช็คสถานะก่อนสั่งใหม่
  const lastError = `${r.code}: ${r.reason || ''}`.slice(0, 300);
  job.lastError = lastError;
  if (meta.creates >= config.fulfillAttempts) {
    return hold(job, order, 'GAVE_UP', `สั่งเติมไม่สำเร็จครบ ${meta.creates} ครั้ง (${lastError}) — ตรวจกับ supplier แล้วกดเติมใหม่ หรือเปลี่ยนเป็นต้องคืนเงิน`);
  }
  const delay = config.fulfillRetryBaseSeconds * 1000 * 2 ** (meta.creates - 1);
  await repo.updateJob(job.id, { meta, lastError, runAt: new Date(Date.now() + delay).toISOString() });
  return 'retry';
}

// callback จาก supplier: ไม่เชื่อ body — เช็คสถานะจริงกับ API ก่อน แล้วค่อยจบออเดอร์ (ไม่สั่งเติมจากที่นี่เด็ดขาด)
// → 'completed' | 'refund_needed' | 'pending' | 'ignored' | …
async function confirmFromSupplier({ ref, tid }) {
  const supplier = suppliers.current();
  if (!supplier.canCheck || !config.autoFulfill) return 'ignored';
  const jobs = await repo.listJobs();
  let job = null;
  let orderId = ref ? orderIdFromRef(ref) : '';
  if (!orderId && tid) {
    job = jobs.find((j) => !j.done && j.meta && j.meta.tid === tid) || null;
    orderId = job ? job.orderId : '';
  }
  const order = orderId ? await orders.find(orderId) : null;
  if (!order || order.status !== 'processing') return 'ignored';
  job = job || jobs.find((j) => !j.done && j.orderId === order.id) || null;
  const meta = (job && job.meta) || {};
  const useRef = ref || refFor(order.id, meta.gen || 1);
  const c = await supplier.checkOrder(order, { ref: useRef, tid: tid || meta.tid || null });
  await logSupplier(order.id, 'supplier_check', useRef, c, supplier);
  if (c.state === 'success' || c.state === 'failed') return settle(job, order, c, useRef);
  return c.state;
}

let ticking = false;
async function tick() {
  if (!config.autoFulfill || ticking) return;
  ticking = true;
  try {
    const jobs = await repo.claimDueJobs(Date.now(), LEASE_MS);
    // งานคนละออเดอร์รันพร้อมกันได้ (จองแล้ว ไม่ถูกหยิบซ้ำ)
    for (const job of jobs) {
      runFulfill(job)
        .catch((e) => console.error(`งานเติมเกม ${job.id} ผิดพลาด:`, e && e.stack ? e.stack : String(e)))
        .finally(() => setImmediate(tick));
    }
  } catch (e) {
    console.error('ดึงคิวงานไม่สำเร็จ:', e.message);
  } finally {
    ticking = false;
  }
}

// ---------- ยอด deposit ของ supplier ----------
let lastLowBalanceAlert = 0;
async function checkBalance() {
  if (!config.autoFulfill || !suppliers.current().canCheck) return null;
  const b = await suppliers.balance({ fresh: true });
  if (b.error) {
    if (b.code === 'UNAUTHORIZED') {
      const ip = await suppliers.outboundIp().then((x) => x.ip).catch(() => 'ดูไม่ได้');
      if (Date.now() - lastLowBalanceAlert > BALANCE_ALERT_EVERY_MS) {
        lastLowBalanceAlert = Date.now();
        adapters.sendAlert(`🔑 ดูยอด deposit ไม่ได้: key หรือ IP ไม่อยู่ใน whitelist ของ Lapakgaming (IP ขาออกตอนนี้: ${ip})`);
      }
    }
    return b;
  }
  const { amount, currency } = b.value;
  if (amount < config.lapakLowBalanceAlert && Date.now() - lastLowBalanceAlert > BALANCE_ALERT_EVERY_MS) {
    lastLowBalanceAlert = Date.now();
    adapters.sendAlert(`💰 ยอด deposit ที่ supplier เหลือน้อย: ${amount.toLocaleString('th-TH')} ${currency} (แจ้งเมื่อต่ำกว่า ${config.lapakLowBalanceAlert.toLocaleString('th-TH')}) — เติม deposit ก่อนออเดอร์ค้าง`);
  }
  return b;
}

async function cleanup() {
  try {
    await repo.cleanupJobs(Date.now() - KEEP_DONE_MS);
  } catch (e) {
    console.error('ล้างงานเก่าไม่สำเร็จ:', e.message);
  }
  // ข้อความแชทในออเดอร์เก่ากว่า 180 วัน (PDPA)
  try {
    await require('./chat').cleanup();
  } catch (e) {
    console.error('ล้างข้อความแชทเก่าไม่สำเร็จ:', e.message);
  }
  // session ที่หมดอายุ และลิงก์ตั้งรหัสใหม่ที่ใช้แล้ว/หมดอายุ
  try {
    await require('./auth/session').cleanup();
    await require('./auth/members').cleanup();
  } catch (e) {
    console.error('ล้าง session เก่าไม่สำเร็จ:', e.message);
  }
}

let sweeping = false;
async function sweepExpired() {
  if (sweeping) return;
  sweeping = true;
  try {
    await orders.expireDue();
    await topups.expireDue(); // QR พร้อมเพย์เติมเงินหมดเวลา
  } catch (e) {
    console.error('กวาดออเดอร์/QR เติมเงินหมดอายุไม่สำเร็จ:', e.message);
  } finally {
    sweeping = false;
  }
}

// ออเดอร์เปลี่ยนเป็น paid → เข้าคิวเติม
function onStatus(id, to) {
  if (to === 'paid' && config.autoFulfill) {
    enqueueFulfill(id).catch((e) => console.error(`เข้าคิวเติม ${id} ไม่สำเร็จ:`, e.message));
  }
}

let timers = [];

async function start() {
  stop();
  orders.bus.on('status', onStatus);
  if (config.autoFulfill) {
    // ออเดอร์ที่จ่ายแล้วแต่ยังไม่มีงานในคิว (เช่น เซิร์ฟเวอร์ดับจังหวะพอดี) → เข้าคิว
    for (const id of await repo.paidOrdersWithoutActiveJob()) await enqueueFulfill(id);
    timers.push(setInterval(tick, TICK_MS));
    setImmediate(tick);
    if (suppliers.current().canCheck) {
      const run = () => checkBalance().catch((e) => console.error('เช็คยอด deposit ไม่สำเร็จ:', e.message));
      timers.push(setTimeout(run, 3000));
      timers.push(setInterval(run, BALANCE_CHECK_MS));
    }
  }
  sweepExpired();
  cleanup();
  timers.push(setInterval(sweepExpired, SWEEP_MS));
  timers.push(setInterval(cleanup, CLEANUP_MS));
}

function stop() {
  orders.bus.off('status', onStatus);
  timers.forEach(clearInterval); // clearInterval ล้าง setTimeout ได้ด้วย
  timers = [];
}

module.exports = {
  start,
  stop,
  enqueueFulfill,
  activeJobFor: (orderId) => repo.activeJobFor(orderId),
  confirmFromSupplier,
  checkBalance,
  sweepExpired,
  tick,
  refFor,
};
