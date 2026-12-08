// supplier แบบเดิม (SUPPLIER_API_URL / SUPPLIER_API_KEY) — ย้ายมาจาก src/adapters.js ไม่เปลี่ยนพฤติกรรม
// createOrder: สำเร็จ → { state: 'success', supplierRef } · ไม่สำเร็จทุกแบบ → throw Error (คิวลองใหม่ตาม FULFILL_ATTEMPTS)
const config = require('../config');

class SupplierError extends Error {}

const name = 'generic';
const canCheck = false; // ไม่มี API เช็คสถานะ — กันเติมซ้ำด้วย Idempotency-Key แทน

// ถือว่าสำเร็จเฉพาะเมื่อ supplier ตอบ 2xx และไม่ได้บอกว่ายังรอ/ล้มเหลว
async function createOrder(order, pkg) {
  const sku = pkg && pkg.sku ? pkg.sku : order.sku;
  if (!sku) throw new Error('แพ็กเกจนี้ไม่มี sku สำหรับ supplier');
  let res;
  try {
    res = await fetch(`${config.supplierApiUrl}/topups`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.supplierApiKey}`,
        'idempotency-key': order.id,
      },
      body: JSON.stringify({ sku, player: order.playerInputs, reference: order.id }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new Error(`เชื่อมต่อ supplier ไม่ได้: ${e.name === 'TimeoutError' ? 'หมดเวลา 20 วินาที' : e.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`supplier ตอบ HTTP ${res.status}${data && data.error ? `: ${data.error}` : ''}`);
  const status = String((data && data.status) || 'success').toLowerCase();
  if (!['success', 'succeeded', 'completed', 'ok'].includes(status)) {
    throw new Error(`supplier ยังไม่ยืนยันการเติม (status: ${status})`);
  }
  const ref = data.reference || data.supplierRef || data.id || data.transactionId || null;
  return { state: 'success', supplierRef: ref === null ? null : String(ref).slice(0, 100), raw: data };
}

const unsupported = async () => {
  throw new SupplierError('supplier แบบ generic ไม่รองรับคำสั่งนี้');
};

module.exports = {
  name, canCheck, createOrder, checkOrder: unsupported, getBalance: unsupported, listProducts: unsupported, SupplierError,
};
