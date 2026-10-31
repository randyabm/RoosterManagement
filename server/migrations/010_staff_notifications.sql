-- What staff are told about (sick reports, availability changes…), kept for the notification bell.
CREATE TABLE staff_notifications (
  id          text PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  kind        text NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL DEFAULT '',
  -- Who sees it: users with one of these roles, except the person who caused it.
  roles       text[] NOT NULL,
  except_user text,
  -- Where it leads in the app: { view, employeeId?, date? }.
  link        jsonb
);
CREATE INDEX staff_notifications_created_idx ON staff_notifications (created_at DESC);

CREATE TABLE notification_reads (
  user_id         text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  notification_id text NOT NULL REFERENCES staff_notifications (id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, notification_id)
);
