import { afterAll, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type DeployRequest,
  listSites,
  parseReference,
  sitesToDeploy,
} from "./sites";

import { type SiteWords, siteWords } from "./test-helpers";

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sites-test-"));
  temps.push(dir);
  return dir;
}

function write(root: string, path: string, contents = path): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), contents);
}

/** Each value two sites share, by its key; never the value, which may be a token. */
function sharedWords(sites: Record<string, SiteWords>): string[] {
  const names = Object.keys(sites);
  return names.flatMap((a, i) =>
    names.slice(i + 1).flatMap((b) =>
      (
        [
          "title",
          "homepageDescription",
          "tagline",
          "description",
          "beaconToken",
        ] as const
      )
        .filter((key) => {
          const value = sites[a][key]?.trim();
          return value && value === sites[b][key]?.trim();
        })
        .map((key) => `${a} and ${b} have the same ${key}`),
    ),
  );
}

describe("listSites", () => {
  test("lists the folders in sites/, sorted, and no files", () => {
    const root = tempDir();
    for (const path of ["sites/b/x", "sites/a/x", "sites/c/x", "sites/notes"])
      write(root, path);
    expect(listSites(root)).toEqual(["a", "b", "c"]);
  });

  test("is empty without a sites/ folder", () => {
    expect(listSites(tempDir())).toEqual([]);
  });
});

describe("sitesToDeploy", () => {
  const decide = (request: Partial<DeployRequest>) =>
    sitesToDeploy({
      event: "schedule",
      auto: "a b",
      sites: ["a", "b", "c"],
      ...request,
    });
  const deploy = (request: Partial<DeployRequest>) => decide(request).deploy;
  const push = (...changed: string[]) => deploy({ event: "push", changed });
  const byHand = (site?: string) =>
    deploy({ event: "workflow_dispatch", site });

  test("a schedule deploys the listed sites", () => {
    expect(decide({})).toEqual({ deploy: ["a", "b"], unknown: [] });
    expect(deploy({ auto: "" })).toEqual([]);
  });

  test("extra whitespace and repeats in the list are ignored", () => {
    expect(decide({ auto: "  a \t b\n a  " })).toEqual({
      deploy: ["a", "b"],
      unknown: [],
    });
    expect(decide({ auto: " \t " })).toEqual({ deploy: [], unknown: [] });
  });

  test("a push inside site folders deploys those of them that are listed", () => {
    expect(push("sites/a/nav.json")).toEqual(["a"]);
    expect(push("sites/c/x")).toEqual([]);
    expect(push("sites/a/x", "sites/b/y")).toEqual(["a", "b"]);
    expect(push("sites/a/x", "sites/c/x")).toEqual(["a"]);
    expect(push("sites/a/home/_index.md")).toEqual(["a"]);
  });

  test("a push outside the site folders deploys every listed site", () => {
    expect(push("scripts/build.sh")).toEqual(["a", "b"]);
    expect(push("scripts/build.sh", "sites/a/x")).toEqual(["a", "b"]);
    expect(push("sites/a/x", "sites/notes")).toEqual(["a", "b"]);
    expect(push("docs/sites/a/x")).toEqual(["a", "b"]);
  });

  test("a push whose paths are unknown deploys every listed site", () => {
    expect(deploy({ event: "push", changed: undefined })).toEqual(["a", "b"]);
  });

  test("a push that changes nothing deploys nothing", () => {
    expect(push()).toEqual([]);
  });

  test("a push to a site folder that no longer exists deploys nothing", () => {
    expect(push("sites/gone/x")).toEqual([]);
  });

  test("by hand, one site deploys whether or not it is listed", () => {
    expect(byHand("c")).toEqual(["c"]);
    expect(byHand("a")).toEqual(["a"]);
  });

  test("by hand, all deploys the listed sites only", () => {
    expect(byHand("all")).toEqual(["a", "b"]);
  });

  test("by hand, an unknown or empty site is refused", () => {
    expect(() => byHand("nope")).toThrow("nope");
    expect(() => byHand("")).toThrow("site");
    expect(() => byHand()).toThrow("site");
  });

  test("a misspelt name is reported and the other listed sites deploy", () => {
    expect(decide({ auto: "a typo b typo" })).toEqual({
      deploy: ["a", "b"],
      unknown: ["typo"],
    });
  });

  test("a misspelt name is reported whatever starts the run", () => {
    const auto = "a typo b";
    expect(
      decide({ event: "push", auto, changed: ["sites/a/nav.json"] }),
    ).toEqual({ deploy: ["a"], unknown: ["typo"] });
    expect(decide({ event: "workflow_dispatch", auto, site: "c" })).toEqual({
      deploy: ["c"],
      unknown: ["typo"],
    });
  });
});

