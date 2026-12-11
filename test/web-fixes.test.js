// บั๊กหน้าเว็บที่เจอจากเทสเบราว์เซอร์ — รันสคริปต์จริงใน vm กับ DOM จำลอง
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { ROOT } = require('./helpers');

const OFFLINE = 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง';
const script = (name) => fs.readFileSync(path.join(ROOT, 'public', 'js', name), 'utf8');
const settle = () => new Promise((r) => setImmediate(() => setImmediate(r)));

// เปิดหน้าออเดอร์ (common.js + order.js) โดยคุมเครือข่ายและตัวจับเวลาเอง
async function openOrderPage({ online = true } = {}) {
  const server = {
    online,
    code: 200,
    order: {
      id: 'KZ1', status: 'paid_pending_review', gameSlug: 'rov', gameName: 'RoV', packageId: 'rov-1',
      packageName: 'คูปอง 35', playerInputs: { uid: '123456789' }, amount: 35,
      createdAt: '2026-11-01T03:00:00.000Z', history: [],
    },
  };
  const app = { innerHTML: '' };
  const page = { server, app, sse: null };
  const timers = new Map();
  let seq = 0;
  const start = (repeat) => (fn) => (timers.set(++seq, { fn, repeat }), seq);
  const stop = (k) => timers.delete(k);

  class EventSource {
    constructor() { this.on = {}; page.sse = this; }
    addEventListener(name, fn) { this.on[name] = fn; }
    close() {}
  }
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const fetch = async (url) => {
    if (!server.online) throw new TypeError('Failed to fetch');
    if (url.startsWith('/api/orders/')) return reply(server.code, server.code < 400 ? { ...server.order } : {});
    return reply(200, url.startsWith('/api/games/') ? { packages: [] } : {});
  };
  const ctx = vm.createContext({
    window: { EventSource }, EventSource, URL, URLSearchParams, console, fetch,
    location: { origin: 'https://shop.example', href: 'https://shop.example/order.html', pathname: '/order.html', search: '?id=KZ1&t=tok' },
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      title: '',
      body: { prepend() {}, appendChild() {} },
      createElement: () => ({ style: {}, setAttribute() {} }),
      // order.html ไม่มีแถบหัวหน้าร้าน (header.site-top)
      querySelector: (sel) => (sel === '#app' ? app : sel === 'header.site-top' ? null : {}),
      querySelectorAll: () => [],
    },
    setTimeout: start(false), setInterval: start(true), clearTimeout: stop, clearInterval: stop,
    renderPile: () => {}, pileLevel: () => 1,
  });
  vm.runInContext(script('common.js'), ctx);
  vm.runInContext(script('order.js'), ctx);
  await settle();

  // เวลาผ่านไป: ตัวจับเวลาที่ค้างอยู่ทำงานหนึ่งรอบ
  page.tick = async () => {
    for (const [k, t] of [...timers]) {
      if (!t.repeat) timers.delete(k);
      t.fn();
    }
    await settle();
  };
  return page;
}

describe('หน้าออเดอร์เมื่อการเชื่อมต่อสะดุด', () => {
  const SHOWN = 'ได้รับแจ้งโอนแล้ว';
  const assertKept = (app) => {
    assert.ok(app.innerHTML.includes(SHOWN), app.innerHTML);
    assert.ok(!app.innerHTML.includes('role="alert"'));
  };

  test('SSE หลุดพร้อมเน็ต: หน้าเดิมอยู่ต่อ และอัปเดตเองเมื่อเน็ตกลับมา', async () => {
    const page = await openOrderPage();
    assert.ok(page.app.innerHTML.includes(SHOWN), page.app.innerHTML);

    page.server.online = false;
    page.sse.onerror();
    await settle();
    assertKept(page.app);

    page.server.online = true;
    page.server.order.status = 'completed';
    await page.tick();
    assert.ok(page.app.innerHTML.includes('เติมสำเร็จแล้ว'), page.app.innerHTML);
  });

  test('โหลดพลาดครั้งเดียวขณะ SSE ยังต่ออยู่: ลองใหม่เอง', async () => {
    const page = await openOrderPage();
    page.server.online = false;
    page.sse.on.status({ data: JSON.stringify({ status: 'cancelled' }) });
    await settle();
    assertKept(page.app);

    page.server.online = true;
    page.server.order.status = 'cancelled';
    await page.tick();
    assert.ok(page.app.innerHTML.includes('ออเดอร์ถูกยกเลิก'), page.app.innerHTML);
  });

  test('เซิร์ฟเวอร์ตอบ 503 ชั่วคราว: หน้าเดิมอยู่ต่อ', async () => {
    const page = await openOrderPage();
    page.server.code = 503;
    page.sse.onerror();
    await settle();
    assertKept(page.app);
  });

  test('ออเดอร์หาไม่เจอแล้ว (404): ยังแสดงหน้าผิดพลาดเหมือนเดิม', async () => {
    const page = await openOrderPage();
    page.server.code = 404;
    page.sse.onerror();
    await settle();
    assert.ok(page.app.innerHTML.includes('role="alert"'), page.app.innerHTML);
  });

  test('เปิดหน้าครั้งแรกตอนไม่มีเน็ต: ข้อความเป็นภาษาไทย ไม่ใช่ "Failed to fetch"', async () => {
    const page = await openOrderPage({ online: false });
    assert.ok(page.app.innerHTML.includes(OFFLINE), page.app.innerHTML);
    assert.ok(!page.app.innerHTML.includes('Failed to fetch'));
  });
});

