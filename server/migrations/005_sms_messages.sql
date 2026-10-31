-- SMS conversations with staff: messages people send in through the SMS gateway, and what the app sends back.
CREATE TABLE sms_messages (
  -- The gateway's message id, so webhook retries and polling never handle a message twice.
  id         text PRIMARY KEY,
  direction  text NOT NULL CHECK (direction IN ('in', 'out')),
  phone      text NOT NULL,
  user_id    text REFERENCES users (id) ON DELETE SET NULL,
  body       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Incoming: what the app made of it (message, unknown_sender, asked, awaiting, recorded, cancelled, reply).
  status     text,
  -- awaiting/recorded: { from, to, note, lang, leaveId }
  data       jsonb,
  -- Outgoing: the staff member who wrote it; null for automatic replies.
  sent_by    text
);
CREATE INDEX sms_messages_phone_idx ON sms_messages (phone, created_at DESC);
CREATE INDEX sms_messages_created_idx ON sms_messages (created_at DESC);
