-- Restore Persian labels that were originally stored as literal question marks.
-- The 004 migration proves the database and current UTF-8 migration connection
-- correctly store Persian text, so this migration repairs only affected records.

UPDATE service_points sp
JOIN departments d ON d.id = sp.department_id
SET sp.name = CASE
  WHEN d.code = 'general-practice' AND sp.code = 'reception-1' THEN 'پذیرش عمومی ۱'
  WHEN d.code = 'general-practice' AND sp.code = 'reception-2' THEN 'پذیرش عمومی ۲'
  WHEN d.code = 'general-practice' AND sp.code = 'doctor-room-1' THEN 'اتاق پزشک ۱'
  WHEN d.code = 'general-practice' AND sp.code = 'doctor-room-2' THEN 'اتاق پزشک ۲'
  WHEN d.code = 'laboratory' AND sp.code = 'reception-1' THEN 'پذیرش آزمایشگاه ۱'
  WHEN d.code = 'radiology' AND sp.code = 'reception-1' THEN 'پذیرش رادیولوژی ۱'
  ELSE sp.name
END
WHERE
  (d.code = 'general-practice' AND sp.code IN ('reception-1', 'reception-2', 'doctor-room-1', 'doctor-room-2'))
  OR (d.code = 'laboratory' AND sp.code = 'reception-1')
  OR (d.code = 'radiology' AND sp.code = 'reception-1');

UPDATE users
SET display_name = CASE username
  WHEN 'general.reception' THEN 'پذیرش عمومی'
  WHEN 'lab.reception' THEN 'پذیرش آزمایشگاه'
  WHEN 'radiology.reception' THEN 'پذیرش رادیولوژی'
  WHEN 'doctor.room1' THEN 'پزشک اتاق ۱'
  WHEN 'doctor.room2' THEN 'پزشک اتاق ۲'
  ELSE display_name
END
WHERE username IN (
  'general.reception',
  'lab.reception',
  'radiology.reception',
  'doctor.room1',
  'doctor.room2'
);
