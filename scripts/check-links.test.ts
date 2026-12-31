import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { checkReference } from "./check-reference";
import { listSites, type PageCounts } from "./sites";

const root = join(import.meta.dir, "..");
const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "site-test-"));
  temps.push(dir);
  return dir;
}

function write(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), contents);
  }
}

/** Writes `files` (path → contents) under a fresh temp dir and returns the dir. */
function fixture(files: Record<string, string | Uint8Array>): string {
  const dir = tempDir();
  write(dir, files);
  return dir;
}

function checkLinks(dir: string) {
  const run = Bun.spawnSync(["bun", "scripts/check-links.ts", dir], {
    cwd: root,
  });
  return {
    code: run.exitCode,
    out: run.stdout.toString() + run.stderr.toString(),
  };
}

const page = (body: string) =>
  `<!doctype html><html><body>${body}</body></html>`;

describe("check-links", () => {
  test("reports a missing page", () => {
    const dir = fixture({
      "index.html": page(
        `<a href="/guides/">ok</a><a href="/nope/">missing</a><img src="/img/gone.png">`,
      ),
      "guides/index.html": page("guides"),
    });
    const { code, out } = checkLinks(dir);
    expect(code).not.toBe(0);
    expect(out).toContain("/nope/");
    expect(out).toContain("/img/gone.png");
    expect(out).not.toContain(`"/guides/"`);
  });

  test("reports a missing fragment", () => {
    const dir = fixture({
      "index.html": page(
        `<a href="/a/#here">ok</a><a href="/a/#gone">missing</a><a href="#top">self</a>`,
      ),
      "a/index.html": page(`<h2 id="here">Here</h2>`),
    });
    const { code, out } = checkLinks(dir);
    expect(code).not.toBe(0);
    expect(out).toContain("/a/#gone");
    expect(out).toContain("#top");
    expect(out).not.toContain("/a/#here");
  });

  test("accepts trailing-slash folders", () => {
    const dir = fixture({
      "index.html": page(
        `<a href="/a/">slash</a><a href="/a">bare</a><a href="a/b/">relative</a>`,
      ),
      "a/index.html": page(`<a href="../">up</a><a href="b/#x">down</a>`),
      "a/b/index.html": page(`<p id="x">x</p>`),
    });
    const { code, out } = checkLinks(dir);
    expect(out).toStartWith("ok:");
    expect(code).toBe(0);
  });

  test("ignores external links", () => {
    const dir = fixture({
      "index.html": page(
        `<a href="https://example.com/nope/">a</a><a href="http://example.com">b</a>` +
          `<a href="mailto:x@example.com">c</a><script src="//cdn.example.com/x.js"></script>`,
      ),
    });
    const { code, out } = checkLinks(dir);
    expect(out).toStartWith("ok:");
    expect(code).toBe(0);
  });
});

/** the made-up component every engine test builds */
const SITE = "convex-example";
const BEACON_TOKEN = "t0ken";
const SHARED_FILES = [
  "hugo.toml",
  "layouts",
  "scripts",
  "themes",
  "assets",
  "static",
];

/** the title and weight of every docs page the fixtures use, in sidebar order */
const NAV: Record<string, { title: string; weight: number }> = {
  "get-started/README.md": { title: "Get started", weight: 10 },
  "set-up.md": { title: "Set-up", weight: 20 },
  "grants.md": { title: "Lending a role", weight: 30 },
  "errors.md": { title: "Errors", weight: 40 },
  "guides/README.md": { title: "Guides", weight: 100 },
  "guides/support.md": { title: "Support access", weight: 110 },
  "reference/README.md": { title: "API reference", weight: 300 },
  "reference/client.md": { title: "Example client", weight: 310 },
  "reference/mounting.md": { title: "Mounting", weight: 320 },
  "reference/checks.md": { title: "Checks", weight: 330 },
  "reference/types.md": { title: "Types", weight: 340 },
};

/** A site folder, by path: what `sites/<name>/` holds. */
function siteFolder(name: string): Record<string, string> {
  return {
    [`sites/${name}/hugo.toml`]: `[params]
  tagline = "Examples for Convex."
  description = "Examples for Convex, any shape. A component made up for these tests."
  beaconToken = "${BEACON_TOKEN}"
  [params.navbar.logo]
    width = 123
`,
    [`sites/${name}/home/_index.md`]: `---
title: "${name}: Examples for Convex"
description: "The homepage's own description."
layout: hextra-home
---

Examples.
`,
    [`sites/${name}/agents.md`]: `For agents: the package is \`@sayedhfatimi/${name}\`. {base}reference/ is the exact contract. Every page has a markdown copy, for example {base}reference/mounting/index.md.\n`,
    [`sites/${name}/nav.json`]: JSON.stringify(NAV),
  };
}

/**
 * A temp copy of the shared files with the made-up component's site folder and no real site, so
 * the repo's own build inputs and outputs are never touched. `files` (path → contents) are
 * written over it.
 */
function checkout(files: Record<string, string> = {}): string {
  const dir = tempDir();
  for (const name of SHARED_FILES)
    cpSync(join(root, name), join(dir, name), { recursive: true });
  write(dir, { ...siteFolder(SITE), ...files });
  return dir;
}

type Env = Record<string, string | undefined>;

/** Runs scripts/build.sh in `site` (a checkout()), for convex-example unless `env` says otherwise. */
function runBuild(site: string, env: Env) {
  const pinned = join(root, ".bin/hugo");
  const run = Bun.spawnSync([join(site, "scripts/build.sh")], {
    cwd: site,
    env: {
      ...process.env,
      HUGO: existsSync(pinned) ? pinned : process.env.HUGO,
      SITE,
      REF: undefined,
      REPO: undefined,
      PREVIEW_BASE_URL: undefined,
      HUGO_CF_BEACON: undefined,
      ...env,
    },
  });
  return {
    code: run.exitCode,
    out: run.stdout.toString() + run.stderr.toString(),
    site,
    pub: (path: string) => readFileSync(join(site, "public", path), "utf8"),
  };
}

/** Builds in a fresh checkout(). */
const build = (env: Env, files: Record<string, string> = {}) =>
  runBuild(checkout(files), env);

/** Every file under `dir`, by path, with its contents. */
function tree(dir: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(dir, {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [
        relative(dir, file),
        readFileSync(file).toString("base64"),
      ]),
  );
}

