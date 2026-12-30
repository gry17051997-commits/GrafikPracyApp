-- Internal draft migration only; old command storage has never been deployed in production.
-- Preserve old terminal tombstones; previous reviewed protocol allowed only
-- original actor to terminalize, so backfill only that precise provenance.
BEGIN;
LOCK TABLE gps_trip_suppression_commands IN ACCESS EXCLUSIVE MODE;
ALTER TABLE gps_trip_suppression_commands ADD COLUMN IF NOT EXISTS terminal_actor_id UUID REFERENCES users(id) ON DELETE RESTRICT;
ALTER TABLE gps_trip_suppression_commands ADD COLUMN IF NOT EXISTS terminal_reason TEXT;
-- Temporarily admit the one reviewed historical metadata backfill only.
CREATE OR REPLACE FUNCTION prevent_route_command_mutation() RETURNS trigger LANGUAGE plpgsql AS $orphan_backfill$
BEGIN
 IF TG_OP='UPDATE' AND OLD.state<>'pending' AND OLD.terminal_actor_id IS NULL AND OLD.terminal_reason IS NULL
 AND NEW.terminal_actor_id=OLD.actor_id AND NEW.terminal_reason='origin-command'
 AND ROW(NEW.id,NEW.actor_id,NEW.vehicle_id,NEW.intent,NEW.command_digest,NEW.created_at,NEW.state,NEW.outcome,NEW.terminal_at)
 IS NOT DISTINCT FROM ROW(OLD.id,OLD.actor_id,OLD.vehicle_id,OLD.intent,OLD.command_digest,OLD.created_at,OLD.state,OLD.outcome,OLD.terminal_at)
 THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'ROUTE_COMMAND_IMMUTABLE';
END; $orphan_backfill$;
UPDATE gps_trip_suppression_commands SET terminal_actor_id=actor_id,terminal_reason='origin-command'
 WHERE state<>'pending' AND terminal_actor_id IS NULL AND terminal_reason IS NULL;
DO $orphan_constraint$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='gps_trip_suppression_commands'::regclass
 AND conname='gps_trip_suppression_commands_terminal_audit')
 THEN ALTER TABLE gps_trip_suppression_commands ADD CONSTRAINT gps_trip_suppression_commands_terminal_audit CHECK (
 (state='pending' AND terminal_actor_id IS NULL AND terminal_reason IS NULL) OR
 (state<>'pending' AND terminal_actor_id IS NOT NULL AND terminal_reason IS NOT NULL AND
 ((terminal_reason='origin-command' AND terminal_actor_id=actor_id) OR
 (terminal_reason='orphan-inactive' AND state='cancelled' AND terminal_actor_id<>actor_id))));
 END IF;
END; $orphan_constraint$;
CREATE OR REPLACE FUNCTION prevent_route_command_mutation() RETURNS trigger LANGUAGE plpgsql AS $orphan_final$
BEGIN
 IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'ROUTE_COMMAND_IMMUTABLE'; END IF;
 IF OLD.state<>'pending' OR NEW.state='pending' OR
    ROW(NEW.id,NEW.actor_id,NEW.vehicle_id,NEW.intent,NEW.command_digest,NEW.created_at)
    IS DISTINCT FROM ROW(OLD.id,OLD.actor_id,OLD.vehicle_id,OLD.intent,OLD.command_digest,OLD.created_at)
 THEN RAISE EXCEPTION 'ROUTE_COMMAND_IMMUTABLE'; END IF;
 RETURN NEW;
END; $orphan_final$;
COMMIT;
