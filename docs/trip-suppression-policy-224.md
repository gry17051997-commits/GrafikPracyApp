# #224 isolated derived-trip suppression policy (not enabled)

This branch is a pure policy + synthetic tests only, based on GP main
`c2a10bd684d0738ff990d5ef96ae40ca1eeb9101`. No new route API, database table,
client feature, deletion/clear/export action or release metadata exists here.

## Contract with current segmentation

`buildTrips()` creates trip IDs as `trip-firstPointId` and can rederive a new
group when late GPS points, driver attribution, geofence/config or window
boundaries change. Its public list omits points, and details above 40,000
points are explicitly omitted. This policy accepts a complete ordered detail
group only: `vehicleId`, `id`, `pointCount`, `startedAt`, `endedAt`,
`points[].id` and `points[].observedAt` must agree exactly. Positive bigint
point IDs are ordered without JavaScript Number conversion, including same-time
ties. UUID and canonical ISO values are checked. The identity contains no
coordinates and is scoped to the vehicle. Ordered membership gives a stable
SHA-256 digest; the separate selection digest binds completion and
coordinate-free display/assignment metadata.

The server must establish that a group is not clipped by the 120k bound,
30-day split or 400-day retention window. That evidence does not exist in the
current public DTO. `boundedGroupVerified:true` is an explicit **trusted
server-only prerequisite**, not a client field and not an inference from the
point count. Without it or without full membership the policy rejects. A
future integration must derive it from a bounded authoritative segmentation
snapshot; do not simply set this flag to true. A range rollover does not change
membership identity, but confirmation belongs to the current range.

## Eligibility & recomputation

- Only a fresh selection of a verified completed group is eligible.
  `recent_open`, `historical_unconfirmed` and contradictory legacy completion
  labels are refused. User-selected historic unconfirmed entries require a
  separate explicit design, not an unsafe override of this guard.
- `EXACT_MATCH`: same vehicle, every ordered original member, unchanged
  assignment, and the same reviewed selection-summary fingerprint. A
  successfully stored suppression can continue matching after the historical
  range changes if these exact fingerprints remain unchanged.
- There is **no automatic contained/rederived match**. An interval plus even
  two unchanged outer anchors can enclose a distinct newly recognized trip
  with 100 new interior points. Without trusted lineage in the current output,
  every change to membership, including an apparently wholly-contained group,
  requires review. This includes late interior samples and split fragments.
- `UNRELATED`: a different vehicle, disjoint group, or ordinary neighboring
  group sharing exactly one outer boundary anchor. Do not hide these.
- `REVIEW_REQUIRED`: partial overlap/merged or extended group, changed
  point timestamp or driver/shift identity, any changed membership or reviewed
  summary (distance, duration, warehouse, completion, assignment), active or
  uncertain candidate, or malformed evidence. Do not automatically
  suppress this group. A mixed group requires explicit reconciliation;
  never claim the route is hidden merely because there is a tombstone.

Selection fingerprints are coordinate-free by design. They detect changes to
membership, completion and included summary metadata, not necessarily every
GPS coordinate correction with unchanged summary. A later API must re-read
and bind an authoritative DB/source/geofence revision inside its transactional
mutation gate before accepting a stale client selection, and independently
verify current admin/session, vehicle permission, explicit confirmation,
idempotency, audit and restore revision. There is deliberately **no**
authorized API call or DB write in this module. Membership evidence is
server-internal and must not be added to public trip list/detail payloads;
only an opaque client selection token is needed. Bound storage and work
before persistence. Do not raw-delete telemetry or filter raw points ahead of
segmentation; that can join unrelated journeys. Historical export and
confirmed scoped bulk clear will need their own snapshot/backup and separate
authorization tests. Neither is implemented here.

Eleven synthetic tests include the actual current `buildTrips` completed
outside-warehouse detail output; stale/mismatched context, clipped/incomplete
data, active/uncertain status, range rollover, late/split/mixed/group
assignment change, two unchanged outer anchors with 100 new points, identical
membership with a changed distance/duration/warehouse summary, exact bigint
order, adjacent/other vehicle, tampered evidence and absence of coordinates. The isolated policy uses no actual
user GPS or persistence.
