// เปิดขายแค่ RoV กับ VALORANT (LAUNCH_SUPPLIER_SPEC.md Part A)
// ใช้แคตตาล็อกตามจริง (games: 'seed') ไม่ใช่แบบเปิดทุกเกมของเทสอื่น
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { ROOT, GAMES, ADMIN_PASSWORD, startServer, mlOrder } = require('./helpers');

const CLOSED = 'เกมนี้ยังไม่เปิดให้บริการ';
const SOON = ['mobile-legends', 'genshin-impact', 'free-fire', 'delta-force'];

describe('เปิดขายแค่ RoV + VALORANT', () => {
  let s, auth;
  before(async () => {
    s = await startServer({}, { games: 'seed' });
    const { token } = (await s.req('POST', '/api/admin/login', { password: ADMIN_PASSWORD })).body;
    auth = { authorization: `Bearer ${token}` };
  });
  after(() => s.stop());

  const setFlags = (slug, body) => s.req('POST', `/api/admin/games/${slug}/flags`, body, auth);

  test('GET /api/games คืนแค่ 2 เกม', async () => {
    const r = await s.req('GET', '/api/games');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.map((g) => g.slug).sort(), ['rov', 'valorant']);
  });

  test('เกมที่ปิด → 404 "เกมนี้ยังไม่เปิดให้บริการ" · เกมที่ไม่มี → "ไม่พบเกมนี้"', async () => {
    let r = await s.req('GET', '/api/games/mobile-legends');
    assert.equal(r.status, 404);
    assert.equal(r.body.error, CLOSED);
    r = await s.req('GET', '/api/games/no-such-game');
    assert.equal(r.status, 404);
    assert.equal(r.body.error, 'ไม่พบเกมนี้');
    r = await s.req('POST', '/api/player/lookup', { gameSlug: 'free-fire', playerInputs: { uid: '12345678' } });
    assert.equal(r.status, 404);
    assert.equal(r.body.error, CLOSED);
  });

  test('ชิป "เร็ว ๆ นี้": เฉพาะเกมที่ปิดและตั้ง comingSoon ไม่มีแพ็กเกจ/ราคา', async () => {
    const r = await s.req('GET', '/api/games-coming-soon');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.map((g) => g.slug).sort(), [...SOON].sort());
    for (const g of r.body) assert.deepEqual(Object.keys(g).sort(), ['color', 'cover', 'initial', 'name', 'slug']);
  });

  test('สั่งเกมที่ปิด → POST /api/orders 404 และไม่มีออเดอร์', async () => {
    const r = await s.buy(mlOrder());
    assert.equal(r.status, 404);
    assert.equal(r.body.error, CLOSED);
    assert.equal(((await s.readData('orders')) || []).filter((o) => o.gameSlug === 'mobile-legends').length, 0);
    assert.equal((await s.buy({ gameSlug: 'rov', packageId: 'rov-1', playerInputs: { uid: '1234567' } })).status, 201);
  });

  test('ออเดอร์เก่าของเกมที่ปิดแล้ว ลูกค้ายังเปิดดูได้ และแอดมินจัดการได้ตามเดิม', async () => {
    assert.equal((await setFlags('mobile-legends', { active: true })).status, 200);
    const o = (await s.buy(mlOrder())).body;
    assert.ok(o.id);
    const r = await setFlags('mobile-legends', { active: false });
    assert.deepEqual(r.body, { slug: 'mobile-legends', active: false, comingSoon: true });

    const view = await s.req('GET', `/api/orders/${o.id}?t=${o.token}`);
    assert.equal(view.status, 200);
    assert.equal(view.body.gameName, 'Mobile Legends');
    const list = await s.req('GET', `/api/admin/orders?q=${o.id}`, undefined, auth);
    assert.deepEqual(list.body.map((x) => x.id), [o.id]);
    assert.equal((await s.req('POST', `/api/admin/orders/${o.id}/status`, { status: 'paid' }, auth)).status, 200);
    assert.equal((await s.req('POST', `/api/admin/orders/${o.id}/status`, { status: 'completed' }, auth)).status, 200);
    // หลังบ้านยังเห็นเกมที่ปิด (ชื่อช่องข้อมูลผู้เล่น)
    const games = (await s.req('GET', '/api/admin/games', undefined, auth)).body;
    assert.equal(games.find((g) => g.slug === 'mobile-legends').active, false);
  });

  test('สวิตช์หลังบ้าน: เปิด/ปิดขาย + เร็ว ๆ นี้ ลง audit · ค่าผิด → 400 · ไม่ล็อกอิน → 401', async () => {
    assert.equal((await s.req('POST', '/api/admin/games/delta-force/flags', { active: true })).status, 401);
    assert.equal((await setFlags('delta-force', { active: 'yes' })).status, 400);
    assert.equal((await setFlags('delta-force', {})).status, 400);
    assert.equal((await setFlags('no-such-game', { active: true })).status, 404);

    let r = await setFlags('delta-force', { active: true });
    assert.deepEqual(r.body, { slug: 'delta-force', active: true, comingSoon: true });
    assert.ok((await s.req('GET', '/api/games')).body.some((g) => g.slug === 'delta-force'));
    assert.ok(!(await s.req('GET', '/api/games-coming-soon')).body.some((g) => g.slug === 'delta-force'));

    r = await setFlags('delta-force', { active: false, comingSoon: false });
    assert.deepEqual(r.body, { slug: 'delta-force', active: false, comingSoon: false });
    assert.ok(!(await s.req('GET', '/api/games')).body.some((g) => g.slug === 'delta-force'));
    assert.ok(!(await s.req('GET', '/api/games-coming-soon')).body.some((g) => g.slug === 'delta-force'));

    const notes = (await s.readData('audit')).filter((a) => a.action === 'game_flags').map((a) => a.note);
    assert.ok(notes.includes('Delta Force (delta-force): เปิดขาย'), notes.join(' | '));
    assert.ok(notes.includes('Delta Force (delta-force): ปิดขาย, ซ่อน "เร็ว ๆ นี้"'), notes.join(' | '));
    // ไม่เปลี่ยนอะไร → ไม่ลง audit ซ้ำ
    const before = notes.length;
    await setFlags('delta-force', { active: false });
    assert.equal((await s.readData('audit')).filter((a) => a.action === 'game_flags').length, before);
  });

  test('PUT /api/admin/games: active/comingSoon ต้องเป็น boolean', async () => {
    const games = (await s.req('GET', '/api/admin/games', undefined, auth)).body;
    games[0].comingSoon = 'true';
    const r = await s.req('PUT', '/api/admin/games', games, auth);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /comingSoon ต้องเป็น true หรือ false/);
  });

  test('migration 008 ปิดเกมอื่น เปิด RoV/VALORANT และตั้ง comingSoon', async () => {
    if (!s.isPg) return; // ไฟล์ JSON: ดูเทสถัดไป
    await s.mutate('games', { sql: "UPDATE games SET active = true, extra = extra - 'comingSoon'" });
    const sql = fs.readFileSync(path.join(ROOT, 'db', 'migrations', '008_launch_games.sql'), 'utf8');
    await s.mutate('games', { sql });
    const games = await s.readData('games');
    assert.deepEqual(games.filter((g) => g.active !== false).map((g) => g.slug).sort(), ['rov', 'valorant']);
    assert.deepEqual(games.filter((g) => g.comingSoon).map((g) => g.slug).sort(), [...SOON].sort());
  });
});

