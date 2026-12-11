// แชทในออเดอร์ (ORDER_CHAT_SPEC.md Part A): ลูกค้าที่จ่ายแล้วคุยกับแอดมินในหน้าออเดอร์ · ทุกข้อความผูกกับออเดอร์เดียว
// ข้อความเป็นตัวอักษรล้วน (ห้ามแนบไฟล์/รูป) · หน้าเว็บแสดงด้วย textContent เท่านั้น
const crypto = require('crypto');
const config = require('./config');
const repo = require('./repo');
const orders = require('./orders');
const adapters = require('./adapters');

const MAX_LEN = 500;
const MAX_CUSTOMER_MESSAGES = 100; // ต่อออเดอร์
const OPEN_STATUSES = ['paid_pending_review', 'paid', 'processing', 'completed', 'refund_needed', 'refunded'];
const FINAL_STATUSES = ['completed', 'refunded'];
const CLOSE_AFTER_MS = 7 * 24 * 3600 * 1000; // หลังสถานะสุดท้าย
const KEEP_MS = 180 * 24 * 3600 * 1000; // ลบข้อความอัตโนมัติ (PDPA)
const ALERT_EVERY_MS = 5 * 60 * 1000; // แจ้งแอดมิน 1 ครั้ง/ออเดอร์/5 นาที

// ข้อความระบบตอนเปลี่ยนสถานะ (kind เดียวกัน = ขึ้นครั้งเดียวต่อออเดอร์)
const STATUS_MESSAGES = {
  paid_pending_review: ['status:review', 'ได้รับแจ้งโอนแล้ว แอดมินกำลังตรวจยอด'],
  paid: ['status:confirmed', 'ยืนยันยอดแล้ว กำลังเติมให้'],
  processing: ['status:confirmed', 'ยืนยันยอดแล้ว กำลังเติมให้'],
  completed: ['status:completed', 'เติมเรียบร้อย ตรวจในเกมได้เลย'],
  refund_needed: ['status:refund_needed', 'เติมเข้าเกมไม่สำเร็จ ร้านจะติดต่อกลับเพื่อเติมใหม่หรือคืนเงินให้ครบ'],
  refunded: ['status:refunded', 'คืนเงินเรียบร้อยแล้ว ตรวจยอดได้ในบัญชีที่ใช้จ่าย'],
};
const NO_SLIP = 'ไม่ต้องส่งสลิป แอดมินตรวจจากบัญชีธนาคารโดยตรง';
const SLIP_RE = /สลิป|slip/i;

class ChatError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

let seq = 0;
// เรียงตามเวลาแล้วตามลำดับที่สร้างในเครื่องนี้ (เวลาเดียวกันในมิลลิวินาทีเดียว)
const newId = () => 'M' + Date.now().toString(36).toUpperCase().padStart(9, '0')
  + String(seq++ % 1e6).padStart(6, '0') + crypto.randomBytes(2).toString('hex').toUpperCase();

// ตัดอักขระควบคุม (เก็บขึ้นบรรทัดใหม่) + ตัวกลับทิศข้อความ (ใช้หลอกลิงก์/ชื่อไฟล์) · ขึ้นบรรทัดติดกันเกิน 2 → 2
function cleanBody(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function validBody(raw) {
  const body = cleanBody(raw);
  if (!body) throw new ChatError(400, 'พิมพ์ข้อความก่อนส่ง');
  if ([...body].length > MAX_LEN) throw new ChatError(400, `ข้อความยาวได้ไม่เกิน ${MAX_LEN} ตัวอักษร`);
  return body;
}

// เวลาที่สถานะปัจจุบันเริ่ม (history ล่าสุด)
const lastStatusAt = (o) => Date.parse((o.history || []).at(-1)?.at || o.updatedAt || o.createdAt);

// → { canSend, state: 'open' | 'not_paid' | 'closed' }
function chatState(order, now = Date.now()) {
  if (!OPEN_STATUSES.includes(order.status)) return { canSend: false, state: 'not_paid' };
  if (FINAL_STATUSES.includes(order.status) && now - lastStatusAt(order) > CLOSE_AFTER_MS) return { canSend: false, state: 'closed' };
  return { canSend: true, state: 'open' };
}

// เวลาทำการจาก SHOP_HOURS เช่น "ทุกวัน 10:00–22:00" → { start, end } เป็นนาทีของวัน · อ่านไม่ออก = null (ไม่เตือนนอกเวลา)
function parseHours(text) {
  const m = /(\d{1,2})[:.](\d{2})\s*(?:-|–|—|ถึง|to)\s*(\d{1,2})[:.](\d{2})/i.exec(String(text || ''));
  if (!m) return null;
  const [h1, m1, h2, m2] = m.slice(1).map(Number);
  if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) return null;
  return { start: h1 * 60 + m1, end: h2 * 60 + m2 };
}

// ตอนนี้อยู่นอกเวลาทำการไหม (เวลาไทย) · ช่วงข้ามเที่ยงคืนได้ เช่น 18:00–02:00
function isAfterHours(hoursText, now = Date.now()) {
  const h = parseHours(hoursText);
  if (!h || h.start === h.end) return false;
  const d = new Date(now + 7 * 3600000);
  const t = d.getUTCHours() * 60 + d.getUTCMinutes();
  const open = h.start < h.end ? t >= h.start && t < h.end : t >= h.start || t < h.end;
  return !open;
}

