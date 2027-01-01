# #224 isolated retained-history snapshot eligibility policy

This draft adds only a pure validator, synthetic tests and this note, based on
GP `c2a10bd684d0738ff990d5ef96ae40ca1eeb9101`. No API, query, storage,
GPS corrections, export/file save, clear, suppression mutation, schema, client
or release metadata is implemented. It is a stricter provenance gate upstream
of the separate CSV formatter: the formatter's structural checks remain
defense in depth, not a way to manufacture snapshot evidence.

## Why public history responses are insufficient

The current API reads raw GPS with a 120,000-row cap and 30/400-day history
windows; detail materialization has a 40,000-point bound. Segmentation is
recomputed from those raw rows. Concatenating independently segmented recent,
older or paged raw reads is not an immutable sequence and can clip/split/merge
groups. Neither public list nor detail DTO proves complete retained history or
group boundaries. The current schema also does not expose a server-owned
source revision that catches edits of existing GPS rows at the same high water.
The policy intentionally cannot turn any of those public responses into a
complete manifest. Future central integration must establish the actual proof
below before using it. This is not a promise of creating a complete history
file today.

## Trusted server-only input

`evaluateTripSnapshot({expected,proof,pages})` rejects absent/mismatched
context. All three inputs must originate from the backend, not client JSON
or client assertions.

- `expected` is the currently authorized selected-vehicle request context.
  Explicit `serverAuthorized:true`, `scope` (`whole_vehicle_history` or
  `visible_subset`), vehicle UUID and verified display registration,
  canonical UTC `asOf`, exact server-owned `sourceRevision` and
  `geofenceRevision`, and `highWaterPointId` (highest retained GPS row
  numeric ID **for this vehicle** at that immutable snapshot; '0' means no
  retained source rows). A late-arriving raw row with older observation
  time still changes high water; a coordinate correction to an existing row
  must change source revision even if high water did not move. The future
  server must obtain the revisions/high water from a trusted consistent view.
  Recheck all of these against the acquired snapshot, not against a client
  fingerprint.
- `filter` has exactly `kind,fromInclusive,toExclusive,driverKey,shiftNumber`.
  `all_retained` requires all other fields null, and only this kind can
  qualify for whole history. `started_at_utc` uses explicit half-open
  canonical UTC start-time inclusion (the complete group is not clipped);
  optional exact driver/shift filters, `UNASSIGNED` for blank driver,
  null for no filter. Missing shift is never inferred. The integration must
  translate the user's Europe/Warsaw day/range and filter selection into
  this precise contract and verify it; the current UI fallback rules are
  **not** silently copied.
- `proof` repeats the expected context and carries trusted server
  `snapshotId,segmentationRunId`. Only `COMPLETE_RETAINED_SEQUENCE`
  with `rawCoverage:all_retained`, `immutable:true`,
  `segmentedBeforePagination:true`, `retentionKnown:true`,
  `rawWindowUnclipped:true`, `allGroupBoundariesVerified:true`,
  `sourceCapReached:false` and `truncated:false` qualifies.
  A filtered sequence is selected from that same complete, presegmented
  retained sequence, not segmented from a clipped filter window.
  These literal fields are a contract with the future trusted server,
  never evidence on their own. Provide actual `rawSourceCount`, known
  earliest/latest retained observation timestamps `retainedFrom,retainedThrough`
  (both null only for verified zero raw rows), and authoritative derived
  `expectedRows,expectedPages`; ordering is
  `started_desc_ended_desc_anchor_desc`. A bounded query returning exactly
  its limit does not prove `sourceCapReached:false`. Unknown retention,
  window or group boundary must be refused rather than guessed.
- `pages` are ordered slices of this **one** materialized derived sequence
  with identical vehicle, filter, snapshot/run IDs, as-of/high-water and
  both revisions, explicit confirmed/nontruncated state, contiguous
  sequence, unbroken non-cycling cursor chain and terminal page. No page
  may be separately segmented. The server must sort full derived sequence
  newest first by start, end and exact bigint anchor before paginating.
- Each derived row must match that vehicle/filter, canonical endpoint
  timestamps within retained bounds/as-of, unique `trip-firstId` identity,
  and server-derived `sourceMaxPointId` (max numeric source row ID in the
  actual group) not above snapshot high water, with a verified whole
  group boundary. Neither field is currently supplied by the public DTO.
  Do not infer the maximum from the first-point trip ID, especially when
  late observations have larger IDs. Compute it inside the existing group
  derivation, before any 40k serialized detail cap. No raw membership or
  coordinates are returned in this eligibility result.

## Results and limitations

A positive result produces a deterministic manifest compatible with the
separate formatter's scope/count/page contract, plus bound filter, source/
geofence revisions, high water and segmentation run ID. `CONFIRMED_WHOLE`
means verified all **retained** routes; `CONFIRMED_FILTERED` produces only a
`visible_subset` manifest (`complete:false` in CSV semantic terms), even
when that filtered snapshot is complete. A verified empty full snapshot is
distinct from unknown/unavailable data. A nonempty retained raw snapshot may
derive no qualifying routes; authoritative zero is not an error. Bounds
above 20,000 routes/200 pages are rejected, not truncated output.

`TRUNCATED` and `UNCONFIRMED` always return null manifest, even before
formatting. Missing proof, changed source/geofence revision or high water,
mixed segmentation run, duplicate/unordered rows, cursor loop, mismatched
filter/vehicle, or uncertain group boundaries all fail closed. No result
authorizes a clear: `clearEligible:false` is unconditional. Later explicit
scoped clear requires a separately verified backup/export, user-confirmed
scope and counts, fresh mutation/session/permission gate, audit/restore,
active route protection, and concurrency review. This policy does not submit
any mutation or save an export and does not replace those checks.

Ten synthetic tests use actual exact current buildTrips detail output with
synthetic source membership (public detail alone is rejected), stale revision
and late-arrival scenarios, cursor loop/missing page, mixed segmentation,
ordering including bigint ties, wrong vehicle/range/driver/shift, unverified
bounds, truncated cases and verified-empty vs unavailable distinction.
No actual database state or user GPS is read.
