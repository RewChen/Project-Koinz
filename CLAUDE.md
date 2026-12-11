# Koinz — บริบทสำหรับ Claude Code

เว็บเติมเกม (Game Top-up) ภาษาไทย: เลือกเกม → กรอก UID → เลือกแพ็กเกจ → จ่าย QR PromptPay → แอดมินตรวจและเติม

## Stack
- Backend: Node.js 22 + Express 4 — ไม่ติดตั้งแพ็กเกจเพิ่มนอกจาก `express`, `qrcode` (ใช้ `fetch`, `crypto`, `events`, `node:test` ในตัว)
- Frontend: HTML/CSS/JS ล้วน (`public/`) ไม่มี build step, ทุก path เป็นแบบ relative (ขึ้น GitHub Pages ได้)
- Data: ตั้ง `DATABASE_URL` → PostgreSQL (`pg`, ไม่มี ORM) / ไม่ตั้ง → ไฟล์ JSON ใน `data/` หรือ `KOINZ_DATA_DIR` — ทั้งสองแบบใช้ interface เดียวกันใน `src/repo/`
- Docker: `docker compose up --build` (dev: app + PostgreSQL + Adminer) / `-f compose.yaml -f compose.prod.yaml` (prod: + nginx)

## โครงสร้าง
```
server.js            เช็คค่าตั้งค่า → listen → jobs.start()
src/config.js        อ่าน env ทั้งหมดที่เดียว (ตัวแปรใหม่ต้องเพิ่มใน .env.example + README ด้วย — มีเทสเช็ค)
src/repo/            ชั้นข้อมูล async: index.js เลือก pg.js หรือ json.js (ฟังก์ชันชุดเดียวกัน — แก้ที่หนึ่งต้องแก้อีกที่ด้วย)
src/store.js         read/write/update ไฟล์ JSON (cache + mtime, atomic write) ใช้โดย repo/json.js
db/                  migrations/*.sql (เพิ่มไฟล์ใหม่ อย่าแก้ไฟล์เก่า), migrate.js, import-json.js
docker/              entrypoint.sh, dev-watch.js, nginx.conf, backup.sh, restore.sh
src/catalog.js       เกม/แพ็กเกจ, publicGame() ตัด sku/cost, validateInputs(), validateGames()
src/covers.js        รูปเกมที่แอดมินอัปโหลด (เก็บใน DB: game_covers / ไฟล์ใน <dataDir>/covers/) ตรวจ magic bytes PNG/JPEG/WebP ≤ 300 KB · เสิร์ฟ /img/games/<slug>?v=<sha8>
src/chat.js          แชทในออเดอร์ (ลูกค้า ↔ แอดมิน): เปิดเมื่อแจ้งโอน/จ่ายแล้ว ปิดหลังสถานะสุดท้าย 7 วัน · ข้อความระบบจาก orders.bus 'status' (kind ไม่ซ้ำต่อออเดอร์) · ส่งสดผ่าน SSE event message บน /api/orders/:id/events · เก็บ 180 วัน (jobs cleanup) · ลบบัญชี = แทนข้อความของลูกค้าด้วย "[ข้อความถูกลบ…]" · หน้าเว็บ public/js/order-chat.js (textContent เท่านั้น) + แท็บแชทใน admin.js (poll 10 วิ)
src/orders.js        สถานะ + ALLOWED, transition() = จุดเดียวที่เปลี่ยนสถานะ (history + audit + bus.emit)
src/coupons.js       คูปองเติมเงิน (ร้านสร้างในหลังบ้าน) · src/topups.js = ซองอั่งเปา + พร้อมเพย์ (QR ยอดรวมสตางค์ + webhook bank-transfer)
src/wallet.js        กระเป๋าเงินสมาชิก (สตางค์): credit/debit/adjust + payOrder/refundOrder (ผ่าน transition ตัด/คืนยอดใน tx เดียว) — ห้ามแก้ยอดตรง ๆ
src/jobs.js          คิวเติมเกม data/jobs.json + retry, กวาดออเดอร์หมดอายุทุก 2 วิ
src/adapters.js      lookupNickname, fulfillTopup, sendAlert
src/suppliers/       ผู้ให้บริการเติมเกมตาม SUPPLIER_PROVIDER: generic.js (เดิม) · lapakgaming.js (createOrder/checkOrder/getBalance/listProducts, ตาราง error ไทย) · http.js (proxy ขาออก) — กันเติมซ้ำอยู่ใน jobs.js (เช็คสถานะก่อนสั่งทุกครั้ง) · ดู docs/supplier-lapakgaming.md
src/security.js      rate limit (hit() ต่อ key), security headers + CSP/HSTS, CORS, sameOriginOnly (กัน CSRF), noStore
src/auth/            สมาชิก: oauth.js (เข้าสู่ระบบด้วย Google/Facebook: state+PKCE ใน cookie koinz_oauth, ผูกบัญชีใน user_identities), password.js (scrypt + นโยบาย + data/common-passwords.txt), session.js (cookie koinz_sid, เก็บ sha256), members.js (สมัคร/ล็อกอิน/ล็อกบัญชี), routes.js (/api/auth/*, /api/me/*)
src/app.js           createApp(): ทุก route
public/js/config.js  window.KOINZ_API (ค่าว่าง = โดเมนเดียวกัน) · common.js มี api(), apiUrl(), esc(), STATUS, ICON, remember, playerText(), fillShopInfo(), siteHeader (วาด <header class="site-top"> ของ index/wallet/account/about: คอม = ลิงก์ + ธีม + แชท + เมนูบัญชี · มือถือ = ยอดเงิน + ☰)
public/js/theme.js   ธีมสว่าง/มืด โหลดใน <head> ทุกหน้า (data-theme บน <html>, ค่าเริ่มต้นสว่างเสมอ ลูกค้ากดเปลี่ยนเอง จำใน localStorage) · koinzTheme.get/set/toggle
public/img/games/    รูปปกเกมแบบไฟล์ (games.json → cover) — รูปที่อัปโหลดจากหลังบ้านมาก่อน · ไม่มีรูป = ตัวอักษรบนสีของเกม · แสดงด้วย gameIcon(game, size) ใน common.js ทุกหน้า · ห้ามโหลดรูปเกมจากเน็ตใส่ repo
public/js/pile.js    renderPile(svg, level, label) + pileLevel(packages, id) — กองเหรียญ voxel
public/index.html    หน้าแรก + เติมเกม (?game=<slug>) · game.html เป็นแค่ redirect · order.html มี 4 มุมมองตามสถานะ
public/wallet.html   ยอดเงิน + ประวัติ (js/wallet.js) · ดีไซน์: https://claude.ai/artifact/BFaw9f73j9PvyqciestiBh
public/login|signup|forgot|reset|account.html  หน้าสมาชิก (โครงเปล่า วาดด้วย js/auth.js และ js/account.js) · บน GitHub Pages ส่งไปเว็บหลัก
public/terms.html, privacy.html, refund.html, about.html  เงื่อนไข / ความเป็นส่วนตัว / คืนเงิน (ร่าง) / เกี่ยวกับร้าน — ข้อมูลร้านใส่ผ่าน data-shop-field ห้าม hardcode · สคริปต์ทุกหน้าอยู่ใน public/js/*.js (index → shop.js, order → order.js, admin → admin.js)
test/helpers.js      startServer() (spawn server.js + โฟลเดอร์ข้อมูล/DB ชั่วคราว), fakeServer() สำหรับ supplier/lookup/alert
test/*.test.js       api.test.js (ร้าน/หลังบ้าน) · auth.test.js (สมาชิก) · shop-info.test.js (ข้อมูลร้าน) — npm test รันเฉพาะ test/*.test.js
e2e/                 เทสเบราว์เซอร์ (E2E_TEST_SPEC.md): tests/*.spec.js, fixtures.js, mock-supplier/, run.js (คู่กับ compose.e2e.yaml)
.github/workflows/deploy.yml   deploy public/ ขึ้น Pages (ไม่รวม admin.html)
railway.json         deploy จริงบน Railway (Dockerfile stage prod, healthcheck /api/config, 1 instance) · ตัวแปรอยู่ใน docs/railway.env.example
```

