# Post-PR8 administrator teacher statistics (2026-12-29)

Baseline `0ddb7b41d370d59f8ad4dad38151d29406b09893` is the previous
green admin ticket candidate. Direct child
`b30e2cc2ed8f8416a55bd1e36b97ccda7d9de2b4`, tree
`be34f8fc253f00f529776c64b9f098a888280b0c` ports previously verified
`2763b91c` from exact matched preimages. Four incremental paths, 14
cumulative, 173 user-owned changed paths untouched. Previous ten paths
remain byte-identical. Frontend and 46-table native DDL unchanged.

Three independent scalar aggregate scopes are retained but returned by
one statement, eliminating database round trips, **not** claiming a
3-to-1 table scan reduction. Course count uses teacher owner and deleted
false, assignment count uses author even if the course is owned by
someone else or logically deleted, active enrollment count counts rows
on the teacher's nondeleted courses, including a student in two courses.
No new authorization or scoring behavior. Invalid/nonteacher/deleted
target remains rejected before statistics are loaded; no password is
returned.

The paired real MyBatis H2 test checks mixed counts (2/3/4), empty
(0/0/0), and invalid targets; candidate valid detail 2 prepared reads
(profile + merged stats), invalid 1. Exact baseline test fails intended
budget 2 vs 4 after payload checks. Candidate locked full Maven verify
122/122, Python24, Node12, JAR schema unchanged. Native proof uses two
fresh owned disposable MySQL fixtures, valid native FK rows, mixed
course/author ownership, deletion/null flags and repeated student
enrollment. A separate SQL oracle checks counts; native statistics
SELECTs must be 3→1 per valid request and zero for invalid, with full
response data/error parity. No claims of native pass until hosted
results. Production No-Go, no main/personal writes or provider calls.
