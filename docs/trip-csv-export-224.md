# #224 isolated authorized route CSV formatter (not integrated)

This draft contains a pure formatter, synthetic tests and this note only,
based on GP `c2a10bd684d0738ff990d5ef96ae40ca1eeb9101`. No client buttons,
central API handler, file-system save, export endpoint, archive/clear action,
schema, release metadata or real telemetry access is implemented.

## Trusted manifest and page contract

`formatRouteHistoryCsv({manifest,pages})` consumes **server-authorized,
confirmed** rows from a single vehicle and one authoritative snapshot.
It cannot establish authorization or prove database completeness itself.
Never forward client-supplied authorization or completeness assertions.
The future API must independently verify role, vehicle access, scope and
server session and produce the following internal evidence after querying
a single consistent view. The integration must additionally bind the exact
selected date range/filters and displayed selection to that snapshot; this
isolated formatter does not provide the selected-range API or authorization
contract and must not infer it from the date endpoints of exported rows.

- `manifest.serverAuthorized` true; `vehicleId` canonical UUID,
  `vehicleRegistration` verified display value; `snapshotId` an opaque
  internal snapshot ID; `snapshotAt` canonical UTC ISO string.
- `scope`: `visible_subset` with `coverage: visible_selection` and
  `complete:false`, or `whole_vehicle_history` with
  `coverage: all_retained`, `complete:true`, `truncated:false`.
- `expectedRows` and `expectedPages`: authoritative exact totals;
  `truncated` is an explicit boolean. A visible subset may report truncation
  or a further cursor but is always labeled **not full history**.
- Each ordered page: `confirmed:true`, same `vehicleId,snapshotId`,
  `sequence` contiguous starting at one, explicit `truncated,hasMore`,
  `cursor,nextCursor` (first request cursor null, terminal nextCursor null),
  and `rows`. An unbroken cursor chain and unique row IDs are required.
  Whole history must end at the terminal page and cannot contain any
  truncation, missing or duplicate page/route, or wrong-vehicle row.
  Contradictions produce an error without CSV.

The current 30-day and 30–400-day trip reads are bounded and do **not** prove
all retained history. Do not set these complete-manifest fields merely by
combining two existing API responses. The whole-file operation stays
unavailable until the authoritative retained-history snapshot and complete
pagination proof exist. The selected-vehicle `all_retained` label is not a
claim that every trip ever made was captured (GPS loss and retention remain
possible). Limit: 20,000 rows and 200 pages, above which the pure formatter
returns no file; later streaming must keep equivalent completeness semantics.

## CSV

A successful result contains deterministic `csv`, `scope,complete,rowCount`,
`mimeType` and a scope/time-qualified `fileName`. UTF-8 BOM, semicolon
separator, CRLF records, double-quoted cells with doubled embedded quotes.
Embedded Unicode and multiline text stay in their own cell. Formula-like
user-controlled approved text is prefixed with an apostrophe even after
leading whitespace/control or Unicode default-ignorable/format characters,
including U+00AD, U+061C, U+180E and U+034F. This is conservative protection,
not a claim that a real spreadsheet executed any formula. Generated numeric
metrics are nonnegative, decimal comma and no placeholder zero.

Whitelist only: scope label, UTC snapshot and trip endpoints, vehicle
registration, driver display name, start/end warehouse labels, authoritative
activity status, mutually exclusive timing-evidence v1 classes and recognized
driving distance. Source route ID (used internally for deduplication),
vehicle UUID, snapshot/cursors, raw point IDs, coordinates/geometry, device
IDs/tokens and arbitrary nested metadata are never serialized. Unknown or
invalid timing evidence is blank rather than falling back to legacy distance
or elapsed/drive/stop fields. The formatter calls the same canonical pure `readTripTiming` validator as the
app UI; there is no separate weaker rule set. Wall time equals endpoint time
difference and categories partition it exactly. A nonzero verified dwell must
be at least 600000 ms, a nonzero long gap strictly greater than 120000 ms,
and recognized movement requires at least 12 m and speed >5 and ≤200.0000001
km/h; zero driving requires zero recognized distance. Every metric cell is
blank when the canonical evidence is invalid. A genuinely known zero is shown as zero. A recent active
label requires valid authoritative liveness at snapshot time; it does not
imply confirmed movement or completion.

Rows sort deterministically newest first (time, then bigint route identity).
Even an empty authorized snapshot has a stable BOM/header and explicit
scope-qualified filename, no invented rows. The caller must display the
selected vehicle and scope before saving. Later full-clear functionality
requires a verified full snapshot/export, explicit backup/confirmation,
restore/audit and independent gates; a returned CSV string or a visible
subset is not itself a backup or permission to clear anything.

Thirteen synthetic tests exercise actual current buildTrips summary evidence,
visible vs complete pages, missing/duplicate/mixed/truncated evidence,
authorization flag/vehicle/identity/time validation, BOM/delimiter/quoted
Unicode multiline text/formula neutralization, recognized time/distance
partition, unknown and true-zero metrics, liveness, deterministic output,
empty export and limit rejection, canonical timing boundary parity and
Unicode format/default-ignorable formula-prefix cases. No user data or actual save.
