-- Calling System: initial relational schema
-- Target: MySQL 8.0.16+
-- Clinic-local business date is stored as DATE; application code must calculate it
-- using CLINIC_TIMEZONE=Asia/Tehran and must not rely on the DB host timezone.

CREATE TABLE IF NOT EXISTS roles (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(100) NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_code (code)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username VARCHAR(100) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  display_name VARCHAR(150) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_roles (
  user_id BIGINT UNSIGNED NOT NULL,
  role_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, role_id),
  CONSTRAINT fk_user_roles_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_user_roles_role FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS departments (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(150) NOT NULL,
  description VARCHAR(500) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_paused BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_departments_code (code),
  KEY idx_departments_active_order (is_active, display_order)
) ENGINE=InnoDB;

-- A department may have one or more sequential service stages.
-- General Practice: registration/reception -> doctor.
-- Laboratory/Radiology initially have one reception stage.
CREATE TABLE IF NOT EXISTS service_stages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  department_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(150) NOT NULL,
  stage_order SMALLINT UNSIGNED NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  PRIMARY KEY (id),
  UNIQUE KEY uq_stage_code (department_id, code),
  UNIQUE KEY uq_stage_order (department_id, stage_order),
  CONSTRAINT fk_stages_department FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS service_points (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  department_id BIGINT UNSIGNED NOT NULL,
  stage_id BIGINT UNSIGNED NOT NULL,
  code VARCHAR(50) NOT NULL,
  name VARCHAR(150) NOT NULL,
  point_type ENUM('reception', 'room', 'other') NOT NULL DEFAULT 'reception',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_service_point_code (department_id, code),
  KEY idx_service_points_stage (stage_id, is_active, display_order),
  CONSTRAINT fk_service_points_department FOREIGN KEY (department_id) REFERENCES departments(id),
  CONSTRAINT fk_service_points_stage FOREIGN KEY (stage_id) REFERENCES service_stages(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_service_points (
  user_id BIGINT UNSIGNED NOT NULL,
  service_point_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, service_point_id),
  CONSTRAINT fk_user_service_points_user FOREIGN KEY (user_id) REFERENCES users(id),
  CONSTRAINT fk_user_service_points_point FOREIGN KEY (service_point_id) REFERENCES service_points(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS service_days (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_date DATE NOT NULL,
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Tehran',
  status ENUM('open', 'closed') NOT NULL DEFAULT 'open',
  opened_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  closed_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_service_days_date (service_date)
) ENGINE=InnoDB;

-- One counter per department and clinic-local service day.
-- Allocation must run in a DB transaction with SELECT ... FOR UPDATE.
CREATE TABLE IF NOT EXISTS queue_counters (
  service_day_id BIGINT UNSIGNED NOT NULL,
  department_id BIGINT UNSIGNED NOT NULL,
  last_number INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (service_day_id, department_id),
  CONSTRAINT fk_queue_counters_day FOREIGN KEY (service_day_id) REFERENCES service_days(id),
  CONSTRAINT fk_queue_counters_department FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tickets (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  service_day_id BIGINT UNSIGNED NOT NULL,
  department_id BIGINT UNSIGNED NOT NULL,
  ticket_number INT UNSIGNED NOT NULL,
  current_stage_id BIGINT UNSIGNED NOT NULL,
  status ENUM('waiting', 'in_service', 'completed', 'cancelled', 'expired') NOT NULL DEFAULT 'waiting',
  assigned_service_point_id BIGINT UNSIGNED NULL,
  issued_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  first_called_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  completion_outcome ENUM('served', 'no_show', 'unspecified') NULL,
  version INT UNSIGNED NOT NULL DEFAULT 0,
  current_service_point_id BIGINT UNSIGNED
    GENERATED ALWAYS AS (CASE WHEN status = 'in_service' THEN assigned_service_point_id ELSE NULL END) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uq_ticket_daily_number (service_day_id, department_id, ticket_number),
  UNIQUE KEY uq_ticket_current_service_point (current_service_point_id),
  KEY idx_ticket_stage_queue (service_day_id, department_id, current_stage_id, status, ticket_number),
  KEY idx_ticket_department_issued (department_id, issued_at),
  CONSTRAINT fk_tickets_day FOREIGN KEY (service_day_id) REFERENCES service_days(id),
  CONSTRAINT fk_tickets_department FOREIGN KEY (department_id) REFERENCES departments(id),
  CONSTRAINT fk_tickets_stage FOREIGN KEY (current_stage_id) REFERENCES service_stages(id),
  CONSTRAINT fk_tickets_service_point FOREIGN KEY (assigned_service_point_id) REFERENCES service_points(id)
) ENGINE=InnoDB;

-- Append-only operational history. Repeats are events, not new tickets.
CREATE TABLE IF NOT EXISTS ticket_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ticket_id BIGINT UNSIGNED NOT NULL,
  event_type ENUM(
    'issued',
    'called',
    'repeated',
    'stage_completed',
    'completed',
    'cancelled',
    'expired',
    'reassigned'
  ) NOT NULL,
  from_stage_id BIGINT UNSIGNED NULL,
  to_stage_id BIGINT UNSIGNED NULL,
  service_point_id BIGINT UNSIGNED NULL,
  actor_user_id BIGINT UNSIGNED NULL,
  metadata JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_ticket_events_ticket_time (ticket_id, created_at),
  KEY idx_ticket_events_time_type (created_at, event_type),
  CONSTRAINT fk_ticket_events_ticket FOREIGN KEY (ticket_id) REFERENCES tickets(id),
  CONSTRAINT fk_ticket_events_from_stage FOREIGN KEY (from_stage_id) REFERENCES service_stages(id),
  CONSTRAINT fk_ticket_events_to_stage FOREIGN KEY (to_stage_id) REFERENCES service_stages(id),
  CONSTRAINT fk_ticket_events_service_point FOREIGN KEY (service_point_id) REFERENCES service_points(id),
  CONSTRAINT fk_ticket_events_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- Durable clinic-wide audio/display announcements.
-- A single TV consumer claims items in id order and acknowledges completion.
CREATE TABLE IF NOT EXISTS announcements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  ticket_event_id BIGINT UNSIGNED NOT NULL,
  ticket_id BIGINT UNSIGNED NOT NULL,
  status ENUM('pending', 'claimed', 'played', 'failed', 'expired') NOT NULL DEFAULT 'pending',
  payload JSON NOT NULL,
  claimed_by VARCHAR(100) NULL,
  claim_token CHAR(36) NULL,
  claimed_at DATETIME(3) NULL,
  acknowledged_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_announcement_event (ticket_event_id),
  KEY idx_announcements_queue (status, id),
  CONSTRAINT fk_announcements_event FOREIGN KEY (ticket_event_id) REFERENCES ticket_events(id),
  CONSTRAINT fk_announcements_ticket FOREIGN KEY (ticket_id) REFERENCES tickets(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_user_id BIGINT UNSIGNED NULL,
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(100) NOT NULL,
  entity_id BIGINT UNSIGNED NULL,
  metadata JSON NULL,
  ip_address VARCHAR(45) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_audit_logs_time (created_at),
  KEY idx_audit_logs_actor_time (actor_user_id, created_at),
  CONSTRAINT fk_audit_logs_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
) ENGINE=InnoDB;

INSERT INTO roles (code, name) VALUES
  ('admin', 'مدیر سیستم'),
  ('staff', 'کارمند'),
  ('doctor', 'پزشک')
ON DUPLICATE KEY UPDATE name = VALUES(name);

-- Seed the initial departments and their workflow stages.
INSERT INTO departments (code, name, description, display_order) VALUES
  ('general-practice', 'پزشک عمومی', 'مراجعه ابتدا به پذیرش عمومی و سپس به پزشک', 1),
  ('laboratory', 'آزمایشگاه', 'پذیرش آزمایشگاه', 2),
  ('radiology', 'رادیولوژی', 'پذیرش رادیولوژی', 3)
ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), display_order = VALUES(display_order);

INSERT INTO service_stages (department_id, code, name, stage_order)
SELECT d.id, s.code, s.name, s.stage_order
FROM departments d
JOIN (
  SELECT 'general-practice' AS department_code, 'registration' AS code, 'پذیرش عمومی' AS name, 1 AS stage_order
  UNION ALL SELECT 'general-practice', 'doctor', 'ویزیت پزشک', 2
  UNION ALL SELECT 'laboratory', 'reception', 'پذیرش آزمایشگاه', 1
  UNION ALL SELECT 'radiology', 'reception', 'پذیرش رادیولوژی', 1
) s ON s.department_code = d.code
ON DUPLICATE KEY UPDATE name = VALUES(name);