// ข้อมูลที่ลูกค้าเห็น
const customerView = (m) => ({ id: m.id, sender: m.sender, body: m.body, createdAt: m.createdAt });
const adminViewOf = (m) => ({ ...customerView(m), readByAdminAt: m.readByAdminAt, readByCustomerAt: m.readByCustomerAt });

async function add(orderId, sender, body, kind = null) {
  const { message, created } = await repo.insertMessage({ id: newId(), orderId, sender, body, kind, createdAt: new Date().toISOString() });
  if (created) orders.bus.emit('message', orderId, message);
  return created ? message : null;
}

const system = (orderId, kind, body) => add(orderId, 'system', body, kind);

// ---------- ลูกค้า ----------
const lastAlert = new Map(); // orderId → เวลาแจ้งเตือนล่าสุด

async function sendFromCustomer(order, raw) {
  const { canSend, state } = chatState(order);
  if (!canSend) {
    throw new ChatError(403, state === 'closed'
      ? 'แชทของออเดอร์นี้ปิดแล้ว ติดต่อทาง LINE/Discord'
      : 'แชทจะเปิดหลังแจ้งโอนหรือชำระเงินแล้ว ระหว่างนี้ติดต่อทาง LINE/Discord');
  }
  const body = validBody(raw);
  const mine = (await repo.listMessages(order.id)).filter((m) => m.sender === 'customer').length;
  if (mine >= MAX_CUSTOMER_MESSAGES) throw new ChatError(429, 'ออเดอร์นี้ส่งข้อความครบจำนวนแล้ว ติดต่อทาง LINE/Discord');
  const message = await add(order.id, 'customer', body);

  // ข้อความแรกนอกเวลาทำการ (ครั้งเดียวต่อออเดอร์) · ลูกค้าจะส่งสลิป → บอกว่าไม่ต้อง (ห้ามแนบไฟล์ในแชท)
  if (mine === 0 && isAfterHours(config.shopHours)) {
    await system(order.id, 'after_hours', `ตอนนี้นอกเวลาทำการ (${config.shopHours}) แอดมินจะตอบโดยเร็วที่สุด`);
  }
  if (SLIP_RE.test(body)) await system(order.id, 'no_slip', NO_SLIP);
  alertAdmin(order, body);
  return message;
}

// แจ้งแอดมิน ไม่ใส่ token ลิงก์ออเดอร์หรือข้อมูลส่วนตัวอื่น (มีแค่เลขออเดอร์ เกม แพ็ก และต้นข้อความ)
function alertAdmin(order, body) {
  const now = Date.now();
  if (now - (lastAlert.get(order.id) || 0) < ALERT_EVERY_MS) return;
  lastAlert.set(order.id, now);
  const flat = body.replace(/\s+/g, ' ');
  const head = [...flat].slice(0, 30).join('');
  adapters.sendAlert(`💬 ลูกค้าทักในออเดอร์ ${order.id} · ${order.gameName} ${order.packageName}: ${head}${head.length < flat.length ? '…' : ''}`);
}
// ล้างตัวกันแจ้งเตือนเก่า กันหน่วยความจำโต
setInterval(() => {
  const cut = Date.now() - ALERT_EVERY_MS;
  for (const [k, t] of lastAlert) if (t < cut) lastAlert.delete(k);
}, ALERT_EVERY_MS).unref();

// ---------- แอดมิน ----------
async function sendFromAdmin(order, raw) {
  if (!OPEN_STATUSES.includes(order.status)) throw new ChatError(400, 'ออเดอร์นี้ยังไม่ได้ชำระเงิน ลูกค้ายังไม่เห็นแชท');
  return add(order.id, 'admin', validBody(raw));
}

async function inbox() {
  const rows = await repo.messageInbox(200);
  const threads = rows.map(({ order: o, total, unread, last }) => ({
    orderId: o.id, gameSlug: o.gameSlug, gameName: o.gameName, packageName: o.packageName, status: o.status, amount: o.amount,
    playerLabel: o.playerLabel, playerInputs: o.playerInputs,
    total, unread, last: last && { sender: last.sender, body: last.body, createdAt: last.createdAt },
  }));
  return { threads, unread: threads.reduce((n, t) => n + t.unread, 0) };
}

// ---------- ข้อความระบบตอนเปลี่ยนสถานะ ----------
orders.bus.on('status', (id, to) => {
  const msg = STATUS_MESSAGES[to];
  if (!msg) return;
  system(id, msg[0], msg[1]).catch((e) => console.error(`ข้อความระบบของ ${id} ไม่สำเร็จ:`, e.message));
});

async function cleanup(now = Date.now()) {
  return repo.deleteMessagesBefore(new Date(now - KEEP_MS).toISOString());
}

module.exports = {
  MAX_LEN, MAX_CUSTOMER_MESSAGES, OPEN_STATUSES, ChatError,
  cleanBody, chatState, parseHours, isAfterHours, customerView, adminViewOf,
  list: (orderId) => repo.listMessages(orderId),
  markRead: (orderId, side) => repo.markMessagesRead(orderId, side, new Date().toISOString()),
  sendFromCustomer,
  sendFromAdmin, inbox, cleanup,
};
