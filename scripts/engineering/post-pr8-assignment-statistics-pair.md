# Post-PR8 assignment statistics numeric fix (2026-12-29)

Exact predecessor 1a9aa5b2fec33cb83c04de5000c7ba8ea7b09441, tree
1b0b5cdd09245fb2a7b9549e71b8ef54437f75a9. Candidate f12b8d797eef0d8b1ed2660801e9a0e29e345490,
tree f48bde45c55710de4f974b9b9c6b51ddc8f58176. Exact e223a09f
service preimage, new test, two incremental and 23 cumulative paths.
All 173 user paths and frontend remain exact. The protected mapper
Java and XML were adjusted earlier by the user; the actual
getAssignmentStatistics signature and SQL body still match the old
preimage exactly (SQL SHA256 8ee298b11abf8c297bfcc230cf5316b4964e6edf15dc16f0795c39879f0665bc).
They are not changed. Controller, permissions/filter semantics and
schema unchanged.

H2 baseline exact test produced Long-to-Integer ClassCastException.
Baseline control checks raw grouped COUNT 2, SUM 2147483648 and
four populated scopes reproduce the cast error while empty scope
returns all zero and empty details. Candidate changes only aggregation
numeric conversion to Number/long, handles null sums and keeps details.
Scoped/all/other/empty and soft-deleted cases pass; full 126 Java,
24 Python, 12 Node. Exact local JAR
d6b01fde36f3c899b8b9e9ed5138104748605256cd0a67f6c213a942bfe2df22
passes preflight with 46 unchanged schema tables.

Native comparison on two independently owned disposable MySQL8.4
schemas will verify populated teacher/admin three normal GETs:
baseline expected HTTP400/ClassCastException and candidate HTTP200
with wide totals (4,2,1,2147483651) and (5,3,1,2147483651),
including exact empty-scope equality and independent grouped SQL
oracle. These hosted results are pending, not claimed as observed.
No production use, no provider/scoring/schema/authorization changes.
Release No-Go.
