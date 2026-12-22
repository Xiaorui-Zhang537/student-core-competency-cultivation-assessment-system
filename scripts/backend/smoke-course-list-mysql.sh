#!/usr/bin/env bash
# Run against an empty, disposable MySQL schema named stucore_course_list_smoke.
set -euo pipefail
if [[ $# -lt 1 || $# -gt 2 || ($# -eq 2 && $2 != --candidate) || ! -r $1 || ! ${STUCORE_MYSQL_PORT:-} =~ ^[1-9][0-9]{0,4}$ || -z ${STUCORE_MYSQL_PASSWORD:-} ]]; then
  echo 'Usage: STUCORE_MYSQL_PORT=... STUCORE_MYSQL_PASSWORD=... bash smoke-course-list-mysql.sh <recovery JAR> [--candidate]' >&2
  exit 2
fi
archive=$(realpath -- "$1")
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
repo=$(cd -- "$script_dir/../.." && pwd -P)
bin=${JAVA_HOME:+$JAVA_HOME/bin/}
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
# Use the actual table/index definitions, without foreign keys to unrelated modules.
python3 - "$repo/backend/src/main/resources/schema.sql" "$sandbox/schema.sql" <<'PY'
from pathlib import Path
import re
import sys

tables = {"users", "courses", "enrollments", "lessons", "lesson_progress", "assignments", "submissions"}
source = Path(sys.argv[1]).read_text()
table = r"^create table(?: if not exists)? student_assessment_system\.(\w+)\b[^;]*;"
index = r"^create (?:unique )?index \w+\s+on student_assessment_system\.(\w+)\b[^;]*;"
matches = lambda pattern: [(m[1], m[0]) for m in re.finditer(pattern, source, re.M | re.I) if m[1] in tables]
ddl = matches(table)
assert len(ddl) == len(tables) and {name for name, _ in ddl} == tables
Path(sys.argv[2]).write_text("\n\n".join(sql.replace("student_assessment_system.", "") for _, sql in ddl + matches(index)) + "\n")
PY
(
  cd -- "$sandbox"
  "${bin}jar" -xf "$archive" BOOT-INF/classes BOOT-INF/lib
  classpath="BOOT-INF/classes:BOOT-INF/lib/*"
  "${bin}javac" --release 17 -proc:none -cp "$classpath" -d harness "$script_dir"/StucoreCourseList{Baseline,Grouped,Projected}.java
  if [[ ${STUCORE_COURSE_LIST_COMPILE_ONLY:-false} != true ]]; then
    "${bin}java" -cp "harness:$classpath" StucoreCourseListBaseline "$sandbox/schema.sql" "${@:2}"
  fi
)
