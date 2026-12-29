#!/bin/bash
# Build the local-only Mac preview. No access to a running database is needed.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=build/stucore-preview
mkdir -p "$out"
mvn -B -ntp -f backend/pom.xml clean package
(cd frontend && npm ci && VITE_API_BASE_URL=/api npm run build)
cp backend/target/student-assessment-system-*.jar "$out/app.jar"
cp "$HOME/.m2/repository/com/h2database/h2/2.3.232/h2-2.3.232.jar" "$out/h2.jar"
mkdir -p "$out/web"
cp -R frontend/dist/. "$out/web/"
javac --release 17 -d "$out" scripts/preview/PreviewSql.java
jar cf "$out/compat.jar" -C "$out" PreviewSql.class
python3 scripts/preview/prepare.py
