#!/usr/bin/env bash
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
mode=${1:-regression}
if [[ "$mode" == perf ]]; then
  exec bash scripts/ci/run-browser-e2e-profile.sh perf "${2:---report}"
fi
[[ "$mode" == regression ]] || exit 2
target=${2:-all}
[[ "$target" == all || "$target" == desktop || "$target" == mobile ]] || exit 2

matrix_dir="reports/browser-e2e/matrix-$(date +%s)"
mkdir -p "$matrix_dir"
matrix_report="$matrix_dir/status.txt"
status=0
child=
terminate() {
  local exit_code=$1
  trap '' INT TERM
  if [[ -n "$child" ]]; then
    kill -TERM "$child" 2>/dev/null
    wait "$child" 2>/dev/null
  fi
  exit "$exit_code"
}
trap 'terminate 143' TERM
trap 'terminate 130' INT

for profile in desktop mobile; do
  if [[ "$target" != all && "$target" != "$profile" ]]; then continue; fi
  printf 'profile %s start\n' "$profile" | tee -a "$matrix_report"
  MOLOTALK_E2E_PROFILE="$profile" bash scripts/ci/run-browser-e2e-profile.sh regression &
  child=$!
  if wait "$child"; then
    printf 'profile %s ok\n' "$profile" | tee -a "$matrix_report"
  else
    printf 'profile %s failed\n' "$profile" | tee -a "$matrix_report"
    status=1
  fi
  child=
done
printf 'matrix %s\n' "$([[ $status == 0 ]] && echo ok || echo failed)" | tee -a "$matrix_report"
exit "$status"
