// scripts/test-site.sh, and the checks of scripts/site-checks.ts run by it on the made-up
// component: a good site passes, and each way of breaking it fails the test that is there for it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { countProblems } from "./built-site";
import type { PageCounts } from "./sites";
import {
  checkout,
  copyShared,
  fixtureRepo,
  git,
  removeTempDirs,
  root,
  SITE,
  tempDir,
  write,
} from "./test-helpers";

afterAll(removeTempDirs);

type Files = Record<string, string>;

/** Runs test-site.sh in `dir`, a copy of the repo, with a temp folder of its own. */
async function testSite(dir: string, args: string[], env: Files = {}) {
  const tmp = tempDir();
  const hugo = join(root, ".bin/hugo");
  const run = Bun.spawn([join(dir, "scripts/test-site.sh"), ...args], {
    cwd: dir,
    env: {
      ...process.env,
      HUGO: existsSync(hugo) ? hugo : process.env.HUGO,
      REPO: undefined,
      SITE: undefined,
      TMPDIR: tmp,
      NO_COLOR: "1",
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  const out = stdout + stderr;
  return {
    code,
    out,
    /** the names of the tests that failed */
    failed: [...out.matchAll(/\(fail\) (?:[\w-]+ > )?(.*?)(?: \[[^\]]*\])?$/gm)]
      .map(([, name = ""]) => name)
      .sort(),
    /** what the run left in the temp folder */
    left: readdirSync(tmp),
  };
}

const NOT_ALL_RUN = (site: string) =>
  `the shared checks did not all run: sites/${site}/site.test.ts`;

describe("test-site.sh", () => {
  const passing = `import { test } from "bun:test";\ntest("one", () => {});\n`;
  let dir: string;
  beforeAll(() => {
    dir = copyShared();
    write(dir, {
      "bunfig.toml": readFileSync(join(root, "bunfig.toml"), "utf8"),
      "sites/other/site.test.ts": passing,
      "sites/none/site.test.ts": `import "bun:test";\n`,
      "sites/failing/site.test.ts": `import { test } from "bun:test";\ntest("one", () => {});\ntest("two", () => {\n  throw new Error("no");\n});\n`,
      "sites/missing/nav.json": "{}",
      "outside/site.test.ts": passing,
      "sites/file": "",
    });
  });

  test("fails when a test fails", async () => {
    const { code, failed } = await testSite(dir, ["failing"]);
    expect({ code, failed }).toEqual({ code: 1, failed: ["two"] });
  });

  test("fails when the file never calls siteChecks, other tests or none", async () => {
    for (const site of ["other", "none"]) {
      const { code, out, left } = await testSite(dir, [site]);
      expect({ site, code, left }).toEqual({ site, code: 1, left: [] });
      expect(out).toContain(NOT_ALL_RUN(site));
    }
  });

  test("fails when the site has no test file", async () => {
    const { code, out } = await testSite(dir, ["missing"]);
    expect(code).toBe(1);
    expect(out).toContain("sites/missing/site.test.ts");
  });

  test("refuses a name that is not a folder in sites/", async () => {
    for (const name of ["nope", "", "../outside", "one/", "file", "-t"]) {
      const { code, out } = await testSite(dir, [name]);
      expect({ name, code }).toEqual({ name, code: 1 });
      expect(out).toContain(`SITE '${name}' is not a folder in sites/`);
    }
    for (const args of [[], ["one", "two"]]) {
      const { code, out } = await testSite(dir, args);
      expect({ args, code }).toEqual({ args, code: 2 });
      expect(out).toContain("usage:");
    }
  });
});

test("bun test at the root runs the engine's tests only", () => {
  const { test: settings } = Bun.TOML.parse(
    readFileSync(join(root, "bunfig.toml"), "utf8"),
  ) as { test: { root: string } };
  expect(settings.root).toBe("scripts");
});

test("a wrong count names the page and the count; a page missing or added is named", () => {
  const counts: PageCounts = {
    entries: 1,
    labels: 2,
    params: 3,
    defs: 4,
    defaults: 5,
    search: 6,
  };
  expect(
    countProblems({ a: counts, b: counts }, { b: counts, a: counts }),
  ).toEqual([]);
  expect(
    countProblems(
      { a: counts, gone: counts },
      { a: { ...counts, params: 4, search: 0 }, added: counts },
    ),
  ).toEqual([
    "a: params: expected 3, received 4",
    "a: search: expected 6, received 0",
    "gone: in reference.json, but not built",
    "added: built, but not in reference.json",
  ]);
});

const DOCS: Files = {
  "docs/brand/convex-example.svg": "<svg/>",
  "docs/brand/convex-example.on-dark.svg": "<svg/>",
  "docs/brand/convex-example-og-light.png": "png",
  "docs/get-started/README.md": "# Get started\n\nInstall, then check.\n",
  "docs/set-up.md": "# Set-up\n\nSet it up.\n",
  "docs/reference/README.md": "# API reference\n\nThe exports.\n",
  "docs/reference/client.md": `# Example client

The client.

## \`createExample\`

**Parameters:**

- \`name\` (\`string\`), required. The name it is mounted under.

## \`closeExample\`

Closes it.

**See also:** [Set-up](../set-up.md).
`,
  "docs/reference/mounting.md": `# Mounting

The component definition.

## \`convex.config\`

The default export.
`,
};

const PAGES: Record<string, PageCounts> = {
  client: {
    entries: 2,
    labels: 2,
    params: 1,
    defs: 0,
    defaults: 0,
    search: 3,
  },
  mounting: {
    entries: 1,
    labels: 0,
    params: 0,
    defs: 0,
    defaults: 0,
    search: 2,
  },
};

const DEMO = `{{< hextra/hero-button text="Live demo" link="https://demo.convex-example.dev" >}}`;
const NPM = `<a class="vd-npm" href="https://www.npmjs.com/package/@sayedhfatimi/convex-example"><svg aria-hidden="true"></svg><span>@sayedhfatimi/convex-example on npm</span></a>`;
const LINE = "Examples for Convex, any shape.";
const HEADLINE = `{{< hextra/hero-headline >}}\n${LINE}\n{{< /hextra/hero-headline >}}`;
const HOME = `---
title: "convex-example: Examples for Convex, any shape"
description: "The homepage's own description, with a \\"quote\\" & more."
layout: hextra-home
---

${HEADLINE}

${DEMO}

${NPM}
`;

/** what each check is called */
const CHECK = {
  counts:
    "the reference pages, and what each holds, are those in reference.json",
  order: "the reference sidebar lists the pages in the order of reference.json",
  entries: "each reference page's sidebar lists all its entries",
  section: "the sidebars call the reference API reference",
  layout: "the reference pages have the reference layout",
  search: "no reference entry's search fragment runs on into the next entry",
  links: "every internal link resolves",
  summary: "llms.txt opens with the site's own description",
  head: "the homepage's title, description and preview image are the site's own",
  line: "the headline, the title, the link preview and llms.txt carry the line in the site's test",
  names:
    "the settings, the homepage and the text for agents name no other site",
  demo: "the homepage links the live demo once, in a new tab",
  npm: "the homepage links the npm package once, with the npm mark",
  agents:
    "llms.txt: the text for agents names this package and a markdown copy that is built",
  groups: "llms.txt has one Docs group",
  own: "own: a page can be read",
};

type Case = {
  name: string;
  /** files of the repo to change, from what they hold */
  edit?: Record<string, (text: string) => string>;
  /** files of the component's repo to add or replace */
  docs?: Files;
  reference?: unknown;
  /** calls to add to the site's test file, inside siteChecks */
  own?: string;
  /** the checks that fail, and what the output says */
  fails: string[];
  says?: string[];
};

const nav = `sites/${SITE}/nav.json`;
const config = `sites/${SITE}/hugo.toml`;
const home = `sites/${SITE}/home/_index.md`;
const agents = `sites/${SITE}/agents.md`;
/** An edit that puts `to` in place of `from`, which must be there. */
const swap = (from: string, to: string) => (text: string) => {
  if (!text.includes(from)) throw new Error(`not found: ${from}`);
  return text.replace(from, () => to);
};
const add = (more: string) => (text: string) => `${text}\n${more}\n`;

const CASES: Case[] = [
  { name: "a good site passes", fails: [] },
  {
    name: "a count off by one",
    reference: { ...PAGES, client: { ...PAGES.client, params: 2 } },
    fails: [CHECK.counts],
    says: ["client: params: expected 2, received 1"],
  },
  {
    name: "a page missing from reference.json",
    reference: { client: PAGES.client },
    fails: [CHECK.counts, CHECK.order],
    says: ["mounting: built, but not in reference.json"],
  },
  {
    name: "no pages in reference.json",
    reference: {},
    fails: [CHECK.counts, CHECK.order],
  },
  {
    name: "a page of reference.json that is not built",
    reference: { ...PAGES, gone: PAGES.client },
    fails: [CHECK.counts, CHECK.order],
    says: ["gone: in reference.json, but not built"],
  },
  {
    name: "pages in another order",
    reference: { mounting: PAGES.mounting, client: PAGES.client },
    fails: [CHECK.order],
  },
  {
    name: "a parameter without a type",
    docs: {
      "docs/reference/mounting.md": `${DOCS["docs/reference/mounting.md"]}\n**Parameters:**\n\n- \`name\`: the name.\n`,
    },
    reference: {
      ...PAGES,
      mounting: { ...PAGES.mounting, labels: 1, defs: 1 },
    },
    fails: [CHECK.layout],
    says: ["definition row in a Parameters list: name"],
  },
  {
    name: "a search fragment that runs on",
    // the search index looks for the heading's id right after its tag name
    edit: {
      "layouts/_markup/render-heading.html": swap(
        `<h{{ .Level }} data-hextra-search-id="{{ .Anchor | safeURL }}" class="vd-entry`,
        `<h{{ .Level }} tabindex="-1" data-hextra-search-id="{{ .Anchor | safeURL }}" class="vd-entry`,
      ),
    },
    fails: [CHECK.search],
    says: ["/reference/client/ "],
  },
  {
    name: "a broken internal link",
    edit: { [home]: add(`<a href="/nope/">nowhere</a>`) },
    fails: [CHECK.links],
    says: ["/index.html: /nope/"],
  },
  {
    name: "another site's title",
    edit: { [home]: swap("convex-example: Examples", "convex-other: Others") },
    fails: [CHECK.head, CHECK.line, CHECK.names],
    says: ["convex-other: Others for Convex"],
  },
  {
    name: "a head that ignores the homepage's description",
    edit: {
      "layouts/_partials/custom/head-end.html": add(
        `<meta name="description" content="Another one.">`,
      ),
    },
    fails: [CHECK.head],
    says: ["Another one."],
  },
  {
    name: "a preview image described in other words",
    edit: {
      "layouts/_partials/custom/head-end.html": swap(
        `<meta name="twitter:image:alt" content="{{ site.Title }}: {{ site.Params.tagline }}"`,
        `<meta name="twitter:image:alt" content="{{ site.Title }}: Others."`,
      ),
    },
    fails: [CHECK.head],
    says: ["convex-example: Others."],
  },
  {
    name: "another description in llms.txt",
    edit: {
      "layouts/home.llms.txt": swap(
        "> {{ site.Params.description }}",
        "> Others for Convex.",
      ),
    },
    fails: [CHECK.summary, CHECK.line],
    says: ["> Others for Convex."],
  },
  {
    name: "a title inside the page, as in an SVG, is not the page's",
    edit: { [home]: add("<svg><title>A picture</title></svg>") },
    fails: [],
  },
  {
    name: "a demo link and an npm link that are commented out",
    edit: {
      [home]: (text) =>
        swap(NPM, `<!-- ${NPM} -->`)(swap(DEMO, `<!--\n${DEMO}\n-->`)(text)),
    },
    fails: [CHECK.demo, CHECK.npm],
  },
  {
    name: "a second demo link",
    edit: { [home]: add(DEMO) },
    fails: [CHECK.demo],
  },
  {
    name: "another site's demo",
    edit: { [home]: swap("demo.convex-example.dev", "demo.convex-other.dev") },
    fails: [CHECK.demo, CHECK.names],
  },
  {
    name: "no npm link",
    edit: { [home]: swap(NPM, "") },
    fails: [CHECK.npm],
  },
  {
    name: "another site's text for agents",
    edit: {
      [agents]: swap(
        "@sayedhfatimi/convex-example`",
        "@sayedhfatimi/convex-other`",
      ),
    },
    fails: [CHECK.agents, CHECK.names],
  },
  {
    name: "a sibling's package in the text for agents",
    edit: { [agents]: add("It works with `@sayedhfatimi/convex-other`.") },
    fails: [CHECK.names],
    says: ["agents.md:3: convex-other"],
  },
  {
    name: "another site's address in the text for agents",
    edit: { [agents]: add("See https://convex-other.dev/reference/.") },
    fails: [CHECK.agents, CHECK.names],
    says: ["convex-other.dev"],
  },
  {
    name: "a sibling's name or repo on the homepage, commented out or not",
    edit: {
      [home]: add(
        `Like Convex Other.\n<!-- https://github.com/sayedhfatimi/convex-other -->`,
      ),
    },
    fails: [CHECK.names],
    says: [
      "home/_index.md:15: convex-other",
      "home/_index.md:16: convex-other",
    ],
  },
  {
    name: "a sibling's name in the site's own description",
    edit: {
      [config]: swap(
        "made up for these tests.",
        "made up for these tests, like convex-other.",
      ),
    },
    fails: [CHECK.names],
    says: ["hugo.toml:3: convex-other"],
  },
  {
    name: "a sibling named on purpose",
    own: `built.mentions("convex-other");`,
    edit: {
      [home]: add(
        `Like <a href="https://convex-other.dev">convex-other</a>: <a href="https://demo.convex-other.dev">demo</a>, <a href="https://www.npmjs.com/package/@sayedhfatimi/convex-other">npm</a>.`,
      ),
      [agents]: add(
        "It works with `@sayedhfatimi/convex-other`, https://convex-other.dev/.",
      ),
    },
    fails: [],
  },
  {
    name: "a text that names no site, with words like one",
    edit: { [home]: add("It gives Convex other shapes.") },
    fails: [],
  },
  {
    name: "a site that gives no line",
    own: `built.line("");`,
    fails: [CHECK.line],
    says: [`sites/${SITE}/site.test.ts gives no line`],
  },
  {
    name: "another tagline and description in the site's own files",
    edit: {
      [config]: (text) => text.replaceAll("Examples for Convex", "Others"),
    },
    fails: [CHECK.line],
    says: ["convex-example: Others", "> Others"],
  },
  {
    name: "another headline",
    edit: { [home]: swap(HEADLINE, HEADLINE.replace("Examples", "Others")) },
    fails: [CHECK.line],
    says: ["Others for Convex, any shape."],
  },
  {
    name: "a reference sidebar that leaves entries out",
    edit: {
      "layouts/_partials/reference/sidebar.html": swap(
        `{{- range . }}\n              <li>`,
        `{{- range first 1 . }}\n              <li>`,
      ),
    },
    fails: [CHECK.entries],
    says: ["h2 #closeexample closeExample"],
  },
  {
    name: "another title for the reference in nav.json",
    edit: { [nav]: swap(`"API reference"`, `"Exports"`) },
    fails: [CHECK.section],
  },
  {
    name: "an example page that is not built",
    edit: { [agents]: swap("mounting/index.md", "gone/index.md") },
    fails: [CHECK.agents],
    says: ["reference/gone/index.md"],
  },
  {
    name: "a docs page after a section",
    edit: {
      [nav]: (text) =>
        JSON.stringify({
          ...JSON.parse(text),
          "late.md": { title: "Late", weight: 999 },
        }),
    },
    docs: { "docs/late.md": "# Late\n\nA page.\n" },
    fails: [CHECK.groups],
  },
  {
    name: "a build that fails, with the script's message",
    docs: { "docs/not-in-nav.md": "# Not in nav\n" },
    fails: Object.values(CHECK),
    says: ["docs/not-in-nav.md", "add a title and weight"],
  },
  {
    name: "a build that fails, with Hugo's message",
    edit: { [home]: add("{{< no-such-shortcode >}}") },
    fails: Object.values(CHECK),
    says: [`"no-such-shortcode"`],
  },
];

/** Runs `run` on each item, four at a time. */
async function pooled<T>(items: T[], run: (item: T) => Promise<void>) {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) await run(item);
  };
  await Promise.all(Array.from({ length: 4 }, worker));
}

