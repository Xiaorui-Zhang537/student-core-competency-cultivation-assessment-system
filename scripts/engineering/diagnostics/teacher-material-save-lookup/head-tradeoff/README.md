Cold front-of-list contrast, not a latency test or a regression in saved data.

Source pair: pre-save optimization 5c54e39dd4981fd903ef634b011ba1de8bcebd21 (tree db6d1c30c7aa767ccfb71d6043996cfb67ff9abd), promoted ce024324e7196141b39a6684eb44b21e3a9507e1 (tree e1a39993df8d30eecabf24a774b26bb39f5b8b62). Fresh real headless Chromium page every case, en-US student-assessment teacher course detail, one lesson, 201 synthetic canonical positive IDs with alternating integer/string representations in library order 1…201. All HTTP intercepted at loopback. Library and lesson loads complete; no previously evaluated fallback lookup; reset returned-file ID getter counters. Initially first three or first nine files on that lesson. Physically click last chip to remove it; while the sole synthetic PUT is held, record decoded library ID getter reads. Confirm optimistically selected chips and PUT payload; release PUT and verify only one follow-up read and expected final order. No actual records, model or external service. This is a *cold* first multi-save; no warm timing inference.

Two retained IDs [1,2]: baseline 3 ID reads; promoted 201.
Eight retained IDs [1..8]: baseline 36; promoted 201.
The promoted computed index pays one whole-library walk on this cold path. Baseline early finds stop immediately near the front. Existing tail measurements are still valid and cannot be generalized to all positions. Stored values, requests and labels agree. No wall-clock speed claim.

original-head-run.cjs and cold-before.log/cold-after.log are the unmodified original diagnostic and its captured output. The clean regression script adds assertions for the exact head read counts; run separately against each built directory with:
CHROMIUM_EXECUTABLE=/path/to/chrome PLAYWRIGHT_MODULE=/absolute/path/to/playwright-core node post_pr8_teacher_material_save_head_tradeoff.cjs /path/to/old/frontend/dist before
CHROMIUM_EXECUTABLE=/path/to/chrome PLAYWRIGHT_MODULE=/absolute/path/to/playwright-core node post_pr8_teacher_material_save_head_tradeoff.cjs /path/to/current/frontend/dist after

Local Chromium 158 and locked playwright-core 1.65.2 / Node24. This additional measurement is local unless later re-run hosted; do not conflate it with the hosted tail-path run. The separate visible-pointer-extra log was a supplemental candidate-only dense-fixture check with physical mouse on a genuinely hit-testable chip.
