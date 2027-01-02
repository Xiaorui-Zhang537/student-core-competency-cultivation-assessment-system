# Isolated teacher course detail: material fallback label lookups

The production Vue entry and normal teacher course detail route were compiled from b5bed2daf7ac798e1df8e810adbe4abcf3e9cb2b and a one-file candidate. There are no changes to upload, save, authorization, backend or scoring. Both builds ran strict vue-tsc and Vite plus all 20 Node tests. No external service or student data was involved.

The fixture marks synthetic wire-level file objects and observes accesses to their ID after JSON decoding. A getter returns the same primitive value and does not change enumerable keys or array order. The primary measurement is one click on Retry, after the initial library failure and all six rows settled; one GET is held. Counts include the ID work of rendering through that user interaction. They are not P95 times, a claim about all Vue work, or evidence of production load.

| Files per lesson | Baseline local ID reads | Candidate |
| ---: | ---: | ---: |
| 0 | 0 | 0 |
| 1 | 6 | 6 |
| 8 | 240 | 48 |
| 32 | 3,336 | 192 |
| 64 | 12,840 | 384 |

In a separate retained library case (32 files/lesson, retained library 44 files), the same retry produced local 3,336→192 and global 246→0. The global index is warm here, not cost-free: a preceding ready→held refresh, including other rendering, was observed local 10,008→576 and global 748→54 on this runner. Two ordinary synthetic upload POSTs were intercepted in the retained-library scenario only to trigger refresh. No real uploads were sent. Initial-error performance scenarios allowed GET only. Changing an unrelated draft title when ready read zero local/global file IDs in both builds.

Displayed labels were checked in both builds for order and membership, exact string match, equivalent number/string keys, duplicate first match, missing and leading-zero IDs, original name vs filename, blank local name vs global record, the two consecutive retained library versions, replaced lesson arrays and normal breadcrumb→other course card navigation. Ready editor chips were compared to the same expected values. No writes to user repositories or environments.

Reproduce: set CHROMIUM_EXECUTABLE to Chromium and PLAYWRIGHT_MODULE to playwright-core; execute node teacher-material-labels.cjs /absolute/path/to/frontend/dist before (original) or after (candidate). Node 24.24.0, Playwright Core 1.62.1, Chromium 158.0.8127.0 for these local results.
