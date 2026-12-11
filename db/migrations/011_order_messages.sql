-- แชทในออเดอร์ (ORDER_CHAT_SPEC.md Part A) — ข้อความผูกกับออเดอร์เดียว ไม่ใช่แชททั่วไป
-- kind: ป้ายของข้อความระบบที่ต้องมีครั้งเดียวต่อออเดอร์ (เช่น status:completed, after_hours, no_slip) · ข้อความคนพิมพ์ = NULL
CREATE TABLE order_messages (
  id                   TEXT PRIMARY KEY,
  order_id             TEXT NOT NULL REFERENCES orders (id),
  sender               TEXT NOT NULL CHECK (sender IN ('customer', 'admin', 'system')),
  body                 TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
  kind                 TEXT,
  created_at           TIMESTAMPTZ NOT NULL,
  read_by_admin_at     TIMESTAMPTZ,
  read_by_customer_at  TIMESTAMPTZ
);
CREATE INDEX order_messages_order_idx ON order_messages (order_id, created_at);
CREATE UNIQUE INDEX order_messages_kind_idx ON order_messages (order_id, kind) WHERE kind IS NOT NULL;
-- หลังบ้าน: ข้อความลูกค้าที่แอดมินยังไม่อ่าน
CREATE INDEX order_messages_unread_idx ON order_messages (order_id) WHERE sender = 'customer' AND read_by_admin_at IS NULL;
