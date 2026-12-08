#!/usr/bin/env bash
# Run on an in-memory H2 or an empty, isolated loopback MySQL schema only.
set -euo pipefail
if [[ $# -lt 2 || $# -gt 4 || ! -r $1 || (${3:-} != "" && ${3:-} != --candidate)
      || (${4:-} != "" && (${4:-} != --thin-grade-trial || ${3:-} != --candidate)) ]]; then
  echo 'Usage: smoke-grade-page.sh <recovery or candidate JAR> <H2 JAR | --mysql> [--candidate [--thin-grade-trial]]' >&2
  exit 2
fi
archive=$(realpath -- "$1")
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
bin=${JAVA_HOME:+$JAVA_HOME/bin/}
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
extra=
engine=()
if [[ $2 == --mysql ]]; then
  [[ ${STUCORE_MYSQL_PORT:-} =~ ^[1-9][0-9]{0,4}$ && -n ${STUCORE_MYSQL_PASSWORD:-} ]]
  engine=(--mysql)
else
  [[ -r $2 ]]
  extra=":$(realpath -- "$2")"
fi
if [[ ${3:-} == --candidate ]]; then engine+=(--candidate); fi
if [[ ${4:-} == --thin-grade-trial ]]; then engine+=(--thin-grade-trial); fi
(
  cd -- "$sandbox"
  "${bin}jar" -xf "$archive" BOOT-INF/classes BOOT-INF/lib
  [[ -d BOOT-INF/classes && -d BOOT-INF/lib ]]
  classpath="BOOT-INF/classes:BOOT-INF/lib/*$extra"
  "${bin}javac" --release 17 -proc:none -cp "$classpath" -d harness "$script_dir/StucoreGradePageBaseline.java"
  "${bin}java" -cp "harness:$classpath" StucoreGradePageBaseline "$script_dir/submission-jdbc-fixture.sql" "${engine[@]}"
)
