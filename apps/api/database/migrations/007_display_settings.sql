-- Persist the public hall display and voice-announcement preferences.
CREATE TABLE IF NOT EXISTS display_settings (
  id TINYINT UNSIGNED NOT NULL,
  show_clock BOOLEAN NOT NULL DEFAULT TRUE,
  show_waiting_queues BOOLEAN NOT NULL DEFAULT TRUE,
  voice_announcements_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  voice_volume DECIMAL(3,2) NOT NULL DEFAULT 0.80,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT chk_display_settings_singleton CHECK (id = 1),
  CONSTRAINT chk_display_settings_volume CHECK (voice_volume >= 0 AND voice_volume <= 1)
) ENGINE=InnoDB;

INSERT INTO display_settings (id, show_clock, show_waiting_queues, voice_announcements_enabled, voice_volume)
VALUES (1, TRUE, TRUE, FALSE, 0.80)
ON DUPLICATE KEY UPDATE id = VALUES(id);
