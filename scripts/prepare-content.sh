#!/usr/bin/env bash
# Fills the Hugo inputs from the component's clone in src/ (never edits src/) and the site's folder:
#   content/            every docs/**/*.md except docs/README.md (GitHub's index) and docs/brand/;
#                       README.md becomes _index.md; front matter {title, weight, editURL,
#                       repoPath} from nav.json, keyed by the path under docs/, and description
#                       from the page's first paragraph (see description). nav.json is
#                       docs/nav.json when src/ has it, else sites/$SITE/nav.json. A page missing
#                       from it fails the build, and so does an entry without a title or a
#                       numeric weight; a nav entry without a file is skipped.
#                       Lines that are only an HTML comment are dropped (see strip_comments).
#   content/_index.md   the homepage, from sites/$SITE/home/_index.md
#   content/changelog/  CHANGELOG.md, titled by its first `# heading`
#   generated/agents.md  the paragraph for agents in llms.txt, from sites/$SITE/agents.md
#   static/brand/       docs/brand/ (logos, icon, link previews)
#   assets/brand/       icon-512.png again, for Hugo to resize into the favicons
#   data/build.json     { ref, version (package.json at the ref), commit, siteCommit (this repo's
#                       HEAD, "unknown" outside a git checkout of it), builtAt (UTC date) }.
#                       A ref without a version in its package.json fails the build.
# Everything above is removed first, so nothing of the last build, or of another site, is left.
#   SITE  the site: a folder in sites/ (required)
#   REF   the ref src/ was cloned at (required)
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/site.sh
: "${REF:?set REF to the ref in src/}"
EDIT_BASE="$REPO_URL/edit/main"

rm -rf content generated static/brand assets/brand data/build.json
mkdir -p content generated static/brand assets/brand data

nav=src/docs/nav.json
[ -f "$nav" ] || nav="sites/$SITE/nav.json"
if ! [ -f "$nav" ]; then
  echo "error: no nav.json: neither docs/nav.json at $REF nor $nav exists" >&2
  exit 1
fi
if ! jq -es 'length == 1 and (.[0] | type == "object")' "$nav" >/dev/null; then
  echo "error: ${nav#src/} is not a JSON object" >&2
  exit 1
fi
bad=$(jq -r 'to_entries[] | select(.value | type == "object"
    and (.title | type == "string" and . != "") and (.weight | type == "number") | not)
  | "  \(.key)"' "$nav")
if [ -n "$bad" ]; then
  printf 'error: %s: each page needs a title (text) and a weight (a number):\n%s\n' "${nav#src/}" "$bad" >&2
  exit 1
fi
if ! version=$(jq -er '.version | strings | select(. != "")' src/package.json); then
  echo "error: package.json at $REF has no version" >&2
  exit 1
fi

# front_matter <title> <weight> <repo path> <description>: YAML with JSON-quoted strings (valid
# YAML). The description feeds <meta name="description"> and the link previews; without it Hextra
# uses Hugo's summary, which starts with the page's own `# heading` and picks up table cells.
front_matter() {
  jq -rn --arg title "$1" --argjson weight "$2" --arg path "$3" --arg base "$EDIT_BASE" \
    --arg description "$4" \
    '"---\ntitle: \($title | @json)\nweight: \($weight)\ndescription: \($description | @json)\neditURL: \("\($base)/\($path)" | @json)\nrepoPath: \($path | @json)\n---"'
}

