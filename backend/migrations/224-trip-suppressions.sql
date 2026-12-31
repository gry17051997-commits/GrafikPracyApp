-- Reversible single-route suppression audit. The transactional server populates
-- evidence only from its own verified exact group and group-source revision (not the whole snapshot).
BEGIN;
CREATE TABLE IF NOT EXISTS gps_trip_suppressions (
  id UUID PRIMARY KEY,
  vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
  trip_anchor_id BIGINT NOT NULL CHECK (trip_anchor_id>0),
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  evidence JSONB NOT NULL CHECK (jsonb_typeof(evidence)='object'),
  membership_fingerprint TEXT NOT NULL CHECK (membership_fingerprint ~ '^[0-9a-f]{64}$'),
  selection_fingerprint TEXT NOT NULL CHECK (selection_fingerprint ~ '^[0-9a-f]{64}$'),
  source_snapshot_revision TEXT NOT NULL CHECK (source_snapshot_revision ~ '^[0-9a-f]{64}$'),
  group_source_revision TEXT NOT NULL CHECK (group_source_revision ~ '^[0-9a-f]{64}$'),
  geofence_revision TEXT NOT NULL CHECK (geofence_revision ~ '^[0-9a-f]{64}$'),
  generator_revision TEXT NOT NULL CHECK (generator_revision ~ '^[0-9a-f]{64}$'),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  restored_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  restored_at TIMESTAMPTZ,
  revision BIGINT NOT NULL DEFAULT 1 CHECK (revision>0),
  CHECK (ended_at>=started_at),
  CHECK ((restored_by IS NULL AND restored_at IS NULL) OR
    (restored_by IS NOT NULL AND restored_at IS NOT NULL AND restored_at>=created_at))
);
CREATE UNIQUE INDEX IF NOT EXISTS gps_trip_suppressions_active_anchor ON gps_trip_suppressions(vehicle_id,trip_anchor_id) WHERE restored_at IS NULL;
CREATE INDEX IF NOT EXISTS gps_trip_suppressions_vehicle_audit ON gps_trip_suppressions(vehicle_id);
COMMIT;
