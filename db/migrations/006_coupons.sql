-- Koinz: คูปองเติมเงินที่ร้านสร้างเองในหลังบ้าน
-- ใช้ได้รวม max_uses ครั้ง · ลูกค้า 1 บัญชีใช้รหัสเดิมได้ครั้งเดียว (PRIMARY KEY ของ coupon_redemptions)
-- code เก็บแบบไม่มีขีด ตัวพิมพ์ใหญ่ (เช่น ABCD2345EFGH) แสดงผลเป็น ABCD-2345-EFGH

CREATE TABLE coupons (
  id             TEXT PRIMARY KEY,                                -- CP + สุ่ม
  code           TEXT NOT NULL UNIQUE,
  amount_satang  BIGINT NOT NULL CHECK (amount_satang > 0),
  max_uses       INTEGER NOT NULL CHECK (max_uses > 0),
  used_count     INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
  expires_at     TIMESTAMPTZ,                                     -- NULL = ไม่หมดอายุ
  active         BOOLEAN NOT NULL DEFAULT true,
  note           TEXT NOT NULL DEFAULT '',
  created_by     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX coupons_created_idx ON coupons (created_at DESC);

CREATE TABLE coupon_redemptions (
  coupon_id   TEXT NOT NULL REFERENCES coupons (id),
  user_id     UUID NOT NULL REFERENCES users (id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (coupon_id, user_id)
);
