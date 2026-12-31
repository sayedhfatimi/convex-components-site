#!/usr/bin/env bash
# Builds one site from one ref of its component into public/: clones it fresh into src/, runs
# prepare-content.sh, writes generated/hugo.toml, then runs Hugo.
#   SITE     the site to build: a folder in sites/ (required)
#   REF      the ref to build from (required):
#              refs/tags/v<version>  production: exactly that tag; a branch of the same name never
#                                    wins, and a missing tag fails the build
#              <branch or tag>       previews and local builds: fetched by name
#              <40-character SHA>    a full commit SHA also works (GitHub serves reachable commits)
#            The rest of the build (footer, GitHub links) sees the short name (v<version>).
#   REPO     where to clone from (default: GitHub; a local path works for local builds)
#   HUGO     hugo binary (default: .bin/hugo, else hugo on PATH)
#   HUGO_CF_BEACON    `on` adds the analytics beacon, with the site's `beaconToken` (production
#            only); the build fails when the site has none
#   PREVIEW_BASE_URL  only for preview builds: the address the preview is served at. It becomes
#            Hugo's baseURL (canonical and link-preview URLs, llms.txt, the markdown copies), and
#            public/_headers gets an `X-Robots-Tag: noindex` rule for every path.
# Always writes public/version.txt: the version in package.json at the ref, bare (0.1.0).
# A build that is refused or fails leaves no public/ behind.
set -euo pipefail
cd "$(dirname "$0")/.."
# before anything can exit, site.sh included, so a failure never leaves a site that looks built
built=
trap '[ -n "$built" ] || rm -rf public' EXIT
rm -rf public
. scripts/site.sh
: "${REF:?set REF to refs/tags/v<version>, or a branch or tag of the component}"
HUGO="${HUGO:-$( [ -x .bin/hugo ] && echo .bin/hugo || echo hugo )}"
PREVIEW_BASE_URL="${PREVIEW_BASE_URL:-}"

# A ref name only: no options (-x), refspecs (a:b, +a) or revision syntax (a^, a~1).
if ! [[ "$REF" =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || ! git check-ref-format --allow-onelevel "$REF"; then
  echo "error: REF '$REF' is not a branch or tag name" >&2
  exit 1
fi
if [ -n "$PREVIEW_BASE_URL" ] && ! [[ "$PREVIEW_BASE_URL" =~ ^https://[A-Za-z0-9.-]+/$ ]]; then
  echo "error: PREVIEW_BASE_URL must look like https://host/ (with the trailing slash)" >&2
  exit 1
fi
# Hugo takes a config file that doesn't exist for an empty one.
if ! [ -f "sites/$SITE/hugo.toml" ]; then
  echo "error: sites/$SITE/hugo.toml does not exist" >&2
  exit 1
fi

rm -rf src
# A shallow fetch of the one ref; `git clone --branch <annotated tag>` warns. A full ref
# (refs/tags/…) matches only itself on the remote.
git init --quiet src
git -C src fetch --quiet --depth 1 "$REPO" "$REF"
git -C src -c advice.detachedHead=false checkout --quiet FETCH_HEAD
REF="${REF#refs/tags/}"
REF="${REF#refs/heads/}"
export SITE REF
scripts/prepare-content.sh

# menu_page <name> <page> <weight>: a navbar link to a page of the site
menu_page() {
  printf '\n[[menu.main]]\n  name = "%s"\n  pageRef = "%s"\n  weight = %s\n' "$1" "$2" "$3"
}

# The last of Hugo's three config files: what follows from the site's name and the built docs.
# Only this file may define a menu: one in a later file replaces the earlier one whole.
{
  cat <<EOF
# written by scripts/build.sh for $SITE
baseURL = "${PREVIEW_BASE_URL:-https://$DOMAIN/}"
title = "$SITE"

[params]
  # the link preview for every page (og:image, twitter:image), 1200×630
  images = ["brand/$SITE-og-light.png"]
  [params.navbar.logo]
    path = "brand/$SITE.svg"
    dark = "brand/$SITE.on-dark.svg"
EOF
  menu_page Docs /get-started 1
  if [ -d content/guides ]; then menu_page Guides /guides 2; fi
  menu_page Reference /reference 3
  menu_page Changelog /changelog 4
  cat <<EOF

[[menu.main]]
  name = "Search"
  weight = 5
  [menu.main.params]
    type = "search"

[[menu.main]]
  name = "GitHub"
  url = "$REPO_URL"
  weight = 6
  [menu.main.params]
    icon = "github"

[[menu.main]]
  name = "Theme"
  weight = 7
  [menu.main.params]
    type = "theme-toggle"
EOF
} > generated/hugo.toml

# not --quiet: it hides the errors of a failed build
"$HUGO" build --logLevel error --cleanDestinationDir --destination public \
  --config "hugo.toml,sites/$SITE/hugo.toml,generated/hugo.toml"

jq -r .version data/build.json > public/version.txt
if [ -n "$PREVIEW_BASE_URL" ]; then
  # a preview must never be indexed; the header covers every file type, unlike a <meta> tag
  printf '\n# preview build: never indexed\n/*\n  X-Robots-Tag: noindex\n' >> public/_headers
fi
built=1
echo "built public/ from $SITE $REF${PREVIEW_BASE_URL:+ (preview at $PREVIEW_BASE_URL)}"
