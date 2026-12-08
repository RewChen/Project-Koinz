// mock supplier ของเทส E2E ต้องทำตัวตามโหมดให้ตรง ไม่งั้นผลเทสเชื่อไม่ได้
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createMock } = require('../e2e/mock-supplier/server');

describe('E2E mock supplier', () => {
  let server, base;
  before(async () => {
    server = createMock({ slowMs: 150 }).listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  const post = async (path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const topup = (ref) =>
    post('/topups', { sku: 's1', player: { uid: '1' }, reference: ref }, { 'idempotency-key': ref, authorization: 'Bearer test-key' });
  const setMode = (mode) => post('/__mode', { mode });
  const calls = async () => (await fetch(`${base}/__calls`)).json();

  test('ok → 200 success และบันทึกการเรียก', async () => {
    await setMode('ok');
    const r = await topup('KZ1');
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'success');
    assert.ok(r.body.reference);
    assert.deepEqual(await calls(), {
      mode: 'ok',
      calls: [{ path: '/topups', body: { sku: 's1', player: { uid: '1' }, reference: 'KZ1' }, idempotencyKey: 'KZ1', authorization: 'Bearer test-key' }],
    });
  });

  test('fail → 500 ทุกครั้ง', async () => {
    await setMode('fail');
    for (let i = 0; i < 3; i++) assert.equal((await topup('KZ2')).status, 500);
  });

  test('fail-twice-then-ok → 500, 500, 200', async () => {
    await setMode('fail-twice-then-ok');
    const got = [];
    for (let i = 0; i < 3; i++) got.push((await topup('KZ3')).status);
    assert.deepEqual(got, [500, 500, 200]);
  });

  test('slow → สำเร็จหลังหน่วงเวลา', async () => {
    await setMode('slow');
    const start = Date.now();
    assert.equal((await topup('KZ4')).status, 200);
    assert.ok(Date.now() - start >= 140);
  });

  test('ตั้งโหมดใหม่ล้างประวัติ / โหมดไม่รู้จัก → 400', async () => {
    await setMode('ok');
    await topup('KZ5');
    await setMode('ok');
    assert.deepEqual((await calls()).calls, []);
    assert.equal((await setMode('nope')).status, 400);
  });

  test('lookup uid 424242424 → ชื่อในเกมที่มีโค้ดแฝง (ใช้เทส XSS)', async () => {
    const r = await post('/lookup', { game: 'rov', player: { uid: '424242424' } });
    assert.equal(r.body.nickname, '<img src=x onerror=alert(1)>');
  });

  test('lookup → ชื่อจาก uid, 000000000 → 404', async () => {
    await setMode('fail'); // โหมดมีผลกับการเติมเท่านั้น
    const ok = await post('/lookup', { game: 'rov', player: { uid: '123456789' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.nickname, 'E2E 123456789');
    assert.equal((await post('/lookup', { game: 'valorant', player: { riotId: 'a#TH1' } })).body.nickname, 'E2E a#TH1');
    assert.equal((await post('/lookup', { game: 'rov', player: { uid: '000000000' } })).status, 404);
    assert.equal((await calls()).calls.filter((c) => c.path === '/lookup').length, 3);
  });
  test('lapak: key ผิด → 401 · pending → เช็คยัง pending → complete → success · ไม่มี → TID_NOT_FOUND', async () => {
    const key = { authorization: 'Bearer e2e-lapak-key' };
    const get = async (path, headers = key) => (await fetch(base + path, { headers })).json();
    let r = await post('/lapak/api/order', { partner_reference_id: 'KZL1' }, { authorization: 'Bearer nope' });
    assert.equal(r.status, 401);
    assert.equal(r.body.code, 'UNAUTHORIZED');
    assert.equal((await post('/__lapak', { mode: 'pending' })).status, 200);
    r = await post('/lapak/api/order', { partner_reference_id: 'KZL1', product_code: 'AOV_E2E_40' }, key);
    assert.equal(r.body.code, 'SUCCESS');
    assert.equal(r.body.data.status, 'pending');
    assert.equal((await get('/lapak/api/order_status?partner_reference_id=KZL1')).data.status, 'pending');
    assert.equal((await post('/__lapak/complete', { ref: 'KZL1' })).status, 200);
    assert.equal((await get('/lapak/api/order_status?partner_reference_id=KZL1')).data.status, 'success');
    assert.equal((await get('/lapak/api/order_status?partner_reference_id=NOPE')).code, 'TID_NOT_FOUND');
    assert.equal((await get('/lapak/api/balance')).data.balance, 1000000);
    assert.ok((await calls()).calls.some((c) => c.path === '/lapak/api/order' && c.body.partner_reference_id === 'KZL1'));
  });
});
