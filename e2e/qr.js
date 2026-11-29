// ถอด QR จากรูปที่ลูกค้าเห็นจริงบนหน้าเว็บ แล้วแยกโครงสร้าง EMVCo — ตรวจแบบเดียวกับที่แอปธนาคารอ่าน
// ตั้งใจไม่ require src/promptpay.js: เทสต้องคิด CRC เอง ไม่ใช่เชื่อโค้ดที่กำลังตรวจ
const jsQR = require('jsqr');

async function decodeQr(img) {
  const { data, width, height } = await img.evaluate(async (el) => {
    await el.decode();
    const canvas = document.createElement('canvas');
    canvas.width = el.naturalWidth;
    canvas.height = el.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(el, 0, 0);
    return { data: Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data), width: canvas.width, height: canvas.height };
  });
  const found = jsQR(new Uint8ClampedArray(data), width, height);
  if (!found) throw new Error('ถอด QR จากรูปไม่ได้');
  return found.data;
}

// CRC-16/CCITT-FALSE (ค่าตรวจสอบมาตรฐาน: "123456789" → 29B1)
function crc16(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, 'ascii')) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

// "ID(2) ความยาว(2) ค่า" ต่อกัน → { ID: ค่า }
function parseTlv(text) {
  const tags = {};
  for (let i = 0; i < text.length;) {
    const id = text.slice(i, i + 2);
    const length = Number(text.slice(i + 2, i + 4));
    const value = text.slice(i + 4, i + 4 + length);
    if (!Number.isInteger(length) || value.length !== length) throw new Error(`EMVCo ผิดรูปแบบที่ตำแหน่ง ${i}`);
    tags[id] = value;
    i += 4 + length;
  }
  return tags;
}

module.exports = { decodeQr, parseTlv, crc16 };
