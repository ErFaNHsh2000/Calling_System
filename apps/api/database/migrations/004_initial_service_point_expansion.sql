-- Expand the initial clinic setup to two service points per reception workflow.
-- Service-point counts remain fully dynamic; this migration only seeds the second
-- laboratory and radiology reception points for the current clinic setup.

INSERT INTO service_points
  (department_id, stage_id, code, name, point_type, display_order)
SELECT d.id, ss.id, 'lab-reception-2', 'پذیرش آزمایشگاه ۲', 'reception', 2
FROM departments d
JOIN service_stages ss ON ss.department_id = d.id AND ss.code = 'reception'
WHERE d.code = 'laboratory'
  AND NOT EXISTS (
    SELECT 1 FROM service_points sp
    WHERE sp.department_id = d.id AND sp.code = 'lab-reception-2'
  );

INSERT INTO service_points
  (department_id, stage_id, code, name, point_type, display_order)
SELECT d.id, ss.id, 'radiology-reception-2', 'پذیرش رادیولوژی ۲', 'reception', 2
FROM departments d
JOIN service_stages ss ON ss.department_id = d.id AND ss.code = 'reception'
WHERE d.code = 'radiology'
  AND NOT EXISTS (
    SELECT 1 FROM service_points sp
    WHERE sp.department_id = d.id AND sp.code = 'radiology-reception-2'
  );

-- Keep the shared reception accounts assigned to both reception points.
-- If an account is not present yet, it can be assigned later from user management.
INSERT IGNORE INTO user_service_points (user_id, service_point_id)
SELECT u.id, sp.id
FROM users u
JOIN user_roles ur ON ur.user_id = u.id
JOIN roles r ON r.id = ur.role_id AND r.code = 'staff'
JOIN service_points sp ON sp.code = 'lab-reception-2'
JOIN departments d ON d.id = sp.department_id AND d.code = 'laboratory'
WHERE u.username = 'lab.reception';

INSERT IGNORE INTO user_service_points (user_id, service_point_id)
SELECT u.id, sp.id
FROM users u
JOIN user_roles ur ON ur.user_id = u.id
JOIN roles r ON r.id = ur.role_id AND r.code = 'staff'
JOIN service_points sp ON sp.code = 'radiology-reception-2'
JOIN departments d ON d.id = sp.department_id AND d.code = 'radiology'
WHERE u.username = 'radiology.reception';
