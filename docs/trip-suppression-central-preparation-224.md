# #224 central reversible single-route suppression — DRAFT HOLD FOR QA

Stacked on GP1.68 #223, exact reviewed #225 policy; independent boundary P1
correction 5acef5442b65539541086c48e261c6d040f9ab2e remains intact. No UI, export,
full-clear replacement, version bump, production data or release. Actual
single-route API and projection now exist in this draft; do not merge until
isolated PostgreSQL, independent QA, client acceptance and legacy transition
decision.

## API
- GET /api/gps/:vehicleId/trips/:tripId/suppression-preview?range=recent|older
  admin-only, current active session and active vehicle rechecked in RR READ
  ONLY. A CONFIRMABLE response contains opaque proofRevision, expiresAt (at
  most five minutes), trip/vehicle/range, start/end/count/status, never internal
  membership or source hashes. Errors distinguish unavailable/uncertain/bounded.
- POST /api/gps/:vehicleId/trips/:tripId/suppress with JSON
  {range,proofRevision,idempotencyKey:UUID,confirmation:"SUPPRESS_ONE_ROUTE"}.
  Existing explicit admin and session authorization, bounded writer limiter,
  SERIALIZABLE transaction, session/user shared row locks and vehicle update
  lock (NO KEY UPDATE, compatible with ordinary foreign-key key-share). Re-derive trusted preview before one ledger insert. Confirm actor,
  session, same vehicle/trip/range, exact contiguous group source/geo/generator, exact group
  membership/summary, active ledger plus monotonic all-audit COUNT/SUM(revision) generation (including restored records), and current/previous 150s time bucket.
  A stale or expired proof requires refresh. The key is the ledger UUID;
  same actor/request returns row result even after timeout/restore, differing
  request conflicts. Partial unique active vehicle+anchor guards duplicates;
  serialization/deadlock/unique conflicts use bounded fresh retries.
- POST /api/gps/:vehicleId/trip-suppressions/:id/restore with
  {expectedRevision:"1",confirmation:"RESTORE_ONE_ROUTE"}. CAS revision and
  paired restorer/timestamp update in same transaction; duplicate restore by
  same actor returns current state. Never deletes ledger, raw GPS, current
  telemetry or warehouse stays. Existing restrictive creator/restorer FKs
  and #223 dependency inventory remain intact.

## Projection and limits
Targeted proof is intentionally conservative and no longer scans/proves the
whole retained vehicle history. The ordinary current list/detail window (same
readTripHistoryRows, 30/400-day, up to 120k raw rows) is segmented once for
selected candidates. A server-owned callback captures actual explicit identity
reset with immediately adjacent trusted raw predecessor and first member, actual
verified arrival dwell witness, and actual explicit dwell closure (different
warehouse or measured outside-origin; identity/gap/open-tail flush not enough).
The same RR/SERIALIZABLE snapshot then queries every raw row between exact
PostgreSQL (observed_at,id) left predecessor and the later of closure/arrival
witness, LIMIT 20,001. No other retained raw points are read for proof. The
bounded window is resegmented independently; require exact same witnesses, full
metadata and all ordered membership as current ordinary list/detail. Coarse and
invalid points in context are included in revision; missing/clipped boundaries,
malformed source, active/uncertain status or >20k *target context* fail closed.
Bigint IDs outside safe numeric range or distinct sub-millisecond timestamps
with same segmenter millisecond are unverified, including boundary ambiguity
checked by exact SQL. Equal exact timestamps use consistent safe numeric IDs.
Internal group digest hashes exact ordered raw records from left through later
right witness. Both source_snapshot_revision and group_source_revision now
refer to this verified group-scoped snapshot; the old name is retained for
schema compatibility. Unrelated earlier/later arrivals do not stale preview or
resurface a valid suppressed group, even when vehicle retained history exceeds
20k. Relevant raw corrections, geofence/generator changes, changed membership/
summary or boundary stay visible with suppressionReviewRequired; changed or
mixed resegmentation is never automatically hidden. Internal membership is
materialized only for at most 16 active selected IDs, not every public trip.

List/detail share RR source, geo and suppression reads; list removes exact
confirmed groups *after* segmentation, so list-derived stats exclude those
groups and warehouseStops are untouched. Hidden detail returns 410; optionally
pass list suppressionRevision to detect changed projection with 409. Admin list
also returns active ledger management IDs/revisions for restore (no raw
membership). Existing clients can ignore extra fields. No raw history/current
endpoint edits. Unverified projection resurfaces with review flag, not silent hiding; target
scope solves the prior whole-retained 20k scale blocker for supported visible
routes. Still conservative limits: actual ordinary legacy 120k/400-day window
may clip a very large or out-of-retention group; unsupported left origin/closure
or >20k target context remains review, no claim of indefinite archival visibility.
Independent actual PostgreSQL and performance QA, client UI and reversible bulk
legacy transition remain required before release. List/detail revision includes monotonic
all-ledger generation even when active ledger returns to empty, preventing ABA
and stale distinct-key re-suppression. Audit is never deleted by these routes. At most 16 active records per vehicle at
this stage; never claim all-history clear.

Existing legacy admin raw bulk clear is restored **byte-exact** from GP1.68
with original health capability; not invoked in this work and not considered
safe replacement. Do not ship until owner-approved reversible scoped bulk
replacement/transition is reviewed separately; no silent 409-only regression.

## Verification
Actual author local synthetic service and projection tests, old preview and
route regression tests (isolated in-memory Node with exact source); local PG
unavailable. Dedicated synthetic local PostgreSQL HTTP test extended to cover
admin/nonadmin, stale selection, duplicate simultaneous idempotency, exact
list/detail, late correction review, restoration/audit and unchanged raw GPS.
New actual regression inserts 20,001 unrelated synthetic raw rows after a valid
preview and confirms original proof remains current, list/detail stays hidden,
ABA/restore audit and relevant correction visibility retained; no fixture deletion.
Existing backend-check CI additionally provisions only its own postgres:16
grafik_pracy_test fixture on localhost, matching pre-existing PR validation.
No production DB/secrets; actual CI results and independent review required.
