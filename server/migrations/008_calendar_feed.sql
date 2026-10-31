-- Private link to an employee's shifts as a calendar feed (subscribed from Google Calendar, Apple Calendar…).
ALTER TABLE users ADD COLUMN calendar_token text;
CREATE UNIQUE INDEX users_calendar_token_idx ON users (calendar_token) WHERE calendar_token IS NOT NULL;
