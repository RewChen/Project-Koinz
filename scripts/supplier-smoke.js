// npm run supplier:smoke — ยิง product code ทดสอบของ Lapakgaming บน dev แล้วพิมพ์ผล (รันมือ ใช้ตรวจว่า adapter ตรงกับ API จริง)
// ⚠ dev เท่านั้น: LAPAK_BASE_URL ต้องเป็น https://dev.lapakgaming.com ไม่งั้นหยุดทันที (กันสั่งของจริงด้วยเงินจริง)
// ต้องตั้ง LAPAK_SECRET_KEY (ของ dev) ใน .env หรือ environment · ไม่พิมพ์ key ออกมา
process.env.SUPPLIER_PROVIDER = 'lapakgaming';
const config = require('../src/config');
const lapak = require('../src/suppliers/lapakgaming');
const suppliers = require('../src/suppliers');

// จากเอกสาร: ML78_8-S2 สำเร็จ (ราคา 999999 → PRICE_NOT_MATCH) · ASD ไม่พบ · ML156_16-S42 หมด
//            ML7740_1548-S42 deposit ไม่พอ · ML4649_883-S42 สำเร็จแบบ pending
const CASES = [
  { code: 'ML78_8-S2', expect: 'สำเร็จ' },
  { code: 'ML78_8-S2', price: 999999, expect: 'PRICE_NOT_MATCH' },
  { code: 'ASD', expect: 'PRODUCT_NOT_FOUND' },
  { code: 'ML156_16-S42', expect: 'PRODUCT_EMPTY' },
  { code: 'ML7740_1548-S42', expect: 'INSUFFICIENT_BALANCE' },
  { code: 'ML4649_883-S42', expect: 'pending' },
];

async function main() {
  if (!config.lapakIsDev) {
    console.error(`หยุด: LAPAK_BASE_URL (${config.lapakBaseUrl}) ไม่ใช่ https://dev.lapakgaming.com — สคริปต์นี้ห้ามยิงเว็บจริง`);
    process.exit(1);
  }
  if (!config.lapakSecretKey) {
    console.error('หยุด: ยังไม่ได้ตั้ง LAPAK_SECRET_KEY (ของ dev)');
    process.exit(1);
  }
  const show = (label, value) => console.log(`${label}: ${lapak.redact(value)}`);
  try {
    show('IP ขาออก', await suppliers.outboundIp());
  } catch (e) {
    console.log(`IP ขาออก: ดูไม่ได้ (${e.message})`);
  }
  try {
    show('ยอด deposit', await lapak.getBalance());
  } catch (e) {
    console.log(`ยอด deposit: ${e.code} ${e.message}`);
  }
  try {
    const list = await lapak.listProducts({});
    console.log(`สินค้า (${config.lapakCountryCode}): ${list.length} รายการ · ตัวอย่าง: ${lapak.redact(list.slice(0, 3))}`);
  } catch (e) {
    console.log(`สินค้า: ${e.code} ${e.message}`);
  }

  const stamp = Date.now().toString(36).toUpperCase();
  const game = { fields: [{ name: 'uid' }, { name: 'zone' }] };
  for (const [i, c] of CASES.entries()) {
    const ref = `SMOKE${stamp}-${i + 1}`;
    const order = { id: ref, playerInputs: { uid: '12345678', zone: '1234' } };
    const pkg = { sku: c.code, ...(c.price ? { supplierPrice: c.price } : {}) };
    const r = await lapak.createOrder(order, pkg, game, { ref });
    console.log(`\n[${i + 1}] ${c.code}${c.price ? ` ราคา ${c.price}` : ''} (คาดว่า: ${c.expect})`);
    console.log(`  สั่ง  → ${r.code} · state ${r.state}${r.action ? ` · ${r.action}` : ''}${r.supplierRef ? ` · tid ${r.supplierRef}` : ''}`);
    show('  ส่ง/ตอบ', r.log);
    const k = await lapak.checkOrder(order, { ref, tid: r.supplierRef });
    console.log(`  เช็ค → ${k.code} · state ${k.state}${k.supplierRef ? ` · tid ${k.supplierRef}` : ''}`);
    show('  ตอบ', k.log.response);
  }
  console.log('\nเทียบผลกับ "คาดว่า" ทุกข้อ — ถ้าไม่ตรง แก้ PATHS / ชื่อ field ใน src/suppliers/lapakgaming.js แล้วจดใน docs/supplier-lapakgaming.md');
}

main().catch((e) => {
  console.error('smoke ล้มเหลว:', lapak.redact(e.message));
  process.exit(1);
});
