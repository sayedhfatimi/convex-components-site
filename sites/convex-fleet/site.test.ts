// What only convex-fleet.dev has, on top of the checks every site runs.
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

siteChecks("convex-fleet", (built) => {
  const { pub } = built;

  test("the reference's labels, by kind", () => {
    expect(labelTotals(built.dir)).toEqual({
      Parameters: 31,
      Returns: 30,
      Errors: 18,
      Behaviour: 26,
      Example: 28,
      "See also": 52,
      Fields: 2,
    });
  });

  test("the search fragment of createServer is the whole entry", () => {
    expect(
      searchIndex(built.dir)["/reference/resources/"]?.data[
        "createserver#createServer"
      ],
    ).toEndWith("See also: Servers, Regions and failover.");
  });

  test("a Parameters label with text of its own keeps it, before its rows", () => {
    expect(pub("reference/mounting/index.html")).toMatch(
      /<p class="vd-label" data-label="Parameters">Parameters<\/p><p>the second argument of <code>app\.use<\/code>:<\/p>\s*<ul>\s*<li class="vd-row">/,
    );
  });

  test("a default in words is pulled up; a default told in the prose stays there", () => {
    expect(pub("reference/resources/index.html")).toContain(
      `<code class="vd-name">tenant</code><span class="vd-type">string</span><span class="vd-default">default the server&rsquo;s</span><span class="vd-qual">optional</span></span></li>`,
    );
    const capabilities = pub("reference/testing/index.html").match(
      /<code class="vd-name">capabilities<\/code>[\s\S]*?<\/li>/,
    )?.[0];
    expect(capabilities).toContain(`<span class="vd-qual">optional</span>`);
    expect(capabilities).not.toContain("vd-default");
    expect(capabilities).toContain("by default everything");
  });

  test("the sidebar of the types page lists its 67 types, each under a heading", () => {
    const types = sidebarList(
      pub("reference/types/index.html"),
      "hx:max-md:hidden",
    );
    expect(types.match(/class="[^"]*\bvd-ref-entry\b/g)).toHaveLength(67);
    expect(types.match(/class="[^"]*\bvd-ref-entry-sub\b/g)).toHaveLength(67);
  });

  test("the docs sidebar links the servers, the providers and the live tests", () => {
    const links = sidebarLinks(pub("servers/index.html"));
    for (const link of ["/servers/", "/providers/", "/verified-live/"])
      expect(links).toContain(link);
  });

  test("there are no guides: not on the homepage, in the menus or in llms.txt", () => {
    const guides = /href="[^"]*\/guides[/"]/;
    // the homepage has the navbar and the mobile menu; so has an inner page
    expect(pub("index.html")).not.toMatch(guides);
    expect(pub("reference/resources/index.html")).not.toMatch(guides);
    expect(pub("llms.txt")).not.toContain("## Guides");
  });

  test("the homepage's badge says what was tested live and links the evidence", () => {
    expect(withoutComments(pub("index.html"))).toMatch(
      /<a href="\/verified-live\/"[^>]*>\s*Released and tested live on Hetzner, AWS, GCP, Vultr, Linode and DigitalOcean\u00a0→\s*</,
    );
  });

  test("the homepage leaves what each live test proved to the providers page, and claims no more", () => {
    const home = pub("index.html");
    expect(withoutComments(home)).toContain(
      '<a href="/providers/#capabilities-by-provider">Providers</a>',
    );
    // over the whole HTML, the head's descriptions included
    expect(home).not.toMatch(/experimental|verified live|\bproven\b/i);
  });

  test("the homepage has a card for FleetDeck that opens its repo in a new tab", () => {
    expect(withoutComments(pub("index.html"))).toMatch(
      /<a\s+href="https:\/\/github\.com\/sayedhfatimi\/fleetdeck"\s+target="_blank" rel="noreferrer"(?:(?!<\/a>)[\s\S])*<span>FleetDeck<\/span>/,
    );
  });

  test("llms.txt: the text for agents names the client and the test entry, nothing of a sibling component", () => {
    const agents = agentsBlock(built.dir);
    for (const name of [
      "`Fleet`",
      "`envCredentials`",
      "`@sayedhfatimi/convex-fleet/test`",
      "https://convex-fleet.dev/reference/resources/index.md",
    ])
      expect(agents).toContain(name);
    // over the whole file, the pages' descriptions included
    const llms = pub("llms.txt");
    for (const name of [
      "defineAccess",
      "Email",
      "sign-in adapter",
      "Objects",
      "uploadTo",
      "useUpload",
      "/react",
    ])
      expect(llms).not.toContain(name);
  });
});
