# Study duration units (2026-12-29)
Exact predecessor 300337f056c8b316148b61f56aa329464269525b,
tree 22a7eff0bd6d977274299dfd28fca0ab6b22403e; candidate
99aafb83ab90f7844073305a365fd7cc59c1e2c7, tree efaf600f6cbcfc2390c9acb2c1ec365d1e542c0c.
Three paths exactly from 05aa7b1d, 30 cumulative paths, 175 user
paths and prior 27 independent paths unchanged. Mapper SQL sums
watch_time which the schema explicitly records as seconds;
frontend periodic reporting also uses seconds. Both exposed DTOs
use minutes. Only changed service methods convert to whole minutes
after the SQL sum, not per lesson. Existing student course scope,
all-course weekly window, shared-teacher recent lesson scope and
null/zero behavior remain. No changes to mapper, schema, permissions,
score or provider settings.

Exact old test on old backend fails only duration values (3599
instead of 59; 61 instead of 1). Old-seconds control passes both
tests including metadata and scope; candidate two tests and full
131 Java, assessment Python24, Node12 pass. Local JAR SHA256
aa608f3e9a46c98733c33c263731312c2b57eb81658fa91062ec19c5d5c2847b,
46 table schema preflight. Native pair uses ten normal read-only
HTTP requests to disposable MySQL with four students and two
teachers, 3599/3538/59-second cases, old (>7d) row, true zero,
NULL, empty, independent SQL sum, same fixed date anchors and
full metadata equality after removing only target duration fields.
No production data, calls or deployment. Release remains No-Go.

Additional local H2 adapted-fixture preview passed the same ten
actual loopback HTTP reads on both exact JARs: 3599→59, 3538→58,
59→0, zero/NULL/empty unchanged. All non-target metadata digest
fa15978c9dbcad923b4de1a930f76f1c2ebc8cef918f6c30c0f09fe163e473c7
identical, stored seconds 7196 across 5 rows unchanged. This uses
adapted H2 SQL syntax, not a native MySQL observation. Native probe
SHA256 3ccaccfe93e81a61244df30a7ee8cd73bf4f8298842c0a0cbc9b012b83f703c8;
hosted result pending.
