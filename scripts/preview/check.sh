#!/bin/bash
# Uses the same generated H2 fixtures and MyBatis mappings as the Mac launcher.
set -euo pipefail
cd "$(dirname "$0")/../.."
python3 scripts/preview/prepare.py
archive=(backend/target/student-assessment-system-*.jar)
root="$PWD"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
(cd "$out" && jar xf "$root/$archive" BOOT-INF/classes BOOT-INF/lib)
cp="$out/BOOT-INF/classes:$out/BOOT-INF/lib/*:$HOME/.m2/repository/com/h2database/h2/2.3.232/h2-2.3.232.jar"
javac -proc:none -encoding UTF-8 -cp "$cp" -d "$out" scripts/preview/{PreviewSql,PreviewMapperCheck}.java
(cd build/stucore-preview && java -cp "$cp:$out" PreviewMapperCheck)
