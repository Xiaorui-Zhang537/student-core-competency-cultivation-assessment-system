# New main integration (2026-12-29 20 HKT)

Previous main 8a4436989501850b67e5541bc05952ddc69da17b,
previous independently verified product b7b66b99d892be3ebe2eeef661c0e7d1f2131ff1.
User main advanced to 62f9632bc36059fb2ca1052c59e3fdac93830791 (three
commits: course profile summaries and submission version locking).
Merged candidate 90f82c0eb72c742c82d95e8d9b19b3246d36ca8d,
tree bf786ad53a1b369c65d9fc1f3346a6d55dc94c95, first parent previous
product, second parent actual current main. No force push or change
to main. The six user-updated files are disjoint from all 24 previous
optimization paths. All 175 user paths are identical to current main,
including course profiles, literacy rubric, submission locks and
existing tests/harness. All 24 optimization paths unchanged. Exact
Git three-way merge has no conflict.

Native paired job independently packages current main and exact
integration candidate. Both must pass the current submission test
harness on separate owned fresh MySQL8.4 databases, including inserts,
resubmission/rollback, draft promotion rollback, 50/100/200 independent
students and 16 versions of one student's submission. Full packaged
schema is checked unchanged at 46 tables; the transaction harness uses
its own isolated fixture schema, not live data. Actual full product
Assessment regression verifies the current five-dimension profile
specification, mixed H2 HTTP, notification, and strict Vue builds.
Native hosted tests are pending until CI confirms. No production
deployment, no provider calls, no real users or changes to the user's
permissions, scoring, schema or the individual development branch.
Release No-Go still applies.

Historical evidence through 19:27 HKT on 2026-12-29 has been archived
verbatim except line-end whitespace normalization in
`archive/release-readiness-pr4-through-2026-12-29-1927.md`.
Older paired workflows retain their exact historical pins.

Local exact integration: fresh isolated Maven clean verify 129/129,
including CourseProfilesTest 3/3; assessment Python24, evidence Python42,
Node12 and strict Vue build. Local JAR SHA256
4c8146d6e958bfc8f7d9a4fb706f0883fe4348a01f5015db00d96339b873f419
passes preflight (46 tables). Current H2 smoke exited 0, including two
runs of 16 same-student revisions yielding versions 2–17, latest
content retained, initial count unchanged; first draft/rollback,
50/100/200 distinct students, 27 mixed HTTP batches and notification
stream. A separate synthetic service-level contract confirmed one
row lock/one write for unchanged draft versus one lock/zero writes
when version or status changed or row disappeared. This mock contract
is not an independent native interleaving measurement. Local MySQL
daemon initialized but AF_UNIX sockets are blocked by cloud policy;
daemon exited, no SQL/test run locally. Hosted native pair is necessary.
