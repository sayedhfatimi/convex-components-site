// The shared files name no component: every site is built from them, so a name comes from the
// site's own configuration (`site.Title` in the templates) and classes and custom properties use
// the one neutral prefix, `vd-`. A component's name, or a class or property with one of the
// per-component prefixes, fails here as `file:line`, comments included. Prose with a word such as
// "co-located" is reported too: reword it.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const SHARED = ["layouts", "assets", "scripts", "static"];

const NAME = /convex-(email|access|objects|fleet|secrets)/i;
/** a prefix at the start of a name (`docs-cta` holds no `cs-`), also after a regex's `\b` */
const PREFIX = /(?:\b|\\b)(ce|ca|co|fl|cs)-/;

/** files that still name convex-secrets */
const EXEMPT = [
  "layouts/home.llms.txt",
  "scripts/build.sh",
  "scripts/prepare-content.sh",
  "scripts/resolve-version.sh",
];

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

const hits = (text: string) => NAME.test(text) || PREFIX.test(text);

test("the patterns find names and prefixes, and leave other text alone", () => {
  for (const text of [
    "https://convex-fleet.dev/",
    `<p class="ce-lead">`,
    ".dark .cs-docs-cta p {",
    "var(--fl-ink)",
    String.raw`/\bca-ref\b/`,
    `startsWith("co-")`,
    "`--fl-${name}`",
    String.raw`/\bca-(row|def)/`,
    `class="cs-{{ .kind }}"`,
  ])
    expect([text, hits(text)]).toEqual([text, true]);
  for (const text of [
    ".vd-docs-cta p {",
    "var(--vd-ink)",
    "a docs-less branch",
    "convex-example",
  ])
    expect([text, hits(text)]).toEqual([text, false]);
});

test("no shared file names a component or uses an old class prefix", () => {
  const files = sharedFiles();
  for (const dir of SHARED)
    expect(files.some((f) => f.startsWith(`${dir}/`))).toBe(true);
  const found: string[] = [];
  for (const file of files) {
    if (EXEMPT.includes(file)) continue;
    const text = readFileSync(join(root, file), "utf8");
    if (text.includes("\0")) continue; // binary
    text.split("\n").forEach((line, i) => {
      if (hits(line))
        found.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  expect(found).toEqual([]);
});