describe("parseReference", () => {
  const COMMIT = "0123456789abcdef0123456789abcdef01234567";
  const counts = {
    entries: 3,
    labels: 4,
    params: 5,
    defs: 0,
    defaults: 1,
    search: 6,
  };
  const reference = (page: unknown) => ({
    commit: COMMIT,
    pages: { "reference/client": page },
  });

  test("returns a valid file", () => {
    expect(parseReference(reference(counts))).toEqual({
      commit: COMMIT,
      pages: { "reference/client": counts },
    });
  });

  test("refuses a commit that isn't 40 hex characters", () => {
    for (const commit of [COMMIT.slice(0, 7), `${COMMIT}0`, "main", 1, null])
      expect(() => parseReference({ commit, pages: {} })).toThrow("commit");
  });

  test("refuses an uppercase commit", () => {
    const commit = COMMIT.toUpperCase();
    expect(() => parseReference({ commit, pages: {} })).toThrow("commit");
  });

  for (const name of Object.keys(counts)) {
    const field = `pages["reference/client"].${name} `;

    test(`names a missing ${name} count and its page`, () => {
      const page: Record<string, number> = { ...counts };
      delete page[name];
      expect(() => parseReference(reference(page))).toThrow(field);
    });

    test(`refuses ${name} when it isn't a whole number from 0 up`, () => {
      for (const bad of [-1, 1.5, "5", null])
        expect(() =>
          parseReference(reference({ ...counts, [name]: bad })),
        ).toThrow(field);
    });
  }

  test("refuses anything that isn't an object where one belongs", () => {
    for (const bad of [null, [], "x"]) {
      expect(() => parseReference(bad)).toThrow("reference.json");
      expect(() => parseReference({ commit: COMMIT, pages: bad })).toThrow(
        "pages",
      );
      expect(() => parseReference(reference(bad))).toThrow(
        'pages["reference/client"]',
      );
    }
  });
});

