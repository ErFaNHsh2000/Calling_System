-- Bind each authenticated session to one selected service point.
-- A shared reception account can open independent sessions for different counters.
ALTER TABLE auth_sessions
  ADD COLUMN service_point_id BIGINT UNSIGNED NULL AFTER user_id,
  ADD KEY idx_auth_sessions_service_point (service_point_id),
  ADD CONSTRAINT fk_auth_sessions_service_point
    FOREIGN KEY (service_point_id) REFERENCES service_points(id);
