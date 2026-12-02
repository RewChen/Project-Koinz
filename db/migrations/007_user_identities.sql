-- Koinz: เข้าสู่ระบบด้วย Google / Facebook
-- 1 แถว = บัญชีภายนอก 1 บัญชีที่ผูกกับสมาชิก (provider + subject = id ผู้ใช้ของผู้ให้บริการ ไม่ซ้ำ)
-- สมาชิกที่สมัครผ่าน Google/Facebook ไม่มีรหัสผ่าน: users.password_hash = '!oauth' (ล็อกอินด้วยรหัสไม่ได้จนกว่าจะตั้งผ่าน "ลืมรหัสผ่าน")
-- ลบบัญชี (deleteUserAccount) ลบแถวในตารางนี้ด้วย

CREATE TABLE user_identities (
  provider       TEXT NOT NULL,                          -- 'google' | 'facebook'
  subject        TEXT NOT NULL,
  user_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  email          TEXT NOT NULL DEFAULT '',               -- อีเมลที่ผู้ให้บริการส่งมาตอนผูก (ไว้ตรวจย้อนหลัง)
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at  TIMESTAMPTZ,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX user_identities_user_idx ON user_identities (user_id);
