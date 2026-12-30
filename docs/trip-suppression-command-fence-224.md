# #224 durable internal command fence — DRAFT HOLD

Base exact GP1.70 merged main 5fe2b817e8c20f041b8b70469ad345a6481e2363.
This is the bounded independent storage slice authorized in coordination
#136 START8230997631, following mounted #231 HOLD (logout/new process loses
the pending command; local in-memory marker is not a durable recovery mechanism).
No #228/#231 ref is changed. No public routes or client are mounted, no server
bootstrap runs this migration, no version or production data is changed.
The only copied #228 file is the vetted localhost PostgreSQL CI workflow;
production backend files from #228 are not mounted here because the route
proof integration is a separate gate.

## Internal contract

- One pending command per vehicle, UUID bound to actor/vehicle/canonical
  whitelisted exact hide intent (trip/range plus **server-derived stable selection
  revision**, not an untrusted client fingerprint) or restore ledger UUID/CAS and the original **server-derived trip anchor**.
  Distinct restore command key, never reuse the suppression ledger UUID.
  Canonical digest includes actor/vehicle and command ID. No coordinates,
  source membership, token, token hash or arbitrary request body stored.
- Internal caller must supply a trusted server proof verifier. It must derive
  the exact intent from independently checked source/geo/generator/revision,
  not echo client input. The storage seam verifies canonical equivalence and
  rolls back any verifier-side mutation; no command is created if unavailable.
  The actual integration of this verifier is **NOT** in this draft.
- Existing #228 lock order: current active admin user/session FOR SHARE,
  then active vehicle FOR NO KEY UPDATE, then command row. SERIALIZABLE
  transaction bounded retries/lock/statement time. Authorization uses the
  current token hash only in an ephemeral SQL parameter. Same actor with
  another current valid session can discover pending command and exact ID.
  Foreign actor receives neutral pending bool only; lookup of foreign ID
  returns generic not-found. A normal GET absent is not terminal proof.
- Indefinite fenced terminal states: committed, cancelled, deterministic
  rejected. Same-key replay returns the exact terminal outcome; no second
  execution, cancellation after commit returns committed, execution after
  cancellation returns cancelled. No pruning/TTL/DELETE/TRUNCATE; database
  triggers also reject identity mutation, terminal updates and row deletion.
  Privileged maintenance/DDL abuse is outside this internal protocol.
- Execute uses one supplied transaction query. Known deterministic rejection
  rolls back any effect to savepoint before marking rejected; unknown,
  transient/conflict/rate-limit or malformed acknowledgement throws/rolls
  back and leaves pending. Current admin/session rechecked before terminal
  commit. Callback must NOT independently commit or use another connection.
  Internal executor in tests only writes synthetic fixture table, not route
  or raw GPS tables. A future route integration must update actual suppression
  ledger/audit and terminal result in this exact transaction.
- Neutral gate revision = immutable command count + terminal count (monotonic
  create/terminal transitions, no ABA) and a single pending boolean. It must
  be read within the same authorized repeatable-read route projection, never
  expose per-actor intent to ordinary list/detail. Scope-specific generation
  separate from existing route ledger revision, so reservation does not stale
  its own source proof.

## Verification and release gates

Local actual Node in-memory source: initial pure contract RED0/4 (module
absent), GREEN4/4; additional stateful synthetic transaction-adapter
RED4/8→GREEN8/8 (not PostgreSQL). No local PostgreSQL binary available.
Genuine PG integration fixture requires GPS_TEST_DATABASE_URL localhost
/grafik_pracy_test, random isolated schema, two separate pools, migration
applied twice, ACK lost/new valid actor session, duplicate concurrent execute,
execute/cancel fence, transient/known-rejected rollback, immutable terminal
SQL updates/deletion/truncate blocked, monotonic gate and actor privacy.
CI uses isolated postgres:16 only (no secrets or production).
Requires full actual CI zero skips and separate independent QA before integration.

**HOLD: must not release this slice or mount unfinished HTTP.** Existing
#228 proof revision includes session tokenHash; replaying it with a new token
cannot establish exact identity. Design and independently test a separate
server-derived token-independent exact group/source/geo/generator fingerprint
validated at reservation and again at execution with current live auth
(no storing token hash and no bypassing proof). Restore CAS rechecked.
Add public API admission fence/recovery/cancel and list/detail neutral gate,
fail closed on absent capability/errors, confirm no unreserved release
endpoint; preserve old published behavior/legacy bulk decision. Resolve
disabled/removed original actor recovery without disclosing command contents
or allowing unauthorized execution. New migration catalog/FK/trigger hashes
and account removal inventory update and rollback rehearsal required before
server bootstrap; never drop ledger/terminal tombstones on rollback. Drain or
fence pending before downgrade. Actual GP/3GF client mounting across logout,
new process/other device, export freshness and physical tests remain separate.
No production migration, data, release or source GPS mutation.

## Targeted independent HOLD corrections

The first draft 7cf0b449 passed actual isolated PostgreSQL 172/172 but
independent QA showed that a session could expire during the vehicle lock
wait and still return private own read/replay status (five actual paths).
Final actor/session clock admission now occurs after row retrieval for
own pending lookup, own command lookup, existing reservation replay,
terminal execution replay and terminal cancellation replay. No result or
state is returned to the expired session; mutating paths retain their
pre-terminal authorization checks. New deterministic local adapter cases
reproduced all five 200 vs expected403 before correction. Actual PG fixture
observes a second connection waiting on the vehicle lock via pg_stat_activity,
waits for database clock expiry, then releases the lock, for all five paths.

Restore canonical intent now also requires the trusted tripId read from the
existing suppression ledger; the exact terminal acknowledgement must include
that same tripId, matching ledger UUID and CAS revision2. A wrong but valid
trip anchor cannot terminalize; any effect rolls back and the command remains
pending. The public caller must never supply this stable anchor as trusted
fact; the future server-side verifier derives it from that ledger record.
No authorization or proof bypass, no public API or migration bootstrap.

Local pure/adapter suite RED 7 failed before correction (five expiry, two
restore anchor), GREEN14/14 after. New actual PG regression requires fresh
real CI and independent QA. This is still an internal storage HOLD. 
