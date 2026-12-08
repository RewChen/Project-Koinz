// Lapakgaming (Joytify) Reseller API — ดูวิธีตั้งค่าใน docs/supplier-lapakgaming.md
// คำตอบทุกตัวเป็น { code, data } · Authorization: Bearer <LAPAK_SECRET_KEY> · ต้อง whitelist IP ขาออก
// ⚠ path และชื่อ field ด้านล่างมาจากเอกสารสาธารณะ/ตัวห่อ API ของชุมชน — ยืนยันกับเอกสารเต็มตอนบัญชีอนุมัติ
//   แล้วแก้ที่ PATHS / buildOrderBody / อ่านคำตอบ ที่เดียว (รัน npm run supplier:smoke เทียบกับ dev)
const config = require('../config');
const { request } = require('./http');

const name = 'lapakgaming';
const canCheck = true;

const PATHS = {
  categories: '/api/category',
  products: '/api/product',
  allProducts: '/api/all-products',
  balance: '/api/balance',
  createOrder: '/api/order',
  checkOrder: '/api/order_status',
};
const TIMEOUT_MS = 20000;

// error code → ข้อความไทยสำหรับแอดมิน + สิ่งที่ระบบทำ
//   refund = ล้มเหลวแน่ชัด ไม่ลองใหม่ → refund_needed · hold = ค้าง processing ให้แอดมินแก้แล้วกด "เติมใหม่"
//   retry  = ลองใหม่ (เช็คสถานะก่อนสั่งใหม่ทุกครั้ง)
const ERRORS = {
  UNAUTHORIZED: { action: 'hold', th: 'Lapakgaming ไม่รับ key หรือ IP ของเซิร์ฟเวอร์ไม่อยู่ใน whitelist' },
  PRODUCT_NOT_FOUND: { action: 'refund', th: 'ไม่พบสินค้านี้ที่ Lapakgaming (product code ผิดหรือถูกถอด) — ตรวจการจับคู่แพ็กเกจ' },
  PRODUCT_EMPTY: { action: 'refund', th: 'สินค้านี้หมดที่ Lapakgaming' },
  PROVIDER_NOT_FOUND: { action: 'refund', th: 'ไม่พบผู้ให้บริการของสินค้านี้ที่ Lapakgaming' },
  PROVIDER_INACTIVE: { action: 'refund', th: 'ผู้ให้บริการของสินค้านี้ปิดชั่วคราว' },
  PRICE_NOT_MATCH: { action: 'refund', th: 'ราคาทุนไม่ตรงกับ Lapakgaming — กด "ดึงรายการสินค้าจาก supplier" ในหลังบ้านเพื่ออัปเดตราคา' },
  TID_NOT_FOUND: { action: 'retry', th: 'ไม่พบรายการนี้ที่ Lapakgaming' },
  USER_ID_CONTAIN_SPACE: { action: 'refund', th: 'ข้อมูลผู้เล่นมีช่องว่าง Lapakgaming ไม่รับ — ให้ลูกค้าตรวจ UID แล้วสั่งใหม่' },
  USER_ID_EMPTY: { action: 'refund', th: 'ไม่มีข้อมูลผู้เล่น (UID) ในคำสั่งเติม' },
  STOCK_NOT_FOUND: { action: 'refund', th: 'สินค้านี้ไม่มีสต็อกที่ Lapakgaming' },
  INSUFFICIENT_BALANCE: { action: 'hold', th: 'ยอด deposit ที่ Lapakgaming ไม่พอ — เติมเงิน deposit แล้วกด "เติมใหม่"' },
  NOT_ALLOWED: { action: 'refund', th: 'บัญชี reseller ไม่มีสิทธิ์สั่งสินค้านี้' },
  SYSTEM_ERROR: { action: 'retry', th: 'ระบบ Lapakgaming ขัดข้องชั่วคราว' },
  UNKNOWN_ERROR: { action: 'retry', th: 'Lapakgaming ตอบข้อผิดพลาดที่ไม่ทราบสาเหตุ' },
  NETWORK: { action: 'retry', th: 'เชื่อมต่อ Lapakgaming ไม่ได้ (เครือข่าย/หมดเวลา) — ไม่แน่ใจว่าคำสั่งถึงหรือไม่ จะเช็คสถานะก่อนสั่งใหม่' },
};
const describe = (code) => (ERRORS[code] ? ERRORS[code].th : `Lapakgaming ตอบ ${code}`);

