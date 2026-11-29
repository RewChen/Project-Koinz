// ออเดอร์และ UID ของสมาชิกผูกกับบัญชี ไม่ค้างในเครื่องที่ใช้ร่วมกัน
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { ROOT, startServer } = require('./helpers');

describe('POST /api/orders บอกว่าออเดอร์ผูกกับบัญชีหรือไม่', () => {
  let s;
  before(async () => { s = await startServer(); });
  after(async () => { await s.stop(); });

  const order = (extra = {}) => ({ gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: '123456789' }, ...extra });
  const post = async (url, body, cookie) => {
    const res = await fetch(s.base + url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: s.base, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json(), cookie: (res.headers.getSetCookie()[0] || '').split(';')[0] };
  };

  test('guest: ไม่มี owned · สมาชิก: owned = true (รวมคำขอซ้ำ)', async () => {
    const guest = await post('/api/orders', order());
    assert.equal(guest.status, 201);
    assert.deepEqual(Object.keys(guest.body).sort(), ['id', 'token']);

    const signup = await post('/api/auth/signup', { email: `lock${Date.now()}@example.com`, password: 'Coins-and-dragons-77', acceptTerms: true });
    assert.equal(signup.status, 201);
    const body = order({ idempotencyKey: crypto.randomUUID() });
    for (const status of [201, 200]) {
      const mine = await post('/api/orders', body, signup.cookie);
      assert.equal(mine.status, status);
      assert.equal(mine.body.owned, true);
    }
  });
});

describe('ข้อมูลในเครื่อง (common.js)', () => {
  function page(initial) {
    const data = new Map(Object.entries(initial));
    const localStorage = {
      getItem: (k) => (data.has(k) ? data.get(k) : null),
      setItem: (k, v) => data.set(k, String(v)),
      removeItem: (k) => data.delete(k),
      key: (i) => [...data.keys()][i] ?? null,
      get length() { return data.size; },
    };
    const ctx = vm.createContext({
      window: {}, URL, URLSearchParams, localStorage,
      location: { origin: 'https://shop.example', href: 'https://shop.example/' },
      document: { querySelector: () => null, querySelectorAll: () => [] },
      fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    });
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'public', 'js', 'common.js'), 'utf8'), ctx);
    return { data, run: (code) => vm.runInContext(code, ctx) };
  }

  test('myOrders.forget ลบเฉพาะออเดอร์ที่ระบุ', () => {
    const p = page({ koinz_orders: JSON.stringify([{ id: 'MINE' }, { id: 'GUEST' }]) });
    p.run("myOrders.forget(['MINE', 'NOT-HERE'])");
    assert.deepEqual(JSON.parse(p.data.get('koinz_orders')), [{ id: 'GUEST' }]);
  });

  test('remember.clear ลบ UID และเกมล่าสุด แต่ไม่แตะรายการออเดอร์และคีย์ของคนอื่น', () => {
    const p = page({
      koinz_uid_rov: '1', koinz_server_genshin: 'Asia', koinz_last_game: 'rov',
      koinz_orders: '[]', koinz_claim_skip: '[]', other: 'x',
    });
    p.run('remember.clear()');
    assert.deepEqual([...p.data.keys()].sort(), ['koinz_claim_skip', 'koinz_orders', 'other']);
  });

  test('orderPageHref: มี token เฉพาะเมื่อส่งมา', () => {
    const p = page({});
    assert.equal(p.run("orderPageHref('KZ 1')"), 'order.html?id=KZ%201');
    assert.equal(p.run("orderPageHref('KZ1', 'a&b')"), 'order.html?id=KZ1&t=a%26b');
  });
});
