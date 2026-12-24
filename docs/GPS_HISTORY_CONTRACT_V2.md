# GPS historical identity v2 — proposal, not deployed
Baseline #191 2bdd3a19465d4def8851908154a1338a096b67d9. QA-GPS-001 remains open.
Current assignments have created_at, updated_at and active; updated_at is not proof of an historical end. gps_history has vehicle-scoped point_id, no proven phone/assignment identity. Never infer historical identity from current assignment or backfill guessed periods.

## Contract
Authenticated stable phone identity, immutable pointId, explicit observedAt, expected vehicleId and assignmentId captured at observation. Missing or ambiguous context must not produce a positive ACK. Resolve exactly one proven half-open interval [valid_from, valid_to) for that phone and vehicle; reject overlaps, gaps, mismatches and invalid clocks. Authorization to ingest historical data is separate from historical ownership; revoked devices must not be accepted.
Use durable unique (phone_id, point_id) identity for v2. Check prior committed identity and canonical payload before resolving new inserts. Exact retry returns original vehicle, assignment and observedAt; conflicting payload returns 409. Never reassign a retry to the current vehicle. No success until commit. Retain identity across history retention/clear according to an explicitly reviewed retention policy; do not silently resurrect cleared points.
ACK v2 explicitly includes version, ok, pointId, vehicleId, assignmentId, observedAt and accepted/duplicate outcome. Client must verify all fields before dequeue. 409/429/5xx are not ACK. No v2 client integration until server contract verified. Legacy successful response shape stays compatible; legacy ambiguous historical writes require a separately tested fail-closed policy, not guessed attribution.

## Storage and rollout gates
Additive nullable provenance for existing history; no inferred backfill. New authoritative assignment periods recorded transactionally with consistent lock order for assignment changes and ingestion; no overlapping phone or vehicle periods. Establish a verified cutover boundary for current assignments, not retroactive fabricated intervals. Preserve old records. Review deletion/cascade and admin edits against immutable ingestion identity. Migration rehearsal on disposable PG with old schema/data, repeat migration, rollback application compatibility and backup/restore. No production migration authorized by this document.

## Acceptance matrix
- A to B at t: sample t-1 for A accepted only with proven historical context; t belongs to B; old retry returns A and does not update B.
- A to B to A, gap, overlap, missing provenance, mismatched vehicle/assignment, revoked phone, invalid/future clock; reject ambiguous inputs without mutation.
- Concurrent assignment transition and ingest in both lock orders; concurrent identical/conflicting retries; lost response after commit; history/current/identity/phone/commit failures roll back together.
- Late A sample never rewinds newer A current or updates B; driver/SP3 logic uses historical vehicle context; verify old and new shifts.
- Legacy client explicit/omitted timestamps and pre-cutover queue; no silent success for ambiguous samples. Old records without provenance remain unknown.
- Mixed synthetic valid/invalid traffic, multiple phones behind NAT, 429 retention/retry, bounded concurrency and wait; assess shared budget and multi-instance deployment. No production load test.
- Independent QA exact SHA, real PG HTTP tests, separate CodeQL check-run, migration rehearsal, physical Redmi A5 queue/restart and battery before full tracker release.
## Coordination
This is a proposed contract only. #137–140 remain untouched. #189/H1/H2 retain independent publication gates. No merge, deployment, APK or claim of QA-GPS-001 closure.

## Coordinator decisions: QA-TEST-002 / QA-TEST-003
These refine the proposal, not runtime behavior. The following acceptance cases supersede any conflicting synthetic oracle assumptions in #140; that draft remains unchanged pending coordinated implementation.

### Identity and indexes
Separate legacy unknown-provenance rows from proven v2 rows. Proposed partial unique legacy index (vehicle_id, point_id) WHERE phone_id IS NULL AND point_id IS NOT NULL; v2 durable ledger unique (phone_id, point_id), and matching unique history index for proven phone IDs. Do not remove the old global index until replacement constraints and transactional writers are verified together. A legacy writer must not bypass v2 collision checks during coexistence. Unknown legacy row with same vehicle/pointId as a proposed v2 insert: hold with 409 and no mutation unless independent evidence proves identity; no guessed linking. Distinct proven phones on the same car in nonoverlapping periods may use the same pointId independently. No automatic backfill.
PG acceptance: D on A then F on A, same pointId, two distinct history rows, two durable identities, exact retries return their own original ACK, no current rewind. Repeat with unknown legacy collision: 409, both tables and ledger unchanged. Rehearse index migration twice and rollback compatibility; old writer rollback must not run against incompatible indexes.

### Durable receipts and authorization
Check current authenticated device and ingest grant before exposing any receipt. Revoked or invalid device receives non-2xx without receipt disclosure. For an authorized exact retry, a complete durable committed receipt (canonical payload, original phone/vehicle/assignment/time and outcome) suffices even if history or assignment period has been removed. Return original identity with duplicate outcome, without recreating history/current. Conflicting payload: 409. Missing/incomplete receipt plus missing period: 409 hold. History clear must not silently erase deduplication evidence or allow resurrection. Receipt retention duration remains an explicit release blocker until maximum offline queue lifetime, privacy and clear/delete policy are agreed; no automatic receipt expiry in prototype. If receipts must expire, enforce a proven acceptance horizon or tombstone so expired retries cannot become new points.
PG acceptance: commit, clear history and remove period in disposable fixture while retaining receipt; exact retry returns original duplicate with zero writes, changed payload returns 409, revoked phone receives 401/403 without receipt, absent receipt and period returns 409. Verify no resurrection and no current mutation in every case.

### Compatibility matrix (proposed)
| Input | Expected |
|---|---|
| v2 explicit time and ID, proven period and grant | transactional acceptance or verified duplicate |
| v2 missing ID/time/assignment/vehicle | 400, no write |
| v1 explicit time and ID, proven unique period and grant | legacy ACK only after safe commit; ambiguous identity 409 |
| v1 missing ID or time | no guessed historical attribution; hold 409 unless separately proven safe compatibility policy |
| pre-cutover sample without proven period | 409 hold, no inferred assignment |
| v2 capability absent or downgraded | client retains queue; no silent v1 fallback |
Capability negotiation must explicitly advertise v2 support before sending; ACK version and all identity fields checked separately. Final wire format must be aligned with #140 before client integration. Clock tolerance, historical grants, receipt expiry and global lock order (assignment/rotation/revocation/delete/ingest) remain unresolved release gates. Test these explicitly before production. No change to current legacy endpoint in this documentation commit.
