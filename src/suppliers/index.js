// เลือก supplier ตาม SUPPLIER_PROVIDER + ของที่ใช้ร่วมกัน (ยอด deposit แบบ cache, IP ขาออก)
const config = require('../config');
const { request } = require('./http');

const providers = { generic: require('./generic'), lapakgaming: require('./lapakgaming') };
const current = () => providers[config.supplierProvider] || providers.generic;

// ยอด deposit: cache 60 วิ (หลังบ้านเปิดหลายแท็บก็ไม่ยิง API รัว ๆ)
const BALANCE_TTL_MS = 60000;
let balanceCache = null; // { at, value | error }

async function balance({ fresh = false } = {}) {
  if (!fresh && balanceCache && Date.now() - balanceCache.at < BALANCE_TTL_MS) return balanceCache;
  try {
    balanceCache = { at: Date.now(), value: await current().getBalance() };
  } catch (e) {
    balanceCache = { at: Date.now(), error: e.message, code: e.code || null };
  }
  return balanceCache;
}

// IP ขาออกของเซิร์ฟเวอร์ (ผ่าน proxy เดียวกับที่ใช้คุย Lapakgaming) → { ip, viaProxy } · cache 5 นาที
const IP_TTL_MS = 5 * 60000;
let ipCache = null;

async function outboundIp({ fresh = false } = {}) {
  if (!fresh && ipCache && Date.now() - ipCache.at < IP_TTL_MS) return ipCache.value;
  const viaProxy = config.supplierProvider === 'lapakgaming' && !!config.lapakProxyUrl;
  const res = await request({ url: config.outboundIpUrl, timeoutMs: 8000, proxyUrl: viaProxy ? config.lapakProxyUrl : '' });
  const raw = (res.json && (res.json.ip || res.json.query)) || res.text.trim();
  const ip = String(raw || '').slice(0, 64);
  if (res.status !== 200 || !/^[0-9a-fA-F:.]{3,64}$/.test(ip)) throw new Error(`บริการบอก IP ตอบไม่ถูกต้อง (HTTP ${res.status})`);
  const value = { ip, viaProxy };
  ipCache = { at: Date.now(), value };
  return value;
}

module.exports = { current, providers, balance, outboundIp };
