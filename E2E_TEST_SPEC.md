# E2E_TEST_SPEC — ทดสอบจำลองการใช้งานจริง (Koinz)

> ผู้สั่ง: เจ้าของร้าน · ผู้เขียนสเปก: Claude (ดีไซน์/สเปก) · ผู้ลงมือ: **Claude Code**
> สถานะ main ตอนเขียน: `6b7fdce` (member auth + ปุ่มแชทลอย) · `npm test` 106/106 ผ่าน
> เป้าหมาย: ให้เบราว์เซอร์จริงกดเว็บแบบลูกค้า/แอดมินตั้งแต่ต้นจนจบ เจอบั๊กก่อนลูกค้าเจอ

---

## กฎเหล็ก (อ่านก่อนเริ่ม)

1. **ห้ามรันเทสอัตโนมัติกับ production** (`project-koinz-production.up.railway.app` หรือโดเมนจริงใด ๆ)
   - ใส่ตัวกันใน `playwright.config.js`: ถ้า `BASE_URL` ไม่ใช่ `localhost` / `127.0.0.1` / `*.localhost` → `throw` ทันที
   - ยกเว้นเดียว: `E2E_ALLOW_STAGING=1` + โฮสต์มีคำว่า `staging` (ยังไม่ต้องใช้ตอนนี้)
2. **ห้ามใส่รหัสผ่าน/คีย์จริงในโค้ด** — ทุกค่าในเทสสุ่มใหม่ทุกรัน (`crypto.randomBytes`) หรืออ่านจาก `e2e/.env.e2e` (อยู่ใน `.gitignore`) พร้อมไฟล์ตัวอย่าง `e2e/.env.e2e.example` ที่ใส่ค่าปลอม
3. **ห้ามแก้ `src/promptpay.js`** (เหมือนเดิม)
4. **ห้าม merge เข้า main เอง** — เปิด PR แล้วรอเจ้าของร้านอนุมัติ
5. เจอบั๊ก → **แก้ใน commit แยก** ชื่อ `fix(e2e): …` พร้อมเทสที่จับบั๊กนั้น ห้ามแก้เทสให้ผ่านโดยไม่แก้บั๊ก
6. ไม่เพิ่ม dependency ฝั่ง production — Playwright เป็น `devDependencies` เท่านั้น และ Docker image prod ต้องไม่มีมัน (`npm ci --omit=dev`)

---

## Part A — ระบบทดสอบ E2E

Branch: **`test/e2e`** (แตกจาก main ล่าสุด)

### Phase 0 — เตรียมสภาพแวดล้อม

| ไฟล์ | หน้าที่ |
|---|---|
| `compose.e2e.yaml` | app + db (Postgres 16) + `mock-supplier` แยกจาก dev/prod (project name `koinz-e2e`, volume ของตัวเอง, ลบทิ้งได้ทุกรัน) |
| `e2e/mock-supplier/server.js` | Express เล็ก ๆ จำลอง API supplier + ตรวจชื่อผู้เล่น ควบคุมพฤติกรรมผ่าน `POST /__mode` (`ok` / `fail` / `fail-twice-then-ok` / `slow`) และ `GET /__calls` ดูว่าโดนเรียกกี่ครั้งด้วย body อะไร |
| `e2e/playwright.config.js` | projects: `mobile` (390×844) และ `desktop` (1440×900), Chromium อย่างเดียวพอ, `retries: 0` บนเครื่อง / `1` บน CI, เก็บ trace + screenshot เมื่อ fail |
| `e2e/fixtures.js` | helper: `newMember()`, `adminLogin()`, `createOrder(game, pkg, uid)`, `signWebhook(body)`, `readMailLink(email)` |
| `package.json` | `"e2e": "docker compose -f compose.e2e.yaml up -d --build --wait && playwright test -c e2e; docker compose -f compose.e2e.yaml down -v"` และ `"e2e:ui"` สำหรับดูทีละเคส |

