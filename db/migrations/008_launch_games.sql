-- เปิดขายแค่ RoV กับ VALORANT (LAUNCH_SUPPLIER_SPEC.md Part A)
-- ไม่ลบเกม/แพ็กเกจ — เปิดกลับได้จากหลังบ้าน (แท็บ "เกมและราคา")
-- ฐานข้อมูลใหม่ที่ยังไม่มีเกม: ไม่มีแถวให้แก้ แล้วรับค่าจาก docs/games.v2.json ตอน seed แทน

UPDATE games SET active = false WHERE slug NOT IN ('rov', 'valorant');
UPDATE games SET active = true WHERE slug IN ('rov', 'valorant');

-- เกมที่จะเปิดเร็ว ๆ นี้: หน้าแรกแสดงเป็นชิปสีจาง กดไม่ได้ (key อื่นของเกมเก็บใน extra)
UPDATE games SET extra = extra || '{"comingSoon": true}'::jsonb
  WHERE slug IN ('mobile-legends', 'free-fire', 'genshin-impact', 'delta-force');
