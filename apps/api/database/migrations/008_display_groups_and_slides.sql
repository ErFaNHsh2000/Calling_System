-- Dynamic hall display groups and administrator-managed slideshow images.
CREATE TABLE IF NOT EXISTS display_groups (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(80) NOT NULL,
  name VARCHAR(150) NOT NULL,
  display_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_display_groups_code (code),
  KEY idx_display_groups_active_order (is_active, display_order)
) ENGINE=InnoDB;

ALTER TABLE service_stages
  ADD COLUMN display_group_id BIGINT UNSIGNED NULL AFTER is_active,
  ADD KEY idx_service_stages_display_group (display_group_id),
  ADD CONSTRAINT fk_service_stages_display_group
    FOREIGN KEY (display_group_id) REFERENCES display_groups(id);

-- Give every existing stage a working display group. Administrators can rename,
-- reorder, deactivate, or regroup these from the management screen.
INSERT INTO display_groups (code, name, display_order, is_active)
SELECT CONCAT('stage-', id), name, stage_order, TRUE
FROM service_stages
ON DUPLICATE KEY UPDATE name = VALUES(name);

UPDATE service_stages ss
JOIN display_groups dg ON dg.code = CONCAT('stage-', ss.id)
SET ss.display_group_id = dg.id
WHERE ss.display_group_id IS NULL;

CREATE TABLE IF NOT EXISTS display_slides (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  image_path VARCHAR(500) NOT NULL,
  title VARCHAR(180) NULL,
  display_order INT NOT NULL DEFAULT 0,
  duration_seconds SMALLINT UNSIGNED NOT NULL DEFAULT 8,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_display_slides_active_order (is_active, display_order, id),
  CONSTRAINT chk_display_slides_duration CHECK (duration_seconds BETWEEN 3 AND 60)
) ENGINE=InnoDB;
