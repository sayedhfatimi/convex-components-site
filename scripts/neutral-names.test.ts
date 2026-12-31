// The shared files name no component: every site is built from them, so a name comes from the
// site's own configuration (`site.Title` in the templates) and classes and custom properties use
// the one neutral prefix, `vd-`. A component's name, a class or property with one of the
// per-component prefixes, or a script variable with one, fails here as `file:line`, comments
// included, and so does one in a file's path. Prose with a word such as "co-located" is reported
// too: reword it.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const SHARED = [
  "hugo.toml",
  "wrangler.jsonc",
  "layouts",
  "assets",
  "scripts",
  "static",
];

const NAME = /convex[-_ ](email|access|objects|fleet|secrets)/i;
/** a prefix at the start of a name (`docs-cta` holds no `cs-`), also after a regex's `\b` */
const PREFIX = /(?:\b|\\b)(ce|ca|co|fl|cs)-/;
/** a script variable of one component (`SITE`, `REF` and `REPO` serve them all) */
const VARIABLE = /\b(CE|CA|CO|FL|CS)_[A-Z]/;

/** Every shared file git doesn't ignore, tests excluded, committed or not. */
function sharedFiles(): string[] {
  const out = Bun.spawnSync(
    [
      "git",
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ...SHARED,
    ],
    { cwd: root },
  );
  expect(out.exitCode).toBe(0);
  return out.stdout
    .toString()
    .split("\0")
    .filter((f) => f && !f.endsWith(".test.ts") && existsSync(join(root, f)));
}

const hits = (text: string) =>
  NAME.test(text) || PREFIX.test(text) || VARIABLE.test(text);

test("the patterns find names and prefixes, and leave other text alone", () => {
  for (const text of [
    "https://convex-fleet.dev/",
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
    "Convex Secrets",
    "convex_secrets",
  ])
    expect([text, hits(text)]).toEqual([text, true]);
  for (const text of [
    ".vd-docs-cta p {",
    "var(--vd-ink)",
    "a docs-less branch",
    "convex-example",
    "$HUGO_CF_BEACON",
  ])
    expect([text, hits(text)]).toEqual([text, false]);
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
    "static/convex-secrets.txt",
    "layouts/_partials/inline/cs-ref-entries.html",
  ])
    for (const text of ["", "\0"])
      expect(problems(file, text)).toEqual([`${file}: the path`]);
  expect(problems("static/a.txt", "ok\n cs-row\n")).toEqual([
    "static/a.txt:2: cs-row",
  ]);
});

test("no shared file names a component or uses an old class prefix", () => {
  const files = sharedFiles();
  for (const dir of SHARED)
    expect(files.some((f) => f === dir || f.startsWith(`${dir}/`))).toBe(true);
  expect(
    files.flatMap((f) => problems(f, readFileSync(join(root, f), "utf8"))),
  ).toEqual([]);
});
