# Route command HTTP adapter — internal DRAFT HOLD (#224)

Stacked on independently reviewed #236 exact 85e1b6743d56d339c2466688f82ebe5aa51f9fc5. New mount function is **not imported in server.js**. Only localhost synthetic test binds routes. Existing GP1.70 API, history reads and legacy clear remain unchanged. No production migration/backup/deploy/real data.

All seven routes use required existing-style auth, admin, per-user rate and bounded slot middleware plus explicit readiness callback returning true. The fixture readiness uses the actual reviewed command-v1 inventory on isolated PostgreSQL. Production readiness, lock coordination and bootstrap are a separate integration gate; no passing mock is sufficient for production. HTTP parses strictly whitelisted JSON and query fields; actor derives only from authenticated profile and ephemeral bearer hash; no caller-supplied actor/digest/ledger anchor; no-store on all mounted responses. Internal proof/private source rows never serialized. Expected transient errors expose only error code. Unverified exceptions/results return neutral 503 and callers must reconcile the original command, never manufacture another key.

Paths under /api/gps/:vehicleId/route-commands:
- GET /pending: own pending summary or neutral pending boolean + null
- GET /:commandId: own status, unknown/foreign neutral 404
- GET /:commandId/preview?tripId=...&range=recent|older: short-lived session-specific proof
- POST /:commandId/reserve: explicit RESERVE_ONE_ROUTE_COMMAND, hide tripId/range/proofRevision or restore suppressionId/expectedRevision=1; server derives exact intent
- POST /:commandId/execute and /cancel: exact explicit confirmation, immutable terminal replay
- POST /orphan/cancel: neutral vehicle CAS and explicit CANCEL_ORPHAN_ROUTE_COMMAND, no foreign command ID or intent

Recovery is GET pending/status for same actor on current session; do not assume GET/HTTP failure means terminal and do not retry with a different command UUID. Expired prior preview cannot be reused by a different session to admit a new reservation. The original verified adapter/storage semantics remain unchanged. Foreign owner only sees neutral pending; orphan cancel requires proven inactive origin under actual locks.

Local 5/5 handler tests, synthetic real HTTP Express + PostgreSQL test added (requires CI, not verified locally). Fixture attempts auth/role/rate failures, injected fields, cross-session proof rejection, ignored reserve ACK plus second app/pool recovery, private foreign lookup denial, exact execution/replay/restore, orphan fence, original retry after cancellation, unchanged GPS counts, altered catalog refusal. This is not a user-visible capability. Next slice after independent scoped QA: neutral RR projection, same-vehicle legacy raw-clear fence under post-lock fresh view; then reviewed migration bootstrap/production readiness, client recovery and end-to-end gates.