describe("build", () => {
  test(
    "renders a docs tree: links that leave docs/ point at GitHub at the ref, the rest stay on the site",
    () => {
      const repo = fixtureRepo({
        "docs/grants.md": [
          "# Grants",
          "",
          "A grant lends a role for a while.",
          "",
          "## Time limits",
          "",
          "Every grant ends.",
          "",
        ].join("\n"),
        "docs/get-started/README.md": "# Get started\n\nInstall, then check.\n",
        // the nested page is a reference one, so links climb out of reference/
        "docs/reference/mounting.md": [
          "# Mounting",
          "",
          "The code is [`x.ts`](../../example/convex/x.ts). Install as in [the README](../../README.md#install); see [the changelog](../../CHANGELOG.md), [time limits](../grants.md#time-limits), [the section](README.md) and [`require`](../reference/checks.md#require).",
          "",
        ].join("\n"),
        "docs/reference/README.md": "# API reference\n\nThe exports.\n",
        "docs/reference/checks.md": [
          "# Checks",
          "",
          "## `require`",
          "",
          "**Parameters:**",
          "",
          "- `ctx` (`QueryCtx`), required. The function's context.",
          "",
          "**Returns:** `Promise<void>`.",
          "",
        ].join("\n"),
      });
      const { code, out, site, pub } = build({
        REF: "main",
        REPO: repo,
      });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);

      // the footer: the release these docs are for, and the commits they were built from
      const footer = `<a href="https://github.com/sayedhfatimi/convex-example/tree/main" target="_blank" rel="noreferrer">Docs for v9.9.9</a>`;
      const home = pub("index.html");
      expect(home).toContain(
        `<meta property="og:image" content="https://convex-example.dev/brand/convex-example-og-light.png">`,
      );
      expect(home).not.toContain("cloudflareinsights");
      expect(home).toContain(footer);
      expect(home).toContain("site <code>unknown</code>"); // a temp copy isn't a checkout
      expect(home).toContain("A Valeon project");

      const check = pub("reference/mounting/index.html");
      expect(check).toContain(
        `href="https://github.com/sayedhfatimi/convex-example/blob/main/example/convex/x.ts"`,
      );
      expect(check).toContain(
        `href="https://github.com/sayedhfatimi/convex-example/blob/main/README.md#install"`,
      );
      expect(check).toContain(
        `href="https://github.com/sayedhfatimi/convex-example/blob/main/CHANGELOG.md"`,
      );
      expect(check).toContain(`href="/grants/#time-limits"`);
      // README.md is its section; the reference sidebar links /reference/ too, so match the prose link
      expect(check).toContain(`<a href="/reference/">the section</a>`);
      expect(check).toContain(`href="/reference/checks/#require"`);
      expect(check).toContain("<title>Mounting – convex-example</title>");
      expect(check).toContain(
        `<meta property="og:image" content="https://convex-example.dev/brand/convex-example-og-light.png">`,
      );
      expect(check).toContain(footer);
      expect(check).toContain(
        "https://github.com/sayedhfatimi/convex-example/edit/main/docs/reference/mounting.md",
      );

      expect(pub("get-started/index.html")).toContain(
        "https://github.com/sayedhfatimi/convex-example/edit/main/docs/get-started/README.md",
      );
      expect(pub("grants/index.html")).toContain(
        "https://github.com/sayedhfatimi/convex-example/edit/main/docs/grants.md",
      );
      const checks = pub("reference/checks/index.html");
      expect(checks).toContain(
        "https://github.com/sayedhfatimi/convex-example/edit/main/docs/reference/checks.md",
      );
      expect(checks).toContain(
        `<code class="vd-name">ctx</code><span class="vd-type">QueryCtx</span><span class="vd-qual vd-required">required</span>`,
      );
      expect(checkReference(join(site, "public"))).toEqual([]);

      expect(pub("changelog/index.html")).toContain(
        "<title>Changelog – convex-example</title>",
      );

      const data = JSON.parse(
        readFileSync(join(site, "data/build.json"), "utf8"),
      );
      expect(data).toMatchObject({
        ref: "main",
        version: "9.9.9",
        siteCommit: "unknown",
      });
      expect(data.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(data.builtAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      // what deploy.yml compares with the live site, and the Workers headers file
      expect(pub("version.txt")).toBe("9.9.9\n");
      const headers = pub("_headers");
      expect(headers).toContain(
        "/*.md\n  Content-Type: text/plain; charset=utf-8\n",
      );
      expect(headers).toContain(
        "/llms*.txt\n  Content-Type: text/plain; charset=utf-8\n",
      );
      expect(headers).not.toContain("X-Robots-Tag");
    },
    { timeout: 60_000 },
  );

  test(
    "every page names the component by the site's title and tagline, in a preview too",
    () => {
      const repo = fixtureRepo({
        "docs/get-started/README.md": "# Get started\n\nInstall, then check.\n",
        "docs/grants.md":
          "# Grants\n\nThe code is [`x.ts`](../example/convex/x.ts).\n",
        "docs/reference/README.md": "# API reference\n\nThe exports.\n",
        "docs/reference/mounting.md":
          "# Mounting\n\nThe code is [`x.ts`](../../example/convex/x.ts).\n",
      });
      const { code, out, site, pub } = build({
        REF: "main",
        REPO: repo,
        PREVIEW_BASE_URL: "https://preview.example.dev/",
      });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);

      const github = "https://github.com/sayedhfatimi/convex-example";
      const commit = git(repo, "rev-parse", "HEAD").trim();
      // Hextra's 404 page is its own document, without our head and footer
      const pages = readdirSync(join(site, "public"), {
        recursive: true,
        encoding: "utf8",
      }).filter((path) => path.endsWith(".html") && path !== "404.html");
      expect(pages).toContain("index.html");
      expect(pages).toContain("changelog/index.html");
      expect(pages).toContain("reference/mounting/index.html");
      for (const path of pages) {
        const html = pub(path);
        const alt = "convex-example: Examples for Convex.";
        for (const part of [
          `<meta property="og:image:alt" content="${alt}" />`,
          `<meta name="twitter:image:alt" content="${alt}" />`,
          `<a href="${github}/tree/main" target="_blank" rel="noreferrer">Docs for v9.9.9</a>`,
          `· convex-example <a href="${github}/commit/${commit}"`,
        ])
          expect([path, part, html.includes(part)]).toEqual([path, part, true]);
      }

      // a link that leaves docs/, on a page and in both markdown copies
      const file = `${github}/blob/main/example/convex/x.ts`;
      for (const path of ["grants", "reference/mounting"]) {
        expect(pub(`${path}/index.html`)).toContain(`href="${file}"`);
        expect(pub(`${path}/index.md`)).toContain(`](${file})`);
      }
      expect(pub("llms-full.txt").split(`](${file})`)).toHaveLength(3);
    },
    { timeout: 60_000 },
  );

  test(
    "a docs page missing from nav.json fails the build",
    () => {
      const repo = fixtureRepo({
        "docs/grants.md": "# Grants\n",
        "docs/not-in-nav.md": "# Not in nav\n",
      });
      const { code, out } = build({ REF: "main", REPO: repo });
      expect(code).not.toBe(0);
      expect(out).toContain("docs/not-in-nav.md");
    },
    { timeout: 60_000 },
  );

  test(
    "HTML comment lines in the docs stay out of the site, except inside code blocks",
    () => {
      const repo = fixtureRepo({
        "docs/grants.md": [
          "# Grants",
          "",
          "<!-- sample: condensed -->",
          "```ts",
          "const x = 1;",
          "```",
          "",
          "```html",
          "<!-- kept: inside a code block -->",
          "```",
          "",
        ].join("\n"),
      });
      const { code, out, site } = build({ REF: "main", REPO: repo });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);
      const grants = readFileSync(
        join(site, "public/grants/index.html"),
        "utf8",
      );
      expect(grants).not.toContain("sample: condensed");
      expect(grants).toContain("kept: inside a code block");
    },
    { timeout: 60_000 },
  );
});

/** docs with every shape the reference layout handles */
const REFERENCE_DOCS: Record<string, string> = {
  "docs/get-started/README.md":
    "# Get started\n\nInstall, then check.\n\n**See also:** [the API reference](../reference/README.md).\n",
  // written like a reference page, outside the reference: it stays as written
  "docs/grants.md": `# Grants

A grant lends a role for a while.

## \`grant\`

**Parameters:**

- \`role\` (\`string\`), required. The role lent.
- \`expired\`: the grant has ended.
`,
  // the navbar's logos, so that every link resolves
  "docs/brand/convex-example.svg": "<svg/>",
  "docs/brand/convex-example.on-dark.svg": "<svg/>",
  "docs/guides/README.md": "# Guides\n\nWorked examples.\n",
  "docs/guides/support.md": "# Support access\n\nStaff borrow a role.\n",
  // the landing page: its lists are not entries
  "docs/reference/README.md": `# API reference

The exports.

- \`Example\` (\`class\`), required. The client.
- \`register\`: the test helper.
`,
  "docs/reference/client.md": `# Example client

The client your app builds.

## \`createExample\`

**Parameters:**

- \`options\` (\`ExampleOptions\`), required. The options.
- \`name\` (\`string\`), default \`"example"\`. The name it is mounted under.

**Returns:** an \`Example\`.

**Example:**

\`\`\`ts
const example = createExample({ roles });
\`\`\`

## \`options.roles\`

The roles your app declares.
`,
  "docs/reference/mounting.md": `# Mounting

The component definition.

## \`convex.config\`

The default export, passed to \`app.use\`.

## Mounting it twice with \`name\`

Each mount has its own tables.
`,
  "docs/reference/checks.md": `# Checks

The methods that ask.

## \`require\`

**Parameters:**

- \`ctx\` (\`QueryCtx\`), required. The function's context.
- \`args\` ([\`RoleRef\`](types.md#roleref)), required. The role.
- \`hint\` ([\`HintSpec\`](types.md#hintspec)), default \`"none"\`. A plain-text hint.

**Returns:** \`Promise<CheckResult>\`.

**Errors:**

- \`wrong_context\`: called from an action.

**Behaviour:**

- Reads only the caller's grants.

**See also:** [Grants](../grants.md), [Get started](../get-started/README.md).

## \`report\`

**Parameters:**

- \`args\` (\`{ role?: RoleName }\`), default \`{}\`:
  - \`role\` (\`string\`), optional. Check only this role.

**Returns:** \`Promise<Report>\`: one result per role, with \`ok\`, the \`steps\` in order (each \`{ step, ok }\`), and per kind:

- env: \`versions\`, the versions present;
- store: \`latencyMs\`, the round trip's time.

**See also:** [Grants](../grants.md).
`,
  "docs/reference/types.md": `# Types

The exported types.

## Names

### \`RoleName\`

A role's name.

### \`RoleRef\`

**Fields:**

- \`role\` (\`RoleName\`), required. The role.
- \`tenant\` (\`string\`), optional. The role's tenant.

### \`HintSpec\`

What a hint keeps.

## Results

### \`CheckResult\`

Whether the caller has the role.
`,
};

/** a homepage with one of each link the homepage's shortcodes write */
const REFERENCE_HOME = `---
title: "convex-example: Examples for Convex"
layout: hextra-home
---

{{< hextra/hero-badge link="/grants/" >}}
Lend a role
{{< /hextra/hero-badge >}}

{{< hextra/hero-button text="Get started" link="/get-started/" >}}
{{< hextra/hero-button text="Live demo" link="https://demo.convex-example.dev" >}}

{{< use-case title="Support access" link="/guides/support/" >}}
Staff borrow a role for a while.
{{< /use-case >}}
`;

