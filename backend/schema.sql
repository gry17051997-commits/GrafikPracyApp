CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  person_key TEXT DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('employee','locator','admin')),
  disabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_eligible BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS vehicles (
  id UUID PRIMARY KEY,
  registration TEXT UNIQUE NOT NULL,
  name TEXT DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS phones (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  device_token_hash TEXT UNIQUE NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_seen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS assignments (
  id UUID PRIMARY KEY,
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  phone_id UUID NOT NULL REFERENCES phones(id) ON DELETE CASCADE,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE assignments DROP CONSTRAINT IF EXISTS assignments_vehicle_id_phone_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS assignments_active_vehicle_idx ON assignments(vehicle_id) WHERE active=TRUE;
CREATE UNIQUE INDEX IF NOT EXISTS assignments_active_phone_idx ON assignments(phone_id) WHERE active=TRUE;

CREATE TABLE IF NOT EXISTS gps_current (
  vehicle_id UUID PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  accuracy DOUBLE PRECISION,
  altitude DOUBLE PRECISION,
  speed DOUBLE PRECISION,
  heading DOUBLE PRECISION,
  observed_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS gps_history (
  id BIGSERIAL PRIMARY KEY,
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  accuracy DOUBLE PRECISION,
  altitude DOUBLE PRECISION,
  speed DOUBLE PRECISION,
  heading DOUBLE PRECISION,
  observed_at TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  driver_key TEXT,
  driver_name TEXT,
  driver_color TEXT,
  shift_date DATE,
  shift_number SMALLINT,
  shift_started_at TIMESTAMPTZ,
  shift_ended_at TIMESTAMPTZ
);

ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS driver_key TEXT;
ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS driver_name TEXT;
ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS driver_color TEXT;
ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS shift_date DATE;
ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS shift_number SMALLINT;
ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS shift_started_at TIMESTAMPTZ;
ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS shift_ended_at TIMESTAMPTZ;
ALTER TABLE gps_history ADD COLUMN IF NOT EXISTS point_id TEXT;

CREATE INDEX IF NOT EXISTS gps_history_vehicle_time_idx ON gps_history(vehicle_id, observed_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS gps_history_vehicle_point_idx ON gps_history(vehicle_id, point_id) WHERE point_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS schedules (
  week_id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  collection_name TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  payload JSONB NOT NULL,
  revision BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY(collection_name,doc_id)
);
CREATE INDEX IF NOT EXISTS documents_collection_idx ON documents(collection_name);


-- Dedicated 3gf interface protection. This PIN does not affect Grafik Pracy.
CREATE TABLE IF NOT EXISTS threegf_admin_pin_security (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton=TRUE),
  pin_hash TEXT,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- EK-017 private storage. No generic documents collection or public export.
CREATE TABLE IF NOT EXISTS kamag_bindings (
  owner_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  person_key TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS kamag_schedule_tombstones (
  week_id TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS kamag_rates (
  owner_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  shift_grosz INTEGER NOT NULL CHECK (shift_grosz BETWEEN 0 AND 10000000),
  overtime_hour_grosz INTEGER NOT NULL CHECK (overtime_hour_grosz BETWEEN 0 AND 10000000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS kamag_shifts (
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  id UUID NOT NULL,
  person_key TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  actual_starts_at TIMESTAMPTZ,
  actual_ends_at TIMESTAMPTZ,
  shift_grosz INTEGER NOT NULL CHECK (shift_grosz BETWEEN 0 AND 10000000),
  overtime_hour_grosz INTEGER NOT NULL CHECK (overtime_hour_grosz BETWEEN 0 AND 10000000),
  overtime_minutes INTEGER NOT NULL DEFAULT 0 CHECK (overtime_minutes BETWEEN 0 AND 1440),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  cancelled_at TIMESTAMPTZ,
  PRIMARY KEY(owner_id,id),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + INTERVAL '24 hours'),
  CHECK ((actual_starts_at IS NULL AND actual_ends_at IS NULL AND overtime_minutes=0) OR (actual_starts_at IS NOT NULL AND actual_ends_at IS NOT NULL AND actual_ends_at>actual_starts_at AND actual_ends_at<=actual_starts_at+INTERVAL '24 hours' AND overtime_minutes*INTERVAL '1 minute'<=actual_ends_at-actual_starts_at))
);
CREATE INDEX IF NOT EXISTS kamag_shifts_owner_time_idx ON kamag_shifts(owner_id,starts_at,ends_at) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS kamag_shifts_person_time_idx ON kamag_shifts(person_key,starts_at,ends_at) WHERE cancelled_at IS NULL;
CREATE TABLE IF NOT EXISTS kamag_corrections (
  owner_id UUID NOT NULL,
  shift_id UUID NOT NULL,
  id UUID NOT NULL,
  delta_grosz INTEGER NOT NULL CHECK (delta_grosz BETWEEN -10000000 AND 10000000),
  reason TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(owner_id,id),
  FOREIGN KEY(owner_id,shift_id) REFERENCES kamag_shifts(owner_id,id) ON DELETE RESTRICT
);

-- #210 employees report neutral unavailability, never financial KAMAG rows.
CREATE TABLE IF NOT EXISTS employee_availability (
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  id UUID NOT NULL,
  person_key TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  cancelled_at TIMESTAMPTZ,
  PRIMARY KEY(owner_id,id),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + INTERVAL '24 hours')
);
CREATE INDEX IF NOT EXISTS employee_availability_person_idx ON employee_availability(person_key, starts_at, ends_at) WHERE cancelled_at IS NULL;

-- GP220. Empty by default. Separate from roles and roster assignment.
CREATE TABLE IF NOT EXISTS owner_read_grants (
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reader_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  binding_key TEXT NOT NULL,
  PRIMARY KEY (owner_id,reader_id),
  CHECK (owner_id <> reader_id)
);
