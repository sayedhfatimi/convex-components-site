// The checks every site runs on a real, pinned commit of its component. A site's test file is one
// call, run by scripts/test-site.sh <site>:
//   siteChecks("convex-example", ({ pub, dir }) => {
//     test("what only this site has", () => expect(pub("index.html")).toContain("…"));
//   });
// The commit and the counts per reference page are in the site's reference.json, its pages in the
// order of the reference sidebar. To record the counts of a new commit, build it and paste what
// scripts/built-site.ts prints:
//   SITE=<site> REF=<commit> scripts/build.sh && bun scripts/built-site.ts public
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "bun:test";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  agentsBlock,
  checkLinks,
  countProblems,
  referenceCounts,
  runOnFragments,
  sidebarLinks,
} from "./built-site";
import { checkReference } from "./check-reference";
import { parseReference, type Reference } from "./sites";
import { copyShared, removeTempDirs, root, runBuild } from "./test-helpers";

/** The built site. Only for use inside a test: it is built after the tests are registered. */
export type Built = {
  /** a built file's text, by its path in public/ */
  pub(path: string): string;
  /** the public/ folder it was built into */
  readonly dir: string;
};

function readReference(site: string): Reference {
  const path = `sites/${site}/reference.json`;
  try {
    return parseReference(JSON.parse(readFileSync(join(root, path), "utf8")));
  } catch (error) {
    throw new Error(
      `${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Builds `commit` in a temp copy of this repo and returns the copy's public/. */
function buildCommit(site: string, commit: string): string {
  const copy = copyShared();
  cpSync(join(root, "sites", site), join(copy, "sites", site), {
    recursive: true,
  });
  const { REPO } = process.env;
  const { code, out } = runBuild(copy, {
    SITE: site,
    REF: commit,
    // the build runs in the copy, so a relative path is resolved here
    REPO: REPO && existsSync(REPO) ? resolve(REPO) : REPO,
    GIT_TERMINAL_PROMPT: "0", // a repo that can't be read fails instead of asking who you are
  });
  if (code !== 0 || out.includes("ERROR"))
    throw new Error(`building ${site} at ${commit} failed:\n${out}`);
  return join(copy, "public");
}

/** Go's HTML escapes, undone. */
const unescapeHtml = (html: string) =>
  html
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

/** The values of the page's `<meta>` tags called `name`. */
const meta = (html: string, name: string) =>
  [
    ...html.matchAll(
      new RegExp(
        `<meta\\s+(?:name|property)="${name}"\\s+content="([^"]*)"`,
        "g",
      ),
    ),
  ].map(([, content = ""]) => unescapeHtml(content).trim());

/**
 * Builds the commit in sites/<site>/reference.json once and registers the checks every site must
 * pass, then the site's `own`. A build that fails makes every one of them fail.
 */
