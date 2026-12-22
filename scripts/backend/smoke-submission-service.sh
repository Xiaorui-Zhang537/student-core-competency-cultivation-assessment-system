#!/usr/bin/env bash
# 针对本仓库已构建的 Spring Boot JAR，在内存中验证作业提交服务。
set -euo pipefail

if [[ $# -ne 1 ]]; then
  printf '用法: bash %s <本仓库的 Spring Boot 后端 JAR>\n' "$0" >&2
  exit 2
fi
archive_dir=$(cd -- "$(dirname -- "$1")" && pwd -P)
archive="$archive_dir/$(basename -- "$1")"
if [[ ! -r "$archive" ]]; then
  printf '无法读取后端 JAR: %s\n' "$archive" >&2
  exit 2
fi
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
if [[ -n ${JAVA_HOME:-} ]]; then
  java_bin="$JAVA_HOME/bin/java"
  jar_bin="$JAVA_HOME/bin/jar"
else
  java_bin=java
  jar_bin=jar
fi

sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
(
  cd -- "$sandbox"
  "$jar_bin" -xf "$archive" BOOT-INF/classes BOOT-INF/lib
  if [[ ! -d BOOT-INF/classes || ! -d BOOT-INF/lib ]]; then
    printf '需要包含 BOOT-INF/classes 和 BOOT-INF/lib 的 Spring Boot JAR。\n' >&2
    exit 2
  fi
  "$java_bin" --class-path 'BOOT-INF/classes:BOOT-INF/lib/*' "$script_dir/StucoreSubmissionSmoke.java"
)
