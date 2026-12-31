// What only convex-access.dev has, on top of the checks every site runs.
import { expect, test } from "bun:test";
import {
  agentsBlock,
  entryHtml,
  guides,
  labelTotals,
  searchIndex,
  sidebarLinks,
  withoutComments,
} from "../../scripts/built-site";
import { siteChecks } from "../../scripts/site-checks";

siteChecks("convex-access", (built) => {
  const { pub } = built;
  built.line("Access for Convex, any sign-in.");

  /** The row of an entry's parameter, up to the end of its first item. */
  const row = (page: string, entry: string, name: string) =>
    entryHtml(pub(`reference/${page}/index.html`), entry).match(
      new RegExp(`<code class="vd-name">${name}</code>[\\s\\S]*?</li>`),
    )?.[0];

  test("the reference's labels, by kind", () => {
    expect(labelTotals(built.dir)).toEqual({
      Parameters: 59,
      Returns: 54,
      Errors: 45,
      Behaviour: 42,
      Example: 3,
      "See also": 51,
    });
  });

  test("a default in words is pulled up; one with a condition, or later in the text, stays there", () => {
    expect(row("invitations", "invite", "expiresInMs")).toStartWith(
      `<code class="vd-name">expiresInMs</code><span class="vd-type">number</span><span class="vd-default">default seven days</span></span>How long`,
    );
    const bind = row("invitations", "invite", "bind");
    expect(bind).toContain(`<span class="vd-qual">optional</span>`);
    expect(bind).not.toContain("vd-default");
    expect(bind).toContain("Defaults to <code>&quot;email&quot;</code> when");
    const reachFrom = row("access-client", "defineaccess", "reachFrom");
    expect(reachFrom).not.toContain("vd-default");
    expect(reachFrom).toContain(
      "Defaults to <code>&quot;platform&quot;</code>.",
    );
  });

  test("an optional object's fields are rows inside its own", () => {
    expect(pub("reference/checks/index.html")).toContain(
      `<code class="vd-name">opts</code><span class="vd-type"><a href="#checkoptions">CheckOptions</a></span><span class="vd-qual">optional</span></span><ul>\n<li class="vd-row"><span class="vd-row-head"><code class="vd-name">freshWithin</code>`,
    );
  });

  test("the search fragment of require reaches its last label", () => {
    expect(
      searchIndex(built.dir)["/reference/checks/"]?.data["require#require"],
    ).toContain("See also: ");
  });

  test("the docs sidebar links the grants and the move between providers", () => {
    const links = sidebarLinks(pub("grants/index.html"));
    for (const link of ["/grants/", "/providers/moving-between-providers/"])
      expect(links).toContain(link);
  });

  test("the homepage has a card for support access, linking the grants", () => {
    expect(withoutComments(pub("index.html"))).toContain(`<a href="/grants/">`);
  });

  test("there are no guides: not on the homepage, in the menus or in llms.txt", () => {
    expect(guides(built.dir)).toEqual([]);
  });

  test("llms.txt: the text for agents names defineAccess, the entry points and the checks page, nothing of a sibling component", () => {
    const agents = agentsBlock(built.dir);
    for (const name of [
      "`defineAccess`",
      "`@sayedhfatimi/convex-access/convex.config.js`",
      "`/convex.config`",
      "`@sayedhfatimi/convex-access/clerk`",
      "`/workos`",
      "`/convex-auth`",
      "`@sayedhfatimi/convex-access/rls`",
      "`@sayedhfatimi/convex-access/test`",
      "https://convex-access.dev/reference/checks/index.md",
    ])
      expect(agents).toContain(name);
    for (const name of [
      "Email",
      "Objects",
      "uploadTo",
      "useUpload",
      "Fleet",
      "envCredentials",
      "registerAdapter",
      "Secrets",
      "registerProvider",
      "fakeKmsProvider",
    ])
      expect(agents).not.toContain(name);
  });
});
