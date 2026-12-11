-- รูปเกมที่แอดมินอัปโหลดจากหลังบ้าน (ORDER_CHAT_SPEC.md Part C) — เก็บในฐานข้อมูล ไม่หายตอน deploy
-- FK ตรวจตอน commit (DEFERRABLE INITIALLY DEFERRED): บันทึกเกมทั้งชุดลบแถว games แล้วใส่ใหม่ใน transaction เดียว
-- รูปจึงยังอยู่ · เกมที่ถูกลบจริง replaceGames ลบรูปของเกมนั้นก่อน
CREATE TABLE game_covers (
  slug        TEXT PRIMARY KEY REFERENCES games (slug) DEFERRABLE INITIALLY DEFERRED,
  mime        TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
  data        BYTEA NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 307200),
  sha256      TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL
);
