# Post-PR8 community moderation pages (2026-12-29)

Baseline `b30e2cc2ed8f8416a55bd1e36b97ccda7d9de2b4` is the green
teacher detail candidate. Direct child `b0fc536449eb8673f34f3a1fc6a94d0f1a500c42`,
tree `5b71a401337d62fb452ebd65845f2eb61b98e783`, ports exact matching
`29d01e7d` preimages. Two incremental files, 16 cumulative, 173 protected
user paths and all prior 14 optimization paths unchanged. Frontend,
mapper, schema, permissions, scoring and provider settings unchanged.

For posts and comments separately, infer the exact list-snapshot total
only for a short/empty first normalized page, preserving the original
COUNT supplier on full/later pages including null mapper fallback.
Same predicates, original ordering, author/parent joins, deleted/anonymous
metadata and pagination response. No cross-request serializability claim.

Local exact candidate clean Maven verify 123/123, including 14 page
cases, Python24 and Node12. Baseline same test fails first intended
read budget assertion, expected1 vs2 after payload checks. Hosted native
pair must compare 14 full HTTP payloads, original independent SQL oracle
and business SELECT counts. Fixed synthetic post/comment timestamps
make exact response comparison meaningful on separate disposable
MySQL 8.4 fixtures. Prediction: 28→22 business SELECTs, six short pages
2→1 and eight full/later unchanged. Native results pending until CI.
No production data, deployment, live providers or main/personal writes.
