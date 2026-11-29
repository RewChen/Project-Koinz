// กระเป๋าเงินสมาชิก: ยอดเงินเก็บไว้ในบัญชี ใช้จ่ายออเดอร์ได้
// ยอดเปลี่ยนได้ 2 ทางเท่านั้น: credit()/debit() ที่นี่ และ payOrder()/refundOrder() (ผ่าน orders.transition)
// ข้างในเป็นสตางค์ (integer) ทั้งหมด · API ตอบเป็นบาทเหมือนส่วนอื่นของร้าน
const crypto = require('crypto');
const repo = require('./repo');
const orders = require('./orders');

const toSatang = (baht) => Math.round(Number(baht) * 100);
const toBaht = (satang) => satang / 100;

const MSG = {
  insufficient: 'ยอดเงินไม่พอ เติมเงินก่อนแล้วลองใหม่อีกครั้ง',
  badAmount: 'จำนวนเงินไม่ถูกต้อง',
};

class WalletError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code; // insufficient | bad_amount | not_found | conflict
    this.status = status;
  }
}

const insufficient = (e) => e && e.code === 'INSUFFICIENT_FUNDS';
const rethrow = (e) => {
  if (insufficient(e)) throw new WalletError('insufficient', MSG.insufficient, 409);
  throw e;
};

function checkSatang(satang) {
  if (!Number.isSafeInteger(satang) || satang <= 0) throw new WalletError('bad_amount', MSG.badAmount);
}

// รายการที่หน้าเว็บเห็น (ไม่มี userId / ref ภายใน)
function publicEntry(e) {
  return {
    id: e.id,
    amount: toBaht(e.amountSatang),
    balanceAfter: toBaht(e.balanceAfter),
    source: e.source,
    orderId: e.orderId || null,
    note: e.note,
    createdAt: e.createdAt,
  };
}

async function balance(userId) {
  return toBaht(await repo.getWalletBalance(userId));
}

async function history(userId, limit = 50) {
  return (await repo.listWalletEntries(userId, limit)).map(publicEntry);
}

// ref เดิมของ source เดิม = รายการเดิม ไม่เติม/หักซ้ำ → { entry, balance, applied }
async function apply(userId, amountSatang, { source, ref, note = '', actor, orderId = null }) {
  const r = await repo.applyWalletEntry({ userId, amountSatang, source, ref: String(ref), note: String(note).slice(0, 200), actor, orderId })
    .catch(rethrow);
  return { entry: publicEntry(r.entry), balance: toBaht(r.balance), applied: r.applied };
}

function credit(userId, satang, opts) {
  checkSatang(satang);
  return apply(userId, satang, opts);
}

function debit(userId, satang, opts) {
  checkSatang(satang);
  return apply(userId, -satang, opts);
}

// แอดมินปรับยอดเอง (ref สุ่มใหม่ทุกครั้ง) — amount เป็นบาท บวก = เพิ่ม ลบ = หัก
function adjust(userId, amountBaht, reason) {
  const satang = toSatang(amountBaht);
  if (!Number.isSafeInteger(satang) || satang === 0) throw new WalletError('bad_amount', MSG.badAmount);
  const opts = { source: 'admin', ref: crypto.randomUUID(), note: reason, actor: 'admin' };
  return satang > 0 ? credit(userId, satang, opts) : debit(userId, -satang, opts);
}

// จ่ายออเดอร์ด้วยยอดเงิน: ตัดยอด + เปลี่ยนเป็น paid ในจังหวะเดียว (ยอดไม่พอ = ไม่มีอะไรเปลี่ยน)
async function payOrder(order, userId) {
  return orders
    .transition(order.id, 'paid', 'customer', {
      from: ['pending_payment', 'expired'],
      patch: { paidWith: 'wallet', paidAt: new Date().toISOString() },
      wallet: {
        userId,
        amountSatang: -toSatang(order.amount),
        source: 'order',
        ref: order.id,
        note: `จ่ายออเดอร์ ${order.gameName} · ${order.packageName}`,
      },
    })
    .catch(rethrow);
}

// ออเดอร์ที่จ่ายด้วยยอดเงินแล้วเติมไม่สำเร็จ → คืนเข้ายอดเงิน + เปลี่ยนเป็น refunded
async function refundOrder(order, note = '') {
  return orders.transition(order.id, 'refunded', 'admin', {
    from: 'refund_needed',
    note: note || 'คืนเข้ายอดเงิน',
    wallet: {
      userId: order.userId,
      amountSatang: toSatang(order.amount),
      source: 'refund',
      ref: order.id,
      note: `คืนเงินออเดอร์ ${order.gameName} · ${order.packageName}`,
    },
  });
}

module.exports = {
  MSG,
  WalletError,
  toSatang,
  toBaht,
  balance,
  history,
  credit,
  debit,
  adjust,
  payOrder,
  refundOrder,
  listWallets: async (opts) => (await repo.listWallets(opts)).map((w) => ({ ...w, balance: toBaht(w.balanceSatang) })),
  total: async () => toBaht(await repo.walletTotal()),
};
