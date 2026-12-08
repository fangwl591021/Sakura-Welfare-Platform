ALTER TABLE welfare_activity_events ADD COLUMN allow_attendance_over_registration INTEGER NOT NULL DEFAULT 0
  CHECK (allow_attendance_over_registration IN (0, 1));
