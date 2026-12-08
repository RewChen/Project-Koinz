-- สถานะการทำงานกับ supplier ต่องานเติมเกม (LAUNCH_SUPPLIER_SPEC.md Part B)
-- เช่น เลขอ้างอิงที่ส่งไปแล้ว, tid ของ supplier, ครั้งที่สั่ง, เวลาที่เริ่มรอผล — ใช้กันเติมซ้ำและนับรอบเช็คสถานะ
ALTER TABLE jobs ADD COLUMN meta JSONB NOT NULL DEFAULT '{}';
