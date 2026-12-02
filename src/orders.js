// ออเดอร์: สถานะ, การเปลี่ยนสถานะ (transition), audit log และ event bus
const crypto = require('crypto');
const { EventEmitter } = require('events');
const repo = require('./repo');

const STATUSES = [
  'pending_payment', // รอโอน มี QR
  'paid_pending_review', // ลูกค้ากดแจ้งโอน รอร้านตรวจ
  'paid', // ยืนยันยอดแล้ว (webhook หรือแอดมิน)
  'processing', // กำลังเติม
  'completed', // เติมสำเร็จ
  'expired', // ไม่จ่ายภายในเวลา
  'cancelled', // ยกเลิก
  'refund_needed', // จ่ายแล้วแต่เติมไม่สำเร็จ
  'refunded', // คืนเงินแล้ว
];

// สถานะต้นทาง → สถานะที่ไปต่อได้
const ALLOWED = {
  pending_payment: ['paid_pending_review', 'paid', 'expired', 'cancelled'],
  paid_pending_review: ['paid', 'processing', 'completed', 'cancelled'],
  expired: ['paid_pending_review', 'paid', 'cancelled'],
  paid: ['processing', 'completed', 'refund_needed'],
  processing: ['completed', 'refund_needed', 'paid'],
  refund_needed: ['paid', 'processing', 'completed', 'refunded'],
  completed: ['refund_needed'],
  cancelled: [],
  refunded: [],
};

const ACTORS = ['customer', 'admin', 'webhook', 'system'];

const bus = new EventEmitter();
bus.setMaxListeners(0); // ลูกค้าหลายคนเปิด SSE พร้อมกันได้

const nowIso = () => new Date().toISOString();

class TransitionError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // not_found | conflict | invalid
  }
}

function newId() {
  return 'KZ' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
}

// สร้างออเดอร์ใหม่ → { order, created } (idempotencyKey ซ้ำ → ออเดอร์เดิม created: false)
async function create(fields) {
  const at = nowIso();
  const order = {
    id: newId(),
    token: crypto.randomBytes(16).toString('hex'),
    status: 'pending_payment',
    playerNickname: null,
    contact: '',
    lineId: '',
    customerNote: '',
    paymentRef: null,
    supplierRef: null,
    idempotencyKey: null,
    ...fields,
    createdAt: at,
    updatedAt: at,
    history: [{ status: 'pending_payment', at, by: 'customer' }],
  };
  const result = await repo.insertOrder(order, {
    at, orderId: order.id, action: 'create', to: order.status, actor: 'customer',
  });
  if (result.created) bus.emit('status', result.order.id, result.order.status, result.order);
  return result;
}

// จุดเดียวที่เปลี่ยนสถานะออเดอร์ได้ → คืนออเดอร์ที่อัปเดตแล้ว หรือ throw TransitionError
// (ฐานข้อมูล: ล็อกแถว → เช็ค → อัปเดต + history + audit ใน transaction เดียว แล้วค่อย emit)
// wallet: { userId, amountSatang (+ คืน / − ตัด), source, ref, note } → ตัด/คืนยอดเงินในจังหวะเดียวกัน
//   ยอดไม่พอ → throw error code INSUFFICIENT_FUNDS และสถานะไม่เปลี่ยน (ใช้ผ่าน src/wallet.js)
async function transition(id, to, actor, { from, patch, note, wallet } = {}) {
  if (!STATUSES.includes(to)) throw new TransitionError('invalid', 'สถานะไม่ถูกต้อง');
  if (!ACTORS.includes(actor)) throw new Error(`actor ไม่ถูกต้อง: ${actor}`);
  const fromList = from === undefined ? null : [].concat(from);
  const cleanNote = note ? String(note).slice(0, 200) : '';

  const order = await repo.transitionOrder(id, (cur) => {
    if (!cur) throw new TransitionError('not_found', 'ไม่พบออเดอร์');
    const prev = cur.status;
    if (fromList && !fromList.includes(prev)) {
      throw new TransitionError('conflict', `ออเดอร์อยู่ในสถานะ "${prev}" แล้ว`);
    }
    if (!(ALLOWED[prev] || []).includes(to)) {
      throw new TransitionError('invalid', `เปลี่ยนสถานะจาก "${prev}" เป็น "${to}" ไม่ได้`);
    }
    const at = nowIso();
    const { id: _i, token: _t, status: _s, history: _h, ...safePatch } = patch || {};
    const history = { status: to, at, by: actor, ...(cleanNote ? { note: cleanNote } : {}) };
    const audit = { at, orderId: id, action: 'status', from: prev, to, actor, ...(cleanNote ? { note: cleanNote } : {}) };
    return { patch: { ...safePatch, status: to, updatedAt: at }, history, audit };
  }, wallet ? { ...wallet, orderId: id, actor } : null);

  bus.emit('status', id, to, order);
  return order;
}

// ข้อมูลที่ลูกค้าเห็นได้ (ผ่าน token)
function publicView(o) {
  const { token, contact, lineId, idempotencyKey, customerNote, sku, userId, ...rest } = o;
  return rest;
}

// สำหรับหลังบ้าน
function adminView(o) {
  const { token, ...rest } = o;
  return rest;
}

const audit = (entry) => repo.appendAudit({ at: nowIso(), ...entry });

// pending_payment ที่เลยเวลา → expired
async function expireDue(now = Date.now()) {
  let n = 0;
  for (const id of await repo.listExpiredPending(now)) {
    try {
      await transition(id, 'expired', 'system', { from: 'pending_payment' });
      n++;
    } catch (e) {
      if (!(e instanceof TransitionError)) throw e;
    }
  }
  return n;
}

module.exports = {
  STATUSES,
  ALLOWED,
  bus,
  find: (id) => repo.getOrder(id),
  findByIdempotencyKey: (key) => (key ? repo.findOrderByIdempotencyKey(key) : Promise.resolve(null)),
  findByPaymentRef: (ref) => repo.findOrderByPaymentRef(ref),
  list: (opts) => repo.listOrders(opts),
  stats: () => repo.stats(STATUSES),
  create,
  transition,
  TransitionError,
  publicView,
  adminView,
  audit,
  auditFor: (orderId) => repo.auditFor(orderId),
  expireDue,
};
