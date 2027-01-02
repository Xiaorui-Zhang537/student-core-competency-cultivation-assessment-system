# Student course covers: isolated compiled route pair

Normal route: /student/courses. Source: frontend/src/features/student/views/CoursesView.vue only. The enrolled-course response already contains the file ID; when two courses use the same previously uploaded cover, their preview endpoints and options are identical. Previous per-course keys remain the ownership/cancellation/cache boundary; only preview transport is briefly shared across cards launched synchronously by one watcher invocation. No later render can join this batch. Downloads after failure are deliberately independent per card and retain existing request-time authentication and locale selection.

## Exact inputs
- Baseline product 39dd7cd432a9fc1dea858dcc6b743e71510d4427 tree a3004e8250d797890d2bc59edbf9e8394a0d116d.
- Candidate tree b40a23e9c148bcefb411711656e7272c48b3b6ef; frontend d1c8986b057c73d02c747cafb77cec0315e9b3d9, backend unchanged 872835a59e82f2fe4d64c696fd1402eb65f07a6b. All 376 candidate frontend source blobs matched this tree.
- Handoff a3bd65b38fbb57d49ea4cb00c51a16a0e550e1f5 and main 5e62b8028d62101b9b6349735b1ffee806a7d578: 198 protected paths vs 182 cumulative paths, no overlap. One incremental file. Neither main nor personal branches changed.
- Isolated Linux build: Node 24.24.0, Vue 3.5.29, Vite 5.4.21; lockfile integrity enforced with mirror host substituted in ephemeral installation. Strict Vue type-check + production builds and native Node suite (30/30) passed on both. Chromium 131.0.6778.0 + Playwright Core 1.62.1; all 'API' calls were fake GETs and all navigation was local.
- Build file manifest SHA-256 (sorted asset paths and SHA-256 of each file): baseline 3feb7030f3f02a73e3c8212eef9d99dd5bc4a307dcb3f2bf1a58ec0b4ef4455a; candidate 3d9b6da505050da518b0cfdced94a6e84cd191317988c1c9ab167ad7a41602e5.
- Patch blob 5c2e73000e6f1a1827a8e025b19a3ca71ed093c6; test blob 558fabbd058513d2a0e5bc0e2b6668010ed77c04. Newly prepared hosted workflow cc8323eed236aea5f2c56a58ab70e54f0d6a0308 is optional independent reproduction; local results are not hosted verification.

## Observed in real compiled UI, both sides (8/8 each)
- 12 cards, one same file, successful preview: 12→1 file GET. Each rendered all 12 correctly sized images with 12 distinct owned object URLs. Filtering out and back triggered no more reads. Exiting released all 12.
- Same page, preview 415: 24→13 GETs (12→1 previews; downloads stay 12→12). All 12 displayed correctly and all object URLs were revoked.
- Overlapping verified page turn while first preview is pending: old A and surviving B originally had same file; newly arriving C read independently of earlier render. Old A was not shown, B's pending result survived, and C loaded immediately without waiting for the old response. Returning to page 1 after resolution was a fresh read for A. Total 4→3 previews. All URLs revoked on exit.
- Last consumers leave, then return while old intercepted response is pending: underlying aborts 2→1 on the old page, fresh renders request a new preview; late original failure does not overwrite image or launch fallback. Rotating the synthetic bearer between two pages with the same exact file path yielded a **new** authenticated request and new image width; no URL reused across those pages.
- Both preview and download fail on page 1, then a different course on page 2 uses that file: new page successfully retries (5→4 file GETs across both pages, including two independent fallbacks). No permanent shared error cache.
- Two distinct files: unchanged two file GETs, no mixup; direct URL and omitted cover preserved. Unmount mid-flight: both baseline/candidate abort; no fallback, object URL or late rendered result after exit.
- No backend/API, authentication, permission, scoring, provider or production changes. Result is a transfer-count reduction for duplicate file IDs in one list render, not a production latency claim. Distinct covers get no network reduction. There is a bounded per-preview book-keeping cost; no cross-render cache, no separate timer, persisted credentials or global shared state.

Four pre-existing compiled pagination regression controls also passed on the exact candidate (covers, filtered, leave, revisit; see prior-pages.log). Both complete build/test logs and dist manifests are stored beside the paired browser logs.
