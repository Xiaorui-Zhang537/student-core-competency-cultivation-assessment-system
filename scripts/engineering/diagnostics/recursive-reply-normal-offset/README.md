# Diagnostic: ordinary nested Load more across a changed result set

**Not fixed by the accepted-own-delete reconciliation.** This is a read-only browser diagnostic on two exact compiled product trees. It exercises normal teacher community list → post → a reply thread's Load more. No store or handler is invoked directly. Every mutation or non-loopback request fails the test. No other author is actually contacted and no database is read or written; a fixture changes only the response snapshot while an ordinary page-two GET is held.

Source reference: CommunityServiceImpl.getCommentList calls PageHelper.startPage(page,size) and returns actual PageInfo pageNum/pageSize/total; PostCommentMapper.selectByPostId filters the post, non-deleted/published rows and parent, sorted by created_at DESC for ordinary time order. Both application configurations set reasonable=true. The clamped fixture models a plausible effective page-one response, not a tested live database transaction or a claim about isolation. The in-range shrink and head-insertion cases require no clamping. Unique synthetic timestamps mean they do not depend on tie ordering.

Start with 12 rows, initial visible IDs 101–110. No user-initiated write or correction is pending. The prior own-delete feature cannot take ownership of this ordinary append.

* **Stable control.** Unchanged page two adds 111,112 once, no stale or missing row.
* **Clamped shrink.** Before the held response, only 101–106 remain; the model returns effective page one for requested page two. Current append repeats six IDs, leaves four obsolete rows, and offers neither More nor Retry.
* **In-range shrink.** Removing 101 in the fixture leaves 11. Page two legitimately returns 112. Old 101 remains rendered and surviving 111 is skipped; More disappears.
* **Head insertion.** A new most-recent 100 in the fixture moves 110 onto page two with 111,112. Existing 110 is duplicated, new 100 absent, More disappears.

In all four, ordinary Back, reopen and Load more if offered recover the precise current dataset; the sibling is not explicitly refreshed. These are transient visible-state defects in the modeled interleavings, not evidence of persistent data loss. Root and sibling each read once per open. No product edits, real writes or production accesses occurred in the diagnostic.

Candidate for the next cycle: only on a normal append, notice effective-page/count drift or overlaps with the accepted prefix; preserve accepted rows, rebuild the bounded fresh prefix through the requested page, and keep read-only error recovery. Do not change the already verified single mutating request, modify the backend, or imply snapshot isolation. Verify the normal steady read count does not increase and use the own-delete and prior recovery fixtures as regression gates.
