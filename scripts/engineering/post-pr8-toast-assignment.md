# Post-PR8 toast reconciliation and teacher assignment list (2026-12-29)

Exact merged baseline 90f82c0eb72c742c82d95e8d9b19b3246d36ca8d,
tree bf786ad53a1b369c65d9fc1f3346a6d55dc94c95; candidate 300337f056c8b316148b61f56aa329464269525b,
tree 22a7eff0bd6d977274299dfd28fca0ab6b22403e. Three direct
preimages match f6c5581b and f4d664d6. All 175 user paths and prior 24
optimization paths untouched; 27 total independent paths. Backend
tree unchanged at 24b799f7c713222b3780c2adaa50b4e98a084cc9.
Protected assignment API list endpoints and argument signatures
match the old preimage, and are not modified.

Actual local locked fresh npm install, strict Vue/Vite build of both
trees, Node12. Local Chromium 158.0.8127.0 and Playwright 1.65.2.
Real AnimatedList component plus Pinia with deterministic clock:
baseline two live notifications produced B,A,A; candidate B,A.
Dismissal A,B,A,A to A; expiry lasting,temp,lasting,lasting to
lasting. Six live items produced 21 DOM entries before, six after;
burst arrival, edit identities, reverse ordering, clear/reentry and
timer teardown verified, no requests or JS errors. Candidate complete
SPA fixture verifies manual close, expiry, online event, stable
remaining card and empty queue. This is DOM/timer behavior, not a
production speed or resource claim.

Teacher assignment real compiled route uses original historical
probe with baseline 'after' mode (it already contains the preceding
filter watcher fix), candidate 'after --single-start'. Both full
16/17 groups pass. Default and linked create modal initial
GET /api/assignments 2→1; existing course path 1→1; while detail is
pending, change course and status 4→3, with no late redundant read.
Held A reply after B renders no longer replaces B; candidate-only
late failing A does not invalidate B or emit stale failure. Preserve
page/reset/reselect, filtered totals and ordering, error recovery,
empty courses, page size and query shape. All reads synthetic and
intercepted, no unexpected requests or JS page errors; no backend
search or write behavior claims. No main, personal branch, model,
scoring, schema, authorization or production changes. Hosted paired
test pending; release No-Go.
