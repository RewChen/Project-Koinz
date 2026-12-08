# ต่อ API Lapakgaming (Joytify)

สเปก: `LAUNCH_SUPPLIER_SPEC.md` Part B · โค้ด: `src/suppliers/lapakgaming.js` (คุยกับ API), `src/jobs.js` (คิวเติม + กันเติมซ้ำ), `src/app.js` (callback + หลังบ้าน)

> ⚠ **ยังไม่ได้ตรวจกับเอกสาร API ฉบับเต็ม** ตอนเขียนโค้ด หน้าเอกสาร Postman สาธารณะ (collection `2s9XxvTujb`) โหลดไม่ได้ (404/timeout)
> path และชื่อ field จึงมาจากสเปก + ตัวห่อ API ของชุมชน ([packagist `aungmyokyaw/lapakgaming`](https://packagist.org/packages/aungmyokyaw/lapakgaming))
> ได้เอกสารเต็มแล้ว: รัน `npm run supplier:smoke` กับ dev → ถ้าไม่ตรง แก้ที่ `PATHS` / `buildOrderBody()` / ส่วนอ่านคำตอบใน `src/suppliers/lapakgaming.js` แล้วจดลงตาราง "สิ่งที่ต่างจากเอกสาร" ด้านล่าง

## ภาพรวมการทำงาน

1. ออเดอร์เป็น `paid` → เข้าคิวเติม
2. แพ็กที่ **ยังไม่จับคู่สินค้า** → ไม่ส่งไป supplier, ออเดอร์อยู่ "ยืนยันยอดแล้ว" ให้แอดมินเติมเอง + แจ้งเตือน
3. `processing` → **เช็คสถานะกับ supplier ก่อนเสมอ** (ด้วยเลขอ้างอิง `partner_reference_id` = เลขออเดอร์) → ไม่พบ → ค่อยสั่ง
4. ผลการสั่ง
   - สำเร็จ → `completed` (เก็บ tid ใน `supplierRef`)
   - supplier ยังรอ (pending) → อยู่ `processing` แล้วเช็คซ้ำ 1 → 2 → 5 → ทุก 10 นาที (`LAPAK_CHECK_SCHEDULE`) สูงสุด 24 ชม. + รับ callback
   - ล้มเหลวแน่ชัด → `refund_needed` + แจ้งแอดมินเป็นภาษาไทย (ไม่ลองใหม่)
   - deposit ไม่พอ / key-IP ไม่ผ่าน → ค้าง `processing` + แจ้งแอดมิน (ไม่คืนเงินเอง)
   - เครือข่ายล่ม / `SYSTEM_ERROR` / `UNKNOWN_ERROR` → ลองใหม่ตาม `FULFILL_ATTEMPTS` (เช็คสถานะก่อนทุกครั้ง) ครบแล้วค้างให้แอดมินดู
5. ทุก request/response ลง audit ของออเดอร์ (หลังบ้าน → ออเดอร์ → ประวัติ) โดยตัด secret key และ token ของ callback ออก

### กันเติมซ้ำ
- ก่อนสั่งทุกครั้ง (ครั้งแรก, retry, หลังเซิร์ฟเวอร์ดับ, ปุ่ม "เติมใหม่") เช็ค `partner_reference_id` ก่อน: สำเร็จ/รอ → ไม่สั่ง · ไม่พบ (`TID_NOT_FOUND`) → สั่งได้
- บันทึกว่า "กำลังจะส่ง" ลงคิวก่อนยิง API — ดับกลางทางก็ยังเช็คก่อนในรอบถัดไป
- เช็คสถานะไม่ได้ (เครือข่าย/ระบบ supplier) → **ไม่สั่ง** รอเช็คใหม่ + แจ้งแอดมินครั้งแรก
- callback ไม่สั่งเติมเด็ดขาด (แค่เช็คสถานะแล้วจบออเดอร์)
- แอดมินกด "เติมใหม่" หลัง supplier ปฏิเสธเลขเดิมไปแล้ว → ใช้เลขใหม่ `<เลขออเดอร์>-2`, `-3` … (สูงสุด 5) — เลขที่สำเร็จ/รออยู่ไม่ถูกข้าม

## ตั้งค่า

| ตัวแปร | ค่า |
|---|---|
| `SUPPLIER_PROVIDER` | `lapakgaming` |
| `LAPAK_BASE_URL` | dev: `https://dev.lapakgaming.com` · จริง: `https://www.lapakgaming.com` |
| `LAPAK_SECRET_KEY` | ค่าลับจากโปรไฟล์ reseller — ตั้งใน Railway เอง ห้าม commit/แปะในแชท |
| `LAPAK_COUNTRY_CODE` | `TH` (ตัวห่อ API ของชุมชนใช้ตัวเล็ก `th` — ถ้า API ตอบว่าไม่พบสินค้า ลองเปลี่ยน) |
| `LAPAK_CALLBACK_TOKEN` | สุ่มยาว ≥ 24 ตัว: `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"` |
| `LAPAK_LOW_BALANCE_ALERT` | ยอด deposit ต่ำกว่านี้ → แจ้งเตือน (สกุลเดียวกับที่ Lapakgaming ตอบ) |
| `LAPAK_PROXY_URL` | (ไม่บังคับ) proxy ขาออกที่มี IP คงที่ ดูหัวข้อ IP |
| `LAPAK_CHECK_SCHEDULE` | ปกติไม่ต้องแก้ (`60,120,300,600` วินาที) |
| `OUTBOUND_IP_URL` | ปกติไม่ต้องแก้ (บริการบอก IP ขาออก) |
| `PUBLIC_URL` | ต้องตั้ง (ใช้สร้าง callback URL) |

### Callback URL (กรอกในโปรไฟล์ reseller)
```
<PUBLIC_URL>/api/webhooks/supplier/lapakgaming/<LAPAK_CALLBACK_TOKEN>
```
หลังบ้าน → แท็บ "เกมและราคา" แสดง URL เต็มให้คัดลอก · ระบบส่ง URL นี้ใน `override_callback_url` ทุกออเดอร์ด้วย
- token ผิด → 404 · token ถูก → 200 เสมอ (แม้ไม่รู้จักออเดอร์) เพื่อไม่ให้ supplier ยิงซ้ำไม่หยุด
- **ไม่เชื่อ body**: อ่านแค่ `partner_reference_id` / `tid` แล้วเช็คสถานะจริงกับ API ก่อนเปลี่ยนสถานะ (เอกสารสาธารณะไม่บอกวิธีตรวจลายเซ็น — ถ้าเอกสารเต็มมี ให้เพิ่มการตรวจลายเซ็น)
- ไม่ต้องผ่าน CSRF (server-to-server) มี rate limit 120 ครั้ง/นาที/IP · รับทั้ง JSON และ form

### IP ขาออก (whitelist) — ต้องตัดสินใจก่อนขึ้นจริง
Lapakgaming ตอบ 401 `UNAUTHORIZED` ถ้า IP ของเซิร์ฟเวอร์ไม่อยู่ใน whitelist
- ดู IP ปัจจุบัน: หลังบ้าน → "เกมและราคา" → ปุ่ม **ดู IP ขาออก** (หรือ `GET /api/admin/outbound-ip`)
- **Railway ไม่รับประกัน IP ขาออกคงที่**: IP เปลี่ยนได้เมื่อ redeploy, ย้าย region, Railway ย้ายเครื่อง หรือเปลี่ยนแพ็กเกจ → วันหนึ่งจะได้ 401 ทุกออเดอร์
- ทางเลือก
  1. **Railway Static Outbound IPs** — เปิดใน Settings ของ service (ตอนเขียนเอกสารนี้มีเฉพาะแพ็กเกจเสียเงิน Pro ขึ้นไป — เช็คหน้า pricing ของ Railway อีกครั้ง) ได้ IP คงที่ เอาไปกรอก whitelist ครั้งเดียว
  2. **proxy ขาออกที่มี IP คงที่** (เช่น VPS เล็ก ๆ ที่รัน Squid/tinyproxy หรือบริการ static IP proxy) แล้วตั้ง `LAPAK_PROXY_URL=http://user:pass@host:port` — ระบบส่งเฉพาะคำขอไป Lapakgaming (และการดู IP) ผ่าน proxy แบบ HTTP CONNECT
- ได้ 401 → ออเดอร์ค้าง `processing` + แจ้งเตือน "key หรือ IP ไม่อยู่ใน whitelist (IP ขาออกตอนนี้: …)" → แก้ whitelist แล้วกด "เติมใหม่"

## จับคู่แพ็กเกจกับสินค้า

หลังบ้าน → "เกมและราคา" → **สินค้าจาก supplier** → เลือกเกม → **ดึงรายการสินค้าจาก supplier** (กรองตามชื่อเกม + `LAPAK_COUNTRY_CODE`) → เลือกแพ็กของเราแล้วกด **จับคู่** ทีละแถว

แพ็กที่จับคู่แล้วจะเก็บ (ลูกค้าไม่เห็น):

| field | ความหมาย |
|---|---|
| `sku` | product code ของ Lapakgaming |
| `supplier` | `lapakgaming` (ใช้ตัดสินว่าแพ็กนี้เติมอัตโนมัติได้) |
| `supplierPrice`, `supplierCurrency` | ราคาทุนจริง — ส่งเป็น `price` ตอนสั่ง (ราคาเปลี่ยน → `PRICE_NOT_MATCH` ไม่จ่ายแพงขึ้นโดยไม่รู้ตัว) · สกุล THB → อัปเดต `cost` ให้ด้วย |
| `supplierGroup`, `supplierCountry` | `group_product`, `country_code` (ถ้าสินค้ามี) |

- คำค้นสินค้า: RoV = `rov`/`aov`/`arena of valor` · VALORANT = `valorant` · เกมอื่นใช้ชื่อเกม · ตั้งเองได้ด้วย `"supplierMatch": "<regex>"` ในเกม
- ข้อมูลผู้เล่น: ช่องแรก → `user_id`, ช่องที่สอง → `additional_id` · กำหนดเองได้ด้วย `"supplierParam"` ในแต่ละ field (`user_id` / `additional_id` / `additional_information`)
  - RoV: OpenID → `user_id`
  - VALORANT: Riot ID `ชื่อ#แท็ก` → `user_id` ทั้งก้อน — **ต้องยืนยันรูปแบบกับเอกสาร** (ชื่อ Riot มีช่องว่างได้ แต่ API ปฏิเสธ `USER_ID_CONTAIN_SPACE`)
- คำเตือนสีแดงบนหน้า: แพ็กที่เปิดขายแต่ **ราคาขาย ≤ ราคาทุน** หรือ **ยังไม่ได้จับคู่**
- **VALORANT ไทย**: ถ้าดึงรายการแล้วไม่มีสินค้า หน้าจอจะขึ้นสีแดงว่าไม่มีขาย → แพ็ก VALORANT ไม่ถูกส่งไป supplier (รอแอดมินเติมเองตามเดิม) · ไม่อยากขายเลยให้ใส่ `"active": false` ที่แพ็ก หรือปิดเกม

| แพ็กของเรา | product code | ราคาทุน | หมายเหตุ |
|---|---|---|---|
| (กรอกหลังดึงรายการจาก dev/prod จริง) | | | |

## Error code

| code | ความหมาย | ระบบทำ | แอดมินต้องทำ |
|---|---|---|---|
| `SUCCESS` | สำเร็จ (ดู `data.status`: success / pending / failed) | ตามสถานะ | – |
| `UNAUTHORIZED` | key ผิด หรือ IP ไม่อยู่ใน whitelist | ค้าง processing + แจ้ง (พร้อม IP) | แก้ key/whitelist → กด "เติมใหม่" |
| `PRODUCT_NOT_FOUND` | product code ผิด/ถูกถอด | refund_needed | จับคู่แพ็กใหม่ → "เติมใหม่" หรือคืนเงิน |
| `PRODUCT_EMPTY` | สินค้าหมด | refund_needed | รอของ/คืนเงิน · พิจารณาปิดแพ็ก |
| `PROVIDER_NOT_FOUND` | ไม่พบผู้ให้บริการ | refund_needed | ตรวจการจับคู่ / ติดต่อ Lapakgaming |
| `PROVIDER_INACTIVE` | ผู้ให้บริการปิดชั่วคราว | refund_needed | เติมเอง หรือคืนเงิน |
| `PRICE_NOT_MATCH` | ราคาที่ส่งไม่ตรงราคาปัจจุบัน | refund_needed | ดึงรายการสินค้า → จับคู่ใหม่ (ได้ราคาใหม่) → ตรวจราคาขาย → "เติมใหม่" |
| `TID_NOT_FOUND` | ไม่พบรายการ (ตอนเช็ค) | สั่งได้ (ยังไม่เคยสั่ง) | – |
| `USER_ID_CONTAIN_SPACE` | UID มีช่องว่าง | refund_needed | ให้ลูกค้าตรวจ UID แล้วสั่งใหม่ |
| `USER_ID_EMPTY` | ไม่มี UID | refund_needed | ตรวจ fields ของเกม |
| `STOCK_NOT_FOUND` | ไม่มีสต็อก | refund_needed | เติมเอง หรือคืนเงิน |
| `INSUFFICIENT_BALANCE` | deposit ไม่พอ | ค้าง processing + แจ้ง | เติม deposit → "เติมใหม่" (ไม่ต้องคืนเงินลูกค้า) |
| `NOT_ALLOWED` | บัญชีไม่มีสิทธิ์สินค้านี้ | refund_needed | ติดต่อ Lapakgaming |
| `SYSTEM_ERROR` | ระบบ supplier ขัดข้อง | ลองใหม่ (เช็คก่อน) | ครบจำนวนครั้ง → ตรวจแล้ว "เติมใหม่" |
| `UNKNOWN_ERROR` / code อื่น | ไม่ทราบสาเหตุ | ลองใหม่ (เช็คก่อน) | เหมือนข้างบน |
| (เครือข่าย/หมดเวลา 20 วิ) | ไม่แน่ใจว่าถึง | ลองใหม่ (เช็คก่อน) | เหมือนข้างบน |
| (pending เกิน 24 ชม.) | supplier ไม่จบ | ค้าง processing + แจ้ง | ตรวจกับ Lapakgaming → "เติมสำเร็จ" หรือ "ต้องคืนเงิน" |

## ยอด deposit
- หลังบ้านแสดงยอดคงเหลือที่แถบบน (cache 60 วินาที)
- เช็คทุก 15 นาที: ต่ำกว่า `LAPAK_LOW_BALANCE_ALERT` → แจ้งเตือน (ไม่เกินชั่วโมงละครั้ง)
- ยังไม่ทำ: ปิดรับออเดอร์อัตโนมัติเมื่อยอดไม่พอ (สเปกบอกว่าไม่บังคับ)

## ทดสอบ
- `npm test` → `test/supplier-lapakgaming.test.js` ใช้ API ปลอมรูปแบบ `{code, data}` (ไม่ยิงของจริง)
- `npm run e2e` → แอป `app-lapak` + `e2e/mock-supplier` (`/lapak/...`): ซื้อ RoV → pending → callback → หน้าลูกค้าเปลี่ยนเป็นสำเร็จเอง
- `npm run supplier:smoke` (รันมือ, **dev เท่านั้น** — `LAPAK_BASE_URL` ไม่ใช่ dev = หยุด) ยิง product code ทดสอบ:

| code | คาดว่า |
|---|---|
| `ML78_8-S2` | สำเร็จ · ส่ง price `999999` → `PRICE_NOT_MATCH` |
| `ASD` | `PRODUCT_NOT_FOUND` |
| `ML156_16-S42` | `PRODUCT_EMPTY` |
| `ML7740_1548-S42` | `INSUFFICIENT_BALANCE` |
| `ML4649_883-S42` | สำเร็จแบบ pending |

## สลับ dev → prod
1. smoke บน dev ผ่านครบทุกข้อ และตารางจับคู่แพ็กกรอกแล้ว
2. ขอ SECRET_KEY ของ prod · whitelist IP ขาออกของเซิร์ฟเวอร์จริง (ดูหัวข้อ IP) · กรอก callback URL ในโปรไฟล์ reseller ของ prod
3. ใน Railway: `LAPAK_BASE_URL=https://www.lapakgaming.com`, `LAPAK_SECRET_KEY=<prod>`, `SUPPLIER_PROVIDER=lapakgaming`, `LAPAK_CALLBACK_TOKEN`, `PUBLIC_URL`
4. เติม deposit ก้อนแรก → หลังบ้านเห็นยอด
5. ดึงรายการสินค้าจาก prod แล้ว **จับคู่ใหม่ทุกแพ็ก** (code/ราคาของ prod อาจไม่เหมือน dev) → ไม่มีคำเตือนสีแดง
6. ซื้อจริง RoV แพ็กถูกสุด 1 ครั้ง ก่อนเปิดรับลูกค้า

## สิ่งที่ต่างจากเอกสาร
| เรื่อง | ในโค้ด | ในเอกสารจริง |
|---|---|---|
| (ยังไม่ได้เทียบ — รอเอกสารเต็ม) | | |
