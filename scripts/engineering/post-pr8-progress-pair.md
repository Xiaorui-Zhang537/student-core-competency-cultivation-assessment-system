# Independent optimization on the new PR #8 main (2026-12-29)

Baseline `8a4436989501850b67e5541bc05952ddc69da17b`,
tree `0c1197d5be2cd0d5a8ee4fc8e55dddccf68f4aed`. Candidate
`568ed832efdd0ebb88385c165c4bafc9369db56d`,
tree `7c1d571f2327b51572b6d50a035170aa6fc7b01c`. This is a direct child
of the new main, not an overlay of the historical PR #7.

There are 173 protected user paths compared with the handoff. All remain
byte/mode identical. The port of `8b0eecd8` has exactly five paths and zero
overlap with the protected set. It groups completion reads by up to 100
course IDs, keeps ordered per-course writes and the old percentage formula,
and falls back to scalar reads for just a failed batch. No assessment
dimensions, scoring rules, profile, provider, authorization or schema changed.

The paired JVM service test using compiled old/new implementations and
synthetic mapper proxies measured 201 scalar to 3 grouped reads (0 scalar).
Both produced an identical digest of 201 ordered writes, including duplicates:
`cf564a4486bf7859c3b8ed536bc8c3b801a2309ba522a25797863ce55d1d07e0`.
With a failed chunk and individual read/write failures, both attempted 200
writes and reported 199 updates, digest
`b8937755125b8bc1a294972c9e11d8fb1dbf9b90d6a9def57f4724a8760a5d50`;
the candidate uses three grouped calls plus 100 fallback reads. These are
service-level counters, not new native MySQL measurements.

The exact new-main MySQL 8.4 paired gate builds both artifacts from immutable
source trees and requires the 46-table schema to remain identical. It uses a
new owned fixture and ordinary signed-in list API; the 201→3 completion
reads, 201 writes, persisted percentages/timestamps and exclusions are
asserted, not assumed. Local native server startup was blocked by UNIX
socket EPERM. Run the separate hosted workflow to obtain native evidence;
the historical radar fixture remains pinned to 0cc40392 and is not used for
the new competency-v2 rules.

This is development verification only. No live provider, real data,
production access or main/personal branch modification. Release remains No-Go.
