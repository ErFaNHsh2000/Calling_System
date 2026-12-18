-- Give every service stage its own daily queue sequence.
-- ticket_number remains the original department-issued number for history/traceability.
-- stage_ticket_number is the number displayed and called in the ticket's current stage.

CREATE TABLE IF NOT EXISTS stage_queue_counters (
  service_day_id BIGINT UNSIGNED NOT NULL,
  department_id BIGINT UNSIGNED NOT NULL,
  stage_id BIGINT UNSIGNED NOT NULL,
  last_number INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (service_day_id, department_id, stage_id),
  CONSTRAINT fk_stage_queue_counters_day FOREIGN KEY (service_day_id) REFERENCES service_days(id),
  CONSTRAINT fk_stage_queue_counters_department FOREIGN KEY (department_id) REFERENCES departments(id),
  CONSTRAINT fk_stage_queue_counters_stage FOREIGN KEY (stage_id) REFERENCES service_stages(id)
) ENGINE=InnoDB;

ALTER TABLE tickets
  ADD COLUMN stage_ticket_number INT UNSIGNED NULL AFTER ticket_number;

-- Preserve existing ticket numbering if this migration is applied after tickets
-- have already been created. Existing tickets keep their current stage number.
UPDATE tickets
SET stage_ticket_number = ticket_number
WHERE stage_ticket_number IS NULL;

ALTER TABLE tickets
  MODIFY COLUMN stage_ticket_number INT UNSIGNED NOT NULL,
  ADD UNIQUE KEY uq_ticket_daily_stage_number
    (service_day_id, department_id, current_stage_id, stage_ticket_number),
  ADD KEY idx_ticket_stage_display_queue
    (service_day_id, department_id, current_stage_id, status, stage_ticket_number);

-- Initialize stage counters from existing ticket history so the next allocation
-- continues after the highest number already used in each stage.
INSERT INTO stage_queue_counters
  (service_day_id, department_id, stage_id, last_number)
SELECT service_day_id, department_id, current_stage_id, MAX(stage_ticket_number)
FROM tickets
GROUP BY service_day_id, department_id, current_stage_id
ON DUPLICATE KEY UPDATE
  last_number = GREATEST(stage_queue_counters.last_number, VALUES(last_number));

-- A referral creates a new number in the next stage. No-show and rejection are
-- terminal outcomes and must never be treated as referrals.
ALTER TABLE ticket_events
  MODIFY COLUMN event_type ENUM(
    'issued',
    'called',
    'repeated',
    'stage_completed',
    'stage_referred',
    'no_show',
    'rejected',
    'completed',
    'cancelled',
    'expired',
    'reassigned'
  ) NOT NULL;

ALTER TABLE tickets
  MODIFY COLUMN completion_outcome
    ENUM('served', 'no_show', 'rejected', 'unspecified') NULL;
