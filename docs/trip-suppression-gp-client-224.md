# #224 GP single-route reversible client — isolated draft, not mounted

Base: independently reviewed central draft #228 exact
1a7c1bb6f152724d45065fe9240c7498520b786a (CI 4/4; isolated PostgreSQL 200/200,
app 365/365). This PR changes **only new files**. It is not a user-visible
feature yet; TripHistoryPanel, API client, App, test scripts and #229 files
are deliberately unchanged. No raw deletion, legacy bulk clearing, export
or release/version changes. No production data. Later coordinated integration
and final rebase/independent QA are mandatory.

## Adapter and dialog
- `tripSuppressionClient.mjs`: injected existing central API transport,
  session token reader, idempotency ID generator and clock. The named
  `openGpTripSuppressionClient(user)` wrapper in `TripSuppressionDialog.js`
  uses existing `api`, `API_TOKEN_KEY`, AsyncStorage and existing non-secret
  UUID generator. No new dependency, token storage or separate auth source.
  Verify admin UID/role/disabled via current `/me`, bind every request to
  the exact same token before and after the network result. Reject role/
  session/scope changes; never return stale identity data to a new session.
- `readList({vehicleId,range})` validates exact vehicle, unique trip and
  ledger identity and actual server suppressionRevision/review metadata.
  Only latest request for scope wins; loading/error invalidates old local
  authorization. `readDetail(scope,tripId,{suppressionRevision,matched})`
  passes the current revision, checks exact list/detail route identity,
  summary and point count. Old API missing revision/management is unavailable
  for this feature, not silently assumed empty.
- `prepareHide(scope,tripId)`: fresh authoritative list + detail and server
  preview, completed status and exact vehicle/trip/range/start/end/count
  match; opaque proof, expiresAt–snapshotAt <=5 min, local conservative
  wall+monotonic age. Global REVIEW_REQUIRED blocks new hide until review
  resolution; restore still available. Expired/rollback/stale intent cannot
  revive. Public intent is immutable; only internally retained command may
  submit with explicit `{confirmed:true}` and current list revision.
- `prepareRestore(scope,suppressionId)`: fresh active ledger management entry
  and revision 1, exact scope, short local confirmation lifetime; restore
  sends CAS expectedRevision and explicit acknowledgement.
- Single POST suppress/restore only; no DELETE, point patch, raw clear,
  optimistic route removal or local state filtering. Bound wait 20s, never
  assume an ambiguous POST failed or abort a possibly committed operation.
  Unknown outcome explicitly permits same intent/key/body or same restore CAS
  after confirmation (including expired preview, server idempotency resolves
  existing commit or rejects stale proof). 409/410/404/400 known rejection
  requires fresh read/preview; no automatic retry or new UUID. Explicit
  ROUTE_IDEMPOTENCY_CONFLICT is distinct: read-only reconciliation of current
  list/management, never return to new confirmation in that dialog, never
  silently mint a fresh key or retry POST. ROUTE_SUPPRESSION_LIMIT explains the
  active limit (16) and offers closing toward existing management/restore.
- Confirmed mutation is separate from list refresh. If refresh fails, display
  confirmed-but-view-stale and offer read-only retry. If selected route remains
  visible or review flag returned, do not claim hidden. Only server-authoritative
  refreshed list has effect on parent UI.
- `TripSuppressionDialog`: Polish accessible explicit **Ukryj trasę /
  Przywróć trasę**, route ID and dates, points count, retains GPS explanation,
  no permanent-deletion language. Admin-only visibility. In-flight/stale
  callbacks keyed to current actor/vehicle/range/action/intent; duplicate taps
  blocked. Uncertain/conflict close asks parent for refresh; limit close
  opens active management for restore. onMutationStart is **mandatory** and must be callable, synchronously
  returning literal true after invalidation BEFORE every explicit submit/retry.
  Missing/nonfunction, undefined, any non-true value, exception or Promise
  stops the POST. A veto before ambiguous retry retains the same uncertain
  intent/key; no new preparation/retry until explicit valid guard. On integration
  it must invalidate all old export/list/detail proof and reject stale scope.
  No automatic POST.

## Later integration after #229 exclusive scope is released
1. Keep regular employee/locator history reads working. Mount hide/restore
   controls only for actual active admin and central capability available
   (server health flag and verified list revision); old API/unknown response
   disables controls without breaking ordinary history read. New component
   receives `visible,user,vehicleId,range,tripId` for hide, or
   `mode="restore",suppressionId` from server management list for restore.
2. Keep the current list revision with the same vehicle/range/context epoch.
   For admin reads use the adapter `readList/readDetail` or reviewed equivalent
   additive API wrapper; pass `suppressionRevision` to details. 409 stale and
   410 hidden must invalidate old detail, refresh the same authoritative list,
   not display local empty history or erase raw GPS. Regular-role reads should
   also honor 409/410 when integrated with additive revisions; no role expansion.
