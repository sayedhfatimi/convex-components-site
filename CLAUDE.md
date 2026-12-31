Design memory lives in the dev vault: project `projects/convex-components-site` in `sayedhfatimi/dev-vault`. Specs and plans are never kept in this repo.
bun only (`bun install`, `bun run`, `bunx`), never npm.
Run `bun run check` before every commit, and `scripts/test-site.sh <site>` for a site you changed.
No component's name in the shared files (`hugo.toml`, `wrangler.jsonc`, `layouts/`, `assets/`, `scripts/`, `static/`): it comes from the site's folder.
`themes/hextra` is never edited: put a changed copy in `layouts/` and mark each change `site:`.
