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
