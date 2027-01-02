# Student editor hydration after PR8 (2026-12-29)

Baseline 99aafb83ab90f7844073305a365fd7cc59c1e2c7, tree
efaf600f6cbcfc2390c9acb2c1ec365d1e542c0c; candidate 28de71ee34c1899a3d5fa546d04643c355c75ab2,
tree 482c5895c4f939ece2665ee692401c03cb31e2c8. Exact preimages from
1bebe2a8, five incremental files, 34 cumulative independent files
(one already modified in earlier breadcrumb slice), all 175 user
paths unchanged. Backend including new row-lock/attempt semantics
unchanged, frontend fixed only its own initial hydration/read-error
and attachment handling. No score, role, provider or schema changes.

Both strict Vue/Vite builds, Node12; real isolated compiled student
browser with synthetic fixtures intercepts every HTTP request:
both versions 18 scenarios, candidate earlier breadcrumb regression
7/7. Old pending submission or teacher attachment read allowed
typing before remote hydration overwrote it; new state locks inputs,
upload, save and submit during load/own-file errors. Valid absent
record (null or omitted data) allows empty draft; stale list cache
cannot leak into editor. HTTP/response code/wrong assignment/bad
row/files failures preserve explicit retry with no unsafe writes.
Own file retry scope stays local; teacher-only attachment read error
does not block indefinitely; returned-expired editing stays locked.
Successful deliberate synthetic draft/save and submit POSTs retain
exact encoded body including file ID 91; follow-up 503 preserves
successful submit status and local content. All writes intercepted
and never reach real site; no live backend, users or production
authorization claims. Earlier breadcrumb title delay/503,
standalone/unbound, graded, remount and missing old ID 404 route
tests all pass. Candidate read timing may differ and is not a
production latency claim. Hosted pair pending; release No-Go.
