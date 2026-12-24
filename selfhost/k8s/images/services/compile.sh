#!/usr/bin/env bash
# Preserve completed Cargo artifacts if a compiler wrapper cannot be launched.
set -euo pipefail
log=$(mktemp)
trap 'rm -f "$log"' EXIT

test -c /dev/null || { echo "Invalid /dev/null before compilation" >&2; exit 1; }
if cargo build "$@" 2>&1 | tee "$log"; then
  :
else
  rc=$?
  if [[ -z ${RUSTC_WRAPPER:-} ]] ||
     ! grep -F "could not execute process \`$RUSTC_WRAPPER " "$log" | grep -Fq '(never executed)' ||
     ! grep -Fq 'No such file or directory (os error 2)' "$log"; then
    exit "$rc"
  fi
  test -c /dev/null || { echo "A build tool replaced /dev/null during compilation" >&2; exit 1; }
  echo "Compiler wrapper launch failed. Retrying once with direct rustc." >&2
  ls -l "$RUSTC_WRAPPER" >&2 || true
  rustc --version
  RUSTC_WRAPPER='' cargo build "$@"
fi

# Reporting a cache failure should not invalidate successfully built binaries.
sccache --show-stats || echo 'sccache statistics unavailable' >&2
sccache --stop-server || echo 'sccache shutdown unavailable' >&2
