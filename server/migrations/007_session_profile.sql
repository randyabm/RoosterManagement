-- The profile a session works as when the person has more than one (e.g. an admin who is also an employee).
-- Null = their own role.
ALTER TABLE sessions ADD COLUMN acting_role text;
-- Signed in with only a mobile and a code: the session can only be the Employee profile.
ALTER TABLE sessions ADD COLUMN phone_only boolean NOT NULL DEFAULT false;
