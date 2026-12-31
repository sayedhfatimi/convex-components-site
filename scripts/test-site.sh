#!/usr/bin/env bash
# Runs one site's tests, sites/<site>/site.test.ts: they build the commit pinned in its
# reference.json in a temp folder and check the result (scripts/site-checks.ts).
#   scripts/test-site.sh <site>
#   REPO   where the pinned commit is fetched from (default: GitHub; a local path works)
#   HUGO   hugo binary, when .bin/hugo is missing (default: hugo on PATH)
# Exits non-zero when the name is not a folder in sites/, a test fails, or no test ran (none in the
# file, or all skipped), which `bun test` itself lets pass.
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
# the ./ makes it a path: without it bun looks for a match in the root bunfig.toml sets
bun test "./sites/$SITE/site.test.ts" --reporter=junit --reporter-outfile="$tmp/report.xml"

# bun writes no report, or one that says tests="0", when the file has no tests
count() { sed -n "s/^<testsuites .* $1=\"\([0-9]*\)\".*/\1/p" "$tmp/report.xml" 2>/dev/null || true; }
tests=$(count tests)
skipped=$(count skipped)
if [ "$((${tests:-0} - ${skipped:-0}))" -le 0 ]; then
  echo "error: no test ran in sites/$SITE/site.test.ts" >&2
  exit 1
fi
