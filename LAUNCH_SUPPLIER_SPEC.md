# LAUNCH_SUPPLIER_SPEC — เปิดขายแค่ RoV + VALORANT และต่อ API Lapakgaming (Joytify)

> ผู้สั่ง: เจ้าของร้าน · ผู้เขียนสเปก: Claude · ผู้ลงมือ: **Claude Code**
> ฐาน: `main` @ `c3e0574` (npm test 186/186 ผ่าน)
> อ่าน `CLAUDE.md` ก่อน กติกาเดิมใช้ทั้งหมด (ห้าม `completed` ถ้า supplier ยังไม่ยืนยัน, เปลี่ยนสถานะผ่าน `orders.transition()` เท่านั้น ฯลฯ)

## กฎเหล็ก
1. **ห้ามใส่ API key จริงในโค้ด เทส หรือ commit ใด ๆ** — อ่านจาก env เท่านั้น เทสใช้ค่าปลอม
2. **ห้ามยิง production endpoint ของ Lapakgaming ระหว่างพัฒนา** — ใช้ `dev.lapakgaming.com` + product code ทดสอบ หรือ mock เท่านั้น
3. **ห้ามเติมซ้ำ** — ทุกครั้งก่อน "สั่งใหม่" ต้องเช็คสถานะออเดอร์เดิมกับ supplier ก่อน (ดู B4)
4. ห้าม merge เอง — เปิด PR แยกตาม Part แล้วรอเจ้าของร้านอนุมัติ
5. ถ้าเอกสาร API จริงต่างจากสเปกนี้ **เชื่อเอกสาร** แล้วจดสิ่งที่ต่างไว้ใน `docs/supplier-lapakgaming.md`

---

## Part A — เปิดขายแค่ RoV กับ VALORANT

Branch: `feature/launch-rov-valo`

| # | งาน | รายละเอียด |
|---|---|---|
| A1 | migration `008_launch_games.sql` | `UPDATE games SET active = false WHERE slug NOT IN ('rov','valorant');` และ `active = true` สำหรับสองเกมนี้ · JSON store ทำแบบเดียวกันตอน migrate (ตาม pattern ใน `src/repo/json.js`) · ไม่ลบเกม/แพ็กเกจ เปิดกลับได้จากหลังบ้าน |
| A2 | seed | `docs/games.v2.json`: เกมอื่น `"active": false` (สำหรับฐานข้อมูลใหม่) |
| A3 | ข้อมูลเกมเก่า | ออเดอร์เก่าของเกมที่ปิดยังเปิดดู/แอดมินจัดการได้ตามเดิม (`includeInactive` ฝั่งแอดมิน) · `/api/games/<slug ที่ปิด>` ฝั่งลูกค้า → 404 + ข้อความ "เกมนี้ยังไม่เปิดให้บริการ" |
| A4 | หน้าแรก | แสดง 2 เกมเป็นหลัก · เกมที่ปิดแสดงเป็นชิปสีจาง "เร็ว ๆ นี้" กดไม่ได้ (`aria-disabled="true"`) ใต้รายการ — ควบคุมด้วย field ใหม่ `"comingSoon": true` ในเกม (ไม่ตั้ง = ซ่อนไปเลย) · ตั้ง `comingSoon` ให้ ML, Free Fire, Genshin, Delta Force |
| A5 | ลิงก์เก่า | `?game=<slug ที่ปิด>` → เปิดหน้าแรกเลือก RoV พร้อมแถบแจ้ง "เกมนี้ยังไม่เปิด" ไม่ error |
| A6 | หลังบ้าน | หน้าแก้เกมมีสวิตช์ **เปิด/ปิดขาย** และ **เร็ว ๆ นี้** ต่อเกม (ไม่ต้องแก้ JSON เอง) · บันทึกลง audit |
| A7 | เทส | unit: games API คืนแค่ 2 เกม, เกมปิดสั่งไม่ได้ (POST /api/orders → 404), ออเดอร์เก่าเกมปิดยังดูได้ · e2e: อัปเดตเคสที่ใช้ ML/Genshin/Free Fire ให้ใช้ RoV/VALORANT หรือเปิดเกมใน fixture เฉพาะเทส |

---

## Part B — ต่อ API Lapakgaming

Branch: `feature/supplier-lapakgaming` (แตกหลัง Part A merge)

