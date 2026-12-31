# Sourced, never run, by the scripts that work on one site. Checks SITE and derives every other
# name from it:
#   SITE      the site: the name of a folder in sites/ (required). Anything else exits 1
#   REPO      where to fetch the component from (default: its GitHub repo; a local path works)
#   PACKAGE   its npm package
#   DOMAIN    the site's domain
#   REPO_URL  its GitHub page
# shellcheck shell=bash
SITE="${SITE:-}"
if ! [[ "$SITE" =~ ^[a-z0-9-]+$ ]] || ! [ -d "$(dirname "${BASH_SOURCE[0]}")/../sites/$SITE" ]; then
  echo "error: SITE '$SITE' is not a folder in sites/" >&2
  exit 1
fi
REPO_URL="https://github.com/sayedhfatimi/$SITE"
REPO="${REPO:-$REPO_URL.git}"
# shellcheck disable=SC2034 # each script uses the ones it needs
PACKAGE="@sayedhfatimi/$SITE"
# shellcheck disable=SC2034
DOMAIN="$SITE.dev"
