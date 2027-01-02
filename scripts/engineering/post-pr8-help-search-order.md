# Post-PR8 help search ordering (2026-12-29)
Exact predecessor 28de71ee34c1899a3d5fa546d04643c355c75ab2,
tree 482c5895c4f939ece2665ee692401c03cb31e2c8; candidate 0942297f89eeb6f1ac5c81d1fc12ac2dfe77022f,
tree 8ad77cccbe5ec8731fc068c2a9d8e71f2841b21f. Exact e8e041ac
preimages HelpView.vue and help store, two incremental paths, 35
cumulative (HelpView previously changed), all 175 user paths and
backend unchanged. Existing GET /help/articles parameters and
normal sorting, filtering, article detail, ticket/feedback and
highlighter semantics remain. Latest request version and debounce
intent prevent stale responses/errors, distinguish failed vs empty
and allow exact query retry. Unmount cancels pending debounce and
invalidates the latest pending search, not other routes.

Exact local paired compiled route in isolated browser, synthetic
HTTP only, 13 groups each. Roles student/teacher/admin, EN/ZH;
old stale rows overriding current results/empty and old failure
conditions reproduced; new result/empty/failure state stays tied
to current query. Current-query 503 shows retry and no fake 0 count;
explicit repeated retry retains q/category/sort snapshot, no double
click duplicate. Both old/new legitimate requests verified; new
explicit retries are extra requests by design, not a total request
reduction claim. Debounced sort cancels redundant timer (3→2),
unmount cancels future stale query (2→1), revisit keeps newest
result. No writes/external requests, candidate no uncaught page
errors. Local strict Vue build, Node12. Existing highlight fixture
passed again, same escaping/marks and eight article GETs, no writes.
Hosted exact paired verification pending; release No-Go.