### ข้อมูลที่รู้แล้ว (จากหน้าเอกสาร Postman สาธารณะ)
- เอกสาร: https://documenter.getpostman.com/view/ (collection "Lapakgaming - Reseller - API doc", id `2s9XxvTujb`) — **เจ้าของร้านจะส่งลิงก์/ไฟล์เอกสารเต็มให้ตอนบัญชีอนุมัติ** ให้ยึดตามนั้น
- Base: dev `https://dev.lapakgaming.com` · prod `https://www.lapakgaming.com`
- Auth: `Authorization: Bearer <SECRET_KEY>` + **ต้อง whitelist IP ขาออกของเซิร์ฟเวอร์** (401 ถ้า key หรือ IP ไม่ผ่าน)
- Response: `{ code: string, data: object }` · `code` เช่น `SUCCESS`, `UNAUTHORIZED`, `PRODUCT_NOT_FOUND`, `PRODUCT_EMPTY`, `PROVIDER_NOT_FOUND`, `PRICE_NOT_MATCH`, `PROVIDER_INACTIVE`, `TID_NOT_FOUND`, `USER_ID_CONTAIN_SPACE`, `STOCK_NOT_FOUND`, `USER_ID_EMPTY`, `INSUFFICIENT_BALANCE`, `SYSTEM_ERROR`, `UNKNOWN_ERROR`, `NOT_ALLOWED`
- Endpoint: Get Categories, Get Products, Get All Products, Get Reseller Deposit Balance, **Create Order** (มี `group_product`, `country_code`, `override_callback_url`), **Check Order Status**, Get FX Rate, Test Order Callback
- Callback ออเดอร์ส่ง **เฉพาะตอนจบ** (สำเร็จ หรือ ล้มเหลว/คืนเงิน) ต้องตอบ HTTP 200 · เอกสารแนะนำให้มี cron เช็คสถานะคู่กับ callback เผื่อ callback หาย
- Rate limit: 500 req / 10 วิ ต่อ IP · Get Products 50 req / 10 วิ
- product code ทดสอบบน dev: `ML78_8-S2` (สำเร็จ, ส่ง price `999999` → `PRICE_NOT_MATCH`), `ASD` (`PRODUCT_NOT_FOUND`), `ML156_16-S42` (`PRODUCT_EMPTY`), `ML7740_1548-S42` (`INSUFFICIENT_BALANCE`), `ML4649_883-S42` (สำเร็จแบบ **pending**)

### B1 — โครง adapter แบบเลือกผู้ให้บริการได้
- `SUPPLIER_PROVIDER` = `generic` (ของเดิม, ค่าเริ่มต้น) | `lapakgaming`
- แยกไฟล์ `src/suppliers/generic.js` (ย้ายโค้ดเดิม ไม่เปลี่ยนพฤติกรรม) และ `src/suppliers/lapakgaming.js` · `src/adapters.js` เลือกตาม env
- interface เดียวกัน:
  ```
  createOrder(order, pkg) → { state: 'success'|'pending'|'failed', supplierRef, raw }
  checkOrder(order)       → { state: 'success'|'pending'|'failed'|'not_found', supplierRef, raw }
  getBalance()            → { amount, currency }
  listProducts(filter)    → [{ code, name, price, currency, groupProduct, countryCode, active }]
  ```
- env ใหม่ (เพิ่มใน `.env.example`, README, `docs/railway.env.example` — มีเทสเช็คอยู่แล้ว):
  ```
  SUPPLIER_PROVIDER=generic
  LAPAK_BASE_URL=https://dev.lapakgaming.com
  LAPAK_SECRET_KEY=
  LAPAK_COUNTRY_CODE=TH
  LAPAK_CALLBACK_TOKEN=          # สุ่มยาว ใช้ใน path callback (ดู B5)
  LAPAK_LOW_BALANCE_ALERT=500    # ยอดคงเหลือต่ำกว่านี้ (สกุลตาม getBalance) → แจ้งเตือนแอดมิน
  ```
- `config.autoFulfill` = จริงเมื่อ provider ตั้งค่าครบ (`lapakgaming`: base url + secret key)

### B2 — จับคู่แพ็กเกจกับสินค้า supplier
- แต่ละแพ็กเกจใช้ `sku` เดิมเก็บ **product code** ของ Lapakgaming (+ field ใหม่ไม่บังคับ `supplierGroup`, `supplierCountry` ถ้าเอกสารต้องใช้)
- หลังบ้าน: ปุ่ม **ดึงรายการสินค้าจาก supplier** (เรียก `listProducts` กรอง RoV / VALORANT + `country_code` TH) แสดงตาราง code · ชื่อ · ราคาทุน → เลือกจับคู่กับแพ็กเกจของเราได้ทีละแถว และอัปเดต `cost` ตามราคาจริง
- แสดงเตือนสีแดงในหลังบ้านถ้า **ราคาขาย ≤ ราคาทุน** หรือแพ็กเกจที่เปิดขายยังไม่มี code
- เจ้าของร้านต้องเห็นชัดว่า **VALORANT ไทยมีขายใน Lapakgaming หรือไม่** — ถ้าไม่มี ปิดแพ็กนั้นแล้วแจ้งในหลังบ้าน (แอดมินเติมเองได้ตามเดิม)

