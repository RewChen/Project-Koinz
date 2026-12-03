-- Koinz: คำขอเติมเงินเข้ากระเป๋า (ช่องทางเติมเงิน เช่น ซองอั่งเปา TrueMoney)
-- ทุกครั้งที่ลูกค้าเติมสร้าง 1 แถว: pending → credited (เข้ายอดแล้ว) | rejected (ไม่เข้ายอด)
-- pending ค้าง = ระบบภายนอกตอบไม่ชัด ให้แอดมินตรวจ/ลองใหม่ในหลังบ้าน
-- secret = ข้อมูลที่ต้องใช้ลองใหม่ (เช่น รหัสซอง) เก็บเฉพาะตอน pending แล้วลบทิ้งเมื่อจบ

CREATE TABLE topups (
  id              TEXT PRIMARY KEY,                       -- TP + สุ่ม
  user_id         UUID NOT NULL REFERENCES users (id),
  method          TEXT NOT NULL,                          -- 'truemoney' …
  status          TEXT NOT NULL CHECK (status IN ('pending', 'credited', 'rejected')),
  ref             TEXT NOT NULL,                          -- sha256 ของรหัสซอง/บัตร (ไว้กันใช้ซ้ำ ไม่เก็บรหัสดิบหลังจบ)
  amount_satang   BIGINT,                                 -- ยอดที่เข้าจริง (เมื่อ credited)
  reason          TEXT NOT NULL DEFAULT '',               -- เหตุผลเมื่อ rejected / ข้อผิดพลาดล่าสุดเมื่อ pending
  secret          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX topups_status_idx ON topups (status, created_at DESC);
CREATE INDEX topups_user_idx ON topups (user_id, created_at DESC);