3. `onSnapshot(snapshot)` is only called on a verified server refresh.
   Apply it only when actor/vehicle/range and current request epoch match.
   Replace list and management rows/revision together; recompute statistics
   from fresh server list. If the selected trip is absent, clear stale detail/
   matching state; if still visible/review, keep it and re-fetch its detail
   at current revision. Never infer a successful hide from the response alone.
   `onRefreshRequested` and `onClose({needsRefresh,vehicleId,range})` request
   latest server read. Do not retain route proof or idempotency data across
   account changes; after unmount/restart read authoritative ledger/list before
   any new action. Export #229 proof must be invalidated synchronously when
   any mutation/refresh begins; do not export old stale list.
4. Present active server `suppressedRoutes` management IDs with restore; global
   review can include an item outside selected date range. A confirmed restore
   may not make a trip visible within current range; dialog explains this.
   For future multiple/full history clear use a separate reviewed reversible
   manifest/snapshot flow. Do not call existing legacy raw clear.
5. Add new standalone test file to package test script only during integration
   (explicit script currently does not discover it); run all app/central tests,
   actual WWW/Android emulator and physical-device verification after normal
   release gates. Rebase preserving both #229 and #228 independent test hunks.

## Exact mounted integration gate (prepare only; not executed here)
Reference #229 source candidate d577d28a2a17725ddb02d83408d0ebfcc0aafc07,
TripHistoryPanel.js blob 75d01ed95b60fd983e7a4754bbda59d567d52841,
LiveLocationDashboard.js blob 9882fc2da32ecfd7326b533daa90d313abb916d2,
package.json blob edf28c59b675450f4982c8d1ad1c583f78166210. Re-check actual
main after GP1.69 official and rebase; these are design anchors, not a permission
to edit the reserved #229 branch.

### Mount and epoch contract
- LiveLocationDashboardSession already has cloudUser and is remounted by
  [uid,role,personKey]. Pass cloudUser to its sole TripHistoryPanel mount;
  preserve fleet selection revision key. Extend panel contextKey with exact
  actor identity/role/disabled plus vehicleId/historyRange; authorization and
  detail sequences must invalidate actor/range/vehicle changes before callbacks.
- Existing apiGetGpsTrips/Trip discard additive list revision and plain-detail
  wrapper. Add new read-only projection view wrappers in apiClient (future
  integration, do not break old exported return shapes/callers). Validate same
  vehicle + exact trip, server suppressionRevision/review; admin management
  only. Non-admin reads still work with old API; old/missing capability cannot
  enable hide/restore. Pass current revision in both matched/plain details;
  current 409/410 closes outdated details and triggers same-scope fresh read.
  Capability requires central health advertisement + verified admin list metadata.
- Parent holds authoritative current rows + management + revision atomically
  under context/authorization/selection epoch. Mount dialog as sibling of
  detail modal, independent immutable selected ID; do not bind it to a stale
  mutable selected row. Opening dialog invalidates any export authorization
  synchronously and marks action pending. The mandatory onMutationStart hook
  checks actorId,vehicleId,range,tripId,mode and exact current scope; stale =>
  return false. For valid action set pending ref, null exportEvidenceRef.current,
  increment exportRevisionRef.current and authorizationEpochRef.current (or a
  dedicated request epoch uniformly checked by all loaders), increment
  detailSequenceRef.current, clear stale matched/map/edit authority, mark export
  pending, then synchronously **return true** (not undefined/Promise). Missing
  or any other result is fail-closed in the dialog before a POST; repeat this
  for every same-key retry. Never splice/filter tripRows optimistically. The modal remains
  independently mounted if detail is closed. No old list/detail response may
  reauthorize a stale export or overwrite the new rows; suspend or queue polls
  while mutation/uncertain/reconciliation is pending, preserving the existing
  inFlightEpoch/queuedManualEpoch protections.