/**
 * What REFERENCE_DOCS holds, page by page: entry headings (h2 and h3), labels, parameter rows (a
 * name and a type), definition rows, pulled-up defaults, and the search index's fragments (one
 * per h2 and h3, plus the page's own).
 */
const REFERENCE_COUNTS: Record<string, PageCounts> = {
  client: {
    entries: 2,
    labels: 3,
    params: 2,
    defs: 0,
    defaults: 1,
    search: 3,
  },
  mounting: {
    entries: 1,
    labels: 0,
    params: 0,
    defs: 0,
    defaults: 0,
    search: 3,
  },
  checks: {
    entries: 2,
    labels: 8,
    params: 5,
    defs: 1,
    defaults: 2,
    search: 3,
  },
  types: {
    entries: 4,
    labels: 1,
    params: 2,
    defs: 0,
    defaults: 0,
    search: 7,
  },
};

describe("reference layout", () => {
  let built: ReturnType<typeof build>;
  beforeAll(() => {
    built = build(
      { REF: "main", REPO: fixtureRepo(REFERENCE_DOCS) },
      { [`sites/${SITE}/home/_index.md`]: REFERENCE_HOME },
    );
  }, 60_000);
  const pub = (path: string) => built.pub(path);

  test("reference pages render as parameter lists", () => {
    expect(built.out).not.toContain("ERROR");
    expect(built.code).toBe(0);
    expect(checkReference(join(built.site, "public"))).toEqual([]);

    const index = readdirSync(join(built.site, "public")).find((name) =>
      /search-data.*\.json$/.test(name),
    );
    const search: Record<string, { data: Record<string, string> }> = JSON.parse(
      pub(index ?? "missing-search-index.json"),
    );

    // every count, page by page, so a change in the templates shows up here
    const counted: Record<string, PageCounts> = {};
    for (const name of Object.keys(REFERENCE_COUNTS)) {
      const html = pub(`reference/${name}/index.html`);
      const n = (re: RegExp) => (html.match(re) ?? []).length;
      counted[name] = {
        entries: n(/<h[23] [^>]*class="vd-entry"/g),
        labels: n(/<p class="vd-label"/g),
        params: n(/<li class="vd-row">/g),
        defs: n(/<li class="vd-row vd-def">/g),
        defaults: n(/<span class="vd-default">/g),
        search: Object.keys(search[`/reference/${name}/`]?.data ?? {}).length,
      };
    }
    expect(counted).toEqual(REFERENCE_COUNTS);
    const labels: Record<string, number> = {};
    for (const name of Object.keys(REFERENCE_COUNTS))
      for (const [, label = ""] of pub(`reference/${name}/index.html`).matchAll(
        /<p class="vd-label" data-label="([^"]*)"/g,
      ))
        labels[label] = (labels[label] ?? 0) + 1;
    expect(labels).toEqual({
      Parameters: 3,
      Returns: 3,
      Errors: 1,
      Behaviour: 1,
      Example: 1,
      "See also": 2,
      Fields: 1,
    });

    const checks = pub("reference/checks/index.html");
    expect(checks).toMatch(/<main id="content" class="[^"]*\bvd-ref\b/);
    // Hextra's attribute order: the search index splits pages on `<hN data-hextra-search-id="…"`
    expect(checks).toContain(
      `<h2 data-hextra-search-id="require" class="vd-entry">`,
    );
    // a linked type keeps its link; the <code> wrapper is dropped
    expect(checks).toContain(
      `<code class="vd-name">args</code><span class="vd-type"><a href="/reference/types/#roleref">RoleRef</a></span><span class="vd-qual vd-required">required</span>`,
    );
    // a nested row under an object with a default
    expect(checks).toContain(
      `<code class="vd-name">args</code><span class="vd-type">{ role?: RoleName }</span><span class="vd-default">default <code>{}</code></span></span><ul>\n<li class="vd-row"><span class="vd-row-head"><code class="vd-name">role</code>`,
    );
    expect(checks).toContain(
      `<p class="vd-label" data-label="Returns">Returns</p><p><code>Promise&lt;CheckResult&gt;</code>`,
    );
    expect(checks).toContain(
      `<li class="vd-row vd-def"><span class="vd-row-head"><code>wrong_context</code>`,
    );
    // a label with text of its own keeps it, in a paragraph after the label
    expect(pub("reference/client/index.html")).toContain(
      `<p class="vd-label" data-label="Returns">Returns</p><p>an <code>Example</code>.</p>`,
    );
    // ...and when a list follows that text, the list stays after it
    expect(checks).toContain(
      `<p class="vd-label" data-label="Returns">Returns</p><p><code>Promise&lt;Report&gt;</code>: one result per role, with <code>ok</code>, the <code>steps</code> in order (each <code>{ step, ok }</code>), and per kind:</p>\n<ul>\n<li>env: <code>versions</code>`,
    );

    // ", default X" becomes vd-default
    expect(checks).toContain(
      `<code class="vd-name">hint</code><span class="vd-type"><a href="/reference/types/#hintspec">HintSpec</a></span><span class="vd-default">default <code>&quot;none&quot;</code></span></span>A plain-text hint`,
    );
    expect(pub("reference/client/index.html")).toContain(
      `<code class="vd-name">name</code><span class="vd-type">string</span><span class="vd-default">default <code>&quot;example&quot;</code></span></span>`,
    );

    // outside the reference nothing is rewritten, whatever the page looks like
    for (const path of ["grants/index.html", "get-started/index.html"]) {
      const html = pub(path);
      for (const name of ["vd-ref", "vd-entry", "vd-label", "vd-row"])
        expect(html).not.toContain(name);
    }

    // the landing page keeps its lists as written: no rows
    expect(pub("reference/index.html")).not.toContain("vd-row");

    // each entry's search fragment stops at its own end, never running on into the next
    // entry's name (what happens when the heading marker is missed)
    expect(search["/reference/checks/"]?.data["require#require"]).toEndWith(
      "See also: Grants, Get started.",
    );
    const runOn: string[] = [];
    for (const [url, { data }] of Object.entries(search)) {
      if (!url.startsWith("/reference/")) continue;
      const titles = Object.keys(data).map((key) => key.split("#")[1]);
      for (const [key, text] of Object.entries(data))
        if (titles.some((title) => title && text.endsWith(`\n${title}`)))
          runOn.push(`${url} ${key}`);
    }
    expect(runOn).toEqual([]);

    const md = pub("reference/checks/index.md");
    expect(md).toContain("**Parameters:**");
    expect(md).not.toContain(`class="vd-`); // the site's classes stay out of the markdown copy
  });

  /** The sidebar's `<ul>` whose class list has `cls`, nested lists and all. */
  function sidebarList(html: string, cls: string): string {
    const open = new RegExp(`<ul class="[^"]*(?:^|\\s)${cls}(?:\\s|")`).exec(
      html,
    );
    if (!open) return "";
    const tags = /<ul[\s>]|<\/ul>/g;
    tags.lastIndex = open.index + 1;
    let depth = 1;
    for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
      depth += tag[0] === "</ul>" ? -1 : 1;
      if (depth === 0) return html.slice(open.index, tag.index + 5);
    }
    return "";
  }
  /** The opening `<a …>` tag that links to `href`. */
  const anchor = (html: string, href: string) =>
    new RegExp(`<a\\s[^>]*href="${href}"[^>]*>`).exec(html)?.[0] ?? "";

  test("the reference has its own sidebar; the docs sidebar links to it once", () => {
    const checks = pub("reference/checks/index.html");
    const desktop = sidebarList(checks, "hx:max-md:hidden");
    expect(desktop).toMatch(/^<ul class="[^"]*\bvd-ref-side\b/);
    expect(desktop).toMatch(
      /href="\/get-started\/"[^>]*>\s*<span[^>]*>‹ Docs</,
    );
    expect(desktop).toContain("API reference");
    expect(checks).toContain("vd-ref-back");
    expect(desktop).toMatch(
      /href="\/reference\/"[^>]*>\s*<span[^>]*>Overview</,
    );
    // Overview, then the pages in nav.json order (not the alphabet's), and nothing else
    expect([...desktop.matchAll(/href="(\/[^"]*)"/g)].map((m) => m[1])).toEqual(
      [
        "/get-started/",
        "/reference/",
        "/reference/client/",
        "/reference/mounting/",
        "/reference/checks/",
        "/reference/types/",
      ],
    );
    // every entry of the page, in order
    expect(desktop).toMatch(/href="#require"[^>]*>\s*<code>require<\/code>/);
    expect(desktop).toMatch(/href="#report"[^>]*>\s*<code>report<\/code>/);
    expect(desktop).toMatch(/<ul class="vd-ref-entries">/);
    expect(anchor(desktop, "#require")).toContain("vd-ref-entry");
    // this page's entries are all level 2: no sub-entries
    expect(desktop).not.toContain("vd-ref-entry-sub");
    expect(anchor(desktop, "/reference/checks/")).toContain(
      "hextra-sidebar-active-item",
    );
    expect(anchor(desktop, "/reference/client/")).not.toContain(
      "hextra-sidebar-active-item",
    );

    // level-3 entries, under headings that are not entries
    const types = sidebarList(
      pub("reference/types/index.html"),
      "hx:max-md:hidden",
    );
    expect(types.match(/class="[^"]*\bvd-ref-entry\b/g)).toHaveLength(4);
    expect(types.match(/class="[^"]*\bvd-ref-entry-sub\b/g)).toHaveLength(4);
    expect(types).toMatch(/href="#roleref"[^>]*>\s*<code>RoleRef<\/code>/);
    expect(types).not.toContain(`href="#names"`);
    // a dotted name is an entry; its anchor drops the dot
    const client = sidebarList(
      pub("reference/client/index.html"),
      "hx:max-md:hidden",
    );
    expect(client.match(/class="[^"]*\bvd-ref-entry\b/g)).toHaveLength(2);
    expect(client).toMatch(
      /href="#optionsroles"[^>]*>\s*<code>options\.roles<\/code>/,
    );

    const mobile = sidebarList(checks, "hx:md:hidden");
    expect(mobile).toMatch(/^<ul class="[^"]*\bvd-ref-side\b/);
    for (const link of [
      "/get-started/",
      "/reference/",
      "/guides/",
      "/changelog/",
    ])
      expect(mobile).toContain(`href="${link}"`);
    expect(mobile).toMatch(/href="#require"[^>]*>\s*<code>require<\/code>/);

    const docs = sidebarList(pub("grants/index.html"), "hx:max-md:hidden");
    expect(docs).not.toContain("vd-ref-side");
    expect(docs.split(`href="/reference/"`)).toHaveLength(2);
    expect(docs).not.toContain(`href="/reference/checks/"`);
    const ref = docs.indexOf(`href="/reference/"`);
    const item = docs.slice(
      docs.lastIndexOf("<li", ref),
      docs.indexOf("</li>", ref),
    );
    expect(item).toContain("API reference");
    expect(item).not.toContain("hextra-sidebar-collapsible-button");
    for (const link of ["/get-started/", "/grants/", "/guides/"])
      expect(docs).toContain(`href="${link}"`);
  });

  test("the homepage and llms.txt: every link resolves, the demo opens in a new tab, the agents text is the site's own", () => {
    const links = checkLinks(join(built.site, "public"));
    expect(links.out).toStartWith("ok:");
    expect(links.code).toBe(0);

    const home = pub("index.html");
    expect(home).toContain(`<a href="/guides/support/">Support access</a>`);
    expect(home).toMatch(/<a href="\/grants\/"[^>]*>\s*Lend a role/);
    expect(home).toMatch(
      /<a href="https:\/\/demo\.convex-example\.dev" class="not-prose [^"]*" target="_blank" rel="noreferrer">Live demo\s*<\/a>/,
    );

    // the agent block: everything between the summary and the first section
    const llms = pub("llms.txt");
    const agents = llms.slice(0, llms.indexOf("\n## "));
    expect(agents).toContain(
      "\n\nFor agents: the package is `@sayedhfatimi/convex-example`. https://convex-example.dev/reference/ is the exact contract. Every page has a markdown copy, for example https://convex-example.dev/reference/mounting/index.md.\n\n",
    );
    expect(
      existsSync(join(built.site, "public/reference/mounting/index.md")),
    ).toBe(true);
    expect(llms).not.toContain("{base}");
    // every top-level page sorts before the first section after Get started: one Docs group
    expect(llms.match(/^## Docs$/gm)).toHaveLength(1);
    expect(llms.match(/^## Guides$/gm)).toHaveLength(1);
  });

  test(
    'a decimal default stays whole; a later or linked "Defaults to" stays in the prose; an unclosed paren never makes a row',
    () => {
      const repo = fixtureRepo({
        "docs/reference/README.md": "# API reference\n\nThe exports.\n",
        "docs/reference/checks.md": [
          "# Checks",
          "",
          "## `require`",
          "",
          "**Parameters:**",
          "",
          "- `factor` (`number`), default 1.5. How much to back off.",
          "- `ratio` (number), optional. Defaults to 0.25. The share kept.",
          "- `ttl` (number), optional. How long it lasts. Defaults to the account's.",
          "- `link` (string), optional. Defaults to the [account's](types.md) value.",
          "",
          "## `can`",
          "",
          "**Notes:**",
          "",
          "- `mode` (see below",
          "",
          "Prose after the list ends here).",
          "",
        ].join("\n"),
      });
      const { code, out, site } = build({ REF: "main", REPO: repo });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);
      const checks = readFileSync(
        join(site, "public/reference/checks/index.html"),
        "utf8",
      );
      expect(checks).toContain(
        `<code class="vd-name">factor</code><span class="vd-type">number</span><span class="vd-default">default 1.5</span></span>How much to back off.`,
      );
      expect(checks).toContain(
        `<code class="vd-name">ratio</code><span class="vd-type">number</span><span class="vd-default">default 0.25</span><span class="vd-qual">optional</span></span>The share kept.`,
      );
      // "Defaults to" pulls up only as a row's opening sentence, and never across a tag
      for (const name of ["ttl", "link"]) {
        const row = checks.match(
          new RegExp(`<code class="vd-name">${name}</code>[\\s\\S]*?</li>`),
        )?.[0];
        expect(row).toContain(`<span class="vd-qual">optional</span>`);
        expect(row).not.toContain("vd-default");
        expect(row).toContain("Defaults to the");
      }
      expect(checks).toContain("<li><code>mode</code> (see below</li>");
      expect(checks).not.toContain(`<code class="vd-name">mode</code>`);
    },
    { timeout: 60_000 },
  );

  test(
    "an entry name with < is escaped once in the reference sidebar",
    () => {
      const repo = fixtureRepo({
        "docs/reference/README.md": "# API reference\n\nThe exports.\n",
        "docs/reference/types.md": [
          "# Policy",
          "",
          "## `Result<T>`",
          "",
          "A result.",
          "",
          "### `Page<Item & Meta>`",
          "",
          "A page.",
          "",
        ].join("\n"),
      });
      const { code, out, site } = build({ REF: "main", REPO: repo });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);
      expect(checkReference(join(site, "public"))).toEqual([]);
      const policy = readFileSync(
        join(site, "public/reference/types/index.html"),
        "utf8",
      );
      const desktop = sidebarList(policy, "hx:max-md:hidden");
      for (const [name, html] of [
        ["Result<T>", "Result&lt;T&gt;"],
        ["Page<Item & Meta>", "Page&lt;Item &amp; Meta&gt;"],
      ]) {
        const id = new RegExp(
          `<h[23] data-hextra-search-id="([^"]+)" class="vd-entry"><code>${html}</code>`,
        ).exec(policy)?.[1];
        expect(id).toBeDefined();
        expect(desktop).toMatch(
          new RegExp(`href="#${id}"[^>]*>\\s*<code>${html}</code></a>`),
        );
        expect(desktop).not.toContain(`<code>${name}</code>`);
      }
      expect(desktop).not.toContain("&amp;lt;");
      expect(desktop).not.toContain("&amp;amp;");
      // a level-3 entry is a sub-entry
      const sub = /<h3 data-hextra-search-id="([^"]+)" class="vd-entry">/.exec(
        policy,
      )?.[1];
      expect(anchor(desktop, `#${sub}`)).toContain("vd-ref-entry-sub");
    },
    { timeout: 60_000 },
  );
});

