// The checks every site runs on a real, pinned commit of its component. A site's test file is one
// call, run by scripts/test-site.sh <site>:
//   siteChecks("convex-example", ({ line, pub, dir }) => {
//     line("Examples for Convex, any shape.");
//     test("what only this site has", () => expect(pub("index.html")).toContain("…"));
//   });
// The commit and the counts per reference page are in the site's reference.json, its pages in the
// order of the reference sidebar. To move the pin, build the new commit and paste what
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
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  agentsBlock,
  checkLinks,
  countProblems,
  desktopSidebar,
  pageEntries,
  referenceCounts,
  runOnFragments,
  sidebarEntries,
  sidebarLinks,
  unescapeHtml,
  withoutComments,
} from "./built-site";
import { checkReference } from "./check-reference";
import { listSites, parseReference, type Reference } from "./sites";
import {
  copyShared,
  homeFrontMatter,
  removeTempDirs,
  root,
  runBuild,
  siteWords,
} from "./test-helpers";

/** The built site. `pub` and `dir` are only for use inside a test: it is built after the tests are registered. */
export type Built = {
  /**
   * The line the site opens with, full stop included: its headline, its homepage's title, its link
   * preview and llms.txt must carry it. Written out here, as each of them is otherwise compared
   * with the site's own files. Every site gives one, outside its tests.
   */
  line(words: string): void;
  /**
   * Another site that this one's homepage and text for agents name on purpose. Called outside the
   * tests; any other site named there fails.
   */
  mentions(site: string): void;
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

/** Whether `text` has a site's name, as in its domain, repo and package, or as "Convex Example". */
function names(text: string, site: string): boolean {
  const words = site.split("-");
  // the spaced form only in capitals: in small letters it can be plain words after "Convex"
  const title = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  const lower = text.toLowerCase();
  return (
    lower.includes(site) ||
    lower.includes(words.join("_")) ||
    text.includes(title.join(" "))
  );
}

/** Each line of the site's settings, homepage and text for agents that names one of `others`. */
function namesOf(site: string, others: string[]): string[] {
  const dir = join(root, "sites", site);
  return ["hugo.toml", "agents.md", "home/_index.md"].flatMap((file) =>
    readFileSync(join(dir, file), "utf8")
      .split("\n")
      .flatMap((text, i) =>
        others
          .filter((other) => names(text.replaceAll(site, ""), other))
          .map((other) => `${file}:${i + 1}: ${other}`),
      ),
  );
}

/**
 * Builds the commit in sites/<site>/reference.json once and registers the checks every site must
 * pass, then the site's `own`. A build that fails makes every one of them fail.
 */
export function siteChecks(site: string, own?: (built: Built) => void): void {
  // scripts/test-site.sh sets SITE: a test file copied from another site must not check that one
  const { SITE, SITE_CHECKS_RAN } = process.env;
  if (SITE && SITE !== site)
    throw new Error(`the tests of ${SITE} check ${JSON.stringify(site)}`);

  describe(site, () => {
    const domain = `${site}.dev`;
    const pkg = `@sayedhfatimi/${site}`;
    let reference: Reference = { commit: "", pages: {} };
    let dir: string | undefined;
    let failure: Error | undefined;
    let line: string | undefined;
    const mentioned = new Set<string>();
    /** whether `address` is one of a site named on purpose */
    const intended = (address: string) =>
      [...mentioned].some((name) => address.includes(name));

    const built: Built = {
      line: (words) => {
        line = words;
      },
      mentions: (name) => {
        mentioned.add(name);
      },
      pub: (path) => readFileSync(join(built.dir, path), "utf8"),
      get dir() {
        if (!dir)
          throw new Error("the site is not built yet: read it inside a test");
        return dir;
      },
    };
    const { pub } = built;
    /** the homepage as a reader gets it: a link that is commented out is not on it */
    const homepage = () => withoutComments(pub("index.html"));

    /** Registers a shared check; each one that has not run yet is in `waiting`. */
    const waiting = new Set<string>();
    const check = (name: string, run: () => void) => {
      waiting.add(name);
      test(name, () => {
        waiting.delete(name);
        run();
      });
    };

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
    afterAll(() => {
      removeTempDirs();
      // the proof scripts/test-site.sh asks for: none when a check was skipped
      if (SITE_CHECKS_RAN && waiting.size === 0)
        writeFileSync(SITE_CHECKS_RAN, site);
    });

    check(
      "the reference pages, and what each holds, are those in reference.json",
      () => {
        expect(
          countProblems(reference.pages, referenceCounts(built.dir)),
        ).toEqual([]);
      },
    );

    check(
      "the reference sidebar lists the pages in the order of reference.json",
      () => {
        const pages = Object.keys(reference.pages);
        expect(pages.length).toBeGreaterThan(0);
        expect(sidebarLinks(pub(`reference/${pages[0]}/index.html`))).toEqual([
          "/get-started/",
          "/reference/",
          ...pages.map((name) => `/reference/${name}/`),
        ]);
      },
    );

    check("each reference page's sidebar lists all its entries", () => {
      for (const page of Object.keys(referenceCounts(built.dir))) {
        const html = pub(`reference/${page}/index.html`);
        expect([page, ...sidebarEntries(html)]).toEqual([
          page,
          ...pageEntries(html),
        ]);
      }
    });

    check("the sidebars call the reference API reference", () => {
      const docs = desktopSidebar(pub("get-started/index.html"));
      expect(docs).toMatch(
        /href="\/reference\/"[^>]*>\s*<span[^>]*>API reference<\/span>/,
      );
      // a heading here, not a link
      const reference = desktopSidebar(pub("reference/index.html"));
      expect(reference).toMatch(/<span[^>]*>API reference<\/span>/);
    });

    check("the reference pages have the reference layout", () => {
      expect(checkReference(built.dir)).toEqual([]);
    });

    check(
      "no reference entry's search fragment runs on into the next entry",
      () => {
        expect(runOnFragments(built.dir)).toEqual([]);
      },
    );

    check("every internal link resolves", () => {
      const { code, out } = checkLinks(built.dir);
      expect(out).toStartWith("ok:");
      expect(code).toBe(0);
    });

    check(
      "the homepage's title, description and preview image are the site's own",
      () => {
        const front = homeFrontMatter(site);
        expect(front.title).toStartWith(`${site}: `);
        expect(front.description).toBeString();
        const { title = "", description = "" } = front;

        const [head = ""] = homepage().split("</head>");
        const titles = [...head.matchAll(/<title>([^<]*)<\/title>/g)];
        expect(titles.map(([, text = ""]) => unescapeHtml(text))).toEqual([
          title,
        ]);
        const alt = `${site}: ${siteWords(site).tagline}`;
        const image = `brand/${site}-og-light.png`;
        for (const [name, value] of [
          ["og:title", title],
          ["twitter:title", title],
          ["description", description],
          ["og:description", description],
          ["twitter:description", description],
          ["og:image", `https://${domain}/${image}`],
          ["twitter:image", `https://${domain}/${image}`],
          ["og:image:alt", alt],
          ["twitter:image:alt", alt],
        ] as const)
          expect([name, ...meta(head, name)]).toEqual([name, value]);
        expect(existsSync(join(built.dir, image))).toBe(true);
      },
    );

    check(
      "the headline, the title, the link preview and llms.txt carry the line in the site's test",
      () => {
        if (!line)
          throw new Error(
            `sites/${site}/site.test.ts gives no line: call line("…") in siteChecks`,
          );
        const home = homepage();
        const headlines = home.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g);
        expect({
          headline: [...headlines].map(([, text = ""]) =>
            unescapeHtml(text).trim(),
          ),
          title: unescapeHtml(home.match(/<title>([^<]*)/)?.[1] ?? ""),
          preview: meta(home, "og:image:alt"),
          llms: pub("llms.txt")
            .match(/^> .*/m)?.[0]
            .slice(0, line.length + 2),
        }).toEqual({
          headline: [line],
          title: `${site}: ${line.replace(/\.$/, "")}`,
          preview: [`${site}: ${line}`],
          llms: `> ${line}`,
        });
      },
    );

    check(
      "the settings, the homepage and the text for agents name no other site",
      () => {
        const others = listSites(root).filter(
          (name) => name !== site && !mentioned.has(name),
        );
        expect(namesOf(site, others)).toEqual([]);
      },
    );

    check("the homepage links the live demo once, in a new tab", () => {
      const home = homepage();
      expect(home.match(/<a [^>]*>Live demo\s*<\/a>/g)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^<a href="https://demo\\.${domain}" class="not-prose [^"]*" target="_blank" rel="noreferrer">`,
          ),
        ),
      ]);
      // no other address of it, and no other site's demo
      const demos = home.match(/\bdemo\.[a-z0-9-]+\.dev[^"<\s]*/g) ?? [];
      expect(demos.filter((demo) => !intended(demo))).toEqual([
        `demo.${domain}`,
      ]);
    });

    check("the homepage links the npm package once, with the npm mark", () => {
      const home = homepage();
      expect(home.match(/<a class="vd-npm".*?<\/a>/gs)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^<a class="vd-npm" href="https://www\\.npmjs\\.com/package/${pkg}"><svg aria-hidden="true"[^>]*>.*</svg><span>${pkg} on npm</span></a>$`,
            "s",
          ),
        ),
      ]);
      const packages = home.match(/npmjs\.com[^"<\s]*/g) ?? [];
      expect(packages.filter((address) => !intended(address))).toEqual([
        `npmjs.com/package/${pkg}`,
      ]);
    });

    check(
      "llms.txt: the text for agents names this package and a markdown copy that is built",
      () => {
        const agents = agentsBlock(built.dir);
        expect(agents).toContain(`\`${pkg}\``);
        const sites = agents.matchAll(
          /https?:\/\/(?:[a-z0-9-]+\.)*(convex-[a-z0-9-]+\.dev)\b/g,
        );
        const domains = new Set([...sites].map(([, name = ""]) => name));
        expect([...domains].filter((name) => !intended(name))).toEqual([
          domain,
        ]);
        expect(agents).not.toContain("{base}");
        const example = agents
          .split(`for example https://${domain}/`)[1]
          ?.match(/^\S+?index\.md/)?.[0];
        expect(example).toBeDefined();
        expect([example, existsSync(join(built.dir, example ?? ""))]).toEqual([
          example,
          true,
        ]);
      },
    );

    check("llms.txt opens with the site's own description", () => {
      expect(pub("llms.txt")).toStartWith(
        `# ${site}\n\n> ${siteWords(site).description}\n\n`,
      );
    });

    // one group: every top-level page sorts before the first section after Get started
    check("llms.txt has one Docs group", () => {
      expect(pub("llms.txt").match(/^## Docs$/gm)).toEqual(["## Docs"]);
    });

    own?.(built);
  });
}