ตัวแปรของ app ใน `compose.e2e.yaml` (ค่าทดสอบทั้งหมด ไม่ใช่ของจริง):

```
NODE_ENV=production            # ให้เหมือนของจริง (CSP/HSTS/cookie secure ทำงาน)
TRUST_PROXY=0
SESSION_SECRET=<สุ่มตอน up>    # หรืออ่านจาก e2e/.env.e2e
ADMIN_PASSWORD=<สุ่มตอน up>
TERMS_VERSION=2026-11
PROMPTPAY_ID=0000000000        # เบอร์ปลอม ห้ามใช้เบอร์ร้าน
PROMPTPAY_NAME=KOINZ TEST
ORDER_TTL_MINUTES=0.05         # 3 วินาที ใช้เทส QR หมดอายุ (รองรับทศนิยมอยู่แล้ว)
PAYMENT_WEBHOOK_SECRET=<สุ่ม>
SUPPLIER_API_URL=http://mock-supplier:4000
SUPPLIER_API_KEY=test-key
FULFILL_ATTEMPTS=3
FULFILL_RETRY_BASE_SECONDS=1
LOOKUP_API_URL=http://mock-supplier:4000/lookup
MAIL_PROVIDER=log
MAIL_LOG_LINKS=1               # อนุญาตเฉพาะ e2e/staging เท่านั้น
SITE_BANNER=E2E
SHOP_LINE_URL=https://line.me/ti/p/~e2e-test
SHOP_HOURS=ทุกวัน 10:00–22:00
```

> `NODE_ENV=production` ทำให้ cookie เป็น `Secure` — ถ้าเบราว์เซอร์บน `http://localhost` ไม่ยอมเก็บ ให้ใส่ nginx TLS self-signed ใน compose (มีจาก DOCKER_SETUP Phase 3 แล้ว) แล้วรันที่ `https://koinz.localhost` + `ignoreHTTPSErrors: true` **ห้ามปิด Secure ในโค้ดเพื่อให้เทสผ่าน**

> ลิงก์รีเซ็ตรหัส: อ่านจาก log ของ container (`docker compose logs app`) ด้วย `readMailLink()` — **ห้ามเพิ่ม endpoint พิเศษสำหรับเทส**ลงในแอป

> ถ้าการตั้ง `ORDER_TTL_MINUTES=0.05` ทำให้เคสอื่นหมดอายุก่อนจ่าย → แยกเป็น service app ตัวที่สอง (`app-shortttl`) เฉพาะเคส 2.1 แทนการแก้โค้ด

**เสร็จ Phase 0 เมื่อ:** `npm run e2e` รัน smoke test 1 เคส (เปิดหน้าแรก เห็นกองเหรียญ + 6 เกม) ผ่านทั้ง mobile/desktop แล้วล้าง container หมด

---

### Phase 1 — เส้นทางหลัก (สำคัญที่สุด)

| # | เคส | ต้องเช็ค |
|---|---|---|
| 1.1 | ลูกค้าทั่วไป (ไม่ล็อกอิน) ซื้อ RoV | เลือกเกม → กรอก UID → ตรวจชื่อขึ้น (จาก mock) → เลือกแพ็ก → **ไปชำระเงิน** → หน้า order: QR ขึ้น, ยอดตรงแพ็ก, นับถอยหลัง, เลขออเดอร์ `KZ…` |
| 1.2 | QR ถูกต้อง | ถอด payload QR (ใช้ `jsqr` หรืออ่าน `data-payload`) → เป็น EMVCo, tag 29 = PromptPay ID ทดสอบ, tag 54 = ยอดแพ็ก, CRC ถูก |
| 1.3 | แจ้งโอน → แอดมินยืนยัน | ลูกค้ากด **แจ้งโอน** → สถานะ `paid_pending_review` · เปิดอีกแท็บเป็นแอดมิน → เห็นออเดอร์ → **ยืนยันยอด** → แท็บลูกค้า**เปลี่ยนเองโดยไม่ต้องรีเฟรช** (SSE) จนถึง `completed` |
| 1.4 | จ่ายผ่าน webhook | ยิง `POST /api/webhooks/payment` เซ็น HMAC ถูก → `paid` → mock supplier โดนเรียก 1 ครั้ง (sku/uid ถูก) → `completed` |
| 1.5 | ทุกเกมที่มีฟิลด์พิเศษ | Mobile Legends (uid + zone), Genshin (uid + server dropdown), VALORANT (Riot ID `name#tag`) — กรอกผิดรูปแบบต้องขึ้น error ใต้ช่อง, กรอกถูกสั่งได้ |
| 1.6 | สมาชิกซื้อ | สมัคร → ซื้อ → ออเดอร์ขึ้นใน **บัญชีของฉัน** + ผู้เล่นถูกบันทึก → สั่งครั้งถัดไป UID เติมให้อัตโนมัติ |
| 1.7 | ปุ่มแชทลอย | หน้าแรกและหน้า order มีปุ่ม → เปิดแผง → ลิงก์ชี้ `SHOP_LINE_URL` → หน้า order แสดงเลขออเดอร์ในแผง → `Esc` ปิดได้และโฟกัสกลับปุ่ม |

