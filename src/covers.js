// รูปเกมที่แอดมินอัปโหลด (ORDER_CHAT_SPEC.md Part C) — เก็บในฐานข้อมูล ไม่หายตอน deploy
// ตรวจชนิดจาก magic bytes เท่านั้น (ไม่เชื่อนามสกุลหรือ content-type ที่ส่งมา) · รับแค่ PNG / JPEG / WebP (ไม่รับ SVG)
const crypto = require('crypto');
const repo = require('./repo');

const MAX_BYTES = 300 * 1024;
const SLUG_RE = /^[a-z0-9-]{2,40}$/;

// ชนิดไฟล์จากไบต์แรก ๆ → mime หรือ null
function detectImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// URL แบบ relative (ใช้ได้ทั้งเว็บหลัก และ GitHub Pages ที่ต่อหน้า apiUrl()) · v เปลี่ยนเมื่ออัปรูปใหม่ → cache ได้ 1 ปี
const coverUrl = (c) => `img/games/${c.slug}?v=${c.sha256.slice(0, 8)}`;

const publicInfo = (c) => ({ slug: c.slug, mime: c.mime, size: c.size, sha256: c.sha256, updatedAt: c.updatedAt, url: coverUrl(c) });

// slug → URL รูป (ใช้กับ publicGame / comingSoonSummary)
async function urlMap() {
  return Object.fromEntries((await repo.listGameCovers()).map((c) => [c.slug, coverUrl(c)]));
}

class CoverError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function save(slug, data) {
  if (!Buffer.isBuffer(data) || !data.length) throw new CoverError(400, 'กรุณาเลือกไฟล์รูป');
  if (data.length > MAX_BYTES) throw new CoverError(413, 'รูปต้องไม่เกิน 300 KB ลดขนาดหรือบีบอัดรูปก่อนอัปโหลด');
  const mime = detectImage(data);
  if (!mime) throw new CoverError(415, 'รองรับเฉพาะไฟล์ PNG, JPEG หรือ WebP');
  const cover = {
    slug, mime, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), updatedAt: new Date().toISOString(),
  };
  await repo.putGameCover({ ...cover, data });
  return publicInfo(cover);
}

module.exports = {
  MAX_BYTES, SLUG_RE, detectImage, coverUrl, publicInfo, urlMap, save, CoverError,
  list: async () => (await repo.listGameCovers()).map(publicInfo),
  get: (slug) => repo.getGameCover(slug),
  remove: (slug) => repo.deleteGameCover(slug),
};
