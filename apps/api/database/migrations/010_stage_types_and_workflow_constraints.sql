-- Give every service stage an explicit workflow type and enforce one stage of each type per department.
ALTER TABLE service_stages
  ADD COLUMN stage_type ENUM('reception', 'doctor') NOT NULL DEFAULT 'reception' AFTER name;

-- Preserve the existing General Practice doctor stage and any existing room-based later stage.
UPDATE service_stages ss
LEFT JOIN (
  SELECT stage_id, COUNT(*) AS room_count
  FROM service_points
  WHERE point_type = 'room'
  GROUP BY stage_id
) rooms ON rooms.stage_id = ss.id
SET ss.stage_type = CASE
  WHEN ss.code = 'doctor' OR (ss.stage_order > 1 AND COALESCE(rooms.room_count, 0) > 0)
    THEN 'doctor'
  ELSE 'reception'
END;

-- Service-point type is now derived from its stage, so normalize legacy values.
UPDATE service_points sp
JOIN service_stages ss ON ss.id = sp.stage_id
SET sp.point_type = CASE WHEN ss.stage_type = 'doctor' THEN 'room' ELSE 'reception' END;

ALTER TABLE service_points
  MODIFY COLUMN point_type ENUM('reception', 'room') NOT NULL DEFAULT 'reception';

ALTER TABLE service_stages
  ADD UNIQUE KEY uq_stage_department_type (department_id, stage_type);