// ---------- ปุ่มแชท ----------
async function openChat({ narrow, siteTop = false }) {
  const node = (extra = {}) => ({
    parentElement: null, hidden: false, textContent: '',
    appendChild(child) { child.parentElement = this; },
    setAttribute() {}, addEventListener() {}, focus() {},
    ...extra,
  });
  const header = (visible) => node({ visible, getClientRects() { return this.visible ? [{}] : []; } });
  // order.html มีหัวสองแบบในหน้าเดียว (มือถือ/คอม) เห็นทีละแบบ
  const headers = [header(false), header(true)];
  const launcher = node();
  // หน้าร้านที่มีแถบหัวใหม่ (header.site-top) มีช่อง .hd-chat ให้ปุ่ม
  const slot = siteTop ? node() : null;
  const root = node({
    querySelector: (sel) => (sel === '.chat-launch' ? launcher : node()),
    set innerHTML(_) { launcher.parentElement = this; },
  });
  const media = { matches: narrow, addEventListener(_, fn) { this.change = fn; } };
  let redraw;
  const ctx = vm.createContext({
    window: { matchMedia: () => media },
    URLSearchParams, location: { search: '' },
    // ค่าที่ common.js ให้ไว้ (หน้าจริงโหลด common.js ก่อน chat-button.js เสมอ)
    shopConfig: Promise.resolve({ shopLineUrl: 'https://line.me/x' }),
    ICON: { close: '', chat: () => '', external: () => '', community: () => '' },
    httpsOnly: (v) => String(v || ''),
    MutationObserver: class { constructor(fn) { redraw = fn; } observe() {} },
    document: {
      readyState: 'complete',
      body: node(),
      createElement: () => root,
      querySelectorAll: () => headers,
      querySelector: (sel) => (sel === 'header.site-top .hd-chat' ? slot : null),
      getElementById: () => node(),
      addEventListener() {},
    },
  });
  vm.runInContext(script('chat-button.js'), ctx);
  await settle();
  return {
    launcher, root, headers, slot,
    resize(isNarrow) { media.matches = isNarrow; media.change(); },
    redraw: () => redraw(),
  };
}

describe('ปุ่มแชทไม่บังเนื้อหาบนจอแคบ', () => {
  test('จอแคบ: ย้ายเข้าแถบหัวที่มองเห็น', async () => {
    const chat = await openChat({ narrow: true });
    assert.equal(chat.launcher.parentElement, chat.headers[1]);
  });

  test('จอกว้าง: ลอยมุมล่างเหมือนเดิม · ย่อ/ขยายจอแล้วย้ายตาม', async () => {
    const chat = await openChat({ narrow: false });
    assert.equal(chat.launcher.parentElement, chat.root);
    chat.resize(true);
    assert.equal(chat.launcher.parentElement, chat.headers[1]);
    chat.resize(false);
    assert.equal(chat.launcher.parentElement, chat.root);
  });

  test('หน้าร้านที่มีแถบหัวใหม่: อยู่ในช่อง .hd-chat ทั้งจอแคบและจอกว้าง', async () => {
    const chat = await openChat({ narrow: false, siteTop: true });
    assert.equal(chat.launcher.parentElement, chat.slot);
    chat.resize(true);
    assert.equal(chat.launcher.parentElement, chat.slot);
  });

  test('หน้าวาดหัวใหม่ (สถานะออเดอร์เปลี่ยน): ปุ่มตามไปหัวใหม่', async () => {
    const chat = await openChat({ narrow: true });
    chat.headers[1].visible = false;
    chat.headers[0].visible = true;
    chat.redraw();
    assert.equal(chat.launcher.parentElement, chat.headers[0]);
  });
});
