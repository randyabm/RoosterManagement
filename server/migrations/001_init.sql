-- Each domain table keeps a few columns for querying/reporting plus the full object in `data`.
-- Cascades between domain tables are handled by the shared commands (src/domain/commands.ts).

CREATE TABLE app_meta (
  id        integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  revision  bigint NOT NULL DEFAULT 0,
  settings  jsonb  NOT NULL
);

CREATE TABLE users (
  id            text PRIMARY KEY,
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('admin', 'manager', 'viewer')),
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token      text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE TABLE employees (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  contract_type text NOT NULL,
  active        boolean NOT NULL,
  data          jsonb NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE positions (
  id         text PRIMARY KEY,
  name       text NOT NULL,
  active     boolean NOT NULL,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE recurring (
  id          text PRIMARY KEY,
  employee_id text NOT NULL,
  position_id text NOT NULL,
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leaves (
  id          text PRIMARY KEY,
  employee_id text NOT NULL,
  type        text NOT NULL,
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leaves_employee_idx ON leaves (employee_id, start_date);

CREATE TABLE shifts (
  id          text PRIMARY KEY,
  date        date NOT NULL,
  position_id text NOT NULL,
  employee_id text,
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shifts_date_idx ON shifts (date);
CREATE INDEX shifts_employee_idx ON shifts (employee_id, date);

CREATE TABLE holidays (
  id         text PRIMARY KEY, -- the date
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE incidents (
  id          text PRIMARY KEY,
  at          timestamptz NOT NULL,
  date        date NOT NULL,
  type        text NOT NULL,
  employee_id text,
  shift_id    text,
  data        jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX incidents_date_idx ON incidents (date);

CREATE TABLE roster_versions (
  id           text PRIMARY KEY,
  period_start date NOT NULL,
  version      integer NOT NULL,
  published_at timestamptz NOT NULL,
  data         jsonb NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (period_start, version)
);
