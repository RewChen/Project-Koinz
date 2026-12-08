// LAUNCH_SUPPLIER_SPEC Part B — เติมผ่าน Lapakgaming (จำลองใน mock-supplier /lapak) บนแอปตัวที่ตั้ง SUPPLIER_PROVIDER=lapakgaming
const { test, expect, adminLogin, createOrder } = require('../fixtures');

test.use({ baseURL: process.env.LAPAK_URL || 'http://localhost:3103' });

const mockLapak = async (path, body) => {
  const res = await fetch(`${process.env.MOCK_URL}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  expect(res.ok, path).toBe(true);
};
const lapakCalls = async (ref) => (await (await fetch(`${process.env.MOCK_URL}/__calls`)).json()).calls
  .filter((c) => c.path === '/lapak/api/order' && c.body.partner_reference_id === ref);

test('ซื้อ RoV → supplier ตอบ pending → callback → หน้าลูกค้าเปลี่ยนเป็นสำเร็จเอง (เติมครั้งเดียว)', async ({ page, request }) => {
  const headers = { authorization: `Bearer ${await adminLogin(request)}` };
  await mockLapak('/__lapak', { mode: 'pending' });
  const map = await request.post('/api/admin/games/rov/packages/rov-1/supplier', {
    data: { code: 'AOV_E2E_40', price: 29.5, currency: 'THB', groupProduct: 'AOV' }, headers,
  });
  expect(map.ok(), await map.text()).toBe(true);

  const order = await createOrder(request, 'rov', 'rov-1', { uid: '123456789' });
  expect((await request.post(`/api/admin/orders/${order.id}/status`, { data: { status: 'paid' }, headers })).ok()).toBe(true);
  await expect.poll(async () => (await lapakCalls(order.id)).length, { timeout: 10000 }).toBe(1);

  await page.goto(`order.html?id=${order.id}&t=${order.token}`);
  await expect(page.getByRole('heading', { name: 'กำลังเติมเข้าเกม' })).toBeVisible();

  // supplier เติมเสร็จ แล้วยิง callback มา (body บอกอะไรก็ได้ แอปเช็คสถานะจริงเอง)
  await mockLapak('/__lapak/complete', { ref: order.id });
  const cb = await request.post(`/api/webhooks/supplier/lapakgaming/${process.env.E2E_LAPAK_CALLBACK_TOKEN}`, {
    data: { partner_reference_id: order.id, status: 'success' },
  });
  expect(cb.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'เติมสำเร็จแล้ว' })).toBeVisible({ timeout: 10000 });

  // callback ซ้ำ → ไม่สั่งเติมซ้ำ
  await request.post(`/api/webhooks/supplier/lapakgaming/${process.env.E2E_LAPAK_CALLBACK_TOKEN}`, {
    data: { partner_reference_id: order.id, status: 'success' },
  });
  expect(await lapakCalls(order.id)).toHaveLength(1);
  // token ผิด → 404
  expect((await request.post('/api/webhooks/supplier/lapakgaming/wrong-token-0123456789abcdef', { data: {} })).status()).toBe(404);
});
