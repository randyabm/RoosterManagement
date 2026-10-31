-- Evening-before shift reminders already sent: one per employee and day, so restarts never send twice.
CREATE TABLE shift_reminders (
  employee_id text NOT NULL,
  date        date NOT NULL,
  sent_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (employee_id, date)
);
