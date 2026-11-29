// คำขอเติมเงินเข้ากระเป๋า (ตอนนี้มีช่องทางซองอั่งเปา TrueMoney)
// บันทึกเป็น pending ก่อนเรียกระบบภายนอกเสมอ → credited / rejected · ไม่แน่ใจ = ค้าง pending ให้แอดมินตรวจ
// รหัสซองดิบเก็บเฉพาะตอน pending (ไว้ลองใหม่) แล้วลบเมื่อจบ · กันใช้ซองซ้ำด้วย ref = sha256(รหัส)
const crypto = require('crypto');
const config = require('./config');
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
  await repo.updateTopup(topup.id, { status: 'rejected', reason, secret: null, updatedAt: now() }, ['pending']);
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

// แอดมิน: รายการที่ยังค้างตรวจ
async function listPending() {
  return (await repo.listTopups({ status: 'pending', limit: 100 })).map(({ id, email, method, reason, createdAt }) => ({
    id, email, method, reason, createdAt,
  }));
}

async function pendingTopup(id) {
  const t = await repo.getTopup(id);
  if (!t) throw new TopupError(404, 'ไม่พบรายการเติมเงินนี้');
  if (t.status !== 'pending') throw new TopupError(409, 'รายการนี้จบไปแล้ว');
  return t;
}

// แอดมิน: ลองรับซองอีกครั้ง
async function retry(id) {
  const t = await pendingTopup(id);
  if (!t.secret) throw new TopupError(409, 'ไม่มีรหัสซองให้ลองใหม่ ปฏิเสธรายการนี้แล้วปรับยอดด้วยมือแทน');
  return attempt(t, t.secret);
}

// แอดมิน: ปิดรายการโดยไม่เข้ายอด
async function rejectById(id, reason) {
  const t = await pendingTopup(id);
  await reject(t, reason || 'แอดมินปฏิเสธ');
}

module.exports = { TopupError, giftCode, redeemTrueMoney, listPending, retry, reject: rejectById };
