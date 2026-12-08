#!/usr/bin/env bash
# 针对本仓库已构建的 Spring Boot JAR，在隔离 H2 或 MySQL 验证作业提交 SQL。
set -euo pipefail

if [[ $# -lt 2 || $# -gt 3 || ($# -eq 3 && $3 != --http) ]]; then
  printf '用法: bash %s <本仓库的 Spring Boot 后端 JAR> <H2 JAR | --mysql> [--http]\n' "$0" >&2
  exit 2
fi
archive_dir=$(cd -- "$(dirname -- "$1")" && pwd -P)
archive="$archive_dir/$(basename -- "$1")"
if [[ ! -r "$archive" ]]; then
  printf '无法读取后端 JAR: %s\n' "$archive" >&2
  exit 2
fi
extra_classpath=
engine_args=()
if [[ $2 == --mysql ]]; then
  if [[ ! ${STUCORE_MYSQL_PORT:-} =~ ^[1-9][0-9]{0,4}$ || -z ${STUCORE_MYSQL_PASSWORD:-} ]]; then
    printf 'MySQL 模式要求隔离测试实例的 STUCORE_MYSQL_PORT 和 STUCORE_MYSQL_PASSWORD。\n' >&2
    exit 2
  fi
  engine_args=(--mysql)
else
  h2_dir=$(cd -- "$(dirname -- "$2")" && pwd -P)
  h2="$h2_dir/$(basename -- "$2")"
  if [[ ! -r "$h2" ]]; then
    printf '无法读取 H2 JAR: %s\n' "$h2" >&2
    exit 2
  fi
  extra_classpath=":$h2"
fi
if [[ ${3:-} == --http ]]; then engine_args+=(--http); fi
script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
if [[ -n ${JAVA_HOME:-} ]]; then
  java_bin="$JAVA_HOME/bin/java"
  jar_bin="$JAVA_HOME/bin/jar"
  javac_bin="$JAVA_HOME/bin/javac"
else
  java_bin=java
  jar_bin=jar
  javac_bin=javac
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
  classpath="BOOT-INF/classes:BOOT-INF/lib/*$extra_classpath"
  "$javac_bin" -proc:none -classpath "$classpath" -d harness "$script_dir"/StucoreSubmission{Jdbc,Http,Timings,Attachments,Mixed,AttachmentLoad,Recovery}.java "$script_dir/StucoreManualGrading.java"
  "$java_bin" -classpath "harness:$classpath" StucoreSubmissionJdbc "$script_dir/submission-jdbc-fixture.sql" "${engine_args[@]}"
)