describe("descriptions", () => {
  test(
    "each page's description is its first paragraph's opening sentences as plain text, never its heading or a table",
    () => {
      const long = `${"A sentence that goes on and on ".repeat(10)}until it ends.`;
      const repo = fixtureRepo({
        "docs/grants.md": [
          "# Grants",
          "",
          "This page covers [grants](reference/grants.md#grant) and `openGrant`. It is **short**.",
          "",
          "A second paragraph, never in the description.",
          "",
        ].join("\n"),
        "docs/guides/README.md": [
          "# Key holders",
          "",
          "This page compares what the two key holders support.",
          "",
          "| | Env | AWS KMS |",
          "| --- | --- | --- |",
          "| Reads in a query | yes | no |",
          "",
        ].join("\n"),
        "docs/set-up.md": [
          "# Env key set-up",
          "",
          "<!-- sample: condensed -->",
          "1. **Key.** A list item.",
          "",
          "```ts",
          "const notProse = 1;",
          "```",
          "",
          "After the list, the prose.",
          "",
        ].join("\n"),
        "docs/errors.md": `# Staff reach\n\n${long}\n`,
      });
      const { code, out, site } = build({ REF: "main", REPO: repo });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);
      const description = (path: string) =>
        readFileSync(join(site, "public", path, "index.html"), "utf8").match(
          /<meta name="description" content="([^"]*)"/,
        )?.[1];

      expect(description("grants")).toBe(
        "This page covers grants and openGrant. It is short.",
      );
      expect(description("grants")).not.toStartWith("Grants This");
      expect(description("guides")).toBe(
        "This page compares what the two key holders support.",
      );
      expect(description("set-up")).toBe("After the list, the prose.");
      const cut = description("errors") ?? "";
      expect(cut).toEndWith("…");
      expect(cut.length).toBeLessThanOrEqual(200);
      expect(description("changelog")).toBe(
        "Every convex-example release and what changed.",
      );
    },
    { timeout: 60_000 },
  );
});