---

### Phase 2 — เคสผิดปกติ

| # | เคส | ผลที่ต้องได้ |
|---|---|---|
| 2.1 | QR หมดอายุ | รอ > TTL → หน้า order ขึ้นหน้าหมดอายุ (ตามบอร์ด Expired ใน canvas) · ยังกดแจ้งโอนได้ → ไป `paid_pending_review` |
| 2.2 | กดสั่งซ้ำรัว ๆ | ดับเบิลคลิก / ส่ง request ซ้ำด้วย idempotency key เดียวกัน → ได้ออเดอร์เดียว |
| 2.3 | supplier ล่ม | mock `fail` → retry ครบ `FULFILL_ATTEMPTS` → สถานะไม่หาย, แอดมินเห็นปุ่ม **ลองใหม่**, กดแล้ว (mock `ok`) → `completed` |
| 2.4 | supplier ล่ม 2 ครั้งแล้วติด | mock `fail-twice-then-ok` → `completed` เอง เรียก mock 3 ครั้งพอดี ไม่เติมซ้ำ |
| 2.5 | webhook ปลอม | ลายเซ็นผิด / body ถูกแก้ / ยิงซ้ำ → ปฏิเสธ หรือไม่เปลี่ยนสถานะซ้ำ, supplier ไม่โดนเรียกเพิ่ม |
| 2.6 | คืนเงิน | แอดมินเปลี่ยนเป็น `refund_needed` → `refunded` → หน้าลูกค้าแสดงตามบอร์ด Refund · ใน audit log มีครบทุกขั้น |
| 2.7 | ยกเลิก | แอดมินยกเลิกออเดอร์ `pending_payment` → ลูกค้าเห็นสถานะยกเลิก, แจ้งโอนไม่ได้แล้ว |
| 2.8 | ทางผิดของสถานะ | พยายามเปลี่ยน `completed` → `pending_payment` ผ่าน API แอดมิน → ถูกปฏิเสธ |
| 2.9 | เน็ตหลุดระหว่างดูออเดอร์ | ตัด SSE (`page.route` abort) แล้วต่อใหม่ → หน้ายังอัปเดตถูก |

---

### Phase 3 — สมาชิก

