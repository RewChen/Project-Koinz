// คูปองเติมเงินที่ร้านสร้างเองในหลังบ้าน → ลูกค้ากรอกรหัสแล้วเข้ายอดเงินทันที
// รหัส 12 ตัว (แสดงเป็น XXXX-XXXX-XXXX) ไม่มีตัวที่สับสนกัน 0/O/1/I · เก็บแบบไม่มีขีด ตัวพิมพ์ใหญ่
// ใช้ได้รวม maxUses ครั้ง · ลูกค้า 1 บัญชีใช้รหัสเดิมได้ครั้งเดียว · เข้ายอดผ่าน ledger (source 'coupon')
const crypto = require('crypto');
const repo = require('./repo');
const wallet = require('./wallet');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LEN = 12;
const MAX_BATCH = 200;
const MAX_AMOUNT = 100000;

class CouponError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const MSG = {
  not_found: 'ไม่พบรหัสคูปองนี้ ตรวจตัวอักษรอีกครั้ง',
  inactive: 'คูปองนี้ถูกปิดใช้งานแล้ว',
  expired: 'คูปองนี้หมดอายุแล้ว',
  mine: 'คุณใช้คูปองนี้ไปแล้ว',
  used_up: 'คูปองนี้ถูกใช้ครบจำนวนแล้ว',
};

const randomCode = () => Array.from({ length: CODE_LEN }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const pretty = (code) => code.match(/.{1,4}/g).join('-');
// ลูกค้าพิมพ์มีขีด/ช่องว่าง/ตัวเล็กได้
const normalize = (input) => String(input || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

function view(k) {
  return {
    id: k.id, code: pretty(k.code), amount: wallet.toBaht(k.amountSatang), maxUses: k.maxUses, usedCount: k.usedCount,
    expiresAt: k.expiresAt || null, active: k.active, note: k.note || '', createdAt: k.createdAt,
  };
}

// แอดมินสร้างคูปอง: count ใบ มูลค่าเท่ากัน → รายการคูปอง (มีรหัสเต็มให้คัดลอกไปแจก)
async function create({ amount, count = 1, maxUses = 1, expiresAt = null, note = '' }, actor) {
  const baht = Number(amount);
  if (!Number.isFinite(baht) || baht <= 0 || baht > MAX_AMOUNT || Math.round(baht * 100) !== baht * 100) {
    throw new CouponError(400, `มูลค่าคูปองต้องมากกว่า 0 ไม่เกิน ฿${MAX_AMOUNT.toLocaleString('th-TH')} และทศนิยมไม่เกิน 2 ตำแหน่ง`);
  }
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > MAX_BATCH) throw new CouponError(400, `สร้างได้ครั้งละ 1–${MAX_BATCH} ใบ`);
  const uses = Number(maxUses);
  if (!Number.isInteger(uses) || uses < 1 || uses > 100000) throw new CouponError(400, 'จำนวนครั้งที่ใช้ได้ต้องเป็นจำนวนเต็ม 1–100,000');
  let exp = null;
  if (expiresAt) {
    const t = Date.parse(expiresAt);
    if (!Number.isFinite(t)) throw new CouponError(400, 'วันหมดอายุไม่ถูกต้อง');
    if (t <= Date.now()) throw new CouponError(400, 'วันหมดอายุต้องเป็นเวลาในอนาคต');
    exp = new Date(t).toISOString();
  }
  const at = new Date().toISOString();
  for (let tries = 0; tries < 3; tries++) {
    const codes = new Set();
    while (codes.size < n) codes.add(randomCode());
    const list = [...codes].map((code) => ({
      id: 'CP' + crypto.randomBytes(5).toString('hex').toUpperCase(),
      code, amountSatang: Math.round(baht * 100), maxUses: uses, usedCount: 0, expiresAt: exp, active: true,
      note: String(note || '').trim().slice(0, 100), createdBy: actor, createdAt: at,
    }));
    try {
      await repo.insertCoupons(list);
      return list.map(view);
    } catch (e) {
      if (e && e.code === '23505') continue; // รหัสชนของเดิม (โอกาสน้อยมาก) → สุ่มใหม่ทั้งชุด
      throw e;
    }
  }
  throw new CouponError(409, 'สร้างคูปองไม่สำเร็จ ลองใหม่อีกครั้ง');
}

async function list() {
  return (await repo.listCoupons(200)).map(view);
}

async function setActive(id, active) {
  const k = await repo.setCouponActive(String(id), !!active);
  if (!k) throw new CouponError(404, 'ไม่พบคูปองนี้');
  return view(k);
}

// ลูกค้าใช้คูปอง → { amount, balance }
async function redeem(userId, input) {
  const code = normalize(input);
  if (code.length !== CODE_LEN) throw new CouponError(400, 'รหัสคูปองมี 12 ตัว เช่น ABCD-2345-EFGH');
  let r;
  try {
    r = await repo.redeemCoupon({ code, userId, at: new Date().toISOString() });
  } catch (e) {
    if (e && e.code === '23505') throw new CouponError(409, MSG.mine); // กดใช้ซ้ำพร้อมกัน
    throw e;
  }
  if (r.error) throw new CouponError(r.error === 'not_found' ? 400 : 409, MSG[r.error]);
  return { amount: wallet.toBaht(r.coupon.amountSatang), balance: wallet.toBaht(r.balance) };
}

module.exports = { CouponError, create, list, setActive, redeem, normalize };