describe("analytics", () => {
  const beacons = (html: string) =>
    html.match(/<script[^>]*cloudflareinsights[^>]*>/g) ?? [];

  test(
    "the Cloudflare beacon is on every page, once, with the site's token, only when HUGO_CF_BEACON is on",
    () => {
      const repo = fixtureRepo({ "docs/grants.md": "# Grants\n" });
      const site = checkout();
      for (const HUGO_CF_BEACON of [undefined, "", "off", "on"]) {
        const { code, out, pub } = runBuild(site, {
          REF: "main",
          REPO: repo,
          HUGO_CF_BEACON,
        });
        expect(out).not.toContain("ERROR");
        expect(code).toBe(0);
        for (const path of ["index.html", "grants/index.html"]) {
          const html = pub(path);
          if (HUGO_CF_BEACON === "on") {
            expect(html).toContain(
              `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${BEACON_TOKEN}"}'></script>`,
            );
            expect(beacons(html)).toHaveLength(1);
            expect(beacons(html)[0]).not.toContain("integrity=");
          } else {
            expect(html).not.toContain("cloudflareinsights");
            expect(html).not.toContain(BEACON_TOKEN);
          }
        }
      }
    },
    { timeout: 60_000 },
  );

  test(
    "HUGO_CF_BEACON=on fails the build when the site has no token; without the switch it builds",
    () => {
      const repo = fixtureRepo({ "docs/grants.md": "# Grants\n" });
      const config = siteFolder(SITE)[`sites/${SITE}/hugo.toml`] ?? "";
      const without = config.replace(/^ *beaconToken = .*\n/m, "");
      expect(without).not.toBe(config);
      for (const text of [without, config.replace(`"${BEACON_TOKEN}"`, `""`)]) {
        const site = checkout({ [`sites/${SITE}/hugo.toml`]: text });
        const env = { REF: "main", REPO: repo };
        const on = runBuild(site, { ...env, HUGO_CF_BEACON: "on" });
        expect(on.code).not.toBe(0);
        expect(on.out).toContain("beaconToken");
        expect(on.out).toContain(`sites/${SITE}/hugo.toml`);
        expect(runBuild(site, env).code).toBe(0);
      }
    },
    { timeout: 60_000 },
  );
});

describe("pages for AI coding assistants", () => {
  test(
    "llms.txt lists every page, llms-full.txt has them all in nav order, and each page has an index.md with absolute links",
    () => {
      const repo = fixtureRepo({
        "docs/grants.md":
          "# Grants\n\nA grant lends a role for a while. More text.\n\n## Time limits\n\nEvery grant ends.\n",
        "docs/get-started/README.md": "# Get started\n\nInstall, then check.\n",
        "docs/reference/README.md": "# API reference\n\nThe exports.\n",
        "docs/reference/mounting.md": [
          "# First check",
          "",
          "A check asks one question. Then it answers.",
          "",
          "Code is [`firstCheck.ts`](../../example/convex/firstCheck.ts); see [Time limits](../grants.md#time-limits), [the section](README.md) and [the top](#top).",
          "",
          "```ts",
          "const kept = list[0](../not-a-link.md);",
          "```",
          "",
        ].join("\n"),
      });
      const { code, out, site, pub } = build({ REF: "main", REPO: repo });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);

      // llms.txt: title, summary, then one entry per page
      const llms = pub("llms.txt");
      const lines = llms.split("\n");
      expect(lines[0]).toBe("# convex-example");
      expect(lines[2]).toStartWith("> Examples for Convex, any shape.");
      const entries = lines.filter((line) => line.startsWith("- ["));
      const pages = [
        "get-started",
        "grants",
        "reference",
        "reference/mounting",
        "changelog",
      ];
      expect(entries).toHaveLength(pages.length);
      // the title is nav.json's, not the page's own heading
      expect(llms).toContain(
        "- [Mounting](https://convex-example.dev/reference/mounting/index.md): A check asks one question.",
      );
      expect(llms).toContain("\n## Get started\n");
      // every top-level page sorts before the first section after Get started: one Docs group
      expect(llms.match(/^## Docs$/gm)).toHaveLength(1);
      expect(llms).toContain("\n## API reference\n");
      // every entry's markdown copy is a built file; the homepage is not listed
      for (const entry of entries) {
        const url = entry.match(
          /\]\(https:\/\/convex-example\.dev\/([^)]*)\)/,
        )?.[1];
        expect(existsSync(join(site, "public", url ?? "missing"))).toBe(true);
      }
      expect(existsSync(join(site, "public/index.md"))).toBe(false);

      // llms-full.txt: every title, in nav order, no homepage shortcodes
      const full = pub("llms-full.txt");
      const at = [
        "Get started",
        "Lending a role",
        "API reference",
        "Mounting",
        "Changelog",
      ].map((t) =>
        full.indexOf(`\ntitle: "${t}"\nurl: https://convex-example.dev/`),
      );
      expect(at.every((i) => i > 0)).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      expect(full).not.toContain("{{<");
      expect(full).not.toContain("hextra/");

      // the markdown copy: absolute links, code blocks untouched, docs links point at pages
      const md = pub("reference/mounting/index.md");
      expect(md).toStartWith("# First check\n");
      expect(md.replace(/```[\s\S]*?```/g, "")).not.toMatch(
        /\]\((?!https?:\/\/)[^)#][^)]*\)/,
      );
      expect(md).toContain(
        "](https://github.com/sayedhfatimi/convex-example/blob/main/example/convex/firstCheck.ts)",
      );
      expect(md).toContain("](https://convex-example.dev/grants/#time-limits)");
      expect(md).toContain("](https://convex-example.dev/reference/)");
      expect(md).toContain(
        "](https://convex-example.dev/reference/mounting/#top)",
      );
      expect(md).toContain("list[0](../not-a-link.md)");
      expect(full).toContain(
        "](https://convex-example.dev/grants/#time-limits)",
      );

      // no feed (check-links is not run here: [the top](#top) names no heading)
      expect(existsSync(join(site, "public/index.xml"))).toBe(false);
    },
    { timeout: 60_000 },
  );

  test(
    "every page links llms.txt and llms-full.txt (a head link and the footer), and the sitemap lists both",
    () => {
      const repo = fixtureRepo({
        "docs/grants.md": "# Grants\n\nA grant lends a role.\n",
        "docs/get-started/README.md": "# Get started\n\nInstall, then check.\n",
        "docs/reference/mounting.md": "# Mounting\n\nThe component mounts.\n",
      });
      const { code, out, pub } = build({ REF: "main", REPO: repo });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);

      // AI browsers open only addresses they have seen: the home page and an inner page both carry them
      for (const path of ["index.html", "reference/mounting/index.html"]) {
        const html = pub(path);
        const head = html.slice(0, html.indexOf("</head>"));
        expect(head).toContain(
          `<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt">`,
        );
        const footer = html.slice(html.indexOf(`<div class="vd-footer">`));
        expect(footer).toContain(
          `For AI assistants: <a href="/llms.txt">llms.txt</a> · <a href="/llms-full.txt">llms-full.txt</a>`,
        );
      }

      // the sitemap: every page, plus the two text files
      const sitemap = pub("sitemap.xml");
      expect(sitemap).toContain(
        "<loc>https://convex-example.dev/reference/mounting/</loc>",
      );
      expect(sitemap).toContain(
        "<loc>https://convex-example.dev/llms.txt</loc>",
      );
      expect(sitemap).toContain(
        "<loc>https://convex-example.dev/llms-full.txt</loc>",
      );
      expect(sitemap.match(/<loc>[^<]*llms/g)).toHaveLength(2);
    },
    { timeout: 60_000 },
  );
});

describe("homepage use cases", () => {
  test(
    "a card links its page even when the page is missing, so check-links fails the build",
    () => {
      const repo = fixtureRepo({
        "docs/get-started/README.md": "# Get started\n\nInstall, then check.\n",
      });
      const { code, out, site } = build(
        { REF: "main", REPO: repo },
        {
          "sites/convex-example/home/_index.md": [
            "---",
            'title: "convex-example"',
            "layout: hextra-home",
            "---",
            "",
            '{{< use-case title="Support access" link="/grants/" >}}',
            "Staff borrow a role for a while.",
            "{{< /use-case >}}",
            "",
          ].join("\n"),
        },
      );
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);

      const home = readFileSync(join(site, "public/index.html"), "utf8");
      expect(home).toContain(`<a href="/grants/">Support access</a>`);

      const links = checkLinks(join(site, "public"));
      expect(links.code).not.toBe(0);
      expect(links.out).toContain("/index.html: /grants/");
    },
    { timeout: 60_000 },
  );
});

