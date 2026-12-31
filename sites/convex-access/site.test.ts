// What only convex-access.dev has, on top of the checks every site runs.
import { expect, test } from "bun:test";
import {
  agentsBlock,
  labelTotals,
  searchIndex,
  sidebarLinks,
  sidebarList,
  withoutComments,
} from "../../scripts/built-site";
import { siteChecks } from "../../scripts/site-checks";

siteChecks("convex-access", (built) => {
  const { pub } = built;

  /** A parameter's row on a reference page, up to the end of its first item. */
  const row = (page: string, name: string) =>
    pub(`reference/${page}/index.html`).match(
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
    expect(row("invitations", "expiresInMs")).toStartWith(
      `<code class="vd-name">expiresInMs</code><span class="vd-type">number</span><span class="vd-default">default seven days</span></span>How long`,
    );
    const bind = row("invitations", "bind");
    expect(bind).toContain(`<span class="vd-qual">optional</span>`);
    expect(bind).not.toContain("vd-default");
    expect(bind).toContain("Defaults to <code>&quot;email&quot;</code> when");
    const reachFrom = row("access-client", "reachFrom");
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

  test("the search fragment of require is the whole entry", () => {
    expect(
      searchIndex(built.dir)["/reference/checks/"]?.data["require#require"],
    ).toEndWith("See also: Your first check, can.");
  });

  test("the reference sidebar lists all 23 entries of the system page", () => {
    const system = sidebarList(
      pub("reference/system/index.html"),
      "hx:max-md:hidden",
    );
    expect(system.match(/class="[^"]*\bvd-ref-entry\b/g)).toHaveLength(23);
    expect(system).toMatch(
      /href="#systemaccesstransferownership"[^>]*>\s*<code>SystemAccess\.transferOwnership<\/code>/,
    );
  });

  test("the docs sidebar links the grants and the move between providers", () => {
    const links = sidebarLinks(pub("grants/index.html"));
    for (const link of ["/grants/", "/providers/moving-between-providers/"])
      expect(links).toContain(link);
  });

  test("the homepage has a card for support access, linking the grants", () => {
    expect(withoutComments(pub("index.html"))).toContain(
      `<a href="/grants/">Support access and break-glass</a>`,
    );
  });

  test("there are no guides: no link on the homepage or in a page's menus, no group in llms.txt", () => {
    // each page's whole HTML: the navbar, the sidebar and the mobile menu are in it
    for (const page of [
      "index.html",
      "grants/index.html",
      "reference/checks/index.html",
    ])
      expect([page, pub(page).match(/href="[^"]*\/guides\b[^"]*"/g)]).toEqual([
        page,
        null,
      ]);
    expect(pub("llms.txt")).not.toMatch(/guides/i);
  });

  test("llms.txt: the text for agents names defineAccess and the checks page, and no email component", () => {
    const agents = agentsBlock(built.dir);
    expect(agents).toContain("`defineAccess`");
    expect(agents).toContain(
      "https://convex-access.dev/reference/checks/index.md",
    );
    expect(pub("llms.txt")).not.toContain("Email");
  });
});