describe('ไฟล์ JSON: migration 008 ทำครั้งเดียว', () => {
  test('ร้านเดิมที่เปิดทุกเกม → ปิดเหลือ 2 เกม · แอดมินเปิดกลับแล้ว restart ไม่ถูกปิดซ้ำ', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koinz-launch-'));
    try {
      const old = JSON.parse(fs.readFileSync(GAMES, 'utf8')).map(({ comingSoon, ...g }) => ({ ...g, active: true }));
      fs.writeFileSync(path.join(dir, 'games.json'), JSON.stringify(old));
      const run = (code) => execFileSync(process.execPath, ['-e', code], {
        cwd: ROOT, env: { ...process.env, KOINZ_DATA_DIR: dir, DATABASE_URL: '' }, encoding: 'utf8',
      });
      const init = "require('./src/repo/json').init({ log() {} }).then(() => console.log(JSON.stringify(require('./src/store').read('games', []))))";
      let games = JSON.parse(run(init));
      assert.deepEqual(games.filter((g) => g.active).map((g) => g.slug).sort(), ['rov', 'valorant']);
      assert.deepEqual(games.filter((g) => g.comingSoon).map((g) => g.slug).sort(), [...SOON].sort());

      games.find((g) => g.slug === 'free-fire').active = true; // แอดมินเปิดกลับ
      fs.writeFileSync(path.join(dir, 'games.json'), JSON.stringify(games));
      games = JSON.parse(run(init));
      assert.equal(games.find((g) => g.slug === 'free-fire').active, true);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'migrations.json'), 'utf8')).map((m) => m.name), ['008_launch_games']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
