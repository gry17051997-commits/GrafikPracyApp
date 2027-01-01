# EK-006 / #181: reversible archival and narrow permanent removal

The existing `DELETE /api/users/:uid` remains a compatibility archive
operation (sets disabled and clears owner-read grants). `PATCH disabled:true`
also remains available. The UI archives accounts without altering their person
key, assignments, schedules, settlements or route history. Archived accounts
are hidden by default and can be restored. Existing sessions cannot authenticate while disabled. Deactivation is not
session revocation: restoring the account can re-enable an existing unexpired
token, as in the previous API. Removed owner-read grants are not restored automatically.

## Independent identity and dependency inventory

| Record | Reference / history | Removal rule |
|---|---|---|
| users | role/person_key, historical profile changes and current identity | Self and all admin accounts protected; employees or legacy/unknown accounts archive only |
| assignments | user_id, even inactive rows; phone/vehicle relationships and GPS authorization | Block permanent removal |
| sessions | user_id, even expired rows; successful login evidence recorded monotonically | Block if any session or prior login |
| schedules | updated_by FK, JSON payload with person keys or UIDs | Block candidate UID references; person-key histories remain archive-only |
| documents | updated_by FK; arbitrary JSON incl nested values, keys, IDs, schedule/settings/recovery ledger, proposals, WhatsApp/chat reports and audit | Block matching UID or email; serialize existing document/schedule writes |
| gps_history / gps_current | vehicle data and historical driver_key/name/shift snapshots; driver keys come from roster, not locator account | Only never-linked locator may qualify; additionally block driver_key matching candidate UUID |
| threegf_admin_pin_security | updated_by FK | Block |
| kamag_bindings/rates/shifts/corrections | owner_id, direct and indirect FK, retained cancelled changes | Block |
| employee_availability | owner_id and person_key, cancelled intervals too | Block |
| owner_read_grants | owner_id/reader_id FK | Block existing grants; archive follows established revocation |
| other/new schema | unreviewed relationship | Block; exact current-schema table/column/type/nullability, FK source/target/action/flags, and reviewed trigger signature/body inventory checked at execution; unknown rules, RLS or inheritance block |

A legacy user with blank current person key **does not** prove absence of past
person-key linkage, historical trips, financial history, prior sessions, etc.
The positive proof for permanent deletion is intentionally narrow: accounts
created by the managed-user API as unlinked localizers after the additive
migration. Old rows start with false provenance. Database triggers invalidate
eligibility permanently on successful session creation, assignment (even if
later deleted), identity/role/person-key change, or reactivation. Triggers
remain effective if the application code is rolled back. The migration is
idempotent and does not backfill eligibility. Old or employee accounts cannot
be promoted to eligible merely by editing their profile.

## Explicit contract

`POST /api/users/:uid/permanent-delete` with `{confirmation: "<exact uid>"}`
is separate from archive. The UI exposes it on archived non-admin accounts
only, and requires typing `USUŃ`. The backend independently revalidates the
active admin and session inside a transaction, shares existing admin/schedule
serialization, locks the target and checks current database dependencies. Known tables are locked against concurrent DDL (ordinary unrelated DML remains permitted except existing document/schedule write serialization); a lock or catalog check failure blocks permanent removal. Optional migration #189's approved boolean flag is recognized exactly; additions elsewhere block permanently deleting accounts until reviewed.
A successful removal deletes exactly the one user row and adds a minimal
audit record; it never implements manual cascades. Existing old API clients
retain archive behavior and cannot accidentally initiate permanent removal.

- 400: DELETE_CONFIRMATION_REQUIRED / CANNOT_DELETE_SELF
- 403: ADMIN_REQUIRED
- 404: USER_NOT_FOUND
- 409: ADMIN_ACCOUNT_PROTECTED / USER_DELETE_BLOCKED with stable category codes
- 503: USER_DELETE_UNAVAILABLE for locking/database uncertainty; no fallback deletion

No physical deletion is permitted when dependency absence is not demonstrable.
This stage deliberately does not attempt removal of current or former employee
identities with person-key-linked history, or historical data cleanup/migration.
It does not change roster archives, schedule generation, assignment history,
route segmentation, settlement calculations or GPS capture.

Test fixture only: isolated PostgreSQL schema, actual HTTP, simultaneous
permanent requests, legacy migration/reapply, auth/self protections, sessions,
assignment provenance, nested document references and unknown FK/schema/column/trigger or changed trigger function
fail-closed; app runtime panel archive and permanent confirmation/error flow.
A fresh backup and independent review of migration/trigger behavior are
mandatory before production deployment. No production accounts were modified.
