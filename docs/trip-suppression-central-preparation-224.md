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
  session, same vehicle/trip/range, whole source/geo/generator (even unrelated arrivals currently stale preview), exact group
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
Proof is intentionally conservative: entire retained source for this vehicle
<=20,000 raw points; actual explicit identity-reset predecessor, immediately
adjacent trusted precise first point and actual first verified arrival dwell
witness in both full and legacy 30/400-day requested window. Other origins,
clipping, malformed source, uncertain/active status, cap fail closed. Internal
group revision hashes all ordered raw records (including otherwise skipped
fixes, exact temporal text and raw coordinates/quality/driver fields) from
actual left predecessor through actual right arrival witness. New unrelated
outside-context data does not alter group revision; source, geofence or
generator changes, changed membership/summary/boundaries stay visible with
suppressionReviewRequired. No rederived mixed/contained group auto-hides.

List/detail share RR source, geo and suppression reads; list removes exact
confirmed groups *after* segmentation, so list-derived stats exclude those
groups and warehouseStops are untouched. Hidden detail returns 410; optionally
pass list suppressionRevision to detect changed projection with 409. Admin list
also returns active ledger management IDs/revisions for restore (no raw
membership). Existing clients can ignore extra fields. No raw history/current
endpoint edits. Due to conservative proof cap, superseding release work must
improve targeted boundary retrieval before claiming suppression stays effective
for indefinitely growing history; unverified projection resurfaces with
review flag, not silent hiding. This is a P1 scale/durability HOLD: group-targeted
proof is required before release. List/detail revision includes monotonic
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
Existing backend-check CI additionally provisions only its own postgres:16
grafik_pracy_test fixture on localhost, matching pre-existing PR validation.
No production DB/secrets; actual CI results and independent review required.
