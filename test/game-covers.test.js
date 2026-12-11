// รูปเกมที่แอดมินอัปโหลด เก็บในฐานข้อมูล (ORDER_CHAT_SPEC.md Part C)
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { ADMIN_PASSWORD, startServer } = require('./helpers');
const { solidPng } = require('./png');

// ตรวจแค่ magic bytes: หัวไฟล์ถูก + ข้อมูลตามหลัง
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x40, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(200, 2)]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="9" height="9"/></svg>');
const HTML = Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>');

describe('รูปเกม (Part C)', () => {
  let s, auth;
  before(async () => {
    s = await startServer({}, { games: 'seed' });
    const { token } = (await s.req('POST', '/api/admin/login', { password: ADMIN_PASSWORD })).body;
    auth = { authorization: `Bearer ${token}` };
  });
  after(() => s.stop());

  // อัปโหลดเป็นไบต์ของไฟล์ตรง ๆ (ไม่เชื่อ content-type ที่ส่งมา)
  const upload = (slug, buf, type = 'application/octet-stream', headers = auth) =>
    fetch(`${s.base}/api/admin/games/${slug}/cover`, { method: 'PUT', headers: { 'content-type': type, ...headers }, body: buf })
      .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const remove = (slug, headers = auth) => s.req('DELETE', `/api/admin/games/${slug}/cover`, undefined, headers);
  const publicCover = async (slug) => (await s.req('GET', '/api/games')).body.find((g) => g.slug === slug).cover;

  test('ไม่ใช่แอดมิน → 401 (อัปโหลด ลบ ดูรายการ)', async () => {
    assert.equal((await upload('rov', solidPng(), 'application/octet-stream', {})).status, 401);
    assert.equal((await upload('rov', solidPng(), 'application/octet-stream', { authorization: 'Bearer nope' })).status, 401);
    assert.equal((await remove('rov', {})).status, 401);
    assert.equal((await s.req('GET', '/api/admin/game-covers')).status, 401);
  });

  test('ยังไม่มีรูป → cover ว่าง (หน้าเว็บใช้ตัวอักษรบนสีเกม) · /img/games/<slug> 404', async () => {
    assert.equal(await publicCover('rov'), '');
    assert.equal((await fetch(`${s.base}/img/games/rov`)).status, 404);
  });

  test('อัปโหลด PNG ผ่าน → publicGame().cover ชี้ img/games/<slug>?v=<sha256 8 ตัว>', async () => {
    const png = solidPng(16);
    const r = await upload('rov', png);
    assert.equal(r.status, 200);
    assert.equal(r.body.mime, 'image/png');
    assert.equal(r.body.size, png.length);
    assert.match(r.body.sha256, /^[0-9a-f]{64}$/);
    const url = `img/games/rov?v=${r.body.sha256.slice(0, 8)}`;
    assert.equal(r.body.url, url);
    assert.equal(await publicCover('rov'), url);
    assert.equal((await s.req('GET', '/api/games/rov')).body.cover, url);

    const list = (await s.req('GET', '/api/admin/game-covers', undefined, auth)).body;
    assert.deepEqual(list.map((c) => [c.slug, c.mime, c.url]), [['rov', 'image/png', url]]);
    const audit = await s.readData('audit');
    assert.ok(audit.some((a) => a.action === 'game_cover' && /rov/.test(a.note)));
  });

  test('/img/games/<slug> ส่ง content-type ที่ตรวจแล้ว + nosniff + cache 1 ปีเมื่อ v ตรง', async () => {
    const png = solidPng(16);
    const url = await publicCover('rov');
    const res = await fetch(`${s.base}/${url}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('cache-control'), /max-age=31536000/);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), png);
    // ไม่มี v หรือ v เก่า → ไม่ cache ยาว (รูปเปลี่ยนแล้วต้องเห็นของใหม่)
    const plain = await fetch(`${s.base}/img/games/rov?v=00000000`);
    assert.equal(plain.status, 200);
    assert.doesNotMatch(plain.headers.get('cache-control'), /max-age=31536000/);
  });

  test('JPEG และ WebP ผ่าน · ตรวจจาก magic bytes ไม่ใช่ content-type ที่ส่งมา', async () => {
    let r = await upload('valorant', JPEG, 'image/png');
    assert.equal(r.status, 200);
    assert.equal(r.body.mime, 'image/jpeg');
    let res = await fetch(`${s.base}/${await publicCover('valorant')}`);
    assert.equal(res.headers.get('content-type'), 'image/jpeg');

    r = await upload('valorant', WEBP);
    assert.equal(r.status, 200);
    assert.equal(r.body.mime, 'image/webp');
    const url = await publicCover('valorant');
    assert.equal(url, `img/games/valorant?v=${r.body.sha256.slice(0, 8)}`);
    res = await fetch(`${s.base}/${url}`);
    assert.equal(res.headers.get('content-type'), 'image/webp');
  });

  test('SVG / HTML ที่เปลี่ยนนามสกุลเป็น .png ถูกปฏิเสธ (415) และรูปเดิมไม่เปลี่ยน', async () => {
    const before = await publicCover('rov');
    for (const bad of [SVG, HTML, Buffer.from('GIF89a' + 'x'.repeat(50))]) {
      const r = await upload('rov', bad, 'image/png');
      assert.equal(r.status, 415, bad.toString().slice(0, 20));
      assert.match(r.body.error, /PNG, JPEG หรือ WebP/);
    }
    assert.equal(await publicCover('rov'), before);
  });

  test('เกิน 300 KB → 413 · ไฟล์ว่าง → 400 · ส่งเป็น JSON → 400 · ไม่มีเกมนี้ → 404', async () => {
    const big = Buffer.concat([solidPng(), Buffer.alloc(300 * 1024)]);
    let r = await upload('rov', big);
    assert.equal(r.status, 413);
    assert.match(r.body.error, /300 KB/);
    // พอดี 300 KB ผ่าน
    const exact = Buffer.concat([JPEG, Buffer.alloc(300 * 1024 - JPEG.length)]);
    assert.equal((await upload('valorant', exact)).status, 200);
    assert.equal((await upload('rov', Buffer.alloc(0))).status, 400);
    r = await s.req('PUT', '/api/admin/games/rov/cover', { data: 'iVBORw0KGgo=' }, auth);
    assert.equal(r.status, 400);
    assert.equal((await upload('no-such-game', solidPng())).status, 404);
    assert.equal((await upload('rov', solidPng(), 'application/octet-stream')).status, 200);
  });

  test('อัปรูปใหม่ → v เปลี่ยน · v เก่ายังโหลดได้แต่เป็นรูปใหม่', async () => {
    const oldUrl = await publicCover('rov');
    const r = await upload('rov', solidPng(12, [30, 80, 200]));
    assert.equal(r.status, 200);
    const newUrl = await publicCover('rov');
    assert.notEqual(newUrl, oldUrl);
    assert.equal((await fetch(`${s.base}/${newUrl}`)).status, 200);
  });

  test('บันทึกเกม (PUT /api/admin/games) แล้วรูปยังอยู่ · ลบเกมออก → รูปของเกมนั้นหายด้วย', async () => {
    const games = (await s.req('GET', '/api/admin/games', undefined, auth)).body;
    assert.ok(!games.some((g) => 'coverSha' in g || /\?v=/.test(g.cover || '')), 'ข้อมูลเกมดิบต้องไม่มี URL รูปจากฐานข้อมูล');
    assert.equal((await s.req('PUT', '/api/admin/games', games, auth)).status, 200);
    assert.match(await publicCover('rov'), /^img\/games\/rov\?v=/);

    // เปิดขาย ML ชั่วคราว อัปรูป แล้วลบเกมออกจากแคตตาล็อก
    assert.equal((await upload('mobile-legends', solidPng())).status, 200);
    assert.equal((await s.req('PUT', '/api/admin/games', games.filter((g) => g.slug !== 'mobile-legends'), auth)).status, 200);
    const list = (await s.req('GET', '/api/admin/game-covers', undefined, auth)).body;
    assert.ok(!list.some((c) => c.slug === 'mobile-legends'));
    assert.equal((await fetch(`${s.base}/img/games/mobile-legends`)).status, 404);
    assert.equal((await s.req('PUT', '/api/admin/games', games, auth)).status, 200);
  });

  test('ชิป "เร็ว ๆ นี้" ใช้รูปจากฐานข้อมูลด้วย', async () => {
    assert.equal((await upload('free-fire', WEBP)).status, 200);
    const soon = (await s.req('GET', '/api/games-coming-soon')).body.find((g) => g.slug === 'free-fire');
    assert.match(soon.cover, /^img\/games\/free-fire\?v=[0-9a-f]{8}$/);
  });

  test('ลบรูป → กลับเป็นตัวอักษร (cover ว่าง) และ /img/games/<slug> 404 · ลบซ้ำ → 404', async () => {
    const r = await remove('rov');
    assert.equal(r.status, 200);
    assert.equal(await publicCover('rov'), '');
    assert.equal((await fetch(`${s.base}/img/games/rov`)).status, 404);
    assert.equal((await remove('rov')).status, 404);
    const audit = await s.readData('audit');
    assert.ok(audit.some((a) => a.action === 'game_cover_delete' && /rov/.test(a.note)));
  });

  test('path แปลก ๆ ไม่หลุดไปอ่านไฟล์อื่น', async () => {
    for (const p of ['/img/games/..%2Fgames', '/img/games/%2e%2e%2f%2e%2e%2fpackage.json', '/img/games/ROV']) {
      const res = await fetch(s.base + p);
      assert.equal(res.status, 404, p);
    }
  });
});

