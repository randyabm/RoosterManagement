-- A PIN for signing in again on a device that already passed the SMS code (saves texting a code each time).
ALTER TABLE users ADD COLUMN pin_hash text;
