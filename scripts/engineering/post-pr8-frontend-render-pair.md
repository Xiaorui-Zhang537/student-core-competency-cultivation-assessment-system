# Post-PR8 frontend rendering pair (2026-12-29)
Exact baseline 80af06f337ec600a1854bc28ae1e631a58812fe8;
direct candidate 9d05f01fc494b545fbd72ecb0e46a501b0f8bc86,
tree f48cfe6c9b9ac82c3fc1d10334d3dc1a5997b38a.
Ports exact 9024cf83 and f8b8516b preimages, two incremental
and 20 cumulative paths, all 173 user paths, backend and dependency
lock untouched. Current main's frontend builds cleanly on both sides.

Fresh exact locked dependency install, both strict Vue type checks and
production bundle builds, Node12 tests and actual compiled route browser
fixtures succeeded on local Chromium 158.0.8127.0. All HTTP requests
intercepted, synthetic data only; no writes or external calls.

Help highlights: same card title/excerpt text, mark order and HTML
escaping, including punctuation, case changes, replacing queries,
filtering, resetting, repeated queries. Eight identical article GETs.
Baseline observed per original term 240 regex constructions on typing
then 336 after sorting; candidate one per term on typing and still one
after sorting. Query replacement and reset retained correct rendering.

Admin course: exact source order, mixed numeric/string lesson IDs,
duplicate rows and count badge, empty/no-lessons and fresh response
on revisit. 200 fixture rows, six selections, baseline 1200 lessonId
reads versus candidate 200; revisit adds 200 on both. No extra
assignment requests, zero writes/errors. These are measured render
work counts, not a claim of production latency or responsiveness.

Hosted CI repeats locked exact source builds and both original route
fixtures (separate processes) using verified pins. No main, user
branch, production or provider changes; release No-Go.