describe("the command", () => {
  const ZEROS = "0".repeat(40);
  const PATH = process.env.PATH ?? "";

  function git(root: string, ...args: string[]): string {
    const out = Bun.spawnSync(["git", ...args], {
      cwd: root,
      env: {
        PATH,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
    if (out.exitCode !== 0) throw new Error(out.stderr.toString());
    return out.stdout.toString().trim();
  }

  function commit(root: string): string {
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "test");
    return git(root, "rev-parse", "HEAD");
  }

  /** A git repo with this script and the sites a, b and c, and its first commit. */
  function repo(): { root: string; first: string } {
    const root = tempDir();
    mkdirSync(join(root, "scripts"));
    copyFileSync(
      join(import.meta.dir, "sites.ts"),
      join(root, "scripts/sites.ts"),
    );
    for (const site of ["a", "b", "c"]) write(root, `sites/${site}/nav.json`);
    write(root, "sites/a/page.md", "a page long enough to count as moved\n");
    git(root, "init", "-q");
    return { root, first: commit(root) };
  }

  function run(root: string, args: string[], env: Record<string, string> = {}) {
    const out = Bun.spawnSync(
      [process.execPath, join(root, "scripts/sites.ts"), ...args],
      // run from elsewhere: the script finds its own repo
      { cwd: tmpdir(), env: { PATH, ...env } },
    );
    return {
      code: out.exitCode,
      stdout: out.stdout.toString(),
      stderr: out.stderr.toString(),
    };
  }

  const push = (root: string, BEFORE: string, AFTER: string) =>
    run(root, ["deploy"], {
      EVENT: "push",
      AUTO_DEPLOY_SITES: "a b",
      BEFORE,
      AFTER,
    });

  test("list prints the sites as JSON", () => {
    expect(run(repo().root, ["list"])).toEqual({
      code: 0,
      stdout: '["a","b","c"]\n',
      stderr: "",
    });
  });

  test("a push deploys the listed sites it touched", () => {
    const { root, first } = repo();
    write(root, "sites/a/nav.json", "changed");
    expect(push(root, first, commit(root))).toEqual({
      code: 0,
      stdout: '["a"]\n',
      stderr: "",
    });
  });

  test("a file moved between sites deploys both", () => {
    const { root, first } = repo();
    git(root, "config", "diff.renames", "true");
    git(root, "mv", "sites/a/page.md", "sites/b/page.md");
    expect(push(root, first, commit(root)).stdout).toBe('["a","b"]\n');
  });

  test("a path git would quote still counts for its site", () => {
    const { root, first } = repo();
    write(root, "sites/a/héllo\n.md");
    expect(push(root, first, commit(root)).stdout).toBe('["a"]\n');
  });

  test("a push that can't be compared deploys every listed site", () => {
    const { root, first } = repo();
    write(root, "sites/a/nav.json", "changed");
    const after = commit(root);
    for (const [before, to] of [
      [ZEROS, after],
      ["1".repeat(40), after],
      ["", after],
      ["--output=written", after],
      [first, ""],
    ] as const) {
      const out = push(root, before, to);
      expect(out.code).toBe(0);
      expect(out.stdout).toBe('["a","b"]\n');
      expect(out.stderr).toContain("every listed site");
    }
  });

  test("an AFTER that looks like a git option never reaches git", () => {
    const { root, first } = repo();
    const out = push(root, first, "--output=written");
    expect(out.code).toBe(0);
    expect(out.stdout).toBe('["a","b"]\n');
    expect(existsSync(join(root, "written"))).toBe(false);
  });

  test("a forced push deploys what the old head changed too", () => {
    const { root, first } = repo();
    write(root, "sites/b/nav.json", "changed");
    const old = commit(root);
    git(root, "reset", "-q", "--hard", first);
    write(root, "sites/a/nav.json", "changed");
    expect(push(root, old, commit(root)).stdout).toBe('["a","b"]\n');
  });

  test("a misspelt name warns on stderr and the other sites deploy", () => {
    const out = run(repo().root, ["deploy"], {
      EVENT: "schedule",
      AUTO_DEPLOY_SITES: "a typo b",
    });
    expect(out.code).toBe(0);
    expect(out.stdout).toBe('["a","b"]\n');
    expect(out.stderr).toMatch(/^::warning::.*"typo".*\n$/);
  });

  test("nothing listed prints an empty array", () => {
    const { root } = repo();
    expect(run(root, ["deploy"], { EVENT: "schedule" }).stdout).toBe("[]\n");
  });

  test("by hand deploys the site asked for", () => {
    const out = run(repo().root, ["deploy"], {
      EVENT: "workflow_dispatch",
      SITE_INPUT: "c",
      AUTO_DEPLOY_SITES: "a b",
    });
    expect(out).toEqual({ code: 0, stdout: '["c"]\n', stderr: "" });
  });

  test("a refused request exits 1 with nothing on stdout", () => {
    const { root } = repo();
    for (const env of [
      { EVENT: "workflow_dispatch", SITE_INPUT: "nope" },
      { EVENT: "workflow_dispatch", SITE_INPUT: "x\n::notice::y" },
      { EVENT: "workflow_dispatch" },
      { EVENT: "pull_request" },
      {},
    ]) {
      const out = run(root, ["deploy"], env as Record<string, string>);
      expect(out.code).toBe(1);
      expect(out.stdout).toBe("");
      expect(out.stderr).toMatch(/^::error::.*\n$/);
    }
  });

  test("an unknown command prints the usage and exits 2", () => {
    const { root } = repo();
    for (const args of [[], ["nope"], ["list", "extra"]]) {
      const out = run(root, args);
      expect(out.code).toBe(2);
      expect(out.stdout).toBe("");
      expect(out.stderr).toContain("usage:");
    }
  });
});

describe("the sites' own words", () => {
  const words = (site: string): SiteWords => ({
    title: `${site}: title`,
    homepageDescription: `${site} homepage`,
    tagline: `${site} tagline`,
    description: `${site} description`,
    beaconToken: `${site} token`,
  });

  test("a value two sites share is reported by its key and the sites, not the value", () => {
    const a = words("a");
    expect(sharedWords({ a, b: words("b") })).toEqual([]);
    expect(
      sharedWords({
        a,
        b: { ...words("b"), beaconToken: a.beaconToken },
        c: { ...words("c"), title: a.title, tagline: ` ${a.tagline}` },
        d: { ...words("d"), title: a.title, description: a.description },
        e: { ...words("e"), homepageDescription: a.homepageDescription },
      }),
    ).toEqual([
      "a and b have the same beaconToken",
      "a and c have the same title",
      "a and c have the same tagline",
      "a and d have the same title",
      "a and d have the same description",
      "a and e have the same homepageDescription",
      "c and d have the same title",
    ]);
  });

  test("no two sites share a title, tagline, beacon token or either description", () => {
    expect(
      sharedWords(
        Object.fromEntries(listSites().map((site) => [site, siteWords(site)])),
      ),
    ).toEqual([]);
  });
});
