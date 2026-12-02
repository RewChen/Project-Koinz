// คำขอเติมเงินเข้ากระเป๋า: ซองอั่งเปา TrueMoney และพร้อมเพย์ (QR ยอดรวมสตางค์) · คูปองอยู่ใน coupons.js
// บันทึกเป็น pending ก่อนเรียกระบบภายนอกเสมอ → credited / rejected · ไม่แน่ใจ = ค้าง pending ให้แอดมินตรวจ
// รหัสซองดิบเก็บเฉพาะตอน pending (ไว้ลองใหม่) แล้วลบเมื่อจบ · กันใช้ซองซ้ำด้วย ref = sha256(รหัส)
const crypto = require('crypto');
const QRCode = require('qrcode');
const config = require('./config');
const { promptPayPayload } = require('./promptpay');
const repo = require('./repo');
const wallet = require('./wallet');
const adapters = require('./adapters');

const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const now = () => new Date().toISOString();
const newId = () => 'TP' + crypto.randomBytes(5).toString('hex').toUpperCase();

class TopupError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ลิงก์ https://gift.truemoney.com/campaign/?v=<รหัส> หรือรหัสเปล่า → รหัส หรือ null
function giftCode(input) {
  const raw = String(input || '').trim();
  if (!raw || raw.length > 300) return null;
  let code = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      const u = new URL(raw);
      if (u.hostname !== 'gift.truemoney.com') return null;
      code = u.searchParams.get('v') || '';
    } catch {
      return null;
    }
  }
  return /^[0-9A-Za-z]{10,64}$/.test(code) ? code : null;
}

// ซองเข้ายอดเงิน: ใช้ยอดที่ TrueMoney บอกว่าร้านได้รับจริง (ไม่เชื่อตัวเลขจากลูกค้า)
async function creditTopup(topup, amountSatang) {
  const r = await wallet.credit(topup.userId, amountSatang, {
    source: topup.method, ref: topup.ref, note: 'ซองอั่งเปา TrueMoney', actor: 'customer',
  });
  // ซองเดียวกันเข้ายอดไปแล้วจากคำขออื่น (ledger กันซ้ำให้) → รายการนี้ไม่นับซ้ำ
  if (!r.applied) {
    await reject(topup, 'ซองนี้เติมเข้ายอดเงินไปแล้ว');
    return r;
  }
  await repo.updateTopup(topup.id, { status: 'credited', amountSatang, reason: '', secret: null, updatedAt: now() });
  return r;
}

async function reject(topup, reason) {
  await repo.updateTopup(topup.id, { status: 'rejected', reason, secret: null, updatedAt: now() }, ['pending', 'expired']);
}

// เรียก TrueMoney กับรายการ pending → { status, amount?, balance?, message? }
async function attempt(topup, code) {
  let amountSatang;
  try {
    ({ amountSatang } = await adapters.redeemTrueMoneyGift(code));
  } catch (e) {
    if (!(e instanceof adapters.RedeemError)) throw e;
    if (e.final) {
      await reject(topup, e.message);
      return { status: 'rejected', message: e.message };
    }
    await repo.updateTopup(topup.id, { reason: e.detail || e.message, updatedAt: now() }, ['pending']);
    adapters.sendAlert(`⚠️ รับซองอั่งเปา TrueMoney ไม่สำเร็จแบบไม่แน่ชัด (${e.detail}) — ตรวจรายการ ${topup.id} ในหลังบ้าน แท็บยอดเงินลูกค้า`);
    return { status: 'pending', message: e.message };
  }
  const r = await creditTopup(topup, amountSatang);
  return { status: 'credited', amount: wallet.toBaht(amountSatang), balance: r.balance };
}

// ลูกค้าวางลิงก์ซอง
async function redeemTrueMoney(userId, link) {
  if (!config.trueMoneyGiftEnabled) throw new TopupError(404, 'ร้านยังไม่เปิดเติมเงินด้วยซองอั่งเปา TrueMoney');
  const code = giftCode(link);
  if (!code) throw new TopupError(400, 'ลิงก์ซองไม่ถูกต้อง คัดลอกลิงก์ที่ขึ้นต้นด้วย https://gift.truemoney.com/campaign/?v= มาวาง');
  const ref = sha256(code);
  const at = now();
  const topup = { id: newId(), userId, method: 'truemoney', status: 'pending', ref, secret: code, createdAt: at, updatedAt: at };
  await repo.insertTopup(topup);
  return { id: topup.id, ...(await attempt(topup, code)) };
}