/** Runs git in `repo` as a throwaway identity; throws when git fails. */
function git(repo: string, ...args: string[]): string {
  const run = Bun.spawnSync(
    ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { cwd: repo },
  );
  if (run.exitCode !== 0)
    throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`);
  return run.stdout.toString();
}

/** A one-commit git repo (branch `main`) shaped like convex-example, plus `files`. */
function fixtureRepo(
  files: Record<string, string | Uint8Array>,
  version = "9.9.9",
): string {
  const repo = fixture({
    "package.json": `{ "version": "${version}" }\n`,
    "CHANGELOG.md": "# Changelog\n",
    ...files,
  });
  git(repo, "init", "--quiet", "--initial-branch=main");
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", "fixture");
  return repo;
}

/** Commits `files` on a new branch `name` off main, then returns to main. */
function branchWith(repo: string, name: string, files: Record<string, string>) {
  git(repo, "checkout", "--quiet", "-b", name);
  write(repo, files);
  git(repo, "add", ".");
  git(repo, "commit", "--quiet", "-m", `on ${name}`);
  git(repo, "checkout", "--quiet", "main");
}

describe("production ref", () => {
  test(
    "refs/tags/v<version> builds the tag, never a branch of the same name; the site sees v<version>",
    () => {
      const repo = fixtureRepo(
        {
          "docs/grants.md": "# Grants\n\nFrom the tag.\n",
        },
        "1.0.0",
      );
      git(repo, "tag", "-a", "v1.0.0", "-m", "v1.0.0");
      branchWith(repo, "v1.0.0", {
        "docs/grants.md": "# Grants\n\nFrom the branch.\n",
        "package.json": `{ "version": "6.6.6" }\n`,
      });
      const { code, out, site } = build({
        REF: "refs/tags/v1.0.0",
        REPO: repo,
      });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);
      const grants = readFileSync(
        join(site, "public/grants/index.html"),
        "utf8",
      );
      expect(grants).toContain("From the tag.");
      expect(grants).not.toContain("From the branch.");
      const data = JSON.parse(
        readFileSync(join(site, "data/build.json"), "utf8"),
      );
      expect(data).toMatchObject({ ref: "v1.0.0", version: "1.0.0" });
      expect(readFileSync(join(site, "public/version.txt"), "utf8")).toBe(
        "1.0.0\n",
      );
      expect(grants).toContain(
        `<a href="https://github.com/sayedhfatimi/convex-example/tree/v1.0.0" target="_blank" rel="noreferrer">Docs for v1.0.0</a>`,
      );
    },
    { timeout: 60_000 },
  );

  test(
    "refs/tags/v<version> fails when only a branch of that name exists",
    () => {
      const repo = fixtureRepo({
        "docs/grants.md": "# Grants\n",
      });
      branchWith(repo, "v2.0.0", { "x.txt": "x\n" });
      const { code, out, site } = build({
        REF: "refs/tags/v2.0.0",
        REPO: repo,
      });
      expect(code).not.toBe(0);
      // the fetch failed, not something later (a missing Hugo would also exit non-zero)
      expect(out).toContain("couldn't find remote ref refs/tags/v2.0.0");
      expect(existsSync(join(site, "public"))).toBe(false);
    },
    { timeout: 60_000 },
  );

  test("a REF that isn't a ref name is refused before any fetch", () => {
    for (const ref of ["--upload-pack=touch x", "main:main", "+main", "v1^"]) {
      const { code, out } = build({ REF: ref, REPO: "/nonexistent" });
      expect(code).not.toBe(0);
      expect(out).toContain("is not a branch or tag name");
    }
  });
});

describe("SITE", () => {
  /** each one names no folder in sites/; `../scripts` and `convex-example/` do exist on disk */
  const REFUSED = [
    undefined,
    "",
    "nope",
    "../x",
    "../scripts",
    `${SITE}/`,
    ".",
    "-x",
  ];

  test("both scripts refuse a SITE that isn't a folder in sites/, before any fetch", () => {
    const site = checkout({ "sites/notes": "a file\n" });
    for (const script of ["build.sh", "resolve-version.sh"])
      for (const name of [...REFUSED, "notes"]) {
        const run = Bun.spawnSync([join(site, "scripts", script)], {
          cwd: site,
          env: {
            ...process.env,
            SITE: name,
            REF: "main",
            REPO: "/nonexistent",
            NPM_LATEST_URL: "file:///nonexistent",
          },
        });
        expect([
          script,
          name,
          run.exitCode,
          run.stdout.toString(),
          run.stderr.toString(),
        ]).toEqual([
          script,
          name,
          1,
          "",
          `error: SITE '${name ?? ""}' is not a folder in sites/\n`,
        ]);
      }
  });

  test(
    "building one site then another in the same checkout gives what a clean build gives",
    () => {
      const icon = (name: string) =>
        readFileSync(join(root, "themes/hextra/static", name));
      const other = "convex-other";
      const a = fixtureRepo({
        "docs/nav.json": JSON.stringify(NAV),
        "docs/get-started/README.md": "# Get started\n\nInstall.\n",
        "docs/grants.md": "# Grants\n\nA grant lends a role.\n",
        "docs/grants.png": "not a page",
        "docs/guides/README.md": "# Guides\n\nWorked examples.\n",
        "docs/reference/README.md": "# API reference\n\nThe exports.\n",
        "docs/brand/only-a.svg": "<svg/>",
        "docs/brand/icon-512.png": icon("android-chrome-192x192.png"),
      });
      const b = fixtureRepo(
        {
          "docs/get-started/README.md": "# Get started\n\nThe other one.\n",
          "docs/brand/icon-512.png": icon("apple-touch-icon.png"),
        },
        "2.0.0",
      );
      // what a build of the other site reads and writes, besides the clone
      const outputs = (site: string) =>
        ["public", "content", "data", "generated", "static", "assets"].map(
          (dir) => [dir, tree(join(site, dir))],
        );
      const files = siteFolder(other);
      const env = { SITE: other, REF: "main", REPO: b };
      const clean = runBuild(checkout(files), env);
      expect(clean.out).not.toContain("ERROR");
      expect(clean.code).toBe(0);
      const cleanOutputs = outputs(clean.site);

      const reused = checkout(files);
      const first = runBuild(reused, {
        REF: "main",
        REPO: a,
        PREVIEW_BASE_URL: "https://preview.example.dev/",
      });
      expect(first.code).toBe(0);
      expect(first.pub("index.html")).toContain('href="/guides"');
      expect(existsSync(join(reused, "public/brand/only-a.svg"))).toBe(true);
      // leftovers a build that stopped half way could leave
      write(reused, {
        "content/grants.md": "---\ntitle: Stale\n---\n",
        "generated/agents.md": "stale\n",
        "generated/hugo.toml": 'title = "stale"\n',
      });

      const second = runBuild(reused, env);
      expect(second.out).not.toContain("ERROR");
      expect(second.code).toBe(0);
      expect(outputs(reused)).toEqual(cleanOutputs);
    },
    { timeout: 60_000 },
  );

  test(
    "a site without agents.md or a homepage fails the build, even after a site that has them",
    () => {
      const other = "convex-other";
      const repo = fixtureRepo({ "docs/grants.md": "# Grants\n" });
      for (const missing of ["agents.md", "home/_index.md"]) {
        const files = siteFolder(other);
        delete files[`sites/${other}/${missing}`];
        const site = checkout(files);
        expect(runBuild(site, { REF: "main", REPO: repo }).code).toBe(0);
        const run = runBuild(site, { SITE: other, REF: "main", REPO: repo });
        expect(run.code).not.toBe(0);
        expect(run.out).toContain(`sites/${other}/${missing}`);
        expect(existsSync(join(site, "public"))).toBe(false);
      }
    },
    { timeout: 60_000 },
  );
});

describe("a build that fails", () => {
  const PAGE = { "docs/grants.md": "# Grants\n\nA grant lends a role.\n" };
  const CONFIG = `sites/${SITE}/hugo.toml`;

  test(
    "leaves no public/ behind, whether it is refused, stops half way or fails in Hugo",
    () => {
      const repo = fixtureRepo(PAGE);
      const ok = { REF: "main", REPO: repo };
      const site = checkout();
      const failures: Record<string, Env> = {
        "no SITE": { ...ok, SITE: undefined },
        "a mistyped SITE": { ...ok, SITE: "convex-exmaple" },
        "no REF": { REPO: repo },
        "an empty REF": { ...ok, REF: "" },
        "a refused REF": { ...ok, REF: "main:main" },
        "a bad PREVIEW_BASE_URL": { ...ok, PREVIEW_BASE_URL: "http://x/" },
        "a missing ref": { ...ok, REF: "refs/tags/v0.0.1" },
        "no Hugo": { ...ok, HUGO: "/nonexistent/hugo" },
      };
      for (const [name, env] of Object.entries(failures)) {
        write(site, { "public/index.html": "the last build's\n" });
        const { code } = runBuild(site, env);
        expect([name, code === 0]).toEqual([name, false]);
        expect([name, existsSync(join(site, "public"))]).toEqual([name, false]);
      }

      // Hugo writes most of the site before it reports an error in a template
      write(site, { "layouts/robots.txt": '{{ errorf "planted" }}\n' });
      const { code, out } = runBuild(site, ok);
      expect(code).not.toBe(0);
      expect(out).toContain("planted");
      expect(existsSync(join(site, "public"))).toBe(false);
    },
    { timeout: 60_000 },
  );

  test("a site without its hugo.toml is refused before any fetch", () => {
    const site = checkout();
    rmSync(join(site, CONFIG));
    const { code, out } = runBuild(site, { REF: "main", REPO: "/nonexistent" });
    expect(code).toBe(1);
    expect(out).toBe(`error: ${CONFIG} does not exist\n`);
  });

  test(
    "a missing or empty tagline or description fails, naming the site's file",
    () => {
      const repo = fixtureRepo(PAGE);
      const config = siteFolder(SITE)[CONFIG] ?? "";
      for (const key of ["tagline", "description"]) {
        const line = new RegExp(`^ *${key} = .*\\n`, "m");
        for (const instead of ["", `  ${key} = ""\n`, `  ${key} = " "\n`]) {
          const text = config.replace(line, instead);
          expect(text).not.toBe(config);
          const { code, out } = build(
            { REF: "main", REPO: repo },
            { [CONFIG]: text },
          );
          expect([key, instead, code === 0]).toEqual([key, instead, false]);
          expect(out).toContain(`${CONFIG} has no params.${key}`);
        }
      }
    },
    { timeout: 60_000 },
  );

  test("a package.json that is missing or has no version fails, naming it", () => {
    for (const text of [
      undefined,
      "{}",
      `{ "version": "" }`,
      `{ "version": null }`,
      `{ "version": 1 }`,
      "not json",
    ]) {
      const repo = fixtureRepo(PAGE);
      if (text === undefined) git(repo, "rm", "--quiet", "package.json");
      else write(repo, { "package.json": text });
      git(repo, "add", ".");
      git(repo, "commit", "--quiet", "-m", "no version");
      const { code, out } = build({ REF: "main", REPO: repo });
      expect([text, code]).toEqual([text, 1]);
      expect(out).toContain("error: package.json at main has no version");
    }
  });

  test("a nav entry without a title or a numeric weight fails, naming the file and the page", () => {
    const good = { title: "Grants", weight: 1 };
    for (const entry of [
      {},
      { weight: 1 },
      { title: "Grants" },
      { ...good, title: 5 },
      { ...good, title: "" },
      { ...good, weight: "1" },
      null,
      "Grants",
    ]) {
      const nav = JSON.stringify({ "ok.md": good, "grants.md": entry });
      for (const [file, repoFiles, siteFiles] of [
        ["docs/nav.json", { "docs/nav.json": nav }, {}],
        [`sites/${SITE}/nav.json`, {}, { [`sites/${SITE}/nav.json`]: nav }],
      ] as const) {
        const { code, out } = build(
          { REF: "main", REPO: fixtureRepo({ ...PAGE, ...repoFiles }) },
          siteFiles,
        );
        expect([entry, code]).toEqual([entry, 1]);
        expect(out).toEndWith(
          `error: ${file}: each page needs a title (text) and a weight (a number):\n  grants.md\n`,
        );
      }
    }
  });

  test("a nav.json that is not one JSON object fails, naming it", () => {
    for (const text of ["not json", "[]", ""]) {
      const repo = fixtureRepo({ ...PAGE, "docs/nav.json": text });
      const { code, out } = build({ REF: "main", REPO: repo });
      expect([text, code]).toEqual([text, 1]);
      expect(out).toContain("error: docs/nav.json is not a JSON object");
    }
  });
});

describe("nav.json", () => {
  const PAGE = { "docs/grants.md": "# Grants\n\nA grant lends a role.\n" };

  test(
    "docs/nav.json at the built ref wins over the site's copy, and is never published",
    () => {
      const repo = fixtureRepo({
        ...PAGE,
        "docs/extra.md": "# Extra\n\nOnly in the ref's nav.json.\n",
        "docs/nav.json": JSON.stringify({
          "grants.md": { title: "From the ref", weight: 1 },
          "extra.md": { title: "Extra", weight: 2 },
        }),
      });
      const { code, out, site, pub } = build({ REF: "main", REPO: repo });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);
      expect(pub("grants/index.html")).toContain(
        `<title>From the ref – ${SITE}</title>`,
      );
      expect(existsSync(join(site, "public/extra/index.html"))).toBe(true);
      expect(existsSync(join(site, "public/nav.json"))).toBe(false);
      expect(existsSync(join(site, "content/nav.json"))).toBe(false);
    },
    { timeout: 60_000 },
  );

  test(
    "without docs/nav.json the site's copy is used",
    () => {
      const { code, pub } = build({ REF: "main", REPO: fixtureRepo(PAGE) });
      expect(code).toBe(0);
      expect(pub("grants/index.html")).toContain(
        `<title>Lending a role – ${SITE}</title>`,
      );
    },
    { timeout: 60_000 },
  );

  test("with neither file the build fails and says so", () => {
    const site = checkout();
    rmSync(join(site, `sites/${SITE}/nav.json`));
    const { code, out } = runBuild(site, {
      REF: "main",
      REPO: fixtureRepo(PAGE),
    });
    expect(code).not.toBe(0);
    expect(out).toContain(
      `error: no nav.json: neither docs/nav.json at main nor sites/${SITE}/nav.json exists`,
    );
  });

  test(
    "a page missing from docs/nav.json fails the build, though the site's copy has it",
    () => {
      const repo = fixtureRepo({ ...PAGE, "docs/nav.json": "{}" });
      const { code, out } = build({ REF: "main", REPO: repo });
      expect(code).not.toBe(0);
      expect(out).toContain("docs/grants.md");
    },
    { timeout: 60_000 },
  );
});

describe("settings", () => {
  /** The navbar's entries, in order. */
  function navbar(html: string): string[] {
    const nav = html.slice(html.indexOf("<nav"), html.indexOf("</nav>"));
    return [
      ...nav.matchAll(
        /<span class="hx:(?:text-center|sr-only)">([^<]*)<|class="hextra-(search-trigger|theme-toggle)[ "]/g,
      ),
    ].map(([, name, button]) => name ?? button ?? "");
  }

  test(
    "Guides is in the menu only when the docs have a guides section; the order never changes",
    () => {
      const docs = {
        "docs/get-started/README.md": "# Get started\n\nInstall.\n",
        "docs/reference/README.md": "# API reference\n\nThe exports.\n",
      };
      const without = build({ REF: "main", REPO: fixtureRepo(docs) });
      const withGuides = build({
        REF: "main",
        REPO: fixtureRepo({
          ...docs,
          "docs/guides/README.md": "# Guides\n\nWorked examples.\n",
        }),
      });
      for (const [run, guides] of [
        [without, []],
        [withGuides, ["Guides"]],
      ] as const) {
        expect(run.code).toBe(0);
        const home = run.pub("index.html");
        expect(navbar(home)).toEqual([
          "Docs",
          ...guides,
          "Reference",
          "Changelog",
          "search-trigger",
          "GitHub",
          "theme-toggle",
        ]);
        expect(home.includes('href="/guides"')).toBe(guides.length > 0);
        expect(home).toContain(
          `href="https://github.com/sayedhfatimi/${SITE}" title="GitHub"`,
        );
      }
    },
    { timeout: 60_000 },
  );

  test(
    "the name, addresses and logos follow from the folder's name, the rest from its hugo.toml",
    () => {
      const { code, pub } = build({
        REF: "main",
        REPO: fixtureRepo({ "docs/grants.md": "# Grants\n\nA role.\n" }),
      });
      expect(code).toBe(0);
      const home = pub("index.html");
      expect(home).toContain(`<title>${SITE}: Examples for Convex</title>`);
      expect(home).toContain(
        `<link rel="canonical" href="https://${SITE}.dev/"`,
      );
      expect(home).toMatch(
        new RegExp(
          `src="/brand/${SITE}\\.svg" alt="${SITE}" height="32" width="123"`,
        ),
      );
      expect(home).toMatch(
        new RegExp(
          `src="/brand/${SITE}\\.on-dark\\.svg" alt="${SITE}" height="32" width="123"`,
        ),
      );
      expect(pub("robots.txt")).toContain(
        `Sitemap: https://${SITE}.dev/sitemap.xml`,
      );
    },
    { timeout: 60_000 },
  );

  // every key path in a parsed TOML table
  const keys = (value: unknown, path = ""): string[] =>
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? Object.entries(value).flatMap(([key, v]) =>
          keys(v, path ? `${path}.${key}` : key),
        )
      : [path];
  const toml = (path: string) =>
    Bun.TOML.parse(readFileSync(join(root, path), "utf8"));

  test("each site's hugo.toml holds its four values; the shared one holds none of them, no name and no menu", () => {
    const own = [
      "params.beaconToken",
      "params.description",
      "params.navbar.logo.width",
      "params.tagline",
    ];
    for (const site of listSites())
      expect([site, keys(toml(`sites/${site}/hugo.toml`)).sort()]).toEqual([
        site,
        own,
      ]);
    const shared = keys(toml("hugo.toml"));
    expect(shared).toContain("params.navbar.logo.height");
    for (const key of [
      ...own,
      "baseURL",
      "title",
      "params.images",
      "params.navbar.logo.path",
      "params.navbar.logo.dark",
    ])
      expect(shared).not.toContain(key);
    expect(shared.filter((key) => /^menus?\b/.test(key))).toEqual([]);
  });
});

