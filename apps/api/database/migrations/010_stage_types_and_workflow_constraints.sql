-- Stop before any schema change if legacy departments already violate the two-stage model.
-- The duplicate primary-key insert deliberately fails for any department with
-- more than one reception stage, more than one later stage, or more than two stages.
CREATE TEMPORARY TABLE stage_type_preflight (
  department_id BIGINT UNSIGNED NOT NULL PRIMARY KEY
) ENGINE=MEMORY;

INSERT INTO stage_type_preflight (department_id)
SELECT department_id
FROM service_stages
GROUP BY department_id
HAVING COUNT(*) > 2
   OR SUM(CASE WHEN stage_order = 1 THEN 1 ELSE 0 END) > 1
   OR SUM(CASE WHEN stage_order > 1 THEN 1 ELSE 0 END) > 1
UNION ALL
SELECT department_id
FROM service_stages
GROUP BY department_id
HAVING COUNT(*) > 2
   OR SUM(CASE WHEN stage_order = 1 THEN 1 ELSE 0 END) > 1
   OR SUM(CASE WHEN stage_order > 1 THEN 1 ELSE 0 END) > 1;

DROP TEMPORARY TABLE stage_type_preflight;

-- Give every service stage an explicit workflow type and enforce one stage of each type per department.
ALTER TABLE service_stages
  ADD COLUMN stage_type ENUM('reception', 'doctor') NOT NULL DEFAULT 'reception' AFTER name;

-- Existing workflows use the first stage for reception and the second stage for doctor service.
UPDATE service_stages ss
SET ss.stage_type = CASE
  WHEN ss.code = 'doctor' OR ss.stage_order > 1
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