### B3 — สั่งเติม (แทน fulfillTopup แบบรอผลทันที)
ใน `src/jobs.js`:
1. `processing` → เรียก `createOrder` ส่ง: product code, ข้อมูลผู้เล่นตาม fields ของเกม (RoV: OpenID, VALORANT: Riot ID ตามรูปแบบที่ supplier ต้องการ — **อ่านจากเอกสาร**), เลขอ้างอิงของเรา = `order.id` (ถ้า API มีช่อง partner reference), `country_code`, ราคา (ถ้า API บังคับ), `override_callback_url` (B5)
2. ผลลัพธ์:
   - `success` → `completed` (บันทึก `supplierRef`)
   - `pending` → **ยังเป็น `processing`** บันทึก `supplierRef` แล้วตั้ง job ให้ `checkOrder` ซ้ำ (1 นาที → 2 → 5 → ทุก 10 นาที, สูงสุด 24 ชม.) — **ไม่นับเป็นความล้มเหลว**
   - `failed` ที่แน่ชัด (`PRODUCT_NOT_FOUND`, `PRODUCT_EMPTY`, `PROVIDER_*`, `USER_ID_*`, `NOT_ALLOWED`, `STOCK_NOT_FOUND`) → ไม่ retry → `refund_needed` + แจ้งแอดมินพร้อมเหตุผลภาษาไทย
   - `PRICE_NOT_MATCH` → ไม่ retry, `refund_needed` + แจ้งแอดมินให้ดึงราคาใหม่ (B2)
   - `INSUFFICIENT_BALANCE` → ไม่ retry อัตโนมัติ, ออเดอร์ค้าง `processing` + แจ้งแอดมิน "เติมเงิน deposit แล้วกดลองใหม่" (ไม่คืนเงินลูกค้าเอง)
   - เครือข่ายล่ม / timeout / `SYSTEM_ERROR` / `UNKNOWN_ERROR` → retry ตาม `FULFILL_ATTEMPTS` **แต่ต้องผ่าน B4 ก่อนทุกครั้ง**
3. แปลง error code ทุกตัวเป็นข้อความไทยที่แอดมินอ่านเข้าใจ (ตารางใน `src/suppliers/lapakgaming.js`)

### B4 — กันเติมซ้ำ (สำคัญที่สุด)
- ก่อน retry สร้างออเดอร์ใหม่ทุกครั้ง: ถ้ามี `supplierRef` หรือเคยส่ง request ไปแล้ว (แม้ timeout) → เรียก `checkOrder` ก่อน
  - `success`/`pending` → ห้ามสั่งใหม่ ไปทาง B3 ตามสถานะนั้น
  - `not_found` (`TID_NOT_FOUND`) → สั่งใหม่ได้
- บันทึกทุก request/response (ตัด secret ออก) ลง audit ของออเดอร์ เพื่อไล่ปัญหาย้อนหลัง
- ปุ่ม **ลองใหม่** ในหลังบ้านใช้กฎเดียวกัน

### B5 — callback จาก Lapakgaming
- route: `POST /api/webhooks/supplier/lapakgaming/:token` — token ต้องตรง `LAPAK_CALLBACK_TOKEN` (เทียบแบบ constant-time) ไม่ตรง → 404
- **ไม่เชื่อ body ของ callback** (เอกสารสาธารณะไม่บอกวิธียืนยันลายเซ็น): อ่านแค่ว่าเป็นออเดอร์ไหน แล้วเรียก `checkOrder` กับ API เพื่อยืนยันสถานะจริงก่อน transition ทุกครั้ง · ถ้าเอกสารจริงมีลายเซ็น ให้ตรวจลายเซ็นด้วย
- ตอบ 200 เสมอเมื่อ token ถูก (แม้ไม่รู้จักออเดอร์) เพื่อไม่ให้ supplier ยิงซ้ำไม่หยุด · ทำงานซ้ำได้โดยไม่เติมซ้ำ (idempotent)
- rate limit route นี้ และไม่ต้องผ่าน CSRF/sameOrigin (server-to-server)

