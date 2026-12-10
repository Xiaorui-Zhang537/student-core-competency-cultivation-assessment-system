#!/usr/bin/env bash
# This helper only talks to the disposable MySQL service inside this workflow.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${STUCORE_MYSQL_CONTAINER:-} =~ ^[a-f0-9]{64}$ ]]
export MYSQL_PWD="${STUCORE_MYSQL_PASSWORD:?missing smoke database password}"
case "${1:-}" in
  dump)
    docker exec -e MYSQL_PWD "$STUCORE_MYSQL_CONTAINER" mysqldump -ustucore_smoke \
      --single-transaction --skip-lock-tables --skip-add-drop-table --no-tablespaces \
      --set-gtid-purged=OFF --column-statistics=0 stucore_submission_smoke
    ;;
  restore)
    docker exec -i -e MYSQL_PWD "$STUCORE_MYSQL_CONTAINER" mysql -ustucore_smoke stucore_submission_restore
    ;;
  *) exit 2 ;;
esac