describe("the checks every site runs", () => {
  const ownTest = (own = "") => `import { expect, test } from "bun:test";
import { siteChecks } from "../../scripts/site-checks";

siteChecks("${SITE}", (built) => {
  const { pub } = built;
  built.line("${LINE}");
  ${own}
  test("own: a page can be read", () => {
    expect(pub("index.html")).toContain("<html");
  });
});
`;
  const results = new Map<string, Awaited<ReturnType<typeof testSite>>>();
  let kept: string[] = [];

  /** A checkout with the site's tests, its reference.json pinned to `repo`'s commit. */
  function siteCheckout(
    repo: string,
    pages: unknown = PAGES,
    edit: Case["edit"] = {},
    own?: string,
  ): string {
    const dir = checkout({
      [home]: HOME,
      [`sites/${SITE}/site.test.ts`]: ownTest(own),
      "sites/convex-other/nav.json": "{}", // a sibling: only its name matters
      [`sites/${SITE}/reference.json`]: JSON.stringify({
        commit: git(repo, "rev-parse", "HEAD").trim(),
        pages,
      }),
      "public/kept.txt": "a build of the checkout's own",
    });
    for (const [path, change] of Object.entries(edit))
      write(dir, { [path]: change(readFileSync(join(dir, path), "utf8")) });
    return dir;
  }

  beforeAll(async () => {
    await pooled(CASES, async ({ name, docs, reference, edit, own }) => {
      const repo = fixtureRepo({ ...DOCS, ...docs });
      const dir = siteCheckout(repo, reference, edit, own);
      results.set(name, await testSite(dir, [SITE], { REPO: repo }));
      kept = [...kept, ...readdirSync(join(dir, "public"))];
    });
  }, 180_000);

  test.each(CASES)("$name", ({ name, fails, says = [] }) => {
    const result = results.get(name);
    expect(result?.failed).toEqual([...fails].sort());
    expect(result?.code).toBe(fails.length > 0 ? 1 : 0);
    for (const text of says) expect(result?.out).toContain(text);
    expect(result?.left).toEqual([]);
  });

  test("the checkout's own public/ is left alone", () => {
    expect(kept).toEqual(CASES.map(() => "kept.txt"));
  });

  test("a reference.json that is missing or bad fails every check, naming it", async () => {
    const repo = fixtureRepo(DOCS);
    for (const [text, message] of [
      [`{ "commit": "abc", "pages": {} }`, "commit must be a full commit"],
      ["", `sites/${SITE}/reference.json: `],
    ] as const) {
      const dir = siteCheckout(repo);
      write(dir, { [`sites/${SITE}/reference.json`]: text });
      const { failed, out } = await testSite(dir, [SITE], { REPO: repo });
      expect(failed).toEqual(Object.values(CHECK).sort());
      expect(out).toContain(message);
    }
  }, 60_000);

  test("shared checks that are skipped, or left out by .only, fail the run", async () => {
    const dir = siteCheckout(fixtureRepo(DOCS));
    const imports = `import { describe, test } from "bun:test";
import { siteChecks } from "../../scripts/site-checks";
`;
    for (const [text, message] of [
      [
        `describe.skip("s", () => siteChecks("${SITE}"));\ntest("one", () => {});\n`,
        NOT_ALL_RUN(SITE),
      ],
      [
        `siteChecks("${SITE}", () => {\n  test.only("one", () => {});\n});\n`,
        ".only is disabled",
      ],
      [
        `describe.only("s", () => siteChecks("${SITE}"));\ntest("one", () => {});\n`,
        ".only is disabled",
      ],
    ]) {
      write(dir, { [`sites/${SITE}/site.test.ts`]: imports + text });
      const { code, out, left } = await testSite(dir, [SITE], {
        REPO: "/nonexistent",
        CI: "false",
      });
      expect({ text, code, left }).toEqual({ text, code: 1, left: [] });
      expect(out).toContain(message);
    }
  });

  test("an interrupted run stops its build and leaves no temp folder", async () => {
    const repo = fixtureRepo(DOCS);
    const dir = siteCheckout(repo);
    for (const [signal, code] of [
      ["SIGINT", 130],
      ["SIGTERM", 143],
    ] as const) {
      const pidFile = join(tempDir(), "pid");
      // stands in for a build that is under way
      const hugo = join(tempDir(), "hugo");
      writeFileSync(
        hugo,
        `#!/bin/sh\necho $$ > "${pidFile}.tmp" && mv "${pidFile}.tmp" "${pidFile}"\nexec sleep 60\n`,
        { mode: 0o755 },
      );
      const tmp = tempDir();
      const run = Bun.spawn([join(dir, "scripts/test-site.sh"), SITE], {
        cwd: dir,
        env: { ...process.env, HUGO: hugo, REPO: repo, TMPDIR: tmp },
        stdout: "ignore",
        stderr: "ignore",
      });
      while (!existsSync(pidFile) && run.exitCode === null) await Bun.sleep(20);
      expect(readdirSync(tmp)).toHaveLength(1);
      run.kill(signal);
      expect({ signal, code: await run.exited }).toEqual({ signal, code });
      expect(readdirSync(tmp)).toEqual([]);
      const pid = Number(readFileSync(pidFile, "utf8"));
      expect(() => process.kill(pid, 0)).toThrow("ESRCH");
    }
  }, 60_000);

  test("a test file that checks another site fails", async () => {
    const dir = siteCheckout(fixtureRepo(DOCS));
    write(dir, { "sites/convex-copy/site.test.ts": ownTest() });
    const { code, out } = await testSite(dir, ["convex-copy"]);
    expect(code).toBe(1);
    expect(out).toContain(`the tests of convex-copy check "${SITE}"`);
  });

  test("built-site.ts prints what the pins of a built site are: its counts, in sidebar order, and its label totals", () => {
    const repo = fixtureRepo(DOCS);
    const dir = siteCheckout(repo);
    const run = (...command: string[]) => {
      const hugo = join(root, ".bin/hugo");
      const { exitCode, stdout } = Bun.spawnSync(command, {
        cwd: dir,
        env: {
          ...process.env,
          HUGO: existsSync(hugo) ? hugo : process.env.HUGO,
          SITE,
          REF: "main",
          REPO: repo,
        },
      });
      expect(exitCode).toBe(0);
      return stdout.toString();
    };
    run("scripts/build.sh");
    const printed = run("bun", "scripts/built-site.ts", "public");
    expect(printed).toBe(`"pages" in the site's reference.json:

${JSON.stringify(PAGES, null, 2)}

the label totals in its site.test.ts:

{
  Parameters: 1,
  "See also": 1,
}
`);
  }, 60_000);
});
