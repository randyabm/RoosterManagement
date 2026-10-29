-- Server-generated keys (e.g. the VAPID key pair for web push).
CREATE TABLE server_keys (
  name       text PRIMARY KEY,
  value      jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Browsers/phones that receive push notifications for a user.
CREATE TABLE push_subscriptions (
  endpoint   text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  keys       jsonb NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);

-- Verified mobile numbers identify people who message in (SMS / WhatsApp, later).
ALTER TABLE users ADD COLUMN phone text;
ALTER TABLE users ADD COLUMN phone_verified_at timestamptz;
CREATE UNIQUE INDEX users_phone_idx ON users (phone) WHERE phone_verified_at IS NOT NULL;

CREATE TABLE phone_codes (
  user_id      text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  phone        text NOT NULL,
  code_hash    text NOT NULL,
  expires_at   timestamptz NOT NULL,
  attempts     integer NOT NULL DEFAULT 0,
  sent_count   integer NOT NULL DEFAULT 1,
  window_start timestamptz NOT NULL DEFAULT now()
);
