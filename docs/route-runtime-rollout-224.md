# Route command runtime bridge / rollout HOLD

This draft integrates the reviewed route journal, exact suppression projection,
opaque restore and fenced legacy clear on the official GP baseline. It is not
a production migration, deployment or release approval.

## Startup and capabilities

- `ROUTE_COMMANDS_MODE=off|drain|active` defaults to `off`.
- `APP_SCHEMA_BOOTSTRAP=legacy|verify` defaults to legacy only for the
  pre-schema OFF bridge. Legacy bootstrap is allowed only after successful
  target-pinned catalog inspection proves every reviewed route relation and
  function absent. Verify mode never runs schema.sql, migration181 or the old
  schedule compatibility import at startup.
- Active/drain require explicit `ROUTE_DB_NAME` and `ROUTE_DB_SCHEMA`, matching
  the connection and exact effective search path. Legacy local fixtures may
  derive the target schema from an explicit URL search_path; default public
  is still checked against the actual database. Unknown, partial, altered or
  wrong target/role => route unavailable, not raw fallback. Unrelated
  approved-account/KAMAG/ingest API remains available when its own schema is valid.
- OFF + proven absent: ordinary history GET remains available, no route
  commands. The old irreversible raw full-history clear is intentionally
  disabled during the bridge and returns explicit 503 + Retry-After, never
  success/empty. Once any route schema is present, old raw read/clear cannot
  be selected. Projected reads revalidate the exact catalog in the same RR
  transaction under a pre-snapshot users ACCESS SHARE barrier, then shared
  advisory + exact catalog locks. The operator migration takes exclusive
  advisory then users ACCESS EXCLUSIVE; the reader's advisory attempt never
  waits. A read cannot acquire a fresh advisory lease over a stale pre-install
  RR snapshot. The operator table lock is intentional brief maintenance.
- OFF + complete verified schema becomes drain. DRAIN: projected list/detail,
  current-admin own pending/status/gate/cancel/orphan recovery, no new
  preview/management/reserve/execute/full-history clear. ACTIVE: projected
  reads, opaque one-route hide/restore and fenced full clear. A canonical
  32-byte base64 secret `ROUTE_HANDLE_HMAC_KEY_B64` is required for active;
  invalid/missing key yields drain after schema/role verification. Rotation
  invalidates old handles/exact reserve receipt retries, but status/pending
  recovery remains key-independent. Never log the secret or raw handle.
- Active current-admin restore management is scoped to the exact vehicle/range.
  Its literal response contains vehicleId, range, items, reviewRequired,
  unselectableCount. Each selectable item contains only the existing public
  tripId, opaque handle/expiry, and summary (canonical UTC start/end,
  nullable bounded warehouse labels, nullable rounded distance meters).
  The summary comes from the already exact verified group, checked against
  ledger timestamps including sub-millisecond equality; no extra raw reads,
  coordinates, driver data, evidence or ledger/command IDs. Missing/invalid
  required times and identical human summaries are nonselectable and counted
  without an identifier or handle. Ambiguous source is neutral review; no
  invented label/distance. Reserve recomputes the same selectable set;
  never submit summary data as intent. Header/role/gate/key/expiry remain
  authoritative as before.
- Health exposes neutral mode/revision and legacy clear capability only when
  active. It is not a management handshake. Current authorized admins call
  `GET /api/gps/:vehicleId/route-commands/capability?range=recent|older`:
  exact vehicle/range, `contract:opaque-v1`, active or drain mode,
  `canMutate` (active only), `canRecover:true`, neutral pending and
  gateRevision. The route schema/role and actor/session/vehicle are rechecked
  in that operation's authoritative transaction; off/unknown/altered return
  503. Ordinary authorized list/detail return only the neutral
  routeProjectionContract (legacy-v1 or suppression-v1); list echoes the
  actual normalized range. They never return management IDs or revisions.
  GP reader stores only a non-sensitive global proof and isolated per-read
  durable intents before eligible requests while proof is absent. A successful
  same-request verified legacy/unmarked response may retire only its own
  intent; a proven pre-response failure or exact early auth denial may also
  retire that request's intent. Timeout, malformed/ambiguous response, failed
  proof storage or a crash leaves an unresolved intent. A later legacy response
  cannot clear another unresolved intent; verified suppression establishes
  the definitive marker. The reader explicitly shows unavailable rather than a
  false empty history. Keep OFF bridge short, do not instruct users to bypass
  the guard or erase app storage in order to restore legacy access.
  After a terminal own receipt the client may retire the local command only
  on a fresh matching suppression-v1 list with verified effect and no
  pending/review ambiguity. Per-operation gates remain authoritative.

## Operator-only preparation (not executed here)

The application runtime principal must be a restricted DML role: no
superuser/CREATEDB/CREATEROLE/replication/BYPASSRLS, no ownership or membership
in reviewed object owner roles, no schema/database CREATE, no TRIGGER or
journal/ledger/fence DELETE/TRUNCATE/grant options. It must have ordinary
app DML/sequence usage and GPS history DELETE for the fenced clear only.
Controlled migration principal is distinct and explicitly verified.

The route migration CLI is never called by bootstrap. On a separately
authorized direct migration connection only, with an explicit target and
operator, run `npm run migrate:route-schema -- --apply-route-schema` under
backend with:

- `ROUTE_SCHEMA_MIGRATION_DATABASE_URL`: direct migration connection, not
  the runtime pooler DSN; provide securely and never print it.
- `ROUTE_SCHEMA_EXPECT_DB`, `ROUTE_SCHEMA_EXPECT_SCHEMA`,
  `ROUTE_SCHEMA_EXPECT_OPERATOR`: exact intended identities.
- `ROUTE_SCHEMA_MIGRATION_CONFIRM=APPLY_REVIEWED_ROUTE_SCHEMA_224`.

CLI checks the exact three reviewed migration file hashes, strips only
their outer transaction delimiters, and applies all three atomically
under exclusive route advisory coordination. Partial/altered schemas
are not auto-repaired. Runtime writes acquire the shared route advisory
gate then users/reviewed tables in deterministic order in the same transaction.
The table locks cannot police an unrelated privileged function replacement:
only the controlled migration principal may perform DDL, with all old
instances drained/replaced first, and verified function/catalog digests.

## Required rollout and rollback gates

1. Verify integrated candidate full CI/E3/PG16+18, client capability and
   actual role/admission tests. Deploy the same compatible OFF bridge first
   only after explicit release approval, verify no old raw-clear instances
   remain. No automatic route migration on startup.
2. Before any production migration, separately authorize and verify a fresh
   encrypted logical backup/checksum/restore rehearsal on PG18 and current
   PITR window. Existing stale rehearsal branches are not current backups;
   no new Neon branch cost is implied. Do not copy real data into tests.
3. Apply explicit reviewed migration, verify exact catalog/functions and
   restricted runtime role, start verify+drain; confirm ordinary history,
   health/ingest and recovery. Enable ACTIVE only after separately verified
   compatible 3GF client and release gates.
4. Rollback after any journal/ledger write retains all schema, tombstones,
   projection and fence. Use the same compatible drain binary, never the
   old raw clear or unprojected list; do not delete pending/terminal records,
   recreate a command on timeout, or silently resume legacy writes. Keep
   recovery available to current authorized admins; exact pending/foreign
   neutral statuses only. If schema/projection cannot be verified, route
   operations fail closed until reviewed recovery.

No production data, roles, backup, migration, deployment or release have been
executed by this draft.
