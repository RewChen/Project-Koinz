-- Koinz: กระเป๋าเงินสมาชิก (ยอดเงินเก็บไว้ในบัญชี ใช้จ่ายออเดอร์ได้)
-- เงินเก็บเป็นสตางค์ (BIGINT) ทั้งหมด · ยอดคงเหลือเปลี่ยนได้ทางเดียวคือเพิ่มแถวใน wallet_entries
-- (src/wallet.js / orders.transition) ใน transaction เดียวกับการอัปเดต wallets.balance_satang

CREATE TABLE wallets (
  user_id         UUID PRIMARY KEY REFERENCES users (id),
  balance_satang  BIGINT NOT NULL DEFAULT 0 CHECK (balance_satang >= 0),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- บัญชีแยกประเภท: + = เงินเข้า (เติม/คืน/แอดมินเพิ่ม), − = เงินออก (จ่ายออเดอร์/แอดมินหัก)
-- (source, ref) ไม่ซ้ำ = กันเติม/หักซ้ำ เช่น source 'order' + ref เลขออเดอร์
CREATE TABLE wallet_entries (
  id              BIGSERIAL PRIMARY KEY,
  user_id         UUID NOT NULL REFERENCES users (id),
  amount_satang   BIGINT NOT NULL CHECK (amount_satang <> 0),
  balance_after   BIGINT NOT NULL CHECK (balance_after >= 0),
  source          TEXT NOT NULL,
  ref             TEXT NOT NULL,
  order_id        TEXT,
  note            TEXT NOT NULL DEFAULT '',
  actor           TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source, ref)
);
CREATE INDEX wallet_entries_user_idx ON wallet_entries (user_id, id DESC);

-- จ่ายด้วยอะไร: 'wallet' = ตัดยอดเงิน · ว่าง = QR / แอดมินยืนยันแบบเดิม
ALTER TABLE orders ADD COLUMN paid_with TEXT;
