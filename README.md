# convex-components-site

The docs sites of the `convex-*` components: [convex-email.dev](https://convex-email.dev), [convex-access.dev](https://convex-access.dev), [convex-objects.dev](https://convex-objects.dev), [convex-fleet.dev](https://convex-fleet.dev) and [convex-secrets.dev](https://convex-secrets.dev). One engine (Hugo with the Hextra theme) builds them all, and each is served by its own Cloudflare Worker.

The docs themselves are not here. They are plain markdown in each component's repo (`docs/` and `CHANGELOG.md`), copied in at build time from one ref: in production, the tag of the version npm serves as `latest`. This repo holds the engine and, for each site, a small folder in [`sites/`](sites): its homepage, its settings and its tests.

## A site is its folder name

Each folder in `sites/` is one site, and nothing else lists them. Every other name follows from the folder's, so there is nowhere to configure them. For `sites/convex-email`:

| What | Name |
|---|---|
| Component's repo | `https://github.com/sayedhfatimi/convex-email` |
| npm package | `@sayedhfatimi/convex-email` |
| Address | `https://convex-email.dev` |
| Demo | `https://demo.convex-email.dev` |
| Worker | `convex-email-site` |
| Preview | `https://docs-convex-email-site.sayedhfatimi.workers.dev/` |
| Brand files, in the component's `docs/brand/` | `convex-email.svg`, `convex-email.on-dark.svg`, `convex-email-og-light.png` |

## Build a site locally

You need bun (CI's version is in [`ci.yml`](.github/workflows/ci.yml)), git, jq, curl and, for the preview, Python 3.

[`scripts/install-hugo.sh`](scripts/install-hugo.sh) installs the pinned Hugo for Linux on x86-64 only. On another system don't run it: it would put a Linux binary in `.bin/`, which `build.sh` prefers to any other. Install the extended Hugo of the version in that script yourself, and have it on your `PATH`.

```bash
bun install --frozen-lockfile    # Biome and wrangler
scripts/install-hugo.sh          # Hugo, into .bin/ (Linux on x86-64 only)

export SITE=convex-email         # any folder in sites/
REF="refs/tags/$(scripts/resolve-version.sh)" scripts/build.sh    # what production would deploy now
python3 -m http.server 4177 --bind 127.0.0.1 --directory public   # http://127.0.0.1:4177
```

The site is in `public/`, which holds one site at a time: the next build replaces it, and a build that fails leaves none. The Python server shows whichever site was built last, and `.claude/launch.json` starts the same one.

`REF` can be any branch, tag or full commit of the component. `REPO` builds from a local checkout instead of GitHub: only what is committed there, and its path must be absolute.

```bash
REF=main scripts/build.sh                                                  # unreleased docs
REPO="$PWD/../convex-email" REF=refs/tags/v0.2.0 scripts/build.sh          # from a checkout beside this one
```

To work on the layouts or the CSS, build once and then run Hugo's own server, which reloads as you edit. A plain `hugo server` fails, because the settings are split over three files. Keep `--renderToMemory`: without it Hugo overwrites `public/` with a development build. Changes in `sites/` and in the docs need a new build. Where Hugo is on your `PATH` instead of in `.bin/`, start the command with `hugo`.

```bash
.bin/hugo server --renderToMemory --config "hugo.toml,sites/$SITE/hugo.toml,generated/hugo.toml"   # http://localhost:1313
```

Check what you built, and run the tests:

```bash
bun scripts/check-links.ts public                             # every internal link and #fragment resolves
bun scripts/check-reference.ts public                         # the API reference has its layout
bunx wrangler deploy --dry-run --name "$SITE-site"            # the Worker config is valid; needs no login
scripts/test-site.sh "$SITE"                                  # this site's tests, on its pinned commit
bun run check                                                 # Biome and the engine's tests; before every commit
```

## How a build works

[`scripts/build.sh`](scripts/build.sh) fetches the ref into `src/`. [`scripts/prepare-content.sh`](scripts/prepare-content.sh) then fills Hugo's inputs from it and from the site's folder. Hugo runs with three config files, later ones winning:

1. `hugo.toml`: what every site shares. It names no component and has no menu.
2. `sites/<site>/hugo.toml`: the site's own words, logo width and analytics token.
3. `generated/hugo.toml`: written by `build.sh` from the site's name and the built docs (address, title, logos, link preview, menu). "Guides" is in the menu only when the docs have a `guides/` folder.

Page titles and sidebar order come from `nav.json`: the component's `docs/nav.json` when the built ref has one, otherwise `sites/<site>/nav.json`. A page missing from it fails the build. An entry whose page doesn't exist at that ref is skipped, so a page can be listed before it is released.

`content/`, `generated/`, `src/`, `public/`, `static/brand/`, `assets/brand/` and `data/build.json` are all written by the build and ignored by git. Never edit them.

## Add a component

The component's repo must be public and hold:

- `package.json` with a `version`, and `CHANGELOG.md`;
- `docs/get-started/README.md` and `docs/reference/README.md`, which the menu links, and the reference pages as `docs/reference/<page>.md`. `docs/README.md` is GitHub's index and is not published;
- at least one page directly in `docs/`, such as `docs/limits.md`: these pages are the Docs group of `llms.txt`, and a test fails without one;
- `docs/brand/` with the three files in the table above and `icon-512.png`, which becomes the favicons;
- `docs/nav.json`: an entry for each page, keyed by its path under `docs/`. Keep the top-level pages together by weight, with no folder's pages between them, and below 1000, where the changelog is. Otherwise `llms.txt` gets two Docs groups, and the same test fails.

  ```json
  {
    "get-started/README.md": { "title": "Get started", "weight": 10 },
    "limits.md": { "title": "Limits", "weight": 20 },
    "reference/README.md": { "title": "API reference", "weight": 100 },
    "reference/client.md": { "title": "Client", "weight": 110 }
  }
  ```

A page's first paragraph becomes its description, in search results, in link previews and beside its link in `llms.txt`, so make it say what the page is about. Lines that are only an HTML comment are left out of the site, except in code blocks.

The API reference gets its layout from how it is written: a heading that is only a code name (`` ## `send` ``) is an entry, `**Parameters:**` on its own line is a label, and `` - `to` (string), required. The address. `` is a row. [`reference/content.html`](layouts/_partials/reference/content.html) has the exact forms.

### 1. The site's folder

Create `sites/convex-<name>/`, most easily as a copy of another site's folder. Its files:

| File | What goes in it |
|---|---|
| `hugo.toml` | Exactly four values: `tagline` (in the preview image's alt text), `description` (the summary in `llms.txt`), `beaconToken` and the logo's `width` when it is 32 high. The beacon token is the one Cloudflare Web Analytics gives for the new domain; it isn't secret, since it ends up in every page. |
| `home/_index.md` | The homepage. Its front matter needs a `title`, which starts with `convex-<name>: `, and a `description`, which search results and link previews show for the homepage. It links the demo once, with a "Live demo" button, and the npm package once, in the `vd-npm` link under the install command. |
| `agents.md` | The paragraph for coding agents in `llms.txt`. Write the site's address as `{base}`, so that a preview links to itself. It must name the package in backticks and give an example page as `for example {base}reference/<page>/index.md`. |
| `nav.json` | Only when the component has no `docs/nav.json`. |
| `reference.json` | The pinned commit and what its reference pages hold: see step 2. |
| `site.test.ts` | One call to `siteChecks`, below, which runs the checks every site shares, with the line the site opens with. Checks that only this site needs go in the same function, as in the other sites. |

```ts
import { siteChecks } from "../../scripts/site-checks";

siteChecks("convex-<name>", ({ line }) => {
  line("Widgets for Convex, any shape.");
});
```

The line, full stop included, is the homepage's headline and the site's `tagline`. The `description` in `hugo.toml` starts with it, and the homepage's `title` is `convex-<name>: ` and the line without its full stop. The homepage, `agents.md` and `hugo.toml` may name another site only if the test file allows it with `mentions("convex-<other>")`.

No two sites may share a title, a tagline, either description or a beacon token; a test compares them, so a value left over from the copy is caught.

Add the site to the list at the top of this README too.

### 2. Pin a commit in `reference.json`

A site's tests build one fixed commit of its component and compare each reference page with the counts in `reference.json` (entries, labels, parameter rows, definition rows, defaults, search fragments). That is how a change to the engine that breaks the reference shows up. Build the commit, then print its counts:

```bash
export SITE=convex-<name>
REF=<full commit> scripts/build.sh
bun scripts/built-site.ts public
```

[`scripts/built-site.ts`](scripts/built-site.ts) prints two things: the counts per page, which go in `reference.json` as `pages`, beside `commit` with all 40 characters; and how many of each label the reference has in total, which the other sites' own tests pin in `site.test.ts`. It changes no file. Compare the counts with the built pages before you trust them: the tests only show that they stay the same.

```json
{
  "commit": "<full commit>",
  "pages": {
    "client": {
      "entries": 3,
      "labels": 9,
      "params": 7,
      "defs": 2,
      "defaults": 1,
      "search": 4
    }
  }
}
```

Pasted text rarely has the layout Biome asks for, so format it before the checks:

```bash
bunx biome check --write sites
scripts/test-site.sh "$SITE"
bun run check
```

Then open the pull request. CI finds the new folder by itself.

### 3. The first deploy

1. Create the Worker `convex-<name>-site` once, by hand, logged in to Cloudflare as yourself: build the site, then `bunx wrangler deploy --name convex-<name>-site`. It has no domain yet, and [`wrangler.jsonc`](wrangler.jsonc) keeps its workers.dev address off. Previews need it to exist too.
2. Add that Worker to the ones the deploy token covers ([below](#set-up-the-repository)).
3. Once the pull request is merged and the component is on npm, run the deploy by hand: `gh workflow run deploy.yml -f site=convex-<name>`.
4. In Cloudflare, attach `convex-<name>.dev` to the Worker, and check the live site.
5. Add `convex-<name>` to `AUTO_DEPLOY_SITES`. Not before its domain serves the Worker: until then the live version never matches npm's, and every scheduled run would deploy again.

   ```bash
   gh api 'repos/{owner}/{repo}/actions/variables/AUTO_DEPLOY_SITES' --jq .value    # the present list
   gh variable set AUTO_DEPLOY_SITES --body "<the present list> convex-<name>"
   ```

   `set` replaces the whole list. A site you leave out stops deploying by itself, and no run fails to say so. If the first command answers "Not Found", the variable doesn't exist yet and no site is listed: set it to the new name alone.

### When the component is not on npm yet

Everything but the production deploy works. CI builds the component's `main` and says so in a notice, locally you build with `REF=main`, and a preview takes any branch or tag. `reference.json` pins a commit on the component's `main`. A deploy run ends green with "not on npm yet" and deploys nothing.

"Not on npm yet" means that npm has no such package, or only a placeholder version (`0.0.0`, or `0.0.0-stage`). Once the component's repo has a `v*` tag, a missing package or a `0.0.0` is an error instead, so between tagging the first release and npm serving it as `latest`, that site's CI and deploys can fail. [`scripts/resolve-version.sh`](scripts/resolve-version.sh) lists every case.

## When a pin has to move

`reference.json` doesn't have to follow releases: CI also builds the released tag. Move it, by the steps in [Pin a commit](#2-pin-a-commit-in-referencejson), when:

- the homepage or `agents.md` links a page that is newer than the pinned commit: the site's tests build that commit, so "every internal link resolves" fails;
- `sites/<site>/nav.json` is deleted because the component's release now has `docs/nav.json`: an older commit has neither, so it no longer builds.

When a change to the layouts alters the counts on purpose, or the reference pages are put in another order, record them again at the same commit. In each case the change, the pin and the counts go in one commit, with the label totals in `site.test.ts` if they moved.

## How a deploy happens

A component's release deploys its site with nothing to do here, with one exception: a release that adds a docs page, for a site that still has its titles in `sites/<site>/nav.json`. Until the page is in that file every deploy of the site fails, and it stays on the old version. Add the page there before the release; an entry whose page doesn't exist yet is skipped. When the component has its own `docs/nav.json`, the page and its entry ship in the same release.

[`deploy.yml`](.github/workflows/deploy.yml) decides which sites a run covers, and calls [`deploy-site.yml`](.github/workflows/deploy-site.yml) for each, side by side, so one site's failure never stops another.

| What starts it | Sites it covers |
|---|---|
| Every 15 minutes | Those in `AUTO_DEPLOY_SITES`. A site whose live `version.txt` is already npm's `latest` is skipped. |
| A push to `main` | Those in `AUTO_DEPLOY_SITES`: only the ones it touched when it changes nothing outside `sites/<site>/` folders, otherwise all of them. |
| By hand, with a site's name | That site, listed or not. |
| By hand, with `all` | Those in `AUTO_DEPLOY_SITES`, never every folder. |

**A site deploys by itself only once it is listed in the repository variable `AUTO_DEPLOY_SITES`** (names separated by spaces). CI checks an unlisted site like any other, but its domain keeps serving whatever its Worker was last given, from this repo or elsewhere. A name in the list that is no folder in `sites/` gives a warning, and the others still deploy.

For each site, `deploy-site.yml`:

1. asks npm for the `latest` version and checks that the component has the tag `v<version>`. If npm can't be read or the tag is missing, the run fails and the live site stays as it is;
2. builds from exactly that tag, never from a branch, with the analytics beacon, which no other build has;
3. stops if the built version isn't npm's, or if an internal link is broken. A problem in the reference layout is only a warning, in the job summary;
4. deploys to the Worker `<site>-site`.

```bash
gh workflow run deploy.yml -f site=convex-email                # deploy one site now
gh workflow run preview.yml -f site=convex-email -f ref=main   # preview unreleased docs
```

**Previews.** [`preview.yml`](.github/workflows/preview.yml) builds any branch or tag of a component and uploads it without touching the live site. The address is in the job summary, and each site has one: the next preview replaces it. Anyone with the address can read it, but search engines are told not to index it. A preview always uses the site code on `main`, so check a layout change locally.

**To roll a site back,** take it off `AUTO_DEPLOY_SITES` first, or the next scheduled run or push can deploy over it. Then give its Worker an earlier version: `bunx wrangler rollback --name convex-email-site`. Put the site back on the list once the fault is fixed, or it gets no more updates.

**The 60-day trap.** GitHub turns off scheduled workflows in a public repo after 60 days without activity in it, and releases of the components don't count. The sites then stop following npm, and no run fails to say so. Turn it on again with `gh workflow enable deploy.yml`, or in the Actions tab.

## What CI checks

[`ci.yml`](.github/workflows/ci.yml) runs on every push and pull request. One job runs Biome and the engine's tests. Then each site has a job of its own, which builds what production would deploy now, checks the links and the reference layout (here a problem fails), dry-runs the Worker config and runs the site's tests. All the sites are built every time, because a change to the engine can break any of them.

Plain `bun test` runs only the engine's tests, in `scripts/`. A site's tests run through [`scripts/test-site.sh`](scripts/test-site.sh), which also fails when the shared checks didn't all run.

## Set up the repository

The settings a rebuilt repo needs:

| Name | Where | What it is |
|---|---|---|
| `cloudflare-production` | Environment | Admits only the branch `main`. |
| `CLOUDFLARE_API_TOKEN` | Secret of that environment, and nowhere else | A Cloudflare API token that can edit the sites' Workers and nothing more. It needs no access to the domains, because the Worker config names none. |
| `CLOUDFLARE_ACCOUNT_ID` | Repository variable | The account the Workers are in. |
| `AUTO_DEPLOY_SITES` | Repository variable | The sites that deploy by themselves. Leave it unset at first: without it nothing deploys on a schedule or a push. Sites are added one at a time, as in [The first deploy](#3-the-first-deploy). |

```bash
gh api -X PUT repos/{owner}/{repo}/environments/cloudflare-production --input - <<< '{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
gh api -X POST repos/{owner}/{repo}/environments/cloudflare-production/deployment-branch-policies -f name=main
gh secret set CLOUDFLARE_API_TOKEN --env cloudflare-production             # asks for the value
gh variable set CLOUDFLARE_ACCOUNT_ID --body "<account id>"
```

**The token is never a repository secret.** Any workflow on any branch can read one of those, so a run started from an unmerged branch could deploy it. An environment's secret goes only to a job that names the environment, and this environment takes only runs from `main`.

The token lists its Workers one by one, so a new component's Worker has to be added to it before that site can deploy or have a preview.

## What each file does

Hugo is pinned at **0.171.0** (extended) in `scripts/install-hugo.sh`, with its checksum. **Hextra 0.13.0** is copied into `themes/hextra/` and never edited; it ships compiled CSS, so no Node or Sass is needed. Changes to it are files of the same name in `layouts/`.

### Layouts copied from Hextra, with changes

Each change carries a `site:` marker. [`hextra-copies.test.ts`](scripts/hextra-copies.test.ts) compares every copy with the theme's file, so a new Hextra that changes one of them fails until the copy is brought up to date.

| File in `layouts/` | What it changes |
|---|---|
| `single.html`, `list.html` | Hextra's docs layouts for a page and for a folder's page, without the `<h1>`: each docs page opens with its own `# heading`. The content goes through `reference/content.html`, and a reference page's `<main>` has the class `vd-ref`. |
| `_partials/sidebar.html` | Reference pages get a sidebar of their own, and the docs sidebar shows the reference as one plain link. |
| `_partials/head.html` | The homepage's `<title>` is its own title, not just the site's name. |
| `_partials/toc.html` | A page whose only heading is its title gets no empty "On this page". |
| `_markup/render-heading.html` | On a reference page, an `##` or `###` heading that is only a code name gets the class `vd-entry`. |

### Layouts that replace Hextra's

| File in `layouts/` | What it does |
|---|---|
| `_markup/render-link.html` | Sends docs links through `link-target.html`. A link that leaves the site opens in a new tab. |
| `_partials/favicons.html` | The favicons, resized from the component's `icon-512.png`. |
| `_partials/utils/title.html` | A page's title for the sidebar, breadcrumb and search: its `title`, else its first `# heading`, else its folder or file name. |
| `_partials/custom/head-end.html` | Theme colours, the preview image's size and alt text, a link to `llms.txt` and, in a production build, the analytics beacon. |
| `_partials/custom/footer.html` | The version the docs are for, the build date, the two commits, and links to `llms.txt` and `llms-full.txt`. |
| `page.markdown.md`, `section.markdown.md` | A markdown copy of each page at `<page>/index.md`, with absolute links. "Copy page" and AI tools read it. |
| `home.llms.txt` | `/llms.txt` ([llmstxt.org](https://llmstxt.org)): the site, the text for agents and a list of every page. In place of the theme's `llms.txt`. |

### Layouts Hextra doesn't have

| File in `layouts/` | What it does |
|---|---|
| `_partials/link-target.html` | Where a relative docs link points: to the page on this site for a file in `docs/`, to GitHub at the built ref for anything else. |
| `_partials/markdown-absolute.html` | A page's markdown with its links made absolute, for the markdown copies. |
| `_partials/reference/content.html` | Turns a reference page's labels and lists into the reference layout. Other pages, and the markdown copies, are left as written. |
| `_partials/reference/sidebar.html` | The reference's sidebar: a link back to the docs, the reference pages, and the entries of the open one. |
| `_shortcodes/use-case.html` | A homepage card whose title links a page and whose text can hold links too. A card for a missing page fails the link check. |
| `home.llmsfull.txt` | `/llms-full.txt`: every page's markdown in one file. |
| `sitemap.xml` | Hugo's own sitemap template plus the two `llms` files. Copy it again when Hugo is upgraded. |
| `robots.txt` | Allows everything and names the sitemap. |

### The rest

| Path | What it does |
|---|---|
| `assets/css/custom.css` | The colours, on Hextra's variables, and the styles of the homepage, footer and API reference. Our classes start with `vd-`. |
| `static/_headers` | Response headers: the markdown copies and `llms*.txt` are served as plain text. |
| `wrangler.jsonc` | The Worker settings all sites share: static files only, no script. It has no `name`, and wrangler doesn't complain when none is given, so every call must pass `--name <site>-site`. |
| [`scripts/site.sh`](scripts/site.sh) | Checks `SITE` and derives the names from it, for the other shell scripts. |
| [`scripts/sites.ts`](scripts/sites.ts) | Lists the sites, checks `reference.json`, and decides which sites a run deploys. |
| [`scripts/site-checks.ts`](scripts/site-checks.ts) | The checks every site's tests run. |
| [`scripts/check-links.ts`](scripts/check-links.ts), [`scripts/check-reference.ts`](scripts/check-reference.ts) | The two checks on a built site. |
| `scripts/*.test.ts` | The engine's tests. They build a made-up component, `convex-example`, in a temporary folder. `check-links.test.ts` covers the build scripts and `resolve-version.sh` as well as the link check. |
| [`scripts/neutral-names.test.ts`](scripts/neutral-names.test.ts) | Fails when a shared file names a component, or when a shared file or one in `sites/` uses a class prefix from before the sites shared one (`ce-`, `ca-`, `co-`, `fl-`, `cs-`). |
| [`scripts/workflows.test.ts`](scripts/workflows.test.ts) | Checks the workflows and runs their shell steps: every wrangler call names its Worker, and only `deploy-site.yml` deploys. |
| `scripts/test-helpers.ts` | What the tests build with. |
