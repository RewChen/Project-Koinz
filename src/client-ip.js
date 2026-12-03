// IP จริงของลูกค้าเมื่อมี Cloudflare คั่นหน้า (TRUST_CLOUDFLARE=1)
// ลำดับ: ลูกค้า → Cloudflare → proxy ของ Railway → แอป · TRUST_PROXY=1 ทำให้ req.ip = IP ที่ต่อเข้า Railway
// ถ้า IP นั้นเป็นของ Cloudflare จริง ค่อยเชื่อ CF-Connecting-IP — คนที่ยิงตรงเข้าโดเมน Railway จึงปลอม header นี้ไม่ได้
const net = require('node:net');

// https://www.cloudflare.com/ips-v4 และ /ips-v6 (ดึงเมื่อ 2026-12-03) — Cloudflare เปลี่ยนน้อยมาก แต่ถ้าเปลี่ยนให้แก้ที่นี่
const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18',
  '108.162.192.0/18', '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17',
  '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
const CLOUDFLARE_V6 = [
  '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32',
  '2a06:98c0::/29', '2c0f:f248::/32',
];

const ranges = new net.BlockList();
for (const cidr of CLOUDFLARE_V4) {
  const [ip, bits] = cidr.split('/');
  ranges.addSubnet(ip, Number(bits), 'ipv4');
}
for (const cidr of CLOUDFLARE_V6) {
  const [ip, bits] = cidr.split('/');
  ranges.addSubnet(ip, Number(bits), 'ipv6');
}

function isCloudflare(ip) {
  const v = String(ip || '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  const family = net.isIP(v);
  if (!family) return false;
  return ranges.check(v, family === 4 ? 'ipv4' : 'ipv6');
}

function cloudflareClientIp(req, _res, next) {
  const client = String(req.headers['cf-connecting-ip'] || '').trim();
  if (net.isIP(client) && isCloudflare(req.ip)) {
    // req.ip ของ Express เป็น getter บน prototype — ตั้งเป็นค่าของ request นี้แทน
    Object.defineProperty(req, 'ip', { value: client, configurable: true, enumerable: true });
  }
  next();
}

module.exports = { isCloudflare, cloudflareClientIp };
