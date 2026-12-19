-- Allow each reception or room to temporarily stop its own call queue.
ALTER TABLE service_points
  ADD COLUMN is_paused BOOLEAN NOT NULL DEFAULT FALSE AFTER is_active;