| # | เคส | ผลที่ต้องได้ |
|---|---|---|
| 3.1 | สมัคร → ออก → เข้า | ผ่าน, cookie `koinz_sid` เป็น HttpOnly + Secure + SameSite, `document.cookie` มองไม่เห็น |
| 3.2 | รหัสอ่อน | สั้นกว่า 10 / อยู่ในลิสต์รหัสยอดฮิต / มีชื่ออีเมลในรหัส → ปฏิเสธพร้อมข้อความชัด |
| 3.3 | อีเมลซ้ำ | สมัครอีเมลที่มีแล้ว → ข้อความ**ไม่บอก**ว่าอีเมลนี้มีบัญชี (กันเดาอีเมล) |
| 3.4 | ล็อกบัญชี | รหัสผิด 5 ครั้ง → ครั้งที่ 6 ถูกล็อก 15 นาทีแม้ใส่รหัสถูก · ข้อความเหมือนกับกรณีอีเมลไม่มีอยู่ |
| 3.5 | ลืมรหัส | ขอลิงก์ → อ่านจาก log → ตั้งรหัสใหม่ได้ → ใช้ลิงก์เดิมซ้ำไม่ได้ → session เก่าทุกเครื่องหลุด |
| 3.6 | `?next=` | `login.html?next=/account.html` → ไปถูก · `?next=https://evil.example` และ `//evil.example` → ไปหน้า account แทน |
| 3.7 | ล็อกอินอยู่แล้วเปิด login/signup | เด้งไป account |
| 3.8 | ออกจากทุกเครื่อง | 2 context ล็อกอินพร้อมกัน → กด logout-all ใน context 1 → context 2 หลุด |
| 3.9 | ลบบัญชี (PDPA) | ยืนยันด้วยรหัส → ล็อกอินอีเมลนั้นไม่ได้ · ข้อมูลส่วนตัว/ผู้เล่นที่บันทึกหาย · ออเดอร์ยังอยู่ในหน้าแอดมิน (ไม่มีอีเมลติด) |
| 3.10 | claim ออเดอร์ | สั่งตอนไม่ล็อกอิน → สมัคร → ผูกออเดอร์เข้าบัญชีได้เฉพาะของตัวเอง |
| 3.11 | ยอมรับ terms | สมัครโดยไม่ติ๊ก → ไม่ผ่าน · บัญชีเก็บ `TERMS_VERSION=2026-11` |

---

### Phase 4 — ความปลอดภัย

| # | เคส | ผลที่ต้องได้ |
|---|---|---|
| 4.1 | ดูออเดอร์คนอื่น | สมาชิก A เปิด `/api/orders/<ของ B>` / `/api/me/orders` → ไม่เห็นของ B |
| 4.2 | แอดมินไม่ล็อกอิน | ทุก `/api/admin/*` → 401 · หน้า admin.html ไม่โชว์ข้อมูล |
| 4.3 | session ลูกค้าเข้าแอดมินไม่ได้ | cookie สมาชิก → `/api/admin/*` → 401 |
| 4.4 | XSS | ใส่ `<img src=x onerror=alert(1)>` ใน UID / หมายเหตุแจ้งโอน / ชื่อ → แสดงเป็นตัวอักษรทั้งหน้าลูกค้าและหน้าแอดมิน, ไม่มี dialog เด้ง |
| 4.5 | CSRF | ยิง POST ที่เปลี่ยนข้อมูลจาก `Origin: https://evil.example` → 403 |
| 4.6 | Header | ทุกหน้ามี CSP (ไม่มี `unsafe-inline` ใน script-src), HSTS, `X-Frame-Options: DENY`, `Referrer-Policy` |
| 4.7 | rate limit | ยิง login/signup/lookup/createOrder เกินเกณฑ์ → 429 พร้อมข้อความภาษาไทย |
| 4.8 | ไฟล์ที่ไม่ควรเปิดได้ | `/.env`, `/data/…`, `/src/…`, `/docs/railway.env.example`, `/wireframe.html` → 404 |

---

### Phase 5 — หน้าจอและคุณภาพ

- ทุกหน้า (index, game, order, login, signup, forgot, reset, account, about, refund, terms, privacy, admin) × mobile/desktop:
  - **ไม่มี error ใน console** และไม่มี CSP violation (`page.on('console')` + `securitypolicyviolation`)
  - ไม่มี scroll แนวนอนที่ 390px
  - screenshot เก็บใน `e2e/__screenshots__/` ใช้ `toHaveScreenshot()` เทียบรอบถัดไป (threshold เล็ก ๆ) — รอบแรกให้แนบรูปใน PR ให้เจ้าของร้านดูว่าตรงกับ canvas