- The #229 panel's exportEvidenceRef, exportRevisionRef, exportViewRef,
  authorizationEpochRef, tripContextRef and exact rows identity/60s wall+mono
  guard must remain intact. onSnapshot requires current actor/context/action
  generation and exact scope, else throw (dialog retains read-only refresh or
  reconciliation). Replace authoritative trip list and management/revision;
  recompute filtered statistics from that list. Never mint export evidence from
  dialog snapshot (its capture time does not equal panel's own request start).
  Keep export unavailable until **new own loadTrips(true)** captures
  activityStarted before request, is latest under post-action epoch/revision and
  succeeds after no pending/queued refresh. On close even after stale/uncertain
  outcome, clear pending only for matching epoch and schedule same-scope own
  refresh; showSuppressedRoutes opens management. If a candidate reappears with
  review, show it and current details; do not hide locally. Never call raw-clear.

### Required actual mounted UI RED/GREEN tests (extend existing Babel
### tests/trip-stops-ui.test.js harness after exclusive reservation)
1. Pass real current cloudUser through sole LiveLocationDashboard mount. Admin
   sees one hide action for completed selected trip and active ledger restore;
   employee/locator/disabled or old/missing capability see no mutation controls,
   ordinary history still reads, no POST. Actor swap/unmount during request
   drops old response and management rows; verify no snapshots/CSV leak.
2. Actual synthetic list A,B revision R, detail A R, preview A exact. Opening
   dialog sends only fresh GETs. Press hide exactly once; before resolving POST
   A/B list remains unchanged (no optimistic delete), mutation hook has nullified
   export evidence/request epoch and stale details. Server ack + authoritative
   list B revision S => list and filtered totals only B; A detail/maps/points
   editing no longer accessible; warehouse events unchanged. New selected B
   matched/plain detail query includes S. Closing schedules fresh own list read.
3. Begin auto/manual list or detail/reload under old R, then explicit hide or
   restore under new action epoch while old promise is pending. Resolve old
   data after authoritative S: it must neither replace rows/revision, repopulate
   detail, reauthorize export nor change access state. Repeat for vehicle, range,
   actor/role change and unmount. Old UI callback cannot mutate new target.
4. Begin Android SAF confirmation or web file save while export evidence R is
   valid; hold picker and a subsequent list response. Open/confirm suppression
   or retry ambiguous same-key write; resolve old picker and responses in both
   orders: no CSV write/download under old authorization. New own latest list
   success restores export only from new visible rows with same filter context,
   no hidden rows or stale metrics. Preserve all #229 auto/manual queued,
   revocation and 60s expiry/clock rollback tests (no relaxation).
5. 409 ROUTE_SELECTION_STALE or ROUTE_PROJECTION_STALE and 410 TRIP_SUPPRESSED:
   close stale detail, show honest error, refresh same vehicle/range, no repeat
   POST. 409 ROUTE_IDEMPOTENCY_CONFLICT opens read-only reconciliation; count
   same/new keys, no second POST until user deliberately opens a fresh dialog
   after inspecting authoritative list. ROUTE_SUPPRESSION_LIMIT directs user
   to active management; no second hide. Restore active ledger CAS revision1,
   authoritative new list; if old route absent due range, UI does not claim visible.
6. Ambiguous network/timeout: exact same key/body or restore CAS only via
   explicit retry with the mandatory callable synchronous true guard; exercise
   missing/nonfunction/undefined/false/throw/Promise on initial and retry; no
   POST and uncertain same intent preserved after retry veto. Export stays
   revoked until verified read. Confirmed ack but
   failed list read: no local deletion, honest confirmed-but-stale state,
   read-only refresh, never repeat mutation. Relevant changed route review/
   mixed context visible and flagged, never removed locally.
7. Static/actual adapter contract: only /suppression-preview, /suppress,
   /trip-suppressions/:id/restore plus current GETs; no DELETE/PATCH/raw clear,
   no new storage of token/proof, no admin data leak to non-admin. Preserve #229
   existing release-gate assertions and #228 additive warehouse/identity tests.
8. Package hook (after rebase): append tests/trip-suppression-client.test.mjs
   to existing explicit npm test script after tests/visible-trip-history-export.test.mjs;
   preserve all preceding paths. Run standalone suite then actual total npm
   test, real isolated PostgreSQL central suite, CodeQL, workflow validation,
   WWW/Android emulator E3 and later official physical-device checks. No live
   GPS deletion or test account mutation outside isolated synthetic fixtures.

## Actual author evidence
Standalone new tests designed before adapter implementation: RED 9/9 against
unimplemented baseline, GREEN 18/18 initial actual Node+Babel execution with mocked
transport and real compiled JSX, including duplicate taps, scope/actor changes,
stale callback, timeout/late response/same UUID, 409 refresh, restore CAS, and
confirmed write with failed refresh without second POST. Local read-only
environment in-memory exact source (no repository filesystem writes); existing
Babel compiler and React-compatible hook fixture. No live server/device calls.
Targeted P2 final regression RED8 on old exact3477 (17/25 pass) → GREEN25/25 real Node+Babel,
including explicit limit/restore direction, conflict read-only reconciliation
(no second POST or fresh key), synchronous export invalidation hook failure/
false/async stops POST, failed parent apply permits read-only reconcile again,
and actual dialog/parent export authorization seam invalidates synchronously
before pending POST without optimistic list removal (not mounted panel proof).
Independent P1 guard follow-up: actual RED2 on old exact bf5ad (24/26)
→ GREEN26/26, including missing hook and every invalid acknowledgement on both
initial and uncertain retry; no POST/new key, same intent preserved, explicit
true can then reconcile. Scope dialog/test/docs only.
Standalone command from GrafikPracy_Final:
`node --test tests/trip-suppression-client.test.mjs`.
This isolated PR does **not** make new tests part of existing package script.
