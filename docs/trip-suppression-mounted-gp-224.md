# #224 GP mounted reversible single-route suppression — DRAFT HOLD

New integration branch from exact current main
`45ddeb06da65d8ce83674100034cfde455213231` (GP1.69 #229 merged;
official APK publication remains a separate coordinator gate). Includes the
independently reviewed central #228 exact
`1a7c1bb6f152724d45065fe9240c7498520b786a` and isolated client #230 exact
`d1d731c0011782337438e970595b64f009712ec7`. Their original draft refs remain
untouched. This note supersedes their older "unmounted isolated" status for
this branch only. No release/version metadata reset, no actual production
mutation, no legacy raw-clear expansion, no bulk history/file replacement.

## Integration
- Existing LiveLocationDashboard actor-keyed parent passes current cloudUser
  to its sole TripHistoryPanel mount. Panel context is actor UID/role/person/
  disabled + vehicle/range; prior requests/actor/vehicle/range callbacks
  cannot revive old list/detail, management or export state.
- Existing API wrapper return shapes preserved for old callers. Additive
  projection option keeps exact server suppressionRevision, review flag and
  admin-only active management entries; actual bound `/me` + session token
  before/after request, expected actor/role/person. Old API without projection
  metadata still supplies ordinary history; mutation controls remain disabled.
  Admin capability requires actual verified list metadata and central health
  `gpsTripSuppressionMutation:true`. Detail passes exact current list revision
  (matched/plain); stale 409/hidden 410 close old details and refresh same
  history, while normal legacy neutral/unconfirmed status behavior remains.
- Admin-only completed selected route action `UKRYJ TRASĘ W HISTORII`;
  `UKRYTE TRASY (N)` and active ledger restore. Review warns and blocks new hide;
  restore remains available. Actual independent #230 dialog requires callable
  synchronous literal-true parent guard before every submit/retry, exact fresh
  preview, explicit confirmation, idempotency, CAS restore. No local or physical
  deletion, no new raw point/legacy clear call, no automatic re-confirmation.
- Opening dialog and mandatory mutation-start invalidate prior export evidence,
  increment export/authorization/detail epochs synchronously, suspend old
  list/polls until action closes, and clear stale detail authority. Route rows
  remain unchanged until server-authoritative list refresh. Parent accepts
  dialog snapshot only for the current action/actor/vehicle/range/context/
  epoch and after mutation guard (identity/revision validated). Recompute
  visible list/driver/shift stats from server rows; no warehouseStops or raw
  history/current mutation. A review route remains visible if server says so.
- GP1.69 CSV path preserved, including exact rows/filter identity, queued
  manual/auto refresh, SAF/web authorization/60s wall+mono expiry, no claimed
  whole history. Dialog snapshot never mints GP export evidence or fresh
  liveness; closing action always triggers new own load with fresh request
  start and latest context/epoch before any export authorization. Pending
  old SAF picker cannot write using invalidated evidence. Existing #229
  version/strict release assertions retained byte-exact terminal hunk.
- Existing legacy raw bulk endpoint remains byte-exact as in prior official
  API, not invoked or exposed by this new feature. Owner-approved reversible
  whole-history snapshot/export+bulk transition is separate, not claimed.
  Central proof still conservative current 30/400-day visible window, explicit
  identity reset and dwell closure, <=20k contiguous target, active 16 cap,
  changed source/geofence/generator review; no indefinite/all-retained claim.

## Actual author verification
Actual Node/Babel in-memory exact sources, no live API or filesystem mutation:
- Mounted panel previous exact #229 RED6 new scenarios (61/67 pass),
  integrated 68/68 (all original 61 + seven mounted tests); separate additional
  actual compiled TripHistoryPanel AND actual compiled TripSuppressionDialog
  AND actual client adapter end-to-end synthetic hide/restore PASS (69 total).
  Real parent callbacks revoke export before POST, retain list until server
  response, validate revision, apply only authoritative snapshot and require
  new own list before export, restore CAS, actor/scope change, old API,
  non-admin, stale 409/410 and pending SAF authorization.
- context/API baseline RED2 (48/50), integrated 50/50 incl new exact session,
  health, old API, projection revision/detail mismatch and token swap.
- vehicle selection 12/12 incl sole cloudUser mount; exact isolated client
  26/26 retained, standalone package hook appended after existing visual CSV
  suite. Existing production-hardening route and context assertions targeted
  2/2; terminal 1.69 version test byte-identical. Actual additional stale detail
  during restore and paused poll regression, CSV one visible row vs unchanged
  pre-confirmation two rows, filtered route stats 2→1.
- Prior vetted backend actual isolated PG200/200, zero skips; actual new
  candidate full app/backend PG/CodeQL/workflow/E3 CI and independent QA
  required before any progression. No physical device or production writes.

Do not merge/release before GP1.69 official publication, fresh current main/
reservation and independent final QA, rollback and regular release gates.

## Independent HOLD targeted correction (mounted P1)
- Captured prior GPS editor and WebView messages now require the current selected/detail object, detail sequence, route projection revision, actor/scope/epoch and actual selected point membership; the API PATCH wrapper binds the expected administrator/session token and checks synchronous authorization immediately before dispatch. Ordinary authorized point correction still works; no changes to backend or raw GPS deletion.
- Ambiguous POST keeps the exact intent/key and disables close/new commands/export while unresolved. Retry 409/429 (including idempotency collision) does not establish the outcome of an earlier timed-out POST; only the same-key acknowledgement plus authoritative snapshot clears the hold. A normal list GET alone never clears it. A same-actor/vehicle dashboard marker survives child vehicle/range remount, and does not expose another actor's data. If a scope remount loses the private command object, this dashboard session deliberately remains blocked rather than invent a new intent. Process exit/logout durability and cross-client outstanding command reconciliation are NOT established by this client-only correction and require independent assessment before release.
- Actual mounted RED: old captured GPS editor dispatched 1 PATCH vs 0; old forged-member and same-actor/vehicle marker tests also failed. New mounted tests 10/10 and all 61 original tests PASS. Actual nested Babel panel+dialog+adapter RED old close enabled vs expected disabled, GREEN 1/1 delayed first POST timeout, conflicting retry, late commit, blocked export, same-key exact replay and restore. Actual context/API 51/51; isolated client/dialog 27/27; vehicle selection 12/12. Full candidate CI and independent QA pending. No production reads or writes.