## คำสั่ง
- `npm install` / `npm start` / `npm run dev` / `npm test` (ไฟล์ JSON) / `npm run test:pg` (PostgreSQL ใน Docker)
- `npm run e2e` (ต้องเปิด Docker Desktop) — ห้ามชี้ไปเว็บจริง · Playwright เป็น devDependencies เท่านั้น
- เว็บ: http://localhost:3000 · หลังบ้าน: http://localhost:3000/admin.html

## กติกา
- ข้อความที่ผู้ใช้เห็นต้องเป็นภาษาไทย, ราคาเป็นบาท (฿)
- ทุกค่าที่มาจากผู้ใช้ต้องผ่าน `esc()` ก่อนใส่ลง HTML (กัน XSS)
- ห้าม inline `<script>`, `onclick=` หรือ `javascript:` — CSP `script-src 'self'` จะบล็อก (มีเทสเช็ค) ใส่สคริปต์เป็นไฟล์ใน `public/js/`
- อย่าเปลี่ยนรูปแบบ JSON ของ API โดยไม่แก้ frontend ให้ตรงกัน
- อย่าแก้ `src/promptpay.js` ถ้าไม่จำเป็น (ทดสอบ payload แล้ว)
- เปลี่ยนสถานะออเดอร์ผ่าน `orders.transition()` เท่านั้น ห้ามแก้ `status` ตรง ๆ
- ห้ามตั้งออเดอร์เป็น `completed` ถ้า supplier ยังไม่ยืนยัน และห้ามโชว์ชื่อในเกมปลอมให้ลูกค้าจริง
- path ใน `public/` ต้องเป็น relative, เรียก API ผ่าน `api()` / `apiUrl()` เท่านั้น
- แก้โค้ดแล้วรัน `npm test` ให้ผ่านก่อน commit — ถ้าแตะ `src/repo/` หรือ `db/` ต้องผ่าน `npm run test:pg` ด้วย
- Git Bash บน Windows: คำสั่งที่มี path ใน container ให้ตั้ง `MSYS_NO_PATHCONV=1`
- อย่า commit `.env`
- ดีไซน์: "พื้นสว่าง + กองเหรียญ voxel" ตาม `DESIGN_SPEC.md` (mockup ด้านล่าง)
  - สีทั้งหมดเป็นตัวแปรใน `:root` ของ `public/css/style.css` เท่านั้น — สีใหม่ให้เพิ่มเป็นตัวแปรก่อน **และใส่ค่าธีมมืดใน `:root[data-theme="dark"]` ด้วย** ตัวหนังสือต้อง contrast ≥ 4.5:1 ทั้งสองธีม
  - ตัวหนังสือบนพื้น `--ink` ใช้ `--on-ink` (ธีมมืด --ink สว่าง) · บนพื้นแดง/เขียว/สีเกมใช้ `--on-dark` · พื้นปุ่มใช้ `--red-hover` / `--green-fill` / `--info-fill` ไม่ใช้สีตัวหนังสือเป็นพื้น
  - ฟอนต์เดียว Anuphan · ไม่ใช้เงา ไม่ใช้ gradient · แดง (`--red`) ใช้กับ action หลัก 1 อย่างต่อจอและป้ายเล็กเท่านั้น
  - ปุ่ม/ช่องกรอกเป็นแคปซูล สูง ≥ 44px · ไอคอนเป็น inline SVG ใน `ICON` (common.js) ห้ามใช้ emoji
  - breakpoint เดียว 900px · animation เดียวคือกองเหรียญ (`pile.js`) และต้องปิดเมื่อ `prefers-reduced-motion`

## งานที่กำลังทำ (ทำตามลำดับนี้)
1. ~~`UPGRADE_SPEC.md`~~ — เสร็จแล้ว (branch `feature/upgrade`)
2. ~~`DESIGN_SPEC.md`~~ — เสร็จแล้ว (mockup: https://claude.ai/artifact/RTNnuM7nQQGNFjjWmFVtRi)
3. ~~`DOCKER_SETUP.md`~~ — เสร็จแล้ว (Docker Compose + PostgreSQL + nginx)

## การแบ่งงาน
- โค้ดทั้งหมด: Claude Code ทำตามไฟล์สเปก
- ดีไซน์และสเปก: มาจาก canvas ข้างบน ถ้าหน้าจอไหนไม่มีใน mockup ให้ถามก่อน อย่าคิดดีไซน์ใหม่เอง
- Roadmap อื่นอยู่ท้าย `README.md`
