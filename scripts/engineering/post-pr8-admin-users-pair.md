# Post-PR8 administrator users (2026-12-29)

Baseline b0fc536449eb8673f34f3a1fc6a94d0f1a500c42; direct candidate
80af06f337ec600a1854bc28ae1e631a58812fe8, tree 4e6905b5e6b1aa03f0597589ee9783ba7a09efdc.
Exact matching f8a61af1 preimages, two incremental and 18 cumulative paths,
all 173 user paths untouched. Same user mapper, projection, predicates,
normalized page parameters, ordering and original null fallback.

The exact test on the baseline failed only the short-first-page SELECT
budget (expected 1, observed 2). Baseline control with only the expected
budget restored to 2 passed both tests and all 17 explicit page cases.
Candidate passed both tests, 13 first short/empty pages 2 to 1, four
full/later 2 unchanged; password is absent. Java 125, Python 24, Node 12
green. Offline preflight verified exact local JAR
63f13da2d0b22336234ea5b44def61f9e9cedebd76055214dd96127fe0d40cc5,
46 tables with schema unchanged. Dependency POM remained unchanged;
fresh exact missing springdoc dependency fetched from Central.

The paired native job uses independent disposable MySQL8.4 databases,
fixed created/updated timestamps, original unpaged SQL oracle and
full response equality; prediction 34→21 business SELECTs, not an
observed native result until CI concludes. No real data, no deployment,
no permission, scoring, schema or provider changes. Release No-Go.
