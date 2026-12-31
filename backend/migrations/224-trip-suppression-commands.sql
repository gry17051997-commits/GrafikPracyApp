-- Internal reservation/fence storage only. Not added to server bootstrap yet.
-- Terminal commands are indefinite tombstones; no pruning or raw GPS changes.
BEGIN;
CREATE TABLE IF NOT EXISTS gps_trip_suppression_commands (
 id UUID PRIMARY KEY,
 actor_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
 intent JSONB NOT NULL CHECK (jsonb_typeof(intent)='object'),
 command_digest TEXT NOT NULL CHECK (command_digest ~ '^[0-9a-f]{64}$'),
 state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','committed','rejected','cancelled')),
 outcome JSONB CHECK (outcome IS NULL OR jsonb_typeof(outcome)='object'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 terminal_at TIMESTAMPTZ,
 CHECK ((state='pending' AND outcome IS NULL AND terminal_at IS NULL) OR
        (state<>'pending' AND outcome IS NOT NULL AND terminal_at IS NOT NULL AND terminal_at>=created_at))
);
CREATE UNIQUE INDEX IF NOT EXISTS gps_trip_suppression_commands_one_pending_vehicle
 ON gps_trip_suppression_commands(vehicle_id) WHERE state='pending';
CREATE INDEX IF NOT EXISTS gps_trip_suppression_commands_vehicle_audit ON gps_trip_suppression_commands(vehicle_id);
-- Preserve command identity and the permanent terminal fence at the DB boundary.
CREATE OR REPLACE FUNCTION prevent_route_command_mutation() RETURNS trigger LANGUAGE plpgsql AS $route_command$
BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'ROUTE_COMMAND_IMMUTABLE'; END IF;
 IF OLD.state<>'pending' OR NEW.state='pending' OR
    ROW(NEW.id,NEW.actor_id,NEW.vehicle_id,NEW.intent,NEW.command_digest,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.actor_id,OLD.vehicle_id,OLD.intent,OLD.command_digest,OLD.created_at)
 THEN RAISE EXCEPTION 'ROUTE_COMMAND_IMMUTABLE'; END IF;
 RETURN NEW;
END; $route_command$;
DO $route_command$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='gps_trip_suppression_commands'::regclass
  AND tgname='gps_trip_suppression_commands_immutable' AND NOT tgisinternal) THEN
  CREATE TRIGGER gps_trip_suppression_commands_immutable BEFORE UPDATE OR DELETE ON gps_trip_suppression_commands
   FOR EACH ROW EXECUTE FUNCTION prevent_route_command_mutation();
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='gps_trip_suppression_commands'::regclass
  AND tgname='gps_trip_suppression_commands_no_truncate' AND NOT tgisinternal) THEN
  CREATE TRIGGER gps_trip_suppression_commands_no_truncate BEFORE TRUNCATE ON gps_trip_suppression_commands
   FOR EACH STATEMENT EXECUTE FUNCTION prevent_route_command_mutation();
 END IF;
END; $route_command$;
-- Explicit per-vehicle tuple version. No writes to vehicle metadata.
CREATE TABLE IF NOT EXISTS gps_trip_legacy_fences (
 vehicle_id UUID PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
 generation BIGINT NOT NULL CHECK (generation > 0)
);
COMMIT;
