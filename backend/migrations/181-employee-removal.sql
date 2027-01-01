-- All preexisting accounts default to unknown history. The guard survives an
-- app rollback: the database records activation, linkage and identity changes.
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_eligible BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION prevent_eligibility_revival() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT OLD.deletion_eligible OR
     NEW.role IS DISTINCT FROM OLD.role OR NEW.person_key IS DISTINCT FROM OLD.person_key OR
     NEW.email IS DISTINCT FROM OLD.email OR NEW.display_name IS DISTINCT FROM OLD.display_name OR
     NEW.password_hash IS DISTINCT FROM OLD.password_hash OR (OLD.disabled AND NOT NEW.disabled)
  THEN NEW.deletion_eligible := false;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS users_deletion_provenance ON users;
CREATE TRIGGER users_deletion_provenance BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION prevent_eligibility_revival();

CREATE OR REPLACE FUNCTION mark_account_used() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE users SET deletion_eligible=false WHERE id=NEW.user_id AND deletion_eligible=true;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS session_deletion_provenance ON sessions;
CREATE TRIGGER session_deletion_provenance BEFORE INSERT OR UPDATE OF user_id ON sessions
FOR EACH ROW EXECUTE FUNCTION mark_account_used();
DROP TRIGGER IF EXISTS assignment_deletion_provenance ON assignments;
CREATE TRIGGER assignment_deletion_provenance BEFORE INSERT OR UPDATE OF user_id ON assignments
FOR EACH ROW EXECUTE FUNCTION mark_account_used();
COMMIT;
