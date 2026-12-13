-- Units (an organisation's response vehicles) and the crews who staff them.

-- A unit is a vehicle or team an organisation registers once, for example
-- "Unit 04". Operators add registered units to incidents; crews sign in on
-- the field app and start a shift on one.
CREATE TABLE units (
  id text PRIMARY KEY,
  organisation_id text NOT NULL REFERENCES organisations (id),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz,
  UNIQUE (organisation_id, name)
);

-- Crew members are people who sign in on the field app.
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('operator', 'supervisor', 'admin', 'crew'));

-- Who staffed which unit, and when: kept for the audit trail. A unit may have
-- several crew members on shift at once.
CREATE TABLE unit_shifts (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users (id),
  unit_id text NOT NULL REFERENCES units (id),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);
CREATE INDEX unit_shifts_user ON unit_shifts (user_id);
CREATE INDEX unit_shifts_unit ON unit_shifts (unit_id);

-- A field-app session carries the shift its crew member is on.
ALTER TABLE sessions ADD COLUMN shift_id text REFERENCES unit_shifts (id);
