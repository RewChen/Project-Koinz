// ฟังก์ชันที่ใช้ร่วมกันทุกหน้า
const $ = (sel, el = document) => el.querySelector(sel);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const baht = (n) => '฿' + Number(n).toLocaleString('th-TH', { maximumFractionDigits: 2 });

const thaiTime = (iso) =>
  new Date(iso).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const clockTime = (iso) => new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });

// ไอคอนเส้น (inline SVG, ตกแต่งเท่านั้น — ปุ่มที่มีแต่ไอคอนต้องใส่ aria-label เอง)
const ICON = (() => {
  const svg = (size, w, body) =>
    `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  return {
    user: svg(18, 1.8, '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>'),
    arrow: (s = 22) => svg(s, 2.2, '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>'),
    back: (s = 20) => svg(s, 2, '<path d="M15 6l-6 6 6 6"/>'),
    next: svg(18, 2, '<path d="M9 6l6 6-6 6"/>'),
    clock: (s = 14) => svg(s, 2.2, '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/>'),
    stopwatch: svg(34, 1.8, '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2"/><path d="M9 3h6"/>'),
    download: svg(18, 2, '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>'),
    check: (s = 12, w = 3) => svg(s, w, '<path d="M5 12l5 5 9-10"/>'),
    cross: svg(11, 3.2, '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>'),
    search: (s = 16) => svg(s, 1.9, '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
    chevron: svg(14, 2.2, '<path d="M6 9l6 6 6-6"/>'),
    retry: svg(38, 2, '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>'),
    // ตา: shown = true → มีขีดทับ (กดแล้วจะซ่อน)
    eye: (shown) => svg(20, 1.8, '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>' + (shown ? '<path d="M4 4l16 16"/>' : '')),
    mail: (s = 36) => svg(s, 1.9, '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>'),
    close: svg(16, 2, '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>'),
    chat: (s = 22) => svg(s, 1.9, '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5z"/>'),
    external: (s = 22) => svg(s, 1.9, '<path d="M7 17 17 7"/><path d="M7 7h10v10"/>'),
    wallet: svg(18, 1.9, '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v4"/><path d="M4 7.5v10A2.5 2.5 0 0 0 6.5 20H20V9H6.5A2.5 2.5 0 0 1 4 7.5z"/><path d="M16 14.5h.01"/>'),
    qr: svg(22, 1.8, '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 14h2M14 18v2M18 18h2v2"/>'),
    gift: svg(22, 1.8, '<rect x="4" y="9" width="16" height="11" rx="1.5"/><path d="M3 9h18v-1.5A1.5 1.5 0 0 0 19.5 6h-15A1.5 1.5 0 0 0 3 7.5z"/><path d="M12 6v14"/><path d="M12 6c-1.5-3-5-3-5-1s3 1 5 1c2 0 5 1 5-1s-3.5-2-5 1"/>'),
    ticket: svg(20, 1.9, '<path d="M4 8a2 2 0 0 0 2-2h12a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H6a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M10 9v6"/>'),
    history: svg(16, 1.9, '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M12 8v4l3 2"/>'),
    receipt: svg(20, 1.8, '<path d="M7 3h10v18l-5-3-5 3z"/><path d="M10 8h4"/><path d="M10 12h4"/>'),
    plus: svg(16, 2.2, '<path d="M12 5v14"/><path d="M5 12h14"/>'),
    logout: svg(18, 2, '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5"/><path d="M5 12h11"/>'),
    menu: svg(22, 2, '<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>'),
    moon: svg(20, 1.9, '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>'),
    sun: svg(20, 1.9, '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    gamepad: svg(20, 1.8, '<path d="M6 9h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.4 1.8L15 14H9l-1.6 1.8A3 3 0 0 1 2 14v-1a4 4 0 0 1 4-4z"/><path d="M7 11v3M5.5 12.5h3"/><path d="M16 12h.01M18 13.5h.01"/>'),
    // โลโก้ผู้ให้บริการ (สีตามแบรนด์ — ใช้บนปุ่มเข้าสู่ระบบเท่านั้น)
    google: '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-5 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-9.9l-7.9 6.1C6.6 42.6 14.6 48 24 48z"/></svg>',
    facebook: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="12" fill="#1877F2"/><path fill="#fff" d="M13.3 19.5v-6.2h2.1l.3-2.4h-2.4V9.3c0-.7.2-1.2 1.2-1.2h1.3V6c-.2 0-1-.1-1.9-.1-1.9 0-3.2 1.2-3.2 3.3v1.8H8.6v2.4h2.1v6.2z"/></svg>',
    // ชุมชนแชทของร้าน (Discord) — ลูกโป่งแชทสองอันซ้อน วาดเอง ไม่ใช้โลโก้ของแพลตฟอร์ม
    community: (s = 20) => svg(s, 1.8, '<path d="M15 9.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h1v3l3.5-3H11"/><path d="M13 11h6a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-1v2.5L15 19h-2a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2z"/>'),
    send: svg(20, 2, '<path d="M4 12l16-8-6 16-2.5-6.5z"/><path d="M11.5 13.5L20 4"/>'),
    link: svg(18, 1.9,'<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  };
})();

// แสดงข้อมูลผู้เล่น: ช่องแรกตัวใหญ่ ช่องที่เหลือในวงเล็บ เช่น "123456789 (1234)"
function playerParts(o) {
  const values = Object.values(o.playerInputs || {}).filter(Boolean);
  if (!values.length) return { main: o.playerLabel || o.playerId || '', extra: o.server || '' };
  return { main: values[0], extra: values.slice(1).join(' · ') };
}
const playerText = (o) => {
  const p = playerParts(o);
  return p.extra ? `${p.main} (${p.extra})` : p.main;
};

// จำข้อมูลผู้เล่นล่าสุดของแต่ละเกม: ช่องแรก → koinz_uid_<slug>, ช่องอื่น → koinz_<ชื่อช่อง>_<slug> (เช่น koinz_server_<slug>)
const remember = {
  key: (slug, field, i) => (i === 0 ? `koinz_uid_${slug}` : `koinz_${field.name}_${slug}`),
  get(slug, fields) {
    const out = {};
    try {
      fields.forEach((f, i) => {
        const v = localStorage.getItem(this.key(slug, f, i));
        if (v) out[f.name] = v;
      });
    } catch { /* ไม่มี localStorage */ }
    return out;
  },
  set(slug, fields, inputs) {
    try {
      fields.forEach((f, i) => {
        if (inputs[f.name]) localStorage.setItem(this.key(slug, f, i), inputs[f.name]);
      });
      localStorage.setItem('koinz_last_game', slug);
    } catch { /* ไม่มี localStorage */ }
  },
  lastGame() {
    try { return localStorage.getItem('koinz_last_game') || ''; } catch { return ''; }
  },
  // ออกจากระบบแล้ว คนใช้เครื่องต่อต้องไม่เห็น UID ที่จำไว้ (รายการออเดอร์จัดการแยกที่ myOrders)
  clear() {
    try {
      Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
        .filter((k) => k.startsWith('koinz_') && k !== 'koinz_orders' && k !== 'koinz_claim_skip')
        .forEach((k) => localStorage.removeItem(k));
    } catch { /* ไม่มี localStorage */ }
  },
};

const STATUS = {
  pending_payment: 'รอชำระเงิน',
  paid_pending_review: 'แจ้งโอนแล้ว รอร้านตรวจสอบ',
  paid: 'ยืนยันยอดแล้ว',
  processing: 'กำลังเติมเข้าเกม',
  completed: 'เติมสำเร็จ',
  expired: 'หมดเวลาชำระเงิน',
  cancelled: 'ยกเลิกแล้ว',
  refund_needed: 'เติมไม่สำเร็จ รอคืนเงิน',
  refunded: 'คืนเงินแล้ว',
};

// รหัสสุ่มสำหรับกันสั่งซ้ำ (randomUUID ใช้ได้เฉพาะ https/localhost จึงมีสำรอง)
function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

// ต่อ path ของ API เข้ากับ KOINZ_API (จาก js/config.js) เผื่อ API อยู่คนละโดเมน
const apiUrl = (path) => String(window.KOINZ_API || '').replace(/\/+$/, '') + path;

async function api(url, { method = 'GET', body, headers = {} } = {}) {
  const offline = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง';
  let res;
  try {
    res = await fetch(apiUrl(url), {
      method,
      // ใส่ Content-Type เฉพาะตอนมี body — GET ข้ามโดเมนจะได้ไม่ต้องมี preflight
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    // fetch โยนข้อความภาษาอังกฤษของเบราว์เซอร์ ("Failed to fetch") — แปลง และติดธงว่าเป็นปัญหาการเชื่อมต่อ
    const err = new Error(offline);
    err.network = true;
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || offline);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// ระบบสมาชิกใช้ cookie (SameSite=Lax) จึงใช้ได้เฉพาะตอนหน้าเว็บกับ API อยู่โดเมนเดียวกัน
// หน้าเว็บบน GitHub Pages (KOINZ_API เป็นโดเมนอื่น) → ลิงก์สมาชิกพาไปหน้าเดียวกันบนเว็บหลักแทน
const memberSite = (() => {
  let remote = '';
  try {
    const base = String(window.KOINZ_API || '').replace(/\/+$/, '');
    if (base && new URL(base, location.href).origin !== location.origin) remote = base;
  } catch { /* KOINZ_API ผิดรูปแบบ */ }
  return { remote, url: (page) => (remote ? `${remote}/${page}` : page) };
})();

// สถานะล็อกอิน → { email } หรือ null (เรียกครั้งเดียวต่อหน้า)
let memberPromise = null;
function memberStatus() {
  if (!memberPromise) {
    memberPromise = memberSite.remote
      ? Promise.resolve(null)
      : api('/api/auth/session').then((r) => r.member || null).catch(() => null);
  }
  return memberPromise;
}

// ?next= ได้เฉพาะ path ภายในเว็บ (ขึ้นต้นด้วย / แต่ไม่ใช่ // หรือ /\) กัน open redirect
function safeNext(raw) {
  const v = String(raw || '');
  if (!/^\/(?![/\\])/.test(v) || /[\u0000-\u001f\\]/.test(v)) return '';
  try {
    const u = new URL(v, location.origin);
    return u.origin === location.origin ? u.pathname + u.search + u.hash : '';
  } catch {
    return '';
  }
}

// ลิงก์ไปหน้าเข้าสู่ระบบ แล้วกลับมาหน้าปัจจุบัน (หรือ next ที่ระบุ — ต้องเป็น path ภายในเว็บ)
const loginHref = (page = 'login.html', next = location.pathname + location.search) =>
  memberSite.remote ? memberSite.url(page) : `${page}?next=${encodeURIComponent(next)}`;

// ลิงก์หน้าออเดอร์ — ไม่ส่ง token = เปิดด้วย session ของเจ้าของออเดอร์
const orderPageHref = (id, token) =>
  `order.html?id=${encodeURIComponent(id)}${token ? `&t=${encodeURIComponent(token)}` : ''}`;

// ---------- รูปเกม ----------
// cover มาจาก /api/games: ไฟล์ใน public/img/games/ (relative ใช้ได้ทุกที่) หรือรูปที่แอดมินอัปโหลด img/games/<slug>?v=…
// ที่เซิร์ฟเวอร์เสิร์ฟจากฐานข้อมูล → หน้าเว็บบน GitHub Pages (KOINZ_API เป็นโดเมนอื่น) ต้องโหลดจากเซิร์ฟเวอร์ API
const coverUrl = (cover) => {
  const c = String(cover || '');
  return c && window.KOINZ_API && /^img\/games\/[a-z0-9-]+\?v=/.test(c) ? apiUrl('/' + c) : c;
};

// ไอคอนเกมเล็ก ๆ: รูป (ถ้ามี) ทับตัวอักษรบนสีเกม — รูปไม่มี/โหลดไม่ได้ก็ยังเห็นตัวอักษร
//   game = { name, color, initial, cover } (ไม่ครบก็ได้ — ใช้ตัวแรกของชื่อ)
//   alt: true = รูปสื่อความหมาย (alt = ชื่อเกม) · false (ค่าเริ่มต้น) = มีชื่อเกมเป็นข้อความอยู่ข้างกันแล้ว (alt="")
//   round: วงกลม (ค่าเริ่มต้นสี่เหลี่ยมมุมโค้ง)
function gameIcon(game, size = 32, { alt = false, round = false, cls = '' } = {}) {
  const g = game || {};
  const name = String(g.name || '');
  const initial = String(g.initial || name.trim().charAt(0) || '?').toUpperCase();
  const src = coverUrl(g.cover);
  const color = /^#[0-9A-Fa-f]{3,8}$/.test(g.color || '') ? g.color : '';
  const label = alt && !src ? ` role="img" aria-label="${esc(name)}"` : alt ? '' : ' aria-hidden="true"';
  // size 0 = ให้ CSS กำหนดขนาด (--s) เอง เช่น ขนาดต่างกันระหว่างมือถือกับคอม
  const style = [size ? `--s:${Number(size)}px` : '', color ? `--c:${color}` : ''].filter(Boolean).join(';');
  return `<span class="gicon${round ? ' round' : ''}${cls ? ' ' + esc(cls) : ''}"${style ? ` style="${style}"` : ''}${label}>`
    + `<b aria-hidden="true">${esc(initial)}</b>`
    + (src ? `<img src="${esc(src)}" alt="${alt ? esc(name) : ''}" loading="lazy" decoding="async">` : '')
    + '</span>';
}

// รูปเกมโหลดไม่ได้ (ทุกหน้า รวมรูปที่วาดทีหลัง) → เอารูปออก เหลือตัวอักษรบนสีเกม · CSP ห้าม onerror= จึงดักที่ document
// (เช็คก่อนเพราะเทสบางชุดรันไฟล์นี้กับ DOM จำลองที่ไม่มี addEventListener)
if (typeof document.addEventListener === 'function') document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.closest('.gicon, .cover')) return;
  const box = img.closest('.gicon');
  if (box && img.alt) {
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', img.alt);
  }
  img.remove();
}, true);

// เก็บออเดอร์ของ guest ไว้ในเครื่อง เพื่อกลับมาดูสถานะได้ (ออเดอร์ของสมาชิกอยู่ในบัญชี ไม่เก็บที่นี่)
const myOrders = {
  list() {
    try { return JSON.parse(localStorage.getItem('koinz_orders') || '[]'); } catch { return []; }
  },
  add(o) {
    try {
      const list = [o, ...this.list().filter((x) => x.id !== o.id)].slice(0, 20);
      localStorage.setItem('koinz_orders', JSON.stringify(list));
    } catch { /* ignore */ }
  },
  forget(ids) {
    try {
      const gone = new Set(ids);
      localStorage.setItem('koinz_orders', JSON.stringify(this.list().filter((x) => !gone.has(x.id))));
    } catch { /* ignore */ }
  },
};

// ลิงก์ที่มาจากค่าตั้งค่าร้าน: รับเฉพาะ https:// (scheme อื่นทิ้งหมด — กันอีกชั้น แม้เซิร์ฟเวอร์กรองแล้ว)
function httpsOnly(v) {
  try {
    const u = new URL(String(v || ''));
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
}

// ข้อมูลร้าน (/api/config → shop) ลงหน้าเว็บ — ใช้ textContent เท่านั้น
//   data-shop-field="lineId"   → ข้อความ (ค่าว่าง = คงข้อความเดิมใน HTML ไว้ เช่นค่าตั้งต้น)
//   data-shop-href="lineUrl"   → href (เฉพาะ https:// ไม่งั้นเอา href ออก)
//   data-shop-tel="phone"       → href="tel:<ตัวเลข>" (เฉพาะเบอร์ไทย 9–10 หลัก)
//   data-shop-row="facebookUrl" → ซ่อนทั้งแถวถ้าค่าว่าง (หลายค่าคั่นเว้นวรรค = ต้องมีครบทุกค่า)
// ค่าที่คำนวณเพิ่ม: termsMonth = TERMS_VERSION แบบ 2026-11 → "พฤศจิกายน 2026"
function fillShopInfo(shop, root = document) {
  const s = { ...(shop || {}) };
  const m = /^(\d{4})-(\d{2})$/.exec(String(s.termsVersion || ''));
  if (m && +m[2] >= 1 && +m[2] <= 12) {
    s.termsMonth = new Date(Date.UTC(+m[1], +m[2] - 1, 15))
      .toLocaleDateString('th-TH-u-ca-gregory', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }
  const val = (k) => {
    const v = s[k];
    if (/Url$/.test(k)) return httpsOnly(v);
    return v === undefined || v === null ? '' : String(v).trim();
  };
  root.querySelectorAll('[data-shop-row]').forEach((el) => {
    el.hidden = !el.dataset.shopRow.split(/\s+/).filter(Boolean).every((k) => val(k));
  });
  root.querySelectorAll('[data-shop-field]').forEach((el) => {
    const v = val(el.dataset.shopField);
    if (v) el.textContent = v;
  });
  root.querySelectorAll('[data-shop-tel]').forEach((el) => {
    const digits = val(el.dataset.shopTel).replace(/[ -]/g, '');
    if (/^0\d{8,9}$/.test(digits)) el.href = `tel:${digits}`;
    else el.removeAttribute('href');
  });
  root.querySelectorAll('[data-shop-href]').forEach((el) => {
    const v = val(el.dataset.shopHref);
    if (v) el.href = v;
    else el.removeAttribute('href');
  });
}

// ค่าตั้งค่าร้านจาก .env (หน้าอื่นใช้ shopConfig.then(...) ได้)
const shopConfig = api('/api/config').catch(() => ({}));
shopConfig.then((c) => {
  fillShopInfo(c.shop);
  if (c.shopName) document.querySelectorAll('[data-shop]').forEach((el) => (el.textContent = c.shopName));
  // แถบบนสุดของเว็บทดสอบ (ตั้ง SITE_BANNER เฉพาะ staging) — ใช้ textContent จึงไม่ต้อง esc()
  if (c.siteBanner && !document.querySelector('.site-banner')) {
    const bar = document.createElement('div');
    bar.className = 'site-banner';
    bar.setAttribute('role', 'note');
    bar.textContent = c.siteBanner;
    document.body.prepend(bar);
  }
});

// ---------- แถบหัวหน้าร้าน (index, wallet, account, about) ----------
// <header class="site-top" data-active="shop|wallet|account"> → วาดให้อัตโนมัติ
// คอม: โลโก้ | ลิงก์เมนู | ยอดเงิน · ธีม · แชท (chat-button.js ใส่ใน .hd-chat) · วงกลมบัญชี (เมนูการ์ดยอดเงิน)
// มือถือ: โลโก้ | ยอดเงิน | ☰ → เมนูเลื่อนจากขวา (บัญชี, ลิงก์, แชท, ธีมมืด, ออกจากระบบ)
const siteHeader = (() => {
  const header = document.querySelector('header.site-top');
  if (!header) return { setBalance() {} };
  const active = header.dataset.active || '';
  const ordersHref = 'account.html#orders';
  const links = [['shop', './', 'เติมเกม'], ['orders', ordersHref, 'ออเดอร์ของฉัน'], ['wallet', 'wallet.html', 'ยอดเงิน']];
  header.innerHTML = `
    <div class="hd-in">
      <a class="logo" href="./"><span data-shop>Koinz</span></a>
      <nav class="navlinks" aria-label="เมนูหลัก">
        ${links.map(([k, href, label]) => `<a href="${href}"${k === active ? ' aria-current="page"' : ''}>${label}</a>`).join('')}
      </nav>
      <div class="hd-acts">
        <a class="hd-bal" href="wallet.html" hidden></a>
        <button type="button" class="hd-theme hd-ic" aria-pressed="false"></button>
        <span class="hd-chat"></span>
        <div class="hd-acct"><a class="hd-login" id="member-link" href="login.html">เข้าสู่ระบบ</a></div>
        <button type="button" class="hd-burger hd-ic" aria-expanded="false" aria-controls="hd-drawer" aria-label="เปิดเมนู">${ICON.menu}</button>
      </div>
    </div>
    <div class="hd-scrim" hidden></div>
    <nav class="hd-drawer" id="hd-drawer" aria-label="เมนู" hidden></nav>`;
  const bal = header.querySelector('.hd-bal');
  const acct = header.querySelector('.hd-acct');
  const drawer = header.querySelector('.hd-drawer');
  const scrim = header.querySelector('.hd-scrim');
  const burger = header.querySelector('.hd-burger');
  const themeBtn = header.querySelector('.hd-theme');
  let balance = null;
  let member = null;

  // ---------- ธีม ----------
  const isDark = () => window.koinzTheme && window.koinzTheme.get() === 'dark';
  function syncTheme() {
    const dark = isDark();
    themeBtn.innerHTML = dark ? ICON.sun : ICON.moon;
    themeBtn.setAttribute('aria-label', dark ? 'เปลี่ยนเป็นธีมสว่าง' : 'เปลี่ยนเป็นธีมมืด');
    themeBtn.setAttribute('aria-pressed', String(dark));
    const sw = drawer.querySelector('.dr-theme');
    if (sw) sw.setAttribute('aria-checked', String(dark));
  }
  const toggleTheme = () => window.koinzTheme && window.koinzTheme.toggle();
  themeBtn.addEventListener('click', toggleTheme);
  document.addEventListener('koinz:theme', syncTheme);
  themeBtn.hidden = !window.koinzTheme;

  // ยอดเงินในแถบหัว + การ์ดในเมนูบัญชี/เมนูมือถือ
  function setBalance(n) {
    balance = n ?? null;
    header.querySelectorAll('.hd-balnum').forEach((el) => (el.textContent = balance === null ? '—' : baht(balance)));
    if (balance === null) return void (bal.hidden = true);
    bal.innerHTML = `${ICON.wallet}<span>${esc(baht(balance))}</span>`;
    bal.setAttribute('aria-label', `ยอดเงิน ${baht(balance)}`);
    bal.hidden = false;
  }

  const initial = () => esc((String(member.email || '')[0] || '?').toUpperCase());
  const whoHtml = () => `
    <div class="hd-who"><span class="hd-av sm" aria-hidden="true">${initial()}</span>
      <span><b>${esc(member.email)}</b><small>สมาชิก</small></span></div>
    <div class="hd-wallet">
      <span><small>ยอดเงินคงเหลือ</small><b class="hd-balnum">${balance === null ? '—' : esc(baht(balance))}</b></span>
      <a class="hd-topup" href="wallet.html">${ICON.plus}เติมเงิน</a>
    </div>`;

  async function logout(btn) {
    btn.disabled = true;
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    location.href = './';
  }

  // ---------- เมนูบัญชี (คอม) ----------
  function accountMenu() {
    acct.innerHTML = `
      <button type="button" class="hd-av" id="member-link" aria-label="บัญชีของฉัน" aria-expanded="false" aria-controls="hd-menu">${initial()}</button>
      <div class="hd-menu" id="hd-menu" hidden>
        ${whoHtml()}
        <nav class="hd-tiles" aria-label="ทางลัด">
          <a href="${ordersHref}">${ICON.receipt}ออเดอร์ของฉัน</a>
          <a href="wallet.html#hist">${ICON.history}ประวัติเติมเงิน</a>
          <a href="account.html">${ICON.user}บัญชีของฉัน</a>
        </nav>
        <button type="button" class="hd-out">${ICON.logout}ออกจากระบบ</button>
      </div>`;
    const btn = acct.querySelector('.hd-av');
    const menu = acct.querySelector('.hd-menu');
    const open = (on) => {
      menu.hidden = !on;
      btn.setAttribute('aria-expanded', String(on));
    };
    btn.addEventListener('click', () => open(menu.hidden));
    menu.addEventListener('click', (e) => e.target.closest('a') && open(false));
    menu.querySelector('.hd-out').addEventListener('click', (e) => logout(e.currentTarget));
    document.addEventListener('click', (e) => !acct.contains(e.target) && open(false));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) {
        open(false);
        btn.focus();
      }
    });
  }

  // ---------- เมนูมือถือ (☰) ----------
  function drawerHtml() {
    const row = (href, icon, label, key) =>
      `<a class="dr-row" href="${href}"${key && key === active ? ' aria-current="page"' : ''}>${icon}<span>${label}</span></a>`;
    return `
      ${member ? whoHtml() : `
        <div class="dr-guest">
          <a class="btn btn-ink" href="${esc(loginHref())}">เข้าสู่ระบบ</a>
          <a class="btn" href="signup.html">สมัครสมาชิก</a>
        </div>`}
      <div class="dr-list">
        ${row('./', ICON.gamepad, 'เติมเกม', 'shop')}
        ${row(ordersHref, ICON.receipt, 'ออเดอร์ของฉัน', 'orders')}
        ${row('wallet.html', ICON.wallet, 'ยอดเงินและประวัติ', 'wallet')}
        ${member ? row('account.html', ICON.user, 'บัญชีของฉัน', 'account') : ''}
        <button type="button" class="dr-row dr-chat">${ICON.chat(20)}<span>แชทกับแอดมิน</span></button>
        <button type="button" class="dr-row dr-theme" role="switch" aria-checked="${isDark()}">${ICON.moon}<span>ธีมมืด</span><i class="dr-switch" aria-hidden="true"></i></button>
      </div>
      ${member ? `<button type="button" class="hd-out">${ICON.logout}ออกจากระบบ</button>` : ''}`;
  }

  function setDrawer(on, { focus = true } = {}) {
    drawer.hidden = !on;
    scrim.hidden = !on;
    burger.setAttribute('aria-expanded', String(on));
    burger.setAttribute('aria-label', on ? 'ปิดเมนู' : 'เปิดเมนู');
    burger.innerHTML = on ? ICON.close : ICON.menu;
    document.body.classList.toggle('hd-locked', on);
    if (on) drawer.querySelector('a, button')?.focus();
    else if (focus) burger.focus();
  }

  function renderDrawer() {
    drawer.innerHTML = drawerHtml();
    drawer.querySelector('.dr-theme').addEventListener('click', toggleTheme);
    drawer.querySelector('.dr-chat').addEventListener('click', () => {
      setDrawer(false, { focus: false });
      document.querySelector('.chat-launch')?.click();
    });
    drawer.querySelector('.hd-out')?.addEventListener('click', (e) => logout(e.currentTarget));
  }
  drawer.addEventListener('click', (e) => e.target.closest('a') && setDrawer(false, { focus: false }));

  burger.addEventListener('click', () => setDrawer(drawer.hidden));
  scrim.addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !drawer.hidden) setDrawer(false);
  });
  // ขยายจอจนเป็นคอม → ปิดเมนูมือถือ
  window.matchMedia('(min-width: 900px)').addEventListener('change', (m) => m.matches && !drawer.hidden && setDrawer(false, { focus: false }));

  renderDrawer();
  syncTheme();
  memberStatus().then((m) => {
    member = m;
    if (!member) {
      acct.querySelector('a').href = loginHref();
    } else {
      accountMenu();
      api('/api/me/wallet').then((w) => setBalance(w.balance), () => setBalance(null));
    }
    renderDrawer();
    syncTheme();
  });
  return { setBalance };
})();