// แอดมิน: รายการที่ยังค้างตรวจ (รวมพร้อมเพย์ที่ QR หมดเวลาแล้วใน 24 ชม. — อาจโอนมาช้า)
async function listPending() {
  const since = Date.parse(lateSince());
  const expired = (await repo.listTopups({ status: 'expired', limit: 100 })).filter((t) => Date.parse(t.createdAt) >= since);
  const list = [...(await repo.listTopups({ status: 'pending', limit: 100 })), ...expired]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return list.map(({ id, email, method, status, reason, amountSatang, createdAt }) => ({
    id, email, method, status, reason, createdAt, amount: amountSatang == null ? null : wallet.toBaht(amountSatang),
  }));
}

async function pendingTopup(id) {
  const t = await repo.getTopup(id);
  if (!t) throw new TopupError(404, 'ไม่พบรายการเติมเงินนี้');
  const open = t.status === 'pending' || (t.method === 'promptpay' && t.status === 'expired');
  if (!open) throw new TopupError(409, 'รายการนี้จบไปแล้ว');
  return t;
}

// แอดมิน: ลองรับซองอีกครั้ง
async function retry(id) {
  const t = await pendingTopup(id);
  if (t.method !== 'truemoney') throw new TopupError(409, 'ลองใหม่ได้เฉพาะซองอั่งเปา TrueMoney');
  if (!t.secret) throw new TopupError(409, 'ไม่มีรหัสซองให้ลองใหม่ ปฏิเสธรายการนี้แล้วปรับยอดด้วยมือแทน');
  return attempt(t, t.secret);
}

// แอดมิน: ปิดรายการโดยไม่เข้ายอด
async function rejectById(id, reason) {
  const t = await pendingTopup(id);
  await reject(t, reason || 'แอดมินปฏิเสธ');
}

// ---------- พร้อมเพย์ (QR ยอดรวมสตางค์) ----------
// ลูกค้าระบุบาทเต็ม → ระบบต่อท้ายสตางค์ 1–99 ที่ยังไม่มีใครจอง → ยอดนี้ใช้จับคู่เงินเข้ากับรายการ
// รับยอดที่มาช้าหลัง QR หมดเวลาได้ 24 ชม. (ลูกค้าโอนจริงแล้ว) — ระหว่างนี้ห้ามจองยอดเดียวกันซ้ำ
const LATE_MS = 24 * 60 * 60 * 1000;
const lateSince = () => new Date(Date.now() - LATE_MS).toISOString();
const isUniqueViolation = (e) => e && e.code === '23505';

function promptPayView(t) {
  return {
    id: t.id, method: t.method, status: t.status, amount: wallet.toBaht(t.amountSatang),
    expiresAt: t.expiresAt || null, createdAt: t.createdAt, reason: t.status === 'rejected' ? t.reason : '',
  };
}

async function createPromptPay(userId, rawAmount) {
  if (!config.promptPayIdSet) throw new TopupError(404, 'ร้านยังไม่เปิดเติมเงินผ่านพร้อมเพย์');
  const baht = Number(rawAmount);
  const { walletTopupMin: min, walletTopupMax: max } = config;
  if (!Number.isInteger(baht) || baht < min || baht > max) {
    throw new TopupError(400, `ใส่จำนวนเงินเป็นบาทเต็ม ตั้งแต่ ฿${min.toLocaleString('th-TH')} ถึง ฿${max.toLocaleString('th-TH')}`);
  }
  for (let attemptNo = 0; attemptNo < 5; attemptNo++) {
    const taken = new Set(await repo.reservedPromptPayAmounts(lateSince()));
    const free = [];
    for (let st = 1; st <= 99; st++) if (!taken.has(baht * 100 + st)) free.push(st);
    if (!free.length) throw new TopupError(409, 'ยอดนี้มีคนรอโอนอยู่เยอะ ลองใส่จำนวนอื่น เช่น เพิ่มหรือลด 1 บาท');
    const amountSatang = baht * 100 + free[crypto.randomInt(free.length)];
    const at = new Date();
    const id = newId();
    const topup = {
      id, userId, method: 'promptpay', status: 'pending', ref: id, amountSatang,
      expiresAt: new Date(at.getTime() + config.orderTtlMinutes * 60000).toISOString(),
      createdAt: at.toISOString(), updatedAt: at.toISOString(),
    };
    try {
      await repo.insertTopup(topup);
    } catch (e) {
      if (isUniqueViolation(e)) continue; // อีกคำขอจองยอดเดียวกันไปพร้อมกัน → สุ่มใหม่
      throw e;
    }
    const qr = await QRCode.toDataURL(promptPayPayload(config.promptPayId, amountSatang / 100), { margin: 1, width: 320 });
    return { ...promptPayView(topup), qr, promptPayName: config.promptPayName };
  }
  throw new TopupError(409, 'ระบบไม่ว่าง ลองใหม่อีกครั้ง');
}