describe("preview builds", () => {
  test(
    "PREVIEW_BASE_URL becomes the base URL everywhere and every response is noindex",
    () => {
      const repo = fixtureRepo({
        "docs/get-started/README.md": "# Get started\n\nInstall, then check.\n",
        "docs/grants.md": "# Grants\n\nA grant lends a role.\n",
      });
      const base = "https://docs-convex-example-site.example.workers.dev/";
      const { code, out, pub } = build({
        REF: "main",
        REPO: repo,
        PREVIEW_BASE_URL: base,
      });
      expect(out).not.toContain("ERROR");
      expect(code).toBe(0);
      const grants = pub("grants/index.html");
      expect(grants).toContain(`<link rel="canonical" href="${base}grants/"`);
      expect(grants).toContain(
        `<meta property="og:image" content="${base}brand/convex-example-og-light.png">`,
      );
      expect(grants).not.toContain("https://convex-example.dev/");
      const llms = pub("llms.txt");
      expect(llms).toContain(`${base}grants/index.md`);
      expect(llms).toContain(`${base}reference/ is the exact contract`);
      expect(llms).not.toContain("{base}");
      const addresses = llms.match(/https?:\/\/[^\s)]+/g) ?? [];
      expect(addresses.filter((url) => !url.startsWith(base))).toEqual([]);
      expect(pub("_headers")).toEndWith("/*\n  X-Robots-Tag: noindex\n");
      expect(pub("_headers")).toContain("/*.md\n");
    },
    { timeout: 60_000 },
  );

  test("a PREVIEW_BASE_URL without https:// or the trailing slash is refused", () => {
    for (const url of ["http://x.example/", "https://x.example"]) {
      const { code, out } = build({
        REF: "main",
        REPO: "/nonexistent",
        PREVIEW_BASE_URL: url,
      });
      expect(code).not.toBe(0);
      expect(out).toContain("PREVIEW_BASE_URL");
    }
  });
});