- ใช้คีย์บอร์ดอย่างเดียวสั่งซื้อจนถึงหน้า QR ได้ (Tab/Enter) และเห็น focus ring
- `@axe-core/playwright` ไม่มี violation ระดับ `serious`/`critical`
- หน้า about แสดง LINE / Facebook / เวลาทำการจาก env ถูกต้อง และซ่อนแถวที่ไม่ได้ตั้ง

---

### Phase 6 — รายงาน + CI

1. `docs/e2e-report.md`: ตารางทุกเคส (ผ่าน/ไม่ผ่าน), บั๊กที่เจอ + commit ที่แก้, สิ่งที่ยังทดสอบไม่ได้ (เช่น แอปธนาคารสแกน QR จริง)
2. `.github/workflows/e2e.yml`: รันบน PR เข้า main (ubuntu, `docker compose` + Playwright) แนบ trace เมื่อ fail — **ไม่ต้องมี secret จริง** ใช้ค่าสุ่มทั้งหมด
3. เปิด PR `test/e2e` → main พร้อมสรุป อย่า merge เอง

---

## Part B — งานที่ค้าง (ทำหลัง Part A ผ่าน, branch `feature/shop-info-3`)

| # | งาน | รายละเอียด |
|---|---|---|
| B1 | SHOP_INFO_SPEC **Phase 3** | layout หน้าเอกสาร (about/refund/terms/privacy) แบบมีสารบัญตามบอร์ด DocDesktop + footer ทุกหน้า (ลิงก์เกี่ยวกับร้าน, คืนเงิน, terms, privacy, LINE, Facebook, เวลาทำการ) ตาม SHOP_INFO_SPEC.md |
| B2 | `SHOP_PHONE` (ไม่บังคับ) | ตัวแปรใหม่ แสดงในหน้า about เป็น `tel:` ลิงก์ ว่าง = ซ่อน · ตรวจรูปแบบเบอร์ไทย 9–10 หลัก · เพิ่มใน `.env.example`, README, `/api/config` |
| B3 | แก้ `docs/staging.md` | ชื่อ service ฐานข้อมูล staging ต้องเป็น `PostgresStaging` และ `DATABASE_URL=${{PostgresStaging.DATABASE_URL}}` (ชื่อ `Postgres` ซ้ำกับ production ในโปรเจกต์เดียวกันไม่ได้) |
| B4 | เทสของ B1–B2 | เพิ่มเข้า Phase 5 ของ e2e (footer ครบทุกหน้า, phone ซ่อน/แสดงถูก) |

PR แยกจาก Part A ห้าม merge เอง

---

## Part C — เจ้าของร้านทำเอง (Claude Code ไม่ต้องทำ)

หลัง Part A/B merge และ deploy แล้ว ลองบนเว็บจริง **1 ครั้ง**:

1. สั่ง RoV แพ็กถูกสุด (฿35) ด้วย UID ของตัวเอง
2. สแกน QR ด้วยแอปธนาคารจริง → ชื่อผู้รับต้องขึ้นตรงกับบัญชี PromptPay ของร้าน และยอดตรง
3. โอนจริง → กดแจ้งโอน → เข้า admin ยืนยัน → เติมเอง → ดูหน้าออเดอร์เปลี่ยนเป็นสำเร็จ
4. เช็คบนมือถือจริง 1 เครื่อง (iPhone หรือ Android) ทั้งหน้าซื้อและหน้าบัญชี
5. ถ้าไม่ใช้ staging แล้ว: ลบ environment `staging` ใน Railway

---

## ลำดับงาน

```
Part A: Phase 0 → 1 → 2 → 3 → 4 → 5 → 6 (PR test/e2e)
Part B: B3 → B1 → B2 → B4             (PR feature/shop-info-3)
Part C: เจ้าของร้าน
```

ทุก Phase จบ: `npm test` ยังผ่านครบ + `npm run e2e` ผ่าน แล้วค่อย commit
