# Post-PR8 help write consistency (2026-12-29)

The previous green PR #10 candidate `568ed832efdd0ebb88385c165c4bafc9369db56d`
is the baseline. New candidate `5397e3332defefae84539781a03b03fc940fecfd`,
tree `b4b6bb5fcb5e2f1f8a89b9a545ff986fb611aecf`, is its direct child.
All 173 user-owned paths changed since handoff remain byte/mode identical
to current main `8a4436989501850b67e5541bc05952ddc69da17b`. Four paths
in this increment, nine total from main. Frontend tree and 46-table DDL
are unchanged.

The source port preserves three independent historical commits:
`f8d66585` (ticket creation), `73144d76` (student reply/status update),
`d6b823c7` (article feedback and vote update). Production diff is only
the import and three Spring transaction annotations. No SQL, auth, model,
scoring, role, schema or response changes. Administrator reply is out of
scope: it has a notification side effect requiring separate review.

The new native proof boots both immutable artifacts against **separate**
fresh disposable MySQL 8.4 containers and checks identical packaged schema.
A second-write CHECK constraint is introduced only to each owned synthetic
fixture. The baseline is required to exhibit a partial ticket, stray reply,
and uncounted feedback, respectively. The candidate must preserve the
prior rows and conversation, remove no valid history, reopen once on
retry, keep the author/content association, and preserve negative, positive
and text-only vote semantics. The fixture uses normal signed-in endpoints
and the established candidate regressions `help_ticket_creation.py` and
`help_article_feedback.py`. All provider URLs are loopback and keys blank.
No baseline/candidate partial state is shared.

This is an exact-source development gate; the hosted native proof must
actually complete before claiming results. No main/personal branch writes,
production data access, deployment or live provider requests. Release No-Go.

Local exact-tree verification: the same eight real Spring/H2/MyBatis tests
on baseline produced three expected assertion failures (orphan ticket,
extra reply, uncounted feedback); all five controls passed and zero errors.
Candidate clean Maven verify: 120/120 tests, zero failures/errors/skips
(including all eight help regressions). Python 24 and Node 12 passed; the
evidence kit's 42 Python tests, new script imports and workflow YAML/shell
syntax passed. The native HTTP proof is separate and still requires CI.
