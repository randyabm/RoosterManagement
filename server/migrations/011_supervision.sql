-- Supervisor role given because the person is trained for a supervising position (taken back when they aren't).
ALTER TABLE users ADD COLUMN role_from_position boolean NOT NULL DEFAULT false;
-- Notifications for particular people (the supervisor on duty) and ones held until a set time.
ALTER TABLE staff_notifications ADD COLUMN employee_ids text[] NOT NULL DEFAULT '{}';
ALTER TABLE staff_notifications ADD COLUMN deliver_at timestamptz;
ALTER TABLE staff_notifications ADD COLUMN pushed boolean NOT NULL DEFAULT true;