# description <file> <fallback>: the first prose paragraph after the `# heading`, as plain text
# (links → their text, no backticks or bold), cut to whole sentences: at least ~120 characters
# when the sentences allow, at most 200 (one longer sentence is cut at a word, with "…").
# Tables, lists, code blocks, quotes, headings and HTML lines before it are skipped. With no such
# paragraph, <fallback> (the title).
description() {
  local para
  para=$(awk '
    /^[[:space:]]*(```|~~~)/ { if (started) exit; fence = !fence; next }
    fence { next }
    !heading { if (/^# /) heading = 1; next }
    /^[[:space:]]*$/ { if (started) exit; next }
    /^([[:space:]]|[|#<>]|([*+-]|[0-9]+[.)])[[:space:]]|(---|\*\*\*))/ { if (started) exit; next }
    { started = 1; printf "%s ", $0 }' "$1")
  jq -rn --arg p "$para" --arg fallback "$2" '
    ($p
      | gsub("!?\\[(?<t>[^\\]]*)\\]\\([^)]*\\)"; "\(.t)")
      | gsub("<[^>]+>"; "") | gsub("`"; "") | gsub("\\*\\*|__"; "")
      | gsub("\\s+"; " ") | ltrimstr(" ") | rtrimstr(" ")) as $text
    | if $text == "" then $fallback else
        (reduce ($text | splits("(?<=[.!?])\\s+")) as $s ({d: "", done: false};
          if .done then .
          elif .d == "" then .d = $s
          elif (.d | length) < 120 and ((.d | length) + 1 + ($s | length)) <= 200 then .d += " " + $s
          else .done = true end) | .d
        | if length > 200 then (.[0:197] | sub("\\s+\\S*$"; "")) + "…" else . end)
      end'
}

# strip_comments <file>: drops lines that are only an HTML comment (`<!-- sample: condensed -->`,
# `<!-- START/END: … -->`), outside code blocks. They guide the repo's checks; GitHub hides them.
strip_comments() {
  awk '/^[[:space:]]*(```|~~~)/ { fence = !fence }
       !fence && /^[[:space:]]*<!--.*-->[[:space:]]*$/ { next }
       { print }' "$1"
}

missing=()
while IFS= read -r -d '' file; do
  rel="${file#src/docs/}"
  case "$rel" in README.md | nav.json | brand/*) continue ;; esac
  dest="content/$rel"
  if [[ "$rel" == *.md ]]; then
    entry=$(jq -c --arg p "$rel" '.[$p] // empty' "$nav")
    if [ -z "$entry" ]; then
      missing+=("docs/$rel")
      continue
    fi
    [ "$(basename "$rel")" = README.md ] && dest="$(dirname "$dest")/_index.md"
    mkdir -p "$(dirname "$dest")"
    title=$(jq -r .title <<<"$entry")
    { front_matter "$title" "$(jq -r .weight <<<"$entry")" "docs/$rel" "$(description "$file" "$title")"; strip_comments "$file"; } > "$dest"
  else
    mkdir -p "$(dirname "$dest")"
    cp "$file" "$dest"
  fi
done < <(find src/docs -type f -print0 | sort -z)

if [ ${#missing[@]} -gt 0 ]; then
  printf 'docs page(s) missing from %s (add a title and weight):\n' "${nav#src/}" >&2
  printf '  %s\n' "${missing[@]}" >&2
  exit 1
fi

cp "sites/$SITE/home/_index.md" content/_index.md
cp "sites/$SITE/agents.md" generated/agents.md

mkdir -p content/changelog
changelog_title=$(grep -m1 -E '^# ' src/CHANGELOG.md | sed -E 's/^#[[:space:]]+//; s/[[:space:]]+$//' || true)
{ front_matter "${changelog_title:-Changelog}" 1000 CHANGELOG.md "Every $SITE release and what changed."; strip_comments src/CHANGELOG.md; } > content/changelog/_index.md

[ -d src/docs/brand ] && find src/docs/brand -maxdepth 1 -type f ! -name '*.md' -exec cp {} static/brand/ \;
[ -f src/docs/brand/icon-512.png ] && cp src/docs/brand/icon-512.png assets/brand/

# This repo's commit, only when this folder is the top of its own checkout (not a copy inside
# another repo, as in the tests' temp dirs).
site_commit=unknown
if [ "$(git rev-parse --show-toplevel 2>/dev/null)" = "$(pwd -P)" ]; then
  site_commit=$(git rev-parse HEAD 2>/dev/null || echo unknown)
fi
jq -n --arg ref "$REF" --arg version "$version" \
  --arg commit "$(git -C src rev-parse HEAD)" --arg siteCommit "$site_commit" \
  --arg builtAt "$(date -u +%F)" \
  '{ref: $ref, version: $version, commit: $commit, siteCommit: $siteCommit, builtAt: $builtAt}' > data/build.json
echo "prepared content from $SITE $REF ($(git -C src rev-parse --short HEAD)): $(find content -name '*.md' | wc -l) pages"
