-- Supervisor and employee roles; employee accounts are linked to their employee record.
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'manager', 'supervisor', 'employee', 'viewer'));
ALTER TABLE users ADD COLUMN employee_id text;
CREATE UNIQUE INDEX users_employee_idx ON users (employee_id) WHERE employee_id IS NOT NULL;

-- Supporting documents (e.g. medical certificates). Leave records reference them by id.
CREATE TABLE attachments (
  id          text PRIMARY KEY,
  user_id     text REFERENCES users (id) ON DELETE SET NULL,
  employee_id text,
  name        text NOT NULL,
  type        text NOT NULL,
  size        integer NOT NULL,
  content     bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_employee_idx ON attachments (employee_id);