export function siteChecks(site: string, own?: (built: Built) => void): void {
  // scripts/test-site.sh sets SITE: a test file copied from another site must not check that one
  const { SITE } = process.env;
  if (SITE && SITE !== site)
    throw new Error(`the tests of ${SITE} check ${JSON.stringify(site)}`);

  describe(site, () => {
    const domain = `${site}.dev`;
    const pkg = `@sayedhfatimi/${site}`;
    let reference: Reference = { commit: "", pages: {} };
    let dir: string | undefined;
    let failure: Error | undefined;

    const built: Built = {
      pub: (path) => readFileSync(join(built.dir, path), "utf8"),
      get dir() {
        if (!dir)
          throw new Error("the site is not built yet: read it inside a test");
        return dir;
      },
    };
    const { pub } = built;

    beforeAll(() => {
      try {
        reference = readReference(site);
        dir = buildCommit(site, reference.commit);
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
      }
    }, 300_000);
    beforeEach(() => {
      if (!failure) return;
      const error = failure;
      // the whole message once, not once per test
      failure = new Error("not built: the first failure says why");
      throw error;
    });
    afterAll(removeTempDirs);

    test("the reference pages, and what each holds, are those in reference.json", () => {
      expect(
        countProblems(reference.pages, referenceCounts(built.dir)),
      ).toEqual([]);
    });

    test("the reference sidebar lists the pages in the order of reference.json", () => {
      const pages = Object.keys(reference.pages);
      expect(pages.length).toBeGreaterThan(0);
      expect(sidebarLinks(pub(`reference/${pages[0]}/index.html`))).toEqual([
        "/get-started/",
        "/reference/",
        ...pages.map((name) => `/reference/${name}/`),
      ]);
    });

    test("the reference pages have the reference layout", () => {
      expect(checkReference(built.dir)).toEqual([]);
    });

    test("no reference entry's search fragment runs on into the next entry", () => {
      expect(runOnFragments(built.dir)).toEqual([]);
    });

    test("every internal link resolves", () => {
      const { code, out } = checkLinks(built.dir);
      expect(out).toStartWith("ok:");
      expect(code).toBe(0);
    });

    test("the homepage's title, description and preview image are the site's own", () => {
      const file = `sites/${site}/home/_index.md`;
      const front = Bun.YAML.parse(
        readFileSync(join(root, file), "utf8").split(/^---$/m)[1] ?? "",
      ) as { title: string; description: string };
      expect(front.title).toStartWith(`${site}: `);
      expect(front.description).toBeString();

      const home = pub("index.html");
      const titles = [...home.matchAll(/<title>([^<]*)<\/title>/g)];
      expect(titles.map(([, title = ""]) => unescapeHtml(title))).toEqual([
        front.title,
      ]);
      const image = `brand/${site}-og-light.png`;
      for (const [name, value] of [
        ["og:title", front.title],
        ["twitter:title", front.title],
        ["description", front.description],
        ["og:description", front.description],
        ["twitter:description", front.description],
        ["og:image", `https://${domain}/${image}`],
        ["twitter:image", `https://${domain}/${image}`],
      ] as const)
        expect([name, ...meta(home, name)]).toEqual([name, value]);
      expect(existsSync(join(built.dir, image))).toBe(true);
    });

    test("the homepage links the live demo once, in a new tab", () => {
      const home = pub("index.html");
      expect(home.match(/<a [^>]*>Live demo\s*<\/a>/g)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^<a href="https://demo\\.${domain}" class="not-prose [^"]*" target="_blank" rel="noreferrer">`,
          ),
        ),
      ]);
      // no other address of it, and no other site's demo
      expect(home.match(/\bdemo\.[a-z0-9-]+\.dev[^"<\s]*/g)).toEqual([
        `demo.${domain}`,
      ]);
    });

    test("the homepage links the npm package once, with the npm mark", () => {
      const home = pub("index.html");
      expect(home.match(/<a class="vd-npm".*?<\/a>/gs)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^<a class="vd-npm" href="https://www\\.npmjs\\.com/package/${pkg}"><svg aria-hidden="true"[^>]*>.*</svg><span>${pkg} on npm</span></a>$`,
            "s",
          ),
        ),
      ]);
      expect(home.match(/npmjs\.com[^"<\s]*/g)).toEqual([
        `npmjs.com/package/${pkg}`,
      ]);
    });

    test("llms.txt: the text for agents names this package and a markdown copy that is built", () => {
      const agents = agentsBlock(built.dir);
      expect(agents).toContain(`\`${pkg}\``);
      const packages = agents.match(/@sayedhfatimi\/[a-z0-9-]+/g);
      expect([...new Set(packages)]).toEqual([pkg]);
      expect(agents).not.toContain("{base}");
      const example = agents
        .split(`for example https://${domain}/`)[1]
        ?.match(/^\S+?index\.md/)?.[0];
      expect(example).toBeDefined();
      expect([example, existsSync(join(built.dir, example ?? ""))]).toEqual([
        example,
        true,
      ]);
    });

    // one group: every top-level page sorts before the first section after Get started
    test("llms.txt has one Docs group", () => {
      expect(pub("llms.txt").match(/^## Docs$/gm)).toEqual(["## Docs"]);
    });

    own?.(built);
  });
}
