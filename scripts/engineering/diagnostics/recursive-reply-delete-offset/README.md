# Follow-up diagnostic: accepted own-child deletion shifts offset pagination
This is **not fixed** by the recursive reply-read recovery patch and is **not a production database test**. Exact baseline tree `7b2604290e558f1270e131061fd949021d88207d` and candidate tree `de76a2ea88b1a7beb0016dee8af19da80d51eef7` exhibit identical results. Run `node reply-delete-offset.cjs DIST` on each compiled tree, using the same loopback-only Playwright environment. Runner blob `fdb31af029c78472f0c62af10ade29d2ee64aa2f`; two independently captured four-scenario logs both `057807bc316c3460c053a22157e13d8a3d67b254`.

Each case starts through the teacher community list and post, with 12 synthetic children ordered by distinct timestamps. The first page accepts children 101–110 (page size 10). Only explicit UI deletion of the current synthetic user's designated comment is intercepted; no real DELETE is ever issued. An accepted delete is reflected locally and triggers the pre-existing top-level count refresh. The sibling thread remains in place; leaving/reopening demonstrates that missing rows were not deleted.

| Read and deletion order | Actual same-view result on both builds | After list → post reopen |
|---|---|---|
| Delete 101, then request valid page two | Accepted 102–110 + 112. Surviving 111 moved into page one and was skipped. More still visible. | All 11 survivors, including 111 |
| Start page two; delete 101; release read from post-delete fixture state | Same missing 111; no extra DELETE | All 11 survivors |
| Start page two; delete 101; release pre-delete page snapshot | All 11 survivors, but old total brings back More with nothing further to load | All 11, no More |
| Delete all 10 loaded children, without requesting page two | 111 and 112 still exist; current view shows no children and no local action to load them | Both survivors appear, no More |

Source context (unchanged backend): `CommunityServiceImpl.getCommentList` starts PageHelper with the requested page and size; `selectByPostId` filters the post and parent, published/non-deleted rows and orders by creation time; `deleteComment` performs a soft delete. PageHelper `reasonable: true` is configured, so the diagnostic chose 12 records and requests only **in-range pages**; no conclusion depends on out-of-range pagination or production isolation timing. The two held responses deliberately model different snapshots, not a claim about an actual database transaction.

Next bounded acceptance gate: keep successful write single and keep accepted survivors visible; reconcile the affected parent's offset and any pending request/total before appending another page. If the visible prefix is exhausted but survivors remain, provide an in-thread recovery/load action. Confirm no duplicate survivors and no reads/writes added to a sibling. Preserve failed-write behavior and the newly verified same-page retry. This diagnostic describes current behavior; do not present its successful assertions as a fix.