### B6 — ยอด deposit และการแจ้งเตือน
- หลังบ้าน (หน้า stats): แสดงยอด deposit คงเหลือ (cache 60 วิ)
- job ทุก 15 นาที: ยอด < `LAPAK_LOW_BALANCE_ALERT` → `sendAlert` (ไม่เกินชั่วโมงละครั้ง)
- (ไม่บังคับ) ปิดรับออเดอร์อัตโนมัติชั่วคราวถ้ายอดไม่พอสำหรับแพ็กที่ถูกที่สุด → หน้าร้านขึ้น "ระบบเติมอัตโนมัติปิดชั่วคราว แอดมินจะเติมให้ภายใน …" แทนการรับเงินแล้วเติมไม่ได้

### B7 — IP ขาออก (ต้องตัดสินใจก่อนขึ้นจริง)
Lapakgaming ต้อง whitelist IP แต่ Railway ไม่รับประกัน IP ขาออกคงที่ในทุกแพ็กเกจ ให้ Claude Code:
1. เพิ่ม `GET /api/admin/outbound-ip` (แอดมินเท่านั้น) คืน IP ขาออกปัจจุบัน (เรียกบริการ echo IP) ไว้ให้เจ้าของร้านเอาไปกรอก whitelist
2. เขียนใน `docs/supplier-lapakgaming.md` ว่า IP เปลี่ยนได้เมื่อไร และทางเลือก: Railway static outbound IP (เช็คว่าแพ็กไหนมี) หรือ proxy ขาออกที่มี IP คงที่ (`LAPAK_PROXY_URL` ไม่บังคับ) — **ไม่ต้องสร้าง proxy เอง แค่รองรับ env**
3. เมื่อได้ 401 `UNAUTHORIZED` → แจ้งแอดมินว่า "key หรือ IP ไม่อยู่ใน whitelist" พร้อม IP ปัจจุบัน

### B8 — เทส
- `test/supplier-lapakgaming.test.js` ใช้ `fakeServer()` จำลอง API ตาม response `{code,data}`: success, pending→success (ผ่าน checkOrder), pending→failed, ทุก error code ใน B3, timeout แล้ว check พบว่าสำเร็จ (**ต้องไม่สั่งซ้ำ**), callback token ผิด/ถูก, callback ยิงซ้ำ, callback บอกสำเร็จแต่ checkOrder บอก pending (ต้องเชื่อ checkOrder), ยอดต่ำ → แจ้งเตือน, ไม่มี secret ใน log/audit
- `e2e/mock-supplier` เพิ่มโหมด `lapakgaming` (path/รูปแบบเดียวกับ fake) + เคส e2e: ซื้อ RoV → pending → callback → หน้าลูกค้าเปลี่ยนเป็นสำเร็จเอง
- สคริปต์ `npm run supplier:smoke` (รันมือ, **dev endpoint เท่านั้น** — ถ้า `LAPAK_BASE_URL` ไม่ใช่ dev ให้หยุด) ยิง product code ทดสอบทั้ง 5 ตัวด้านบน แล้วพิมพ์ผล ใช้ตรวจว่า adapter ตรงกับ API จริง
- `npm test` + `npm run test:pg` + `npm run e2e` ผ่านทั้งหมด

### B9 — เอกสาร
`docs/supplier-lapakgaming.md`: วิธีตั้งค่า (env, callback URL ที่ต้องไปกรอกในโปรไฟล์ reseller, whitelist IP), ตารางจับคู่แพ็กเกจ, ตาราง error code → ความหมาย → แอดมินต้องทำอะไร, ขั้นตอนสลับจาก dev → prod

---

## Part C — เจ้าของร้านทำ (Claude Code ไม่ต้องทำ)
1. รอบัญชี reseller อนุมัติ → ขอ **SECRET_KEY (dev + prod)** และลิงก์เอกสาร API เต็ม ส่งเอกสารให้ Claude Code
2. ตั้ง env ใน Railway เอง (key เป็นค่าลับ) · กรอก callback URL + IP ใน whitelist ที่หน้าโปรไฟล์ reseller
3. เติม deposit ก้อนแรก
4. ลองซื้อจริง RoV แพ็กถูกสุด 1 ครั้ง ก่อนเปิดรับลูกค้า

## ลำดับ
```
Part A (PR feature/launch-rov-valo)  ← ทำได้เลย ไม่ต้องรอ supplier
Part B (PR feature/supplier-lapakgaming) ← ทำโครง + เทสกับ fake ได้เลย, ต่อของจริงเมื่อได้ key
Part C เจ้าของร้าน
```
