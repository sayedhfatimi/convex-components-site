// Reads a built site: what its API reference pages hold, its search index, its sidebars and its
// links. Shared by the engine's tests and the checks every site runs.
//   bun scripts/built-site.ts public
// prints what a site's files pin of its built reference pages: the counts per page, in sidebar
// order (`pages` in its reference.json), and the label totals (in its site.test.ts). Build the
// pinned commit first (SITE=<site> REF=<commit> scripts/build.sh). It only prints; the files are
// edited by hand.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { PageCounts } from "./sites";

const ROOT = join(import.meta.dir, "..");

/** each count of PageCounts that is a number of matches in the page's HTML */
const COUNTED: Record<Exclude<keyof PageCounts, "search">, RegExp> = {
  /** entry headings, h2 and h3 */
  entries: /<h[23] [^>]*class="vd-entry"/g,
  labels: /<p class="vd-label"/g,
  /** rows with a name and a type */
  params: /<li class="vd-row">/g,
  /** definition rows */
  defs: /<li class="vd-row vd-def">/g,
  /** defaults pulled up into a row's head */
  defaults: /<span class="vd-default">/g,
};

const read = (dir: string, path: string) =>
  readFileSync(join(dir, path), "utf8");

/** A page's HTML without its comments. */
export const withoutComments = (html: string) =>
  html.replace(/<!--[\s\S]*?-->/g, "");

/** Go's and Goldmark's HTML escapes, undone. */
export const unescapeHtml = (html: string) =>
  html
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

/** Page by page (its URL), the text of each search fragment, by `<anchor>#<title>`. */
export function searchIndex(
  dir: string,
): Record<string, { data: Record<string, string> }> {
  const file = readdirSync(dir).find((name) =>
    /search-data.*\.json$/.test(name),
  );
  if (!file) throw new Error(`no search index in ${dir}`);
  return JSON.parse(read(dir, file));
}

/** The sidebar's `<ul>` whose class list has `cls`, nested lists and all. */
export function sidebarList(html: string, cls: string): string {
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

/** A page's desktop sidebar. */
export const desktopSidebar = (html: string) =>
  sidebarList(html, "hx:max-md:hidden");

/** The site paths a page's desktop sidebar links, in order. */
export function sidebarLinks(html: string): string[] {
  return [...desktopSidebar(html).matchAll(/href="(\/[^"]*)"/g)].map(
    ([, path = ""]) => path,
  );
}

/** A reference page's entries, in order, as `h2 #anchor name`. */
export const pageEntries = (html: string) =>
  [
    ...html.matchAll(
      /<h([23]) [^>]*?data-hextra-search-id="([^"]*)" class="vd-entry[^"]*">\s*<code>([^<]*)<\/code>/g,
    ),
  ].map(
    ([, level, anchor, name = ""]) =>
      `h${level} #${anchor} ${unescapeHtml(name)}`,
  );

/** The entries a reference page's desktop sidebar links, in order, as pageEntries gives them. */
export const sidebarEntries = (html: string) =>
  [
    ...desktopSidebar(html).matchAll(
      /<a href="#([^"]*)" class="vd-ref-entry( vd-ref-entry-sub)?"><code>([^<]*)<\/code>/g,
    ),
  ].map(
    ([, anchor, sub, name = ""]) =>
      `h${sub ? 3 : 2} #${anchor} ${unescapeHtml(name)}`,
  );

/**
 * One entry of a reference page: its HTML from the heading with this anchor to the next h2 or h3.
 * A check on a parameter reads it here, so another entry's parameter of that name doesn't count.
 */
