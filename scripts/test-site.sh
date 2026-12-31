#!/usr/bin/env bash
# Runs one site's tests, sites/<site>/site.test.ts: they build the commit pinned in its
# reference.json in a temp folder and check the result (scripts/site-checks.ts).
#   scripts/test-site.sh <site>
#   REPO   where the pinned commit is fetched from (default: GitHub; a local path works)
#   HUGO   hugo binary, when .bin/hugo is missing (default: hugo on PATH)
# Exits non-zero when the name is not a folder in sites/, a test fails, or the checks every site
# shares did not all run: the file never calls siteChecks, or skips it, or uses .only. `bun test`
# itself lets all of those pass.
# An interrupted run stops its build and removes its temp files.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ $# -ne 1 ]; then
  echo "usage: scripts/test-site.sh <site>" >&2
  exit 2
fi
repo="${REPO:-}"
SITE="$1"
. scripts/site.sh
export SITE REPO="$repo" # site-checks.ts gets REPO as it was given

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
run=
# stop <exit code>: ends the tests and whatever they started, so nothing writes to $tmp any more
stop() {
  trap '' HUP INT TERM
  if [ -n "$run" ]; then
    kill -TERM -- "-$run" 2>/dev/null || true
    for _ in {1..100}; do
      kill -0 -- "-$run" 2>/dev/null || break
      sleep 0.05
    done
    kill -KILL -- "-$run" 2>/dev/null || true
  fi
  exit "$1"
}
trap 'stop 129' HUP
trap 'stop 130' INT
trap 'stop 143' TERM

# siteChecks writes the site's name here once every shared check has run
export SITE_CHECKS_RAN="$tmp/ran"
set -m # the tests get a process group of their own, for stop
# The ./ makes it a path: without it bun looks for a match in the root bunfig.toml sets.
# CI=true: bun then refuses .only, which would leave out the other tests.
CI=true TMPDIR="$tmp" bun test "./sites/$SITE/site.test.ts" &
run=$!
set +m
wait "$run"

if [ "$(cat "$SITE_CHECKS_RAN" 2>/dev/null)" != "$SITE" ]; then
  echo "error: the shared checks did not all run: sites/$SITE/site.test.ts must call siteChecks(\"$SITE\"), not skipped" >&2
  exit 1
fi
