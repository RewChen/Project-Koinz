// HTTP client เล็ก ๆ สำหรับ supplier: รองรับ proxy ขาออกแบบ HTTP CONNECT (LAPAK_PROXY_URL)
// ใช้ http/https ในตัว (fetch ในตัวของ Node ตั้ง proxy ไม่ได้ถ้าไม่ลงแพ็กเกจเพิ่ม)
const http = require('http');
const https = require('https');
const tls = require('tls');

class HttpError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code; // ETIMEDOUT | PROXY | ECONNREFUSED | …
  }
}

// เปิดอุโมงค์ผ่าน proxy → socket ที่ต่อถึงปลายทางแล้ว
function tunnel(proxyUrl, host, port, timeoutMs) {
  const proxy = new URL(proxyUrl);
  const headers = { host: `${host}:${port}` };
  if (proxy.username) {
    const cred = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
    headers['proxy-authorization'] = 'Basic ' + Buffer.from(cred).toString('base64');
  }
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: proxy.hostname, port: proxy.port || 80, method: 'CONNECT', path: `${host}:${port}`, headers,
    });
    req.setTimeout(timeoutMs, () => req.destroy(new HttpError('proxy ไม่ตอบ', 'ETIMEDOUT')));
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(new HttpError(`proxy ปฏิเสธ (HTTP ${res.statusCode})`, 'PROXY'));
      }
      resolve(socket);
    });
    req.on('error', (e) => reject(e instanceof HttpError ? e : new HttpError(`ต่อ proxy ไม่ได้: ${e.code || e.message}`, 'PROXY')));
    req.end();
  });
}

// → { status, text, json } · เครือข่ายล่ม/หมดเวลา → throw HttpError
async function request({ method = 'GET', url, headers = {}, body, timeoutMs = 20000, proxyUrl = '' }) {
  const u = new URL(url);
  const secure = u.protocol === 'https:';
  const port = Number(u.port) || (secure ? 443 : 80);
  let socket = null;
  if (proxyUrl) {
    socket = await tunnel(proxyUrl, u.hostname, port, timeoutMs);
    if (secure) socket = tls.connect({ socket, servername: u.hostname });
  }
  const payload = body === undefined ? undefined : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const opts = {
      method,
      hostname: u.hostname,
      port,
      path: u.pathname + u.search,
      headers: {
        accept: 'application/json',
        ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
        ...headers,
      },
    };
    if (socket) opts.createConnection = () => socket;
    const req = (secure ? https : http).request(opts, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* ไม่ใช่ JSON */ }
        resolve({ status: res.statusCode, text, json });
      });
      res.on('error', (e) => reject(new HttpError(`อ่านคำตอบไม่ครบ: ${e.message}`, e.code)));
    });
    req.setTimeout(timeoutMs, () => req.destroy(new HttpError(`หมดเวลา ${Math.round(timeoutMs / 1000)} วินาที`, 'ETIMEDOUT')));
    req.on('error', (e) => reject(e instanceof HttpError ? e : new HttpError(`เชื่อมต่อไม่ได้: ${e.code || e.message}`, e.code)));
    if (payload) req.write(payload);
    req.end();
  });
}

module.exports = { request, HttpError };
