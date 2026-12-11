// อ่านค่าตั้งค่าทั้งหมดจาก environment ที่เดียว
require('./env');
const path = require('path');
const crypto = require('crypto');

const env = process.env;
const str = (v, d = '') => (v === undefined || v === '' ? d : String(v).trim());
const num = (v, d) => {
  const n = Number(v);
  return v === undefined || v === '' || !Number.isFinite(n) ? d : n;
};
const bool = (v) => /^(1|true|yes|on)$/i.test(String(v || '').trim());
// ตัวเลขที่ต้องมากกว่า 0 (ค่าผิด/ติดลบ → ค่าเริ่มต้น)
const pos = (v, d) => {
  const n = num(v, d);
  return n > 0 ? n : d;
};
// ลิงก์ที่หน้าเว็บแสดงให้ลูกค้ากด: รับเฉพาะ https:// (ไม่มี user:pass) — ค่าอื่น (javascript:, http:, ข้อความ) = ไม่แสดง
const httpsUrl = (v) => {
  try {
    const u = new URL(str(v));
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
};

const DEFAULT_ADMIN_PASSWORD = 'admin1234';

// ลิงก์เชิญ Discord ของร้าน: เฉพาะ https://discord.gg/<code> หรือ https://discord.com/invite/<code> — อื่น ๆ = ไม่แสดง
const discordInvite = (v) => {
  const m = /^https:\/\/(discord\.gg\/|(?:www\.)?discord\.com\/invite\/)([A-Za-z0-9-]{2,32})\/?$/.exec(str(v));
  return m ? `https://${m[1].replace(/^www\./, '')}${m[2]}` : '';
};

// เบอร์โทรร้าน: ตัวเลข เว้นวรรค ขีด เท่านั้น และตัดแล้วต้องเป็นเบอร์ไทย 9–10 หลัก — ผิดรูปแบบ = ไม่แสดง
const thaiPhone = (v) => {
  const s = str(v);
  return /^[\d -]+$/.test(s) && /^0\d{8,9}$/.test(s.replace(/[ -]/g, '')) ? s : '';
};

const config = {
  port: num(env.PORT, 3000),
  nodeEnv: str(env.NODE_ENV, 'development'),
  shopName: str(env.SHOP_NAME, 'Koinz'),
  promptPayId: str(env.PROMPTPAY_ID, '0812345678'),
  promptPayName: str(env.PROMPTPAY_NAME, 'ร้าน Koinz'),
  adminPassword: str(env.ADMIN_PASSWORD, DEFAULT_ADMIN_PASSWORD),
  adminPasswordSet: !!str(env.ADMIN_PASSWORD),
  dataDir: path.resolve(str(env.KOINZ_DATA_DIR, path.join(__dirname, '..', 'data'))),
  // ตั้ง = ใช้ PostgreSQL แทนไฟล์ JSON (เช่น postgres://koinz:รหัส@db:5432/koinz)
  databaseUrl: str(env.DATABASE_URL),

  // ออเดอร์
  orderTtlMinutes: num(env.ORDER_TTL_MINUTES, 5),
  shopLineUrl: httpsUrl(env.SHOP_LINE_URL),

  // ข้อมูลร้าน (หน้าเกี่ยวกับร้าน / นโยบายคืนเงิน) — เป็นข้อมูลเปิดเผย ส่งออกใน /api/config ใต้ key shop
  shopLineId: str(env.SHOP_LINE_ID).slice(0, 60),
  shopFacebookUrl: httpsUrl(env.SHOP_FACEBOOK_URL),
  shopFacebookName: str(env.SHOP_FACEBOOK_NAME).slice(0, 100),
  shopDiscordUrl: discordInvite(env.SHOP_DISCORD_URL),
  shopHours: str(env.SHOP_HOURS).slice(0, 100),
  shopPhone: thaiPhone(env.SHOP_PHONE),
  shopLegalName: str(env.SHOP_LEGAL_NAME).slice(0, 150),
  shopDbdId: str(env.SHOP_DBD_ID).slice(0, 40),
  fulfillTargetMinutes: pos(env.FULFILL_TARGET_MINUTES, 15),
  refundHours: pos(env.REFUND_HOURS, 24),
  stuckOrderHours: pos(env.STUCK_ORDER_HOURS, 1),

  // ตรวจชื่อในเกม
  lookupApiUrl: str(env.LOOKUP_API_URL),
  lookupApiKey: str(env.LOOKUP_API_KEY),
  lookupMock: bool(env.LOOKUP_MOCK),

  // ยืนยันการชำระเงินอัตโนมัติ
  paymentWebhookSecret: str(env.PAYMENT_WEBHOOK_SECRET),

  // เติมอัตโนมัติผ่าน supplier
  supplierApiUrl: str(env.SUPPLIER_API_URL).replace(/\/+$/, ''),
  supplierApiKey: str(env.SUPPLIER_API_KEY),
  fulfillAttempts: Math.max(1, Math.floor(num(env.FULFILL_ATTEMPTS, 3))),
  fulfillRetryBaseSeconds: Math.max(0, num(env.FULFILL_RETRY_BASE_SECONDS, 3)),
  // ผู้ให้บริการเติมเกม: generic (SUPPLIER_API_URL เดิม) | lapakgaming (docs/supplier-lapakgaming.md)
  supplierProvider: str(env.SUPPLIER_PROVIDER, 'generic').toLowerCase(),
  lapakBaseUrl: str(env.LAPAK_BASE_URL, 'https://dev.lapakgaming.com').replace(/\/+$/, ''),
  lapakSecretKey: str(env.LAPAK_SECRET_KEY),
  lapakCountryCode: str(env.LAPAK_COUNTRY_CODE, 'TH'),
  // สุ่มยาว ใช้เป็น path ลับของ callback: /api/webhooks/supplier/lapakgaming/<token> · เว้นว่าง = ปิด callback (ใช้ตัวเช็คสถานะอย่างเดียว)
  lapakCallbackToken: str(env.LAPAK_CALLBACK_TOKEN),
  lapakLowBalanceAlert: num(env.LAPAK_LOW_BALANCE_ALERT, 500),
  // proxy ขาออกที่มี IP คงที่ (ไม่บังคับ) เช่น http://user:pass@proxy.example:3128 — ใช้กับคำขอไป Lapakgaming เท่านั้น
  lapakProxyUrl: str(env.LAPAK_PROXY_URL),
  // เช็คสถานะออเดอร์ที่ supplier ยังรอ (วินาที คั่นด้วย ,) ค่าสุดท้ายใช้ซ้ำจนครบ 24 ชม.
  lapakCheckSchedule: str(env.LAPAK_CHECK_SCHEDULE, '60,120,300,600')
    .split(',').map(Number).filter((n) => Number.isFinite(n) && n > 0),
  // บริการบอก IP ขาออกของเซิร์ฟเวอร์ (หลังบ้าน → เอาไปกรอก whitelist)
  outboundIpUrl: str(env.OUTBOUND_IP_URL, 'https://api.ipify.org?format=json'),

  // แจ้งเตือนแอดมิน (Discord / Slack webhook)
  adminAlertWebhook: str(env.ADMIN_ALERT_WEBHOOK),

  // เติมเงินเข้ากระเป๋าด้วยซองอั่งเปา TrueMoney (API ไม่ทางการ — ปิดได้โดยเว้นเบอร์ว่าง)
  trueMoneyGiftPhone: str(env.TRUEMONEY_GIFT_PHONE).replace(/[\s-]/g, ''),
  // เติมเงินผ่านพร้อมเพย์ (บาท จำนวนเต็ม) — เปิดเมื่อร้านตั้ง PROMPTPAY_ID เอง
  promptPayIdSet: !!str(env.PROMPTPAY_ID),
  walletTopupMin: Math.floor(pos(env.WALLET_TOPUP_MIN, 1)),
  walletTopupMax: Math.floor(pos(env.WALLET_TOPUP_MAX, 50000)),
  trueMoneyGiftApiUrl: str(env.TRUEMONEY_GIFT_API_URL, 'https://gift.truemoney.com').replace(/\/+$/, ''),

  // ความปลอดภัย / deploy
  frontendOrigins: str(env.FRONTEND_ORIGIN)
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
  trustProxy: parseTrustProxy(str(env.TRUST_PROXY)),
  // 1 = มี Cloudflare คั่นหน้า: เชื่อ CF-Connecting-IP เมื่อคนที่ต่อเข้ามาเป็น IP ของ Cloudflare (src/client-ip.js)
  trustCloudflare: bool(env.TRUST_CLOUDFLARE),
  rateLimitOff: bool(env.RATE_LIMIT_OFF),
  // ข้อความแถบเหลืองบนสุดของทุกหน้า (ใช้ใน staging) เว้นว่าง = ไม่แสดง
  siteBanner: str(env.SITE_BANNER).slice(0, 200),

  // ระบบสมาชิก
  // ใช้ทำ HMAC ของ IP ใน session — production ต้องตั้ง ≥32 ตัว, เครื่อง dev ไม่ตั้ง = สุ่มใหม่ทุกครั้งที่ start
  sessionSecret: str(env.SESSION_SECRET),
  termsVersion: str(env.TERMS_VERSION, '2026-11').slice(0, 40),
  lineLoginEnabled: bool(env.LINE_LOGIN_ENABLED), // เฟสถัดไป — ตอนนี้แค่ซ่อน/แสดงปุ่ม

  // เข้าสู่ระบบด้วย Google / Facebook (OAuth) — เว้นว่าง = ไม่แสดงปุ่มนั้น
  // callback: <PUBLIC_URL>/api/auth/oauth/google/callback และ /facebook/callback (ต้องลงทะเบียนในคอนโซลผู้ให้บริการ)
  googleClientId: str(env.GOOGLE_CLIENT_ID),
  googleClientSecret: str(env.GOOGLE_CLIENT_SECRET),
  facebookAppId: str(env.FACEBOOK_APP_ID),
  facebookAppSecret: str(env.FACEBOOK_APP_SECRET),
  // ที่อยู่ระบบ OAuth (เปลี่ยนเฉพาะตอนเทส ชี้ไปเซิร์ฟเวอร์จำลอง)
  googleOauthBaseUrl: str(env.GOOGLE_OAUTH_BASE_URL).replace(/\/+$/, ''),
  facebookOauthBaseUrl: str(env.FACEBOOK_OAUTH_BASE_URL).replace(/\/+$/, ''),

  // อีเมล (ลืมรหัสผ่าน / แจ้งเตือนเปลี่ยนรหัส): resend | log | ว่าง = ปิด
  mailProvider: str(env.MAIL_PROVIDER).toLowerCase(),
  resendApiKey: str(env.RESEND_API_KEY),
  resendApiUrl: str(env.RESEND_API_URL, 'https://api.resend.com').replace(/\/+$/, ''),
  mailFrom: str(env.MAIL_FROM),
  mailLogLinks: bool(env.MAIL_LOG_LINKS),
  // URL หน้าเว็บที่ใช้ในลิงก์ทางอีเมล — ไม่ใช้ Host header เพราะคนนอกปลอมได้
  // ไม่ตั้ง → ใช้โดเมนที่ Railway ให้ (RAILWAY_PUBLIC_DOMAIN) / เครื่อง dev ใช้ http://localhost:<PORT>
  publicUrl: str(env.PUBLIC_URL).replace(/\/+$/, ''),
  railwayPublicDomain: str(env.RAILWAY_PUBLIC_DOMAIN),
};

// TRUST_PROXY: ว่าง = ไม่ตั้ง, ตัวเลข = จำนวน proxy, true/false, หรือค่าอื่นของ Express เช่น loopback
function parseTrustProxy(v) {
  if (!v) return undefined;
  if (/^\d+$/.test(v)) return Number(v);
  if (/^(true|false)$/i.test(v)) return v.toLowerCase() === 'true';
  return v;
}

config.isProduction = config.nodeEnv === 'production';
config.lookupEnabled = !!config.lookupApiUrl || config.lookupMock;
if (!config.lapakCheckSchedule.length) config.lapakCheckSchedule = [60, 120, 300, 600];
config.lapakIsDev = (() => {
  try {
    return new URL(config.lapakBaseUrl).hostname === 'dev.lapakgaming.com';
  } catch {
    return false;
  }
})();
config.autoFulfill = config.supplierProvider === 'lapakgaming'
  ? !!(config.lapakBaseUrl && config.lapakSecretKey)
  : !!(config.supplierApiUrl && config.supplierApiKey);
config.webhookEnabled = !!config.paymentWebhookSecret;
config.trueMoneyGiftEnabled = !!config.trueMoneyGiftPhone;
// ช่องทางเติมเงินที่เปิดอยู่ (หน้าเว็บแสดงเฉพาะแท็บเหล่านี้)
// พร้อมเพย์: QR ยอดรวมสตางค์ → ยืนยันด้วย webhook bank-transfer หรือแอดมินกดเอง · คูปอง: ร้านสร้างในหลังบ้าน (เปิดเสมอ)
config.topupMethods = [config.trueMoneyGiftEnabled && 'truemoney', config.promptPayIdSet && 'promptpay', 'coupon'].filter(Boolean);
// ปุ่มเข้าสู่ระบบด้วยบัญชีภายนอกที่เปิดอยู่ (ต้องมีทั้ง id และ secret)
config.socialLogin = [
  config.googleClientId && config.googleClientSecret && 'google',
  config.facebookAppId && config.facebookAppSecret && 'facebook',
].filter(Boolean);
config.sessionSecretSet = !!config.sessionSecret;
if (!config.sessionSecret) config.sessionSecret = crypto.randomBytes(32).toString('base64url');
if (!config.publicUrl && config.railwayPublicDomain) config.publicUrl = `https://${config.railwayPublicDomain}`;
if (!config.publicUrl && !config.isProduction) config.publicUrl = `http://localhost:${config.port || 3000}`;
// staging = production ที่ตั้ง SITE_BANNER ไว้ (เป็นที่เดียวที่ยอมให้เขียนลิงก์รีเซ็ตลง log)
config.isStaging = config.isProduction && !!config.siteBanner;
config.mailReady =
  (config.mailProvider === 'resend' && !!(config.resendApiKey && config.mailFrom)) ||
  (config.mailProvider === 'log' && config.mailLogLinks);
// หน้าเว็บโชว์ "ลืมรหัสผ่าน?" เฉพาะเมื่อส่งลิงก์ถึงลูกค้าได้จริง
config.passwordResetEnabled = config.mailReady && !!config.publicUrl;

// ปัญหาที่ทำให้ไม่ควร start บน production
config.startupProblems = () => {
  const problems = [];
  if (config.isProduction) {
    const weak = ['admin1234', 'change-me-please'];
    if (!config.adminPasswordSet || weak.includes(config.adminPassword) || config.adminPassword.length < 12) {
      problems.push('ADMIN_PASSWORD ต้องตั้งเอง และยาวอย่างน้อย 12 ตัวอักษร (ห้ามใช้ค่าตัวอย่าง)');
    }
    if (!config.sessionSecretSet || config.sessionSecret.length < 32) {
      problems.push('SESSION_SECRET ต้องตั้งเอง และยาวอย่างน้อย 32 ตัวอักษร (สุ่มด้วย node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64url\'))")');
    }
    if (config.mailLogLinks && !config.siteBanner) {
      problems.push('MAIL_LOG_LINKS=1 ใช้ได้เฉพาะเว็บทดสอบ (ต้องตั้ง SITE_BANNER ด้วย) — เว็บจริงห้ามเขียนลิงก์รีเซ็ตรหัสลง log');
    }
  }
  if (config.mailProvider && !['resend', 'log'].includes(config.mailProvider)) {
    problems.push(`MAIL_PROVIDER ต้องเป็น resend, log หรือเว้นว่าง (ตอนนี้: ${config.mailProvider})`);
  }
  if (config.trueMoneyGiftPhone && !/^0[0-9]{9}$/.test(config.trueMoneyGiftPhone)) {
    problems.push('TRUEMONEY_GIFT_PHONE ต้องเป็นเบอร์มือถือ 10 หลักที่ผูก TrueMoney Wallet ของร้าน (ขึ้นต้นด้วย 0) หรือเว้นว่าง = ปิดช่องทางนี้');
  }
  if (!!config.googleClientId !== !!config.googleClientSecret) {
    problems.push('เข้าสู่ระบบด้วย Google ต้องตั้งทั้ง GOOGLE_CLIENT_ID และ GOOGLE_CLIENT_SECRET (หรือเว้นว่างทั้งคู่)');
  }
  if (!!config.facebookAppId !== !!config.facebookAppSecret) {
    problems.push('เข้าสู่ระบบด้วย Facebook ต้องตั้งทั้ง FACEBOOK_APP_ID และ FACEBOOK_APP_SECRET (หรือเว้นว่างทั้งคู่)');
  }
  if (config.socialLogin.length && !config.publicUrl) {
    problems.push('เข้าสู่ระบบด้วย Google/Facebook ต้องตั้ง PUBLIC_URL (ใช้สร้างลิงก์ callback)');
  }
  if (!['generic', 'lapakgaming'].includes(config.supplierProvider)) {
    problems.push(`SUPPLIER_PROVIDER ต้องเป็น generic หรือ lapakgaming (ตอนนี้: ${config.supplierProvider})`);
  }
  if (config.supplierProvider === 'lapakgaming') {
    if (!/^https?:\/\/[^/]+/.test(config.lapakBaseUrl)) problems.push('LAPAK_BASE_URL ต้องเป็น URL เช่น https://dev.lapakgaming.com');
    if (config.lapakCallbackToken && config.lapakCallbackToken.length < 24) {
      problems.push('LAPAK_CALLBACK_TOKEN ต้องยาวอย่างน้อย 24 ตัว (สุ่มด้วยคำสั่งเดียวกับ SESSION_SECRET) หรือเว้นว่าง = ปิด callback');
    }
    if (config.lapakProxyUrl && !/^https?:\/\/[^/]+/.test(config.lapakProxyUrl)) {
      problems.push('LAPAK_PROXY_URL ต้องเป็น http://host:port (หรือ http://user:pass@host:port) หรือเว้นว่าง');
    }
  }
  if (config.walletTopupMin > config.walletTopupMax) {
    problems.push('WALLET_TOPUP_MIN ต้องไม่มากกว่า WALLET_TOPUP_MAX');
  }
  if (config.mailProvider === 'resend' && !(config.resendApiKey && config.mailFrom)) {
    problems.push('MAIL_PROVIDER=resend ต้องตั้ง RESEND_API_KEY และ MAIL_FROM ด้วย');
  }
  return problems;
};

module.exports = config;