export function entryHtml(html: string, anchor: string): string {
  const entry = html
    .split(/(?=<h[23] data-hextra-search-id=")/)
    .find((part) =>
      new RegExp(`^<h[23] data-hextra-search-id="${anchor}"`).test(part),
    );
  if (!entry) throw new Error(`no entry #${anchor}`);
  return entry;
}

/** The built reference pages by their path under /reference/, the landing page left out. */
function referencePages(dir: string): string[] {
  const reference = join(dir, "reference");
  if (!existsSync(reference)) return [];
  return readdirSync(reference, { recursive: true, encoding: "utf8" })
    .filter((path) => /[\\/]index\.html$/.test(path))
    .map((path) => relative(reference, dirname(join(reference, path))))
    .map((path) => path.split("\\").join("/"))
    .sort();
}

/** What each built reference page holds; every page is in it, in alphabetical order. */
export function referenceCounts(dir: string): Record<string, PageCounts> {
  const search = searchIndex(dir);
  return Object.fromEntries(
    referencePages(dir).map((name) => {
      const html = read(dir, `reference/${name}/index.html`);
      const n = (re: RegExp) => (html.match(re) ?? []).length;
      return [
        name,
        {
          entries: n(COUNTED.entries),
          labels: n(COUNTED.labels),
          params: n(COUNTED.params),
          defs: n(COUNTED.defs),
          defaults: n(COUNTED.defaults),
          // one fragment per h2 and h3, and the page's own
          search: Object.keys(search[`/reference/${name}/`]?.data ?? {}).length,
        },
      ];
    }),
  );
}

/** Each way two sets of counts differ, one line each: a page missing or added, or a wrong count. */
export function countProblems(
  expected: Record<string, PageCounts>,
  received: Record<string, PageCounts>,
): string[] {
  const names = new Set([...Object.keys(expected), ...Object.keys(received)]);
  return [...names].flatMap((name) => {
    const want = expected[name];
    const got = received[name];
    if (!got) return [`${name}: in reference.json, but not built`];
    if (!want) return [`${name}: built, but not in reference.json`];
    return (Object.keys(got) as (keyof PageCounts)[])
      .filter((count) => got[count] !== want[count])
      .map(
        (count) =>
          `${name}: ${count}: expected ${want[count]}, received ${got[count]}`,
      );
  });
}

/** How many of each label (Parameters, Returns, …) the reference pages have together. */
export function labelTotals(dir: string): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const name of referencePages(dir))
    for (const [, label = ""] of read(
      dir,
      `reference/${name}/index.html`,
    ).matchAll(/<p class="vd-label" data-label="([^"]*)"/g))
      totals[label] = (totals[label] ?? 0) + 1;
  return totals;
}

/**
 * The reference pages' search fragments that run on into the next entry's name, which happens
 * when the search index misses a heading's marker.
 */
export function runOnFragments(dir: string): string[] {
  return Object.entries(searchIndex(dir))
    .filter(([url]) => url.startsWith("/reference/"))
    .flatMap(([url, { data }]) => {
      const titles = Object.keys(data).map((key) => key.split("#")[1]);
      return Object.entries(data)
        .filter(([, text]) =>
          titles.some((title) => title && text.endsWith(`\n${title}`)),
        )
        .map(([key]) => `${url} ${key}`);
    });
}

/** llms.txt up to its first section: the site's name, its summary and the text for agents. */
export function agentsBlock(dir: string): string {
  const llms = read(dir, "llms.txt");
  const end = llms.indexOf("\n## ");
  return end < 0 ? llms : llms.slice(0, end);
}

/** Where the site shows guides of its own: links on the homepage, and in the menus of a docs page
 * and of a reference page, and the Guides group of llms.txt. */
export const guides = (dir: string): string[] => [
  ...["index.html", "get-started/index.html", "reference/index.html"].flatMap(
    (path) =>
      (read(dir, path).match(/href="\/guides[/"#?]/g) ?? []).map(
        (link) => `${path}: ${link}`,
      ),
  ),
  ...(read(dir, "llms.txt").match(/^## Guides$/gm) ?? []).map(
    (heading) => `llms.txt: ${heading}`,
  ),
];

/** Runs scripts/check-links.ts on a built site. */
export function checkLinks(dir: string): { code: number; out: string } {
  const run = Bun.spawnSync(["bun", "scripts/check-links.ts", dir], {
    cwd: ROOT,
  });
  return {
    code: run.exitCode,
    out: run.stdout.toString() + run.stderr.toString(),
  };
}

if (import.meta.main) {
  const [dir, ...rest] = process.argv.slice(2);
  if (!dir || rest.length > 0 || !existsSync(join(dir, "index.html"))) {
    console.error("usage: bun scripts/built-site.ts <built site dir>");
    process.exit(2);
  }
  const counts = referenceCounts(dir);
  const names = Object.keys(counts);
  const [first] = names;
  if (first === undefined) {
    console.error(`no reference pages in ${dir}`);
    process.exit(1);
  }
  const links = sidebarLinks(read(dir, `reference/${first}/index.html`));
  const place = (name: string) => links.indexOf(`/reference/${name}/`);
  names.sort((a, b) => place(a) - place(b));
  const pages = Object.fromEntries(names.map((name) => [name, counts[name]]));
  // as Biome formats them in a .ts file: quotes only where a key needs them
  const totals = Object.entries(labelTotals(dir)).map(
    ([label, total]) =>
      `  ${/^\w+$/.test(label) ? label : JSON.stringify(label)}: ${total},\n`,
  );
  console.log(`"pages" in the site's reference.json:

${JSON.stringify(pages, null, 2)}

the label totals in its site.test.ts:

{
${totals.join("")}}`);
}
