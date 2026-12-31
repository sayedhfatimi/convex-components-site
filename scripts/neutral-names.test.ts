// The shared files name no component: every site is built from them, so a name comes from the
// site's own configuration (`site.Title` in the templates) and classes and custom properties use
// the one neutral prefix, `vd-`. A component's name, a class or property with one of the
// per-component prefixes, or a script variable with one, fails here as `file:line`, comments
// included, and so does one in a file's path. Prose with a word such as "co-located" is reported
// too: reword it.
// A site's own files in sites/ may name components, so there only its class names and custom
// properties are checked: one with an old prefix has no styles.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { listSites } from "./sites";

const root = join(import.meta.dir, "..");
const SHARED = [
  "hugo.toml",
  "wrangler.jsonc",
  "layouts",
  "assets",
  "scripts",
  "static",
];

/** any of these sites' names, also written `convex_x` or "Convex X" */
const namePattern = (sites: string[]) =>
  new RegExp(sites.map((site) => site.replaceAll("-", "[-_ ]")).join("|"), "i");
const NAME = namePattern(listSites());
/** a prefix at the start of a name (`docs-cta` holds no `cs-`), also after a regex's `\b` */
const PREFIX = /(?:\b|\\b)(ce|ca|co|fl|cs)-/;
/** a script variable of one component (`SITE`, `REF` and `REPO` serve them all) */
const VARIABLE = /\b(CE|CA|CO|FL|CS)_[A-Z]/;

/** Every file under `paths` git doesn't ignore, tests excluded, committed or not. */
function files(paths: string[]): string[] {
  const out = Bun.spawnSync(
    [
      "git",
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...paths,
    ],
    { cwd: root },
  );
  expect(out.exitCode).toBe(0);
  return out.stdout
    .toString()
    .split("\0")
    .filter((f) => f && !f.endsWith(".test.ts") && existsSync(join(root, f)));
}

const hits = (text: string, name = NAME) =>
  name.test(text) || PREFIX.test(text) || VARIABLE.test(text);

test("the patterns find names and prefixes, and leave other text alone", () => {
  const name = namePattern(["convex-one", "convex-two"]);
  for (const text of [
    "https://convex-one.dev/",
    `<p class="ce-lead">`,
    ".dark .cs-docs-cta p {",
    "var(--fl-ink)",
    String.raw`/\bca-ref\b/`,
    `startsWith("co-")`,
    "`--fl-`",
    String.raw`/\bca-(row|def)/`,
    `class="cs-{{ .kind }}"`,
    `git fetch "$CS_REPO"`,
    "CE_REF=main scripts/build.sh",
    "Convex Two",
    "convex_two",
  ])
    expect([text, hits(text, name)]).toEqual([text, true]);
  for (const text of [
    ".vd-docs-cta p {",
    "var(--vd-ink)",
    "a docs-less branch",
    "convex-example",
    "$HUGO_CF_BEACON",
  ])
    expect([text, hits(text, name)]).toEqual([text, false]);
});

/** What a shared file has that it shouldn't, in its path and in its lines. */
function problems(file: string, text: string): string[] {
  const found = hits(file) ? [`${file}: the path`] : [];
  if (text.includes("\0")) return found; // binary
  text.split("\n").forEach((line, i) => {
    if (hits(line))
      found.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
  });
  return found;
}

test("a file is checked by its path and by its lines", () => {
  for (const file of [
    "static/cs-secrets.txt",
    "layouts/_partials/inline/cs-ref-entries.html",
  ])
    for (const text of ["", "\0"])
      expect(problems(file, text)).toEqual([`${file}: the path`]);
  expect(problems("static/a.txt", "ok\n cs-row\n")).toEqual([
    "static/a.txt:2: cs-row",
  ]);
});

test("no shared file names a component or uses an old class prefix", () => {
  expect(listSites()).not.toEqual([]); // no site, no name to look for
  const shared = files(SHARED);
  for (const dir of SHARED)
    expect(shared.some((f) => f === dir || f.startsWith(`${dir}/`))).toBe(true);
  expect(
    shared.flatMap((f) => problems(f, readFileSync(join(root, f), "utf8"))),
  ).toEqual([]);
});

/** The class names and custom properties with an old prefix in a site's file, by line. */
function oldStyles(file: string, text: string): string[] {
  const names = [
    // class="…", in quotes or not, over several lines too
    /\bclass\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/g,
    // a selector, or a markdown attribute: {.vd-lead}
    /(?<![\w/.-])\.[a-z][\w-]*/g,
    // a custom property, set or read; not a command's --option
    /--[\w-]+(?=\s*:)|var\(\s*--[\w-]+/g,
  ].flatMap((re) => [...text.matchAll(re)]);
  return names.flatMap(({ 0: match, index }) =>
    [...match.matchAll(/(?<=^\.|--|["'=\s])(?:ce|ca|co|fl|cs)-[\w-]*/g)].map(
      (name) =>
        `${file}:${text.slice(0, index + name.index).split("\n").length}: ${name[0]}`,
    ),
  );
}

test("in a site's files an old prefix is found in class names and custom properties, not in prose", () => {
  for (const [text, found] of [
    [`<p class="cs-section-lead">`, ["a:1: cs-section-lead"]],
    [`<p\n class="vd-x\n  ca-lead fl-y">`, ["a:3: ca-lead", "a:3: fl-y"]],
    ["<p class='ce-lead'><p class=co-lead>", ["a:1: ce-lead", "a:1: co-lead"]],
    ["Text.\n{.cs-lead}", ["a:2: cs-lead"]],
    ["<style>.fl-x, a.vd-y { --co-ink: red }", ["a:1: fl-x", "a:1: co-ink"]],
    [`style="color: var(--ca-ink)"`, ["a:1: ca-ink"]],
    [`<p class="vd-section-lead docs-cs-x">`, []],
    ["A co-located region, `co-test`, and `--ca-bundle x`.", []],
    ["https://x.example/co-op.cs-1 and @sayedhfatimi/convex-fleet", []],
  ] as [string, string[]][])
    expect([text, oldStyles("a", text)]).toEqual([text, found]);
});

test("no site's file uses an old class prefix", () => {
  const own = files(["sites"]);
  for (const site of listSites())
    expect(own).toContain(`sites/${site}/home/_index.md`);
  expect(
    own.flatMap((f) => oldStyles(f, readFileSync(join(root, f), "utf8"))),
  ).toEqual([]);
});
