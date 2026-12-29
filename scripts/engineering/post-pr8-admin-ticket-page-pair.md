# Post-PR8 administrator ticket pagination (2026-12-29)

Baseline `5397e3332defefae84539781a03b03fc940fecfd` is the previously
green atomic-help candidate; direct child
`0ddb7b41d370d59f8ad4dad38151d29406b09893`,
tree `d89c9af18db4012a39f1dd35ced2be7e58110431`. Two scoped files,
10 cumulative paths from main, all 173 user-changed paths preserved.
Frontend, native schema, mapper, authorization, scoring and model unchanged.

Port of previously verified `7640d305` from exact matching preimages.
Only when the normalized page is the first, items nonnull and shorter
than the normalized limit, its size is the exact filtered total for
the returned list snapshot. The original COUNT is preserved on full
or any later page. This is not a cross-request concurrency guarantee.
The existing filter normalization, primary-key joins, default, caps,
ordering, counts and PageResult fields remain unchanged.

The new native proof uses two identical but separately owned freshly
seeded disposable MySQL fixtures. Nine signed-in administrator HTTP
cases exercise username/title/body search, combined filters, role
normalization, default and maximum size, partial/empty first page,
full first page, second page and past-end page. Native independent
SQL oracle checks IDs/totals, prepared statement metrics count only
help_ticket business reads, and both complete response payloads must
match exactly. Predicted baseline 18 reads (2 each), candidate 13
(1 on five short first pages, unchanged 2 on four full/later).
No native result is claimed until the exact hosted gate completes.

Production No-Go. No main or personal branch writes, deployment,
live provider calls, or real records. The earlier transaction
and progress proofs remain on their immutable source pins.

Local exact candidate clean Maven verify passed 121/121 tests (zero
failures/errors/skips), including all eight atomic help tests and one
pagination test with nine cases. Same tests against baseline fail at
the first intended read-count assertion (expected one vs actual two),
with eight atomic tests passing. Python 24, Node 12, evidence script
imports and YAML/bash validation also pass. Baseline all-nine budget
control and the hosted paired MySQL result are separately verified.
