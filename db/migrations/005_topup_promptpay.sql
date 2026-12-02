-- Koinz: เติมเงินผ่านพร้อมเพย์อัตโนมัติ
-- ลูกค้าโอนตามยอดใน QR ที่มีสตางค์ต่อท้ายไม่ซ้ำ (เช่น 100.37) → ระบบจับคู่ยอดเงินเข้ากับรายการด้วยยอดนี้
-- amount_satang = ยอดที่ต้องโอน (รวมสตางค์) · expires_at = QR หมดเวลา (ยังรับยอดที่มาช้าได้ 24 ชม.)
-- pay_ref = เลขอ้างอิงธุรกรรมจากธนาคาร/ผู้ให้บริการ (กันแจ้งยอดซ้ำ)

ALTER TABLE topups
  ADD COLUMN expires_at TIMESTAMPTZ,
  ADD COLUMN pay_ref TEXT,
  ADD COLUMN paid_at TIMESTAMPTZ;

ALTER TABLE topups DROP CONSTRAINT topups_status_check;
ALTER TABLE topups ADD CONSTRAINT topups_status_check
  CHECK (status IN ('pending', 'credited', 'rejected', 'expired'));

CREATE UNIQUE INDEX topups_pay_ref_key ON topups (pay_ref) WHERE pay_ref IS NOT NULL;
-- ยอดที่รอโอนห้ามซ้ำกัน ไม่งั้นจับคู่ไม่ได้ว่าเงินเป็นของใคร
CREATE UNIQUE INDEX topups_promptpay_pending_amount ON topups (amount_satang)
  WHERE method = 'promptpay' AND status = 'pending';
CREATE INDEX topups_amount_idx ON topups (method, amount_satang, created_at DESC);
