# Supplemental local results (exact frozen pair)

The final runner (blob 5a7308669980a76ced48b0d54b911fd112379cf7) completed all 6 before and 6 after synthetic normal course runs. Stable paired Retry GET results are recorded in the raw exact logs. The cold ready→held observation contains multiple renders and varies (old global ID reads 738–748, candidate 44–54 on two runs); do not treat that observation as a deterministic result. Warm Retry and 64-file failed-library cases are deterministic, not latency or production claims.

All 24 scoped existing browser checks in the hosted workflow passed locally: 4 library parallel cases, 8 library regression, 8 pending refresh order, and 4 ancillary reads. Additional teacher-lesson-refresh-order.cjs six cases passed.

The historical teacher-course-lessons-read.cjs suite was also attempted separately. The old exact unchanged and candidate both fail its retained-reload sequence assertion at line 91 (historical expected ordering conflicts with the current baseline parallel reads). Both observed M,V,L,F23,F24,A,C,L,L rather than expected M,V,L,F23,F24,L,A,C,L; the error blocks match SHA256 1990ecfa1a40c29367f0da66bb30b997aa0b308cdf0e6a39b4697bc35c296749. No original fixtures were edited, no new regression is claimed and no claim of the historical suite passing is made. The current exact paired runner independently verifies retained library labels, replacement, reload and course navigation. The comparison is documented, not hidden.

No production data, services or writes; only intercepted synthetic normal business calls. Existing release No-Go unchanged; scope is one source file, no backend, persistence, permission or scoring changes.
