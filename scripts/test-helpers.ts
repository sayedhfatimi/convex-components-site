// What the tests build with: temp folders, copies of the shared files to build a site in, and the
// made-up component convex-example (its git repo and its folder in sites/).
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const root = join(import.meta.dir, "..");
const temps: string[] = [];

/** Removes every folder tempDir() made; each file that uses one calls this in an afterAll. */
export function removeTempDirs() {
  for (const dir of temps.splice(0))
    rmSync(dir, { recursive: true, force: true });
}

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "site-test-"));
  temps.push(dir);
  return dir;
}

export function write(dir: string, files: Record<string, string | Uint8Array>) {
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), contents);
  }
}

/** Writes `files` (path → contents) under a fresh temp dir and returns the dir. */
export function fixture(files: Record<string, string | Uint8Array>): string {
  const dir = tempDir();
  write(dir, files);
  return dir;
}

/** the made-up component every engine test builds */
export const SITE = "convex-example";
export const BEACON_TOKEN = "t0ken";
const SHARED_FILES = [
  "hugo.toml",
  "layouts",
  "scripts",
  "themes",
  "assets",
  "static",
];

/** the title and weight of every docs page the fixtures use, in sidebar order */
export const NAV: Record<string, { title: string; weight: number }> = {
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
export function siteFolder(name: string): Record<string, string> {
  return {
    [`sites/${name}/hugo.toml`]: `[params]
  tagline = "Examples for Convex, any shape."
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

/** A temp copy of the shared files, with no site in it. */
export function copyShared(): string {
  const dir = tempDir();
  for (const name of SHARED_FILES)
    cpSync(join(root, name), join(dir, name), { recursive: true });
  return dir;
}

/**
 * A temp copy of the shared files with the made-up component's site folder and no real site, so
 * the repo's own build inputs and outputs are never touched. `files` (path → contents) are
 * written over it.
 */
export function checkout(files: Record<string, string> = {}): string {
  const dir = copyShared();
  write(dir, { ...siteFolder(SITE), ...files });
  return dir;
}

export type Env = Record<string, string | undefined>;

/** Runs scripts/build.sh in `site` (a checkout()), for convex-example unless `env` says otherwise. */
export function runBuild(site: string, env: Env) {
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
export const build = (env: Env, files: Record<string, string> = {}) =>
  runBuild(checkout(files), env);

/** Runs git in `repo` as a throwaway identity; throws when git fails. */
export function git(repo: string, ...args: string[]): string {
  const run = Bun.spawnSync(
    ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
    { cwd: repo },
  );
  if (run.exitCode !== 0)
    throw new Error(`git ${args.join(" ")}: ${run.stderr.toString()}`);
  return run.stdout.toString();
}

/** A one-commit git repo (branch `main`) shaped like convex-example, plus `files`. */
export function fixtureRepo(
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

/** What a site says of itself: `title` and `homepageDescription` in its homepage, the rest in its hugo.toml. */
export type SiteWords = Partial<
  Record<
    "title" | "homepageDescription" | "tagline" | "description" | "beaconToken",
    string
  >
>;

/** The front matter of the site's homepage. */
export function homeFrontMatter(site: string): {
  title?: string;
  description?: string;
} {
  const text = readFileSync(
    join(root, "sites", site, "home/_index.md"),
    "utf8",
  );
  return Bun.YAML.parse(text.split(/^---$/m)[1] ?? "") as ReturnType<
    typeof homeFrontMatter
  >;
}

export function siteWords(site: string): SiteWords {
  const { params } = Bun.TOML.parse(
    readFileSync(join(root, "sites", site, "hugo.toml"), "utf8"),
  ) as { params: SiteWords };
  const { tagline, description, beaconToken } = params;
  const home = homeFrontMatter(site);
  return {
    title: home.title,
    homepageDescription: home.description,
    tagline,
    description,
    beaconToken,
  };
}
