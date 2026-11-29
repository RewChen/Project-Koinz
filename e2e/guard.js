// ตัวกัน: เทส E2E สร้างออเดอร์/บัญชีจริง และกดสถานะในหลังบ้าน จึงห้ามชี้ไปเว็บจริงเด็ดขาด
const LOCAL = (host) => host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost');

function assertSafeBaseUrl(baseUrl, env = process.env) {
  let url = null;
  try {
    url = new URL(baseUrl);
  } catch { /* ตกไปที่ throw ด้านล่าง */ }
  if (url && ['http:', 'https:'].includes(url.protocol)) {
    if (LOCAL(url.hostname)) return baseUrl;
    if (env.E2E_ALLOW_STAGING === '1' && url.hostname.includes('staging')) return baseUrl;
  }
  throw new Error(
    `BASE_URL "${baseUrl ?? ''}" รันเทส E2E ไม่ได้ — ใช้ได้เฉพาะ localhost / 127.0.0.1 / *.localhost (ห้ามรันกับเว็บจริง)`
  );
}

module.exports = { assertSafeBaseUrl };
