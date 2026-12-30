# #224 stacked CENTRAL preparation — mutation HOLD

This **non-mergeable preparation draft** is stacked on exact GP1.68 #223
candidate `6e02d391c693cd30a53aa2bcfd02202f17781d04`, adding the independently
reviewed #225 exact pure suppression policy from `d4b07d1594f9a9b7ccee25405be0794d45b99831`.
The original #223 branch is untouched. Rebase to official GP1.68 before
final QA. No version changes. No production data, actual deletion,
suppression/restore action, projection, export, UI or bulk replacement.

## Why mutation is held

Current public trip reads clip GPS source to recent/older 30–400-day windows
and up to 120,000 raw rows, with 40,000 point detail materialization;
the dedicated pool previously used default READ COMMITTED despite READ ONLY.
The API can edit existing GPS coordinates/speed without a source revision, and
late rows can change grouping despite earlier observation time. An exact
membership/summary fingerprint alone cannot detect all raw corrections.
A whole-vehicle source digest is appropriate for a short-lived preview but
**not** a persistent group identity: a new unrelated GPS fix would otherwise
invalidate the saved suppression. A persistent group source/context revision
must be designed and verified to avoid accidental resurrection or hiding
unrelated late/rederived groups. No safe transactional mutation or list/detail
projection is enabled until that proof, performance/concurrency review and
actual isolated PostgreSQL/HTTP tests are completed.

## Staging read-only proof

- GET `/api/gps/:vehicleId/trips/:tripId/suppression-preview?range=recent|older`
  is active-admin only, limited to 8 per minute per user and uses existing
  bounded shared trip-read slot. Revalidates the actual active admin/session
  and selected active vehicle inside a dedicated RR READ ONLY transaction.
  The acquisition verifies PostgreSQL local isolation/read-only settings and
  normal non-RLS/non-inherited source+geo relations.
- Dedicated `tripReadDb.read(work,{repeatable:true})` begins RR READ ONLY
  only for preview; ordinary list/detail paths preserve existing transaction
  defaults and responses. Bounded query budget and separate GPS read pool
  are unchanged. Acquire *all retained rows for that vehicle*, with
  `ORDER BY h.observed_at DESC,h.id DESC LIMIT 20001`. A 20,001st row or
  timeout/unverified source refuses proof; no partial grouping is considered
  complete. The cap is intentionally below current list bounds. No row
  writes/locks blocking GPS ingestion.
- Read transaction clock and actual SQL 30/400-day cutoffs, warehouse
  configuration payload+revision or explicit builtin-default case within
  the same RR snapshot. Canonical full source digest includes numeric PKs,
  exact temporal text, coordinate/quality/speed/driver/shift fields and
  point IDs internally, never serialized to client. A late point or edit
  changes the preview digest even if derived membership/summary did not.
  Geofence digest covers stored payload+revision; generator digest hashes
  actual code bytes of segmenter, timing, warehouse, #225 policy and preview.
- Segmentation is evaluated first against full retained input, then the
  actual current requested legacy window. Require verified completed group,
  no omitted membership, actual segmenter witnesses in **both** full and window
  groups: currently only a trusted explicit driver/shift identity reset with
  immediate valid raw predecessor and first member, plus actual first
  verified arrival-dwell witness. A skipped coarse/invalid raw predecessor or
  missing/clipped witness fails closed; other origin mechanisms are deliberately
  unverified until provenance is implemented. Exact full/window witness,
  membership and metadata agreement required. Use reviewed #225 policy to
  derive coordinate-free identity/selection fingerprints only after that
  comparison. Wrong vehicle/trip/range, uncertain/active status, clipped
  boundary, malformed source, unavailable configuration, or cap fails closed.
- The response is either an explicit refusal or **PREVIEW_ONLY** with
  `mutationEnabled:false` always; opaque `proofRevision`, selected
  vehicle/trip/range, start/end/count/status, and snapshot time. This is
  evidence for future integration, not a user-confirmation token, mutation
  authorization or saved suppression. No raw membership, coordinate, or
  internal source digest returned. Raw history and warehouse dwell reads
  unchanged.

## Staged empty ledger and legacy clear boundary

Additive idempotent `migrations/224-trip-suppressions.sql` creates an EMPTY
ledger at candidate bootstrap, with restrictive vehicle/creator/restorer FKs,
revision/restore pairing, selected anchor/endpoints and separate whole-snapshot
versus future **group** source revision. Evidence JSON must be constructed
server-only later, never accept client JSON. No insert/update/delete route or
projection references it. #223 exact schema inventory, trigger/FK inventory
and user-removal audit dependency checks include the new relation and its
non-FK evidence; no user deletion can silently erase or detach ledger audit.
Ordinary archival remains unchanged.

Both legacy vehicle-wide raw deletion routes retain admin auth but now return
409 `GPS_HISTORY_CLEAR_UPGRADE_REQUIRED`, and health explicitly does not
advertise clear/mutation capability. **Do not ship this temporary capability
regression** until replacement is implemented and approved. There is no bulk
clear or individual delete feature in this draft. This retires the dangerous
raw DELETE only in the held preparation branch.

## Next implementation step (not another isolated planning stage)

After official GP1.68 rebase and successful QA: make group source/context
revision stable for unrelated GPS arrivals while including all original group's
raw correction/stop/dwell evidence and segmentation context. Add an
authenticated short-lived server selection token with actual user explicit
confirmation, bound vehicle/actor/snapshot/source+geo+generator/suppression
revision, then transactional one-row ledger mutation with idempotency and
audit/restore; revalidate authorization and selected group against fresh
authoritative snapshot, and protect active/uncertain/mixed groups. Only exact
unchanged group/evidence is suppressed **after segmentation** across list,
detail and statistics, with explicit REVIEW_REQUIRED for changed source,
metadata, membership or boundary. Keep raw GPS/current and separate warehouse
stays intact. Add synthetic actual HTTP/PG concurrency, late arrivals,
same-summary corrections, restore, old clients/list/detail/statistics and
non-admin tests. UI, multi-selection/full clear and verified export stages
follow separately. Grok's #224 comment 8227158794 was read as unexecuted
advisory; the above specific decisions were checked against actual source.

## Evidence

Author TDD: initial 7 read-proof/actual segmenter/SQL mock/RR tests (RED 6 failures +
additional isolation setting failure before fix, GREEN 7/7); independent P1
reported arbitrary invalid raw predecessor; synthetic RED 3 added failures,
GREEN 10/10 after internal segmenter boundary witnesses. Existing segmenter
regression 50/50 and reviewed #225 policy regression 11/11 passed,
 2 actual
extracted route/ledger-inventory tests (RED 2 missing guarded route/migration,
GREEN 2/2); exact existing read pool synthetic tests 9 PASS (3 PG skipped),
existing list/detail synthetic tests 3 PASS (1 PG skipped), using exact
upstream source blobs and in-memory Node modules in the read-only environment.
New real isolated PostgreSQL HTTP test is added and syntax checked but is
**not executed locally**; no local PostgreSQL available here. CI must run
it against its permitted local test database, alongside #223 regression
and independent actual PG migration rehearsal on an authorized isolated
fixture before any further progression. No actual user data.
