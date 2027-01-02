# Run exactly two independent "after" fixtures in isolated browser processes.
# Any extra arguments belong to the second fixture. Keep each complete log in
# argument order and join both jobs, including when either one fails.
run_browser_pair_after() (
  local first=$1 second=$2 first_pid second_pid first_rc=0 second_rc=0 logs started=$SECONDS
  shift 2
  logs=$(mktemp -d) || return 1
  trap 'rm -f -- "$logs/first" "$logs/second"; rmdir -- "$logs"' EXIT
  run_browser_fixture "$first" after >"$logs/first" 2>&1 & first_pid=$!
  run_browser_fixture "$second" after "$@" >"$logs/second" 2>&1 & second_pid=$!
  wait "$first_pid" || first_rc=$?
  wait "$second_pid" || second_rc=$?
  cat "$logs/first" "$logs/second" || return 1
  printf 'Browser pair: %s + %s (%ss, exits %s/%s)\n' "$first" "$second" "$((SECONDS - started))" "$first_rc" "$second_rc"
  if ((first_rc != 0)); then return "$first_rc"; fi
  return "$second_rc"
)
