-- One-time SMS codes for signing in on a new device and for creating the first admin.
CREATE TABLE sms_codes (
  key        text PRIMARY KEY,          -- 'login:<challenge>' or 'setup'
  user_id    text REFERENCES users (id) ON DELETE CASCADE,
  phone      text NOT NULL,
  code_hash  text,                      -- null when the SMS gateway checks the code
  expires_at timestamptz NOT NULL,
  attempts   integer NOT NULL DEFAULT 0
);

-- Browsers that passed the SMS code at sign-in; they skip it until the trust expires.
CREATE TABLE trusted_devices (
  token_hash text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX trusted_devices_user_idx ON trusted_devices (user_id);
