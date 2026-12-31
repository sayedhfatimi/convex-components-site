// The docs sites: each folder in sites/ is one, and its name is the site's name. This file lists
// them, validates a site's reference.json, and decides which sites a workflow run deploys.
//   bun scripts/sites.ts list     prints every site
//   bun scripts/sites.ts deploy   prints the sites this run deploys, from EVENT (the GitHub event),
//                                 SITE_INPUT (by hand: a site or "all"), AUTO_DEPLOY_SITES (the
//                                 listed sites, space-separated), BEFORE and AFTER (a push's commits)
// Both print one JSON array and nothing else on stdout; warnings and errors go to stderr. A
// refused request exits 1.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const COMMIT = /^[0-9a-f]{40}$/;

export type PageCounts = {
  entries: number;
  labels: number;
  params: number;
  defs: number;
  defaults: number;
  search: number;
};

/** sites/<x>/reference.json: the pinned commit and what each reference page holds there */
export type Reference = { commit: string; pages: Record<string, PageCounts> };

/** The folders in sites/, sorted; none when there is no sites/. */
export function listSites(root: string = ROOT): string[] {
  const dir = join(root, "sites");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Error(`${field} must be an object`);
  return value as Record<string, unknown>;
}

function pageCounts(value: unknown, field: string): PageCounts {
  const page = object(value, field);
  const count = (name: keyof PageCounts): number => {
    const n = page[name];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0)
      throw new Error(`${field}.${name} must be a whole number, 0 or more`);
    return n;
  };
  return {
    entries: count("entries"),
    labels: count("labels"),
    params: count("params"),
    defs: count("defs"),
    defaults: count("defaults"),
    search: count("search"),
  };
}

/** Checks a parsed reference.json; throws, naming the first bad field. */
export function parseReference(json: unknown): Reference {
  const { commit, pages } = object(json, "reference.json");
  if (typeof commit !== "string" || !COMMIT.test(commit))
    throw new Error(
      "commit must be a full commit: 40 lowercase hex characters",
    );
  return {
    commit,
    pages: Object.fromEntries(
      Object.entries(object(pages, "pages")).map(([page, value]) => [
        page,
        pageCounts(value, `pages[${JSON.stringify(page)}]`),
      ]),
    ),
  };
}

export type DeployRequest = {
  event: "schedule" | "push" | "workflow_dispatch";
  /** the by-hand input: a site or "all" */
  site?: string;
  /** AUTO_DEPLOY_SITES, space-separated */
  auto: string;
  /** paths a push touched; undefined when they can't be known */
  changed?: string[];
  /** listSites() */
  sites: string[];
};

/**
 * Which sites to deploy, and the names in `auto` that are no site. Only a by-hand request for one
 * site can deploy a site that isn't listed in `auto`.
 */
export function sitesToDeploy(r: DeployRequest): {
  deploy: string[];
  unknown: string[];
} {
  const names = new Set(r.auto.split(/\s+/).filter(Boolean));
  const listed = r.sites.filter((site) => names.has(site));
  const unknown = [...names].filter((name) => !r.sites.includes(name));

  if (r.event === "workflow_dispatch" && r.site !== "all") {
    if (!r.site) throw new Error('no site given: name one, or "all"');
    if (!r.sites.includes(r.site))
      throw new Error(`${JSON.stringify(r.site)} is not a folder in sites/`);
    return { deploy: [r.site], unknown };
  }
  if (r.event === "push" && r.changed) {
    // the site whose folder each path is in; undefined for a path outside them
    const touched = new Set(
      r.changed.map((path) => /^sites\/([^/]+)\//.exec(path)?.[1]),
    );
    if (!touched.has(undefined))
      return { deploy: listed.filter((site) => touched.has(site)), unknown };
  }
  return { deploy: listed, unknown };
}

/** The paths that differ between two commits, or undefined when git can't compare them. */
function changedPaths(before: string, after: string): string[] | undefined {
  if (!COMMIT.test(before) || !COMMIT.test(after)) return undefined;
  // --no-renames: a moved file counts for the folder it left too. -z: paths are never quoted
  const diff = spawnSync(
    "git",
    ["diff", "--name-only", "--no-renames", "-z", before, after, "--"],
    { cwd: ROOT, encoding: "utf8" },
  );
  if (diff.status !== 0) return undefined;
  return diff.stdout.split("\0").filter(Boolean);
}

function deployFromEnv(): string[] {
  const { EVENT, SITE_INPUT, AUTO_DEPLOY_SITES, BEFORE, AFTER } = process.env;
  if (EVENT !== "schedule" && EVENT !== "push" && EVENT !== "workflow_dispatch")
    throw new Error(
      `EVENT must be schedule, push or workflow_dispatch, not ${JSON.stringify(EVENT ?? "")}`,
    );
  let changed: string[] | undefined;
  if (EVENT === "push") {
    changed = changedPaths(BEFORE ?? "", AFTER ?? "");
    if (!changed)
      console.error(
        "can't compare BEFORE with AFTER: deploying every listed site",
      );
  }
  const { deploy, unknown } = sitesToDeploy({
    event: EVENT,
    site: SITE_INPUT,
    auto: AUTO_DEPLOY_SITES ?? "",
    changed,
    sites: listSites(),
  });
  for (const name of unknown)
    console.error(
      `::warning::AUTO_DEPLOY_SITES names ${JSON.stringify(name)}, which is not a folder in sites/`,
    );
  return deploy;
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  if (rest.length > 0 || (command !== "list" && command !== "deploy")) {
    console.error("usage: bun scripts/sites.ts list|deploy");
    process.exit(2);
  }
  try {
    const sites = command === "list" ? listSites() : deployFromEnv();
    console.log(JSON.stringify(sites));
  } catch (error) {
    console.error(
      `::error::${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
