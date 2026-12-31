#!/usr/bin/env bash
# Synthetic local fixtures only. No configured database or external AI API is needed.
set -euo pipefail
[[ $# == 2 && -f "$1" && -f "$2" ]] || {
  printf 'Usage: bash scripts/assessment/smoke.sh <spring-boot.jar> <h2.jar>\n' >&2
  exit 2
}
archive="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
h2="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
cd "$(dirname "$0")/../.."
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
# Generate the preview schema in a temporary tree. Never touch a running preview.
(
  mkdir -p "$out"/{scripts/preview,backend/src/main/resources,app}
  cp scripts/preview/{prepare.py,fixtures.sql,application-preview.properties,start.mjs} "$out/scripts/preview/"
  cp backend/src/main/resources/{schema.sql,data.sql} "$out/backend/src/main/resources/"
  python3 -B "$out/scripts/preview/prepare.py"
  (cd "$out/app" && jar xf "$archive" BOOT-INF/classes BOOT-INF/lib)
  cp_path="$out/app/BOOT-INF/classes:$out/app/BOOT-INF/lib/*:$h2"
  javac --release 17 -proc:none -encoding UTF-8 -cp "$cp_path" -d "$out" scripts/preview/{PreviewSql,PreviewGradeCheck}.java
  (cd "$out/build/stucore-preview" && java -cp "$cp_path:$out" PreviewGradeCheck)
)
src=backend/src/main/java/com/noncore/assessment/service/ai
javac --release 17 -encoding UTF-8 -d "$out" "$src/AiGradingNormalizer.java" \
  "$src/AiGradingEnsembler.java" "$src/GradingConfidence.java" scripts/backend/GradingBaseline.java
java -cp "$out" GradingBaseline
bash scripts/backend/smoke-submission-service.sh "$archive"
bash scripts/backend/smoke-grade-page.sh "$archive" "$h2" --candidate --narrow-grade
bash scripts/backend/smoke-submission-jdbc.sh "$archive" "$h2"
export STUCORE_HTTP_ATTACHMENT_ROLLBACK=true
export STUCORE_HTTP_LOGIN_SMOKE=true STUCORE_HTTP_NOTIFICATION_SMOKE=true STUCORE_HTTP_MIXED=true
bash scripts/backend/smoke-submission-jdbc.sh "$archive" "$h2" --http | tee "$out/http.log"
for expected in 'PASS duplicate, missing secondary' 'PASS normal sign-in:' 'PASS notification stream:' 'PASS mixed HTTP: all 27'; do
  grep -Fq "$expected" "$out/http.log" || { printf 'Missing regression result: %s\n' "$expected" >&2; exit 1; }
done