// สถานะออเดอร์ของ supplier → success | failed | pending (ไม่รู้จัก = pending: ไม่ตั้ง completed จนกว่าจะยืนยัน)
const SUCCESS = ['success', 'succeeded', 'successful', 'completed', 'complete', 'done', 'sukses', 'berhasil', 'delivered'];
const FAILED = ['failed', 'fail', 'failure', 'refund', 'refunded', 'cancel', 'canceled', 'cancelled', 'gagal', 'rejected', 'expired', 'error'];
function stateOf(status) {
  const s = String(status ?? '').trim().toLowerCase();
  if (SUCCESS.includes(s)) return 'success';
  if (FAILED.includes(s)) return 'failed';
  return 'pending';
}

const first = (data) => (Array.isArray(data) ? data[0] || {} : data && typeof data === 'object' ? data : {});
const tidOf = (d) => {
  const v = d.tid ?? d.transaction_id ?? d.trx_id ?? d.order_id ?? null;
  return v == null || v === '' ? null : String(v).slice(0, 100);
};
const statusOf = (d) => d.status ?? d.order_status ?? d.transaction_status ?? d.state;

// ตัดค่าลับออกจากข้อความที่จะเก็บ (audit/log): secret key และ token ของ callback
function redact(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value ?? null);
  for (const secret of [config.lapakSecretKey, config.lapakCallbackToken]) {
    if (secret && secret.length >= 4) text = text.split(secret).join('***');
  }
  return text;
}

// เรียก API → { code, data, http, request, response } · เครือข่ายล่ม → code NETWORK (ไม่ throw)
async function call(method, path, { query, body } = {}) {
  const url = new URL(config.lapakBaseUrl + path);
  for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
  const requestLog = { method, path, ...(query ? { query } : {}), ...(body ? { body } : {}) };
  let res;
  try {
    res = await request({
      method, url: url.toString(), body, timeoutMs: TIMEOUT_MS, proxyUrl: config.lapakProxyUrl,
      headers: { authorization: `Bearer ${config.lapakSecretKey}` },
    });
  } catch (e) {
    return { code: 'NETWORK', data: null, http: 0, request: requestLog, response: e.message };
  }
  const json = res.json && typeof res.json === 'object' ? res.json : null;
  let code = json && json.code ? String(json.code).trim().toUpperCase() : '';
  if (!code) code = res.status === 401 ? 'UNAUTHORIZED' : `HTTP_${res.status}`;
  return { code, data: json ? json.data : null, http: res.status, request: requestLog, response: json ?? res.text.slice(0, 300) };
}

// ช่องข้อมูลผู้เล่น → พารามิเตอร์ของ supplier: field.supplierParam ถ้ามี ไม่งั้นช่องแรก = user_id, ช่องที่สอง = additional_id
// (RoV: OpenID → user_id · VALORANT: Riot ID "ชื่อ#แท็ก" → user_id — ยืนยันรูปแบบกับเอกสารเต็ม)
function playerParams(game, inputs) {
  const out = {};
  const fields = (game && game.fields) || Object.keys(inputs || {}).map((n) => ({ name: n }));
  const defaults = ['user_id', 'additional_id', 'additional_information'];
  fields.forEach((f, i) => {
    const v = inputs && inputs[f.name];
    const param = f.supplierParam || defaults[i];
    if (v !== undefined && v !== '' && param && !(param in out)) out[param] = String(v);
  });
  return out;
}

const callbackUrl = () => (config.lapakCallbackToken && config.publicUrl
  ? `${config.publicUrl}/api/webhooks/supplier/lapakgaming/${config.lapakCallbackToken}`
  : '');

function buildOrderBody(order, pkg, game, ref) {
  const body = {
    product_code: pkg.sku,
    count_order: 1,
    ...playerParams(game, order.playerInputs),
    partner_reference_id: ref,
    country_code: pkg.supplierCountry || config.lapakCountryCode,
  };
  if (pkg.supplierGroup) body.group_product = pkg.supplierGroup;
  if (typeof pkg.supplierPrice === 'number') body.price = pkg.supplierPrice; // กันราคาทุนเปลี่ยนโดยไม่รู้ตัว (PRICE_NOT_MATCH)
  const cb = callbackUrl();
  if (cb) body.override_callback_url = cb;
  return body;
}

// → { state, supplierRef, code, reason, action?, log }  (log = request/response ที่ตัดค่าลับแล้ว ไว้ลง audit)
async function createOrder(order, pkg, game, { ref }) {
  const r = await call('POST', PATHS.createOrder, { body: buildOrderBody(order, pkg, game, ref) });
  const log = { request: r.request, http: r.http, response: r.response };
  if (r.code === 'SUCCESS') {
    const d = first(r.data);
    return { state: stateOf(statusOf(d)), supplierRef: tidOf(d), code: r.code, log };
  }
  const known = ERRORS[r.code];
  return {
    state: 'failed', supplierRef: null, code: r.code, reason: describe(r.code), action: known ? known.action : 'retry', log,
  };
}

