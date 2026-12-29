# Post-PR8 fluid cursor lifetime (2026-12-29)

Exact predecessor f12b8d797eef0d8b1ed2660801e9a0e29e345490,
tree f48bde45c55710de4f974b9b9c6b51ddc8f58176; candidate b7b66b99d892be3ebe2eeef661c0e7d1f2131ff1,
tree beabcc220d7a8bf08ec0537c1c8d55597ea3f918. Exact b651c225
preimage, one FluidCursor.vue change, 24 cumulative paths, all 173
user paths, backend, dependency lock untouched. Guest menu and
active input simulation semantics retained. No production operation.

Old first mouse / two-finger touch can create further recursive
frame schedules. Candidate runs only the existing frame loop,
cancels the pending frame on unmount, aborts input listeners, and
requests WebGL context loss when that extension is available.
Actual compiled route uses the former guest cursor menu and a
controlled frame step with real browser draw calls. No API,
non-GET requests, external data or provider usage. The paired
browser probe detects stale frame schedules and detached draw
calls rather than estimating GPU speed, memory bytes, latency or FPS.

Local exact locked Node12, strict Vue type-check and Vite builds
passed. Dist sorted 211-file SHA256 manifests before
de846696225047980449c0305200b8c3e3115677b03e891ff686e04fdd0f5bb6,
after 0a67408e4bfbca179785a869fa01aea642ba8e3fb67d7ce06a6240b323c056bd.
Actual Chromium 158.0.8127.0, Playwright 1.65.2, SwiftShader real GL
pair, unchanged historic probe blob 56ef31afd8c835179a188527fe7c1860f735bf1a.
Baseline initially one pending simulation frame, two after mouse,
four after two-touch, four left after switching off; stale press
two additional draw calls, re-entry and second off six pending,
contexts not lost. Candidate counts 1/1/1/0, no stale press draws,
re-entry/off zero pending, both contexts lost. Active mouse press
still draws and scheduled frame continues, no API/writes/page errors
in either fixture. Hosted pair pending, release No-Go.
