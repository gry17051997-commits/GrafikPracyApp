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
  requires fresh read/preview; no automatic retry or new UUID.
- Confirmed mutation is separate from list refresh. If refresh fails, display
  confirmed-but-view-stale and offer read-only retry. If selected route remains
  visible or review flag returned, do not claim hidden. Only server-authoritative
  refreshed list has effect on parent UI.
- `TripSuppressionDialog`: Polish accessible explicit **Ukryj trasę /
  Przywróć trasę**, route ID and dates, points count, retains GPS explanation,
  no permanent-deletion language. Admin-only visibility. In-flight/stale
  callbacks keyed to current actor/vehicle/range/action/intent; duplicate taps
  blocked. Uncertain close asks parent for refresh; no automatic POST.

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

## Actual author evidence
Standalone new tests designed before adapter implementation: RED 9/9 against
unimplemented baseline, GREEN 18/18 actual Node+Babel execution with mocked
transport and real compiled JSX, including duplicate taps, scope/actor changes,
stale callback, timeout/late response/same UUID, 409 refresh, restore CAS, and
confirmed write with failed refresh without second POST. Local read-only
environment in-memory exact source (no repository filesystem writes); existing
Babel compiler and React-compatible hook fixture. No live server/device calls.
Standalone command from GrafikPracy_Final:
`node --test tests/trip-suppression-client.test.mjs`.
This isolated PR does **not** make new tests part of existing package script.