describe("resolve-version", () => {
  // the script reads only its own folder and sites/
  let script: string;
  beforeAll(() => {
    const dir = tempDir();
    cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
    write(dir, siteFolder(SITE));
    script = join(dir, "scripts/resolve-version.sh");
  });

  /** Runs resolve-version.sh against a registry document on disk and a local repo. */
  function resolve(registry: string | undefined, repo: string) {
    const dir = tempDir();
    const url = `file://${join(dir, "latest.json")}`;
    if (registry !== undefined)
      writeFileSync(join(dir, "latest.json"), registry);
    const run = Bun.spawnSync([script], {
      env: { ...process.env, SITE, NPM_LATEST_URL: url, REPO: repo },
    });
    return {
      code: run.exitCode,
      stdout: run.stdout.toString(),
      stderr: run.stderr.toString(),
    };
  }

  /**
   * Runs resolve-version.sh against an in-process registry that answers `status` with `body`.
   * Async: Bun.spawnSync would block the event loop the server answers on.
   */
  async function resolveHttp(status: number, body: string, repo: string) {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () =>
        new Response(body, {
          status,
          headers: { "Content-Type": "application/json" },
        }),
    });
    try {
      const proc = Bun.spawn([script], {
        env: {
          ...process.env,
          SITE,
          NPM_LATEST_URL: `http://127.0.0.1:${server.port}/@sayedhfatimi%2fconvex-example/latest`,
          REPO: repo,
        },
        stdout: "pipe",
        stderr: "pipe",
      });
      const [code, stdout, stderr] = await Promise.all([
        proc.exited,
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      return { code, stdout, stderr };
    } finally {
      server.stop(true);
    }
  }

  const tagged = () => {
    const repo = fixtureRepo({}, "1.2.3");
    git(repo, "tag", "-a", "v1.2.3", "-m", "v1.2.3");
    return repo;
  };

  test("prints v<version> when the tag exists", () => {
    const { code, stdout } = resolve(
      `{"name":"@sayedhfatimi/convex-example","version":"1.2.3"}`,
      tagged(),
    );
    expect(code).toBe(0);
    expect(stdout).toBe("v1.2.3\n");
  });

  test("fails with 'no tag' when only a branch has the name, or a longer tag ends with it", () => {
    const repo = fixtureRepo({});
    branchWith(repo, "v1.2.3", { "x.txt": "x\n" });
    git(repo, "tag", "-a", "old/v1.2.3", "-m", "x");
    const { code, stdout, stderr } = resolve(`{"version":"1.2.3"}`, repo);
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("no tag v1.2.3");
  });

  test("fails with 'no tag' when the repo can't be read", () => {
    const { code, stderr } = resolve(
      `{"version":"1.2.3"}`,
      "/nonexistent/repo",
    );
    expect(code).toBe(1);
    expect(stderr).toContain("no tag v1.2.3");
  });

  test("fails with 'registry' when the registry can't be read or answers nonsense", () => {
    const repo = tagged();
    for (const doc of [
      undefined,
      "<html>oops</html>",
      `{"error":"x"}`,
      `{"version":"1.2.3; rm -rf /"}`,
    ]) {
      const { code, stdout, stderr } = resolve(doc, repo);
      expect(code).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("registry");
    }
  });

  test("prints v<version> when the registry answers 200 over HTTP", async () => {
    const { code, stdout } = await resolveHttp(
      200,
      `{"name":"@sayedhfatimi/convex-example","version":"1.2.3"}`,
      tagged(),
    );
    expect(code).toBe(0);
    expect(stdout).toBe("v1.2.3\n");
  });

  test("exits 3 'not on npm yet' when the registry answers 404 and there is no release tag", async () => {
    const { code, stdout, stderr } = await resolveHttp(
      404,
      `"Not Found"`,
      fixtureRepo({}),
    );
    expect(code).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toContain("not on npm yet");
  });

  test("a 404 after a release (a v* tag exists) fails with 'registry', never a green skip", async () => {
    const { code, stdout, stderr } = await resolveHttp(
      404,
      `"Not Found"`,
      tagged(),
    );
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("registry");
  });

  test("exits 3 when latest is the 0.0.0-stage holding version", () => {
    const repo = fixtureRepo({}, "0.0.0-stage");
    git(repo, "tag", "-a", "v0.0.0-stage", "-m", "x"); // even with a tag of that name
    const { code, stdout, stderr } = resolve(
      `{"name":"@sayedhfatimi/convex-example","version":"0.0.0-stage"}`,
      repo,
    );
    expect(code).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toContain("not on npm yet");
  });

  // npm `latest` can be the hand-published placeholder 0.0.0 before a package's first release
  // (S2 of the docs-site plan): "not on npm yet" only while the repo has no v* tag.
  test("exits 3 when latest is the 0.0.0 placeholder and there is no release tag", () => {
    const { code, stdout, stderr } = resolve(
      `{"name":"@sayedhfatimi/convex-example","version":"0.0.0"}`,
      fixtureRepo({}),
    );
    expect(code).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toContain(
      "not on npm yet: npm latest is the hand-published placeholder 0.0.0",
    );
  });

  test("0.0.0 after a release (a v* tag exists) fails, never a green skip", () => {
    const repo = fixtureRepo({}, "0.1.0");
    git(repo, "tag", "-a", "v0.1.0", "-m", "v0.1.0");
    const { code, stdout, stderr } = resolve(
      `{"name":"@sayedhfatimi/convex-example","version":"0.0.0"}`,
      repo,
    );
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("npm latest is 0.0.0 but");
    expect(stderr).toContain("has release tags");
    expect(stderr).not.toContain("not on npm yet");
  });

  test("0.0.0 fails when the repo's tags can't be listed", () => {
    const { code, stdout, stderr } = resolve(
      `{"version":"0.0.0"}`,
      "/nonexistent/repo",
    );
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toContain("npm latest is 0.0.0");
    expect(stderr).toContain("can't be listed"); // the 0.0.0 branch, not the v0.0.0 tag lookup
    expect(stderr).not.toContain("not on npm yet");
  });

  test(
    "exits 1 'registry' on a 500",
    async () => {
      const { code, stdout, stderr } = await resolveHttp(
        500,
        `{"version":"1.2.3"}`,
        tagged(),
      );
      expect(code).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("registry");
      expect(stderr).not.toContain("not on npm yet");
    },
    { timeout: 30_000 }, // curl retries a 5xx (--retry 3) before giving up
  );
});