// → { state: success|pending|failed|not_found|error, supplierRef, code, reason, log }
async function checkOrder(order, { ref, tid } = {}) {
  const r = await call('GET', PATHS.checkOrder, { query: { tid: tid || undefined, partner_reference_id: ref } });
  const log = { request: r.request, http: r.http, response: r.response };
  if (r.code === 'SUCCESS') {
    const d = first(r.data);
    if (!Object.keys(d).length) return { state: 'not_found', supplierRef: null, code: 'TID_NOT_FOUND', log };
    return { state: stateOf(statusOf(d)), supplierRef: tidOf(d), code: r.code, log };
  }
  if (r.code === 'TID_NOT_FOUND') return { state: 'not_found', supplierRef: null, code: r.code, log };
  return { state: 'error', supplierRef: null, code: r.code, reason: describe(r.code), log };
}

class SupplierError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// → { amount, currency }
async function getBalance() {
  const r = await call('GET', PATHS.balance);
  if (r.code !== 'SUCCESS') throw new SupplierError(r.code, describe(r.code));
  const d = r.data;
  const amount = Number(typeof d === 'object' && d !== null ? d.balance ?? d.amount ?? d.deposit : d);
  if (!Number.isFinite(amount)) throw new SupplierError('BAD_RESPONSE', 'อ่านยอด deposit จากคำตอบของ Lapakgaming ไม่ได้');
  return { amount, currency: String((d && d.currency) || '').slice(0, 10) };
}

// คำค้นสินค้าของแต่ละเกม (เกมตั้ง supplierMatch เป็น regex เองได้)
const MATCH = { rov: /\b(rov|aov)\b|arena of valor|realm of valor/i, valorant: /valorant/i };
const matcherFor = (game) => {
  if (game && game.supplierMatch) {
    try { return new RegExp(game.supplierMatch, 'i'); } catch { /* ใช้ค่าเริ่มต้น */ }
  }
  return (game && MATCH[game.slug]) || (game ? new RegExp(game.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null);
};

function normalizeProduct(p, fallback) {
  const status = p.status ?? p.is_active ?? p.active;
  return {
    code: String(p.code ?? p.product_code ?? '').slice(0, 100),
    name: String(p.name ?? p.product_name ?? p.code ?? '').slice(0, 200),
    price: Number(p.price ?? p.reseller_price ?? p.selling_price),
    currency: String(p.currency ?? fallback.currency ?? '').slice(0, 10),
    groupProduct: String(p.group_product ?? p.group_code ?? p.provider_code ?? '').slice(0, 100),
    countryCode: String(p.country_code ?? fallback.countryCode ?? '').slice(0, 10),
    category: String(p.category_code ?? p.category ?? p.category_name ?? fallback.category ?? '').slice(0, 100),
    active: status === undefined ? true : status === true || status === 1 || /^(1|true|active|available)$/i.test(String(status)),
  };
}

// สินค้าทั้งหมดอาจมาเป็นรายการ หรือจัดกลุ่มตามหมวด → แบนเป็นรายการเดียว
function flatten(data, fallback) {
  if (Array.isArray(data)) {
    return data.flatMap((x) => (x && Array.isArray(x.products)
      ? flatten(x.products, { ...fallback, category: x.code ?? x.category_code ?? x.name })
      : [normalizeProduct(x || {}, fallback)]));
  }
  if (data && typeof data === 'object') {
    if (Array.isArray(data.products)) return flatten(data.products, fallback);
    return Object.entries(data).flatMap(([k, v]) => (Array.isArray(v) ? flatten(v, { ...fallback, category: k }) : []));
  }
  return [];
}

// → [{ code, name, price, currency, groupProduct, countryCode, active, category }] · filter { game, countryCode }
async function listProducts({ game, countryCode = config.lapakCountryCode } = {}) {
  const r = await call('GET', PATHS.allProducts, { query: { country_code: countryCode } });
  if (r.code !== 'SUCCESS') throw new SupplierError(r.code, describe(r.code));
  const all = flatten(r.data, { countryCode }).filter((p) => p.code);
  const re = matcherFor(game);
  return re ? all.filter((p) => re.test(`${p.name} ${p.category} ${p.code}`)) : all;
}

module.exports = {
  name, canCheck, PATHS, ERRORS, describe, stateOf, redact, playerParams, buildOrderBody, callbackUrl,
  createOrder, checkOrder, getBalance, listProducts, SupplierError,
};
