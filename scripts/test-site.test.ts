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
    labels: 1,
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
const HOME = `---
title: "convex-example: Examples for Convex"
description: "The homepage's own description, with a \\"quote\\" & more."
layout: hextra-home
---

${DEMO}

${NPM}
`;

/** what each check is called */
const CHECK = {
  counts:
    "the reference pages, and what each holds, are those in reference.json",
  order: "the reference sidebar lists the pages in the order of reference.json",
  layout: "the reference pages have the reference layout",
  search: "no reference entry's search fragment runs on into the next entry",
  links: "every internal link resolves",
  summary: "llms.txt opens with the site's own description",
  head: "the homepage's title, description and preview image are the site's own",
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
  /** the checks that fail, and what the output says */
  fails: string[];
  says?: string[];
};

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
    fails: [CHECK.head],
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
    fails: [CHECK.summary],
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
    fails: [CHECK.demo],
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
    fails: [CHECK.agents],
  },
  {
    name: "a sibling's package named beside this one",
    edit: { [agents]: add("It works with `@sayedhfatimi/convex-other`.") },
    fails: [],
  },
  {
    name: "another site's address in the text for agents",
    edit: { [agents]: add("See https://convex-other.dev/reference/.") },
    fails: [CHECK.agents],
    says: ["convex-other.dev"],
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
      [`sites/${SITE}/nav.json`]: (text) =>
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
  const ownTest = `import { expect, test } from "bun:test";
import { siteChecks } from "../../scripts/site-checks";

siteChecks("${SITE}", ({ pub }) => {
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
  ): string {
    const dir = checkout({
      [home]: HOME,
      [`sites/${SITE}/site.test.ts`]: ownTest,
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
    await pooled(CASES, async ({ name, docs, reference, edit }) => {
      const repo = fixtureRepo({ ...DOCS, ...docs });
      const dir = siteCheckout(repo, reference, edit);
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
    write(dir, { "sites/convex-copy/site.test.ts": ownTest });
    const { code, out } = await testSite(dir, ["convex-copy"]);
    expect(code).toBe(1);
    expect(out).toContain(`the tests of convex-copy check "${SITE}"`);
  });

  test("built-site.ts prints the counts of a built site, in sidebar order", () => {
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
    expect(printed).toBe(`${JSON.stringify(PAGES, null, 2)}\n`);
  }, 60_000);
});