// ลูกค้าดูสถานะรายการของตัวเอง (หน้า QR ถามซ้ำทุกไม่กี่วินาที)
async function getForUser(userId, id) {
  const t = await repo.getTopup(id);
  if (!t || t.userId !== userId) throw new TopupError(404, 'ไม่พบรายการเติมเงินนี้');
  const view = promptPayView(t);
  if (t.status === 'credited') view.balance = await wallet.balance(userId);
  return view;
}

// เข้ายอดรายการพร้อมเพย์ (จาก webhook หรือแอดมิน) → { status: 'credited'|'duplicate', topup, balance }
async function creditPromptPay(t, { payRef = null, paidAt = null, actor }) {
  const r = await wallet.credit(t.userId, t.amountSatang, {
    source: 'promptpay', ref: t.id, note: 'เติมเงินผ่านพร้อมเพย์', actor,
  });
  const at = now();
  const patch = { status: 'credited', reason: '', updatedAt: at, paidAt: paidAt || at };
  if (payRef) patch.payRef = payRef;
  const updated = await repo.updateTopup(t.id, patch, ['pending', 'expired']);
  return { status: r.applied ? 'credited' : 'duplicate', topup: updated || t, balance: r.balance };
}

// มีเงินเข้าบัญชีร้าน (webhook bank-transfer) → จับคู่ด้วยยอดรวมสตางค์
// → { status: 'credited'|'duplicate'|'unmatched'|'ambiguous', topupId? }
async function confirmTransfer({ amount, ref, paidAt }) {
  const amountSatang = Math.round(Number(amount) * 100);
  const payRef = String(ref || '').trim().slice(0, 100);
  if (!payRef || !Number.isSafeInteger(amountSatang) || amountSatang <= 0) {
    throw new TopupError(400, 'ต้องมี amount (มากกว่า 0) และ ref');
  }
  const seen = await repo.findTopupByPayRef(payRef);
  if (seen) return { status: 'duplicate', topupId: seen.id };
  const shown = (amountSatang / 100).toFixed(2);
  const matches = await repo.findPromptPayByAmount(amountSatang, lateSince());
  if (matches.length !== 1) {
    const why = matches.length ? `ตรงกับ ${matches.length} รายการ` : 'ไม่ตรงกับรายการเติมเงินที่รอโอน';
    adapters.sendAlert(`⚠️ เงินเข้า ฿${shown} (ref ${payRef}) ${why} — ตรวจและปรับยอดให้ลูกค้าเองในหลังบ้าน`);
    return { status: matches.length ? 'ambiguous' : 'unmatched' };
  }
  try {
    const r = await creditPromptPay(matches[0], { payRef, paidAt, actor: 'webhook' });
    return { status: r.status, topupId: matches[0].id };
  } catch (e) {
    if (isUniqueViolation(e)) return { status: 'duplicate' }; // ref เดียวกันส่งมาพร้อมกัน
    throw e;
  }
}

// แอดมินยืนยันเองว่าได้รับเงินแล้ว (ยังไม่ได้ต่อระบบแจ้งเงินเข้า)
async function approve(id, actor) {
  const t = await repo.getTopup(id);
  if (!t) throw new TopupError(404, 'ไม่พบรายการเติมเงินนี้');
  if (t.method !== 'promptpay') throw new TopupError(409, 'ยืนยันได้รับเงินได้เฉพาะรายการพร้อมเพย์');
  if (!['pending', 'expired'].includes(t.status)) throw new TopupError(409, 'รายการนี้จบไปแล้ว');
  const r = await creditPromptPay(t, { actor });
  return { amount: wallet.toBaht(t.amountSatang), balance: r.balance, status: r.status };
}

// ตัวกวาด (jobs.js): QR หมดเวลา → expired
const expireDue = () => repo.expireTopups(now());

module.exports = {
  TopupError, giftCode, redeemTrueMoney, listPending, retry, reject: rejectById,
  createPromptPay, getForUser, confirmTransfer, approve, expireDue,
};
