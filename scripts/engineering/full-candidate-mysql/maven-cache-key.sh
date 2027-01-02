#!/usr/bin/env bash
# Run from the root containing the verified app/ and old/ trees. Output is
# consumed as a single key; stderr logs only named component digests.
set -euo pipefail
export LC_ALL=C
hex() { sha256sum | cut -d ' ' -f1; }

: "${RUNNER_OS:?}" "${RUNNER_ARCH:?}" "${ImageOS:?}" "${ImageVersion:?}" "${JAVA_HOME:?}"
runner=$(printf '%s\0' "$RUNNER_OS" "$RUNNER_ARCH" "$ImageOS" "$ImageVersion" | hex)
jdk=$(hex < "$JAVA_HOME/release")
test -s "$JAVA_HOME/release"
test -s app/backend/pom.xml && test -s old/backend/pom.xml || exit 1
sources=$(find app/backend old/backend -type f \( -name pom.xml -o -path '*/.mvn/*' \) -print0 |
  sort -z | xargs -0 -r sha256sum --zero -- | hex)

# The standard Linux distribution launcher (including an alternatives symlink)
# lives in bin/. Do not hash absolute installation paths, OS kernel or locale
# from the human-readable mvn --version report.
launcher=$(realpath -- "$(command -v mvn)")
test "${launcher##*/}" = mvn
home=$(dirname -- "$(dirname -- "$launcher")")
test "$launcher" = "$home/bin/mvn"
# pipefail propagates missing/unreadable inputs, rather than keying a partial manifest.
maven=$(cd "$home" || exit 1
  (
    test -s bin/m2.conf && test -s bin/mvn || exit 1
    compgen -G 'lib/maven-core-*.jar' >/dev/null || exit 1
    compgen -G 'boot/plexus-classworlds-*.jar' >/dev/null || exit 1
    printf '%s\0' bin/m2.conf bin/mvn
    find -L boot lib -type f -name '*.jar' -print0
  ) | sort -z | xargs -0 -r sha256sum --zero -- | hex)
printf 'runner=%s jdk=%s maven=%s sources=%s\n' "$runner" "$jdk" "$maven" "$sources" >&2
digest=$(printf '%s\0' "$runner" "$jdk" "$maven" "$sources" | hex)
printf 'stucore-road-maven-v2-%s-exact\n' "$digest"
