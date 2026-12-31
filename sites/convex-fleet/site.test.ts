// What only convex-fleet.dev has, on top of the checks every site runs.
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

siteChecks("convex-fleet", (built) => {
  const { pub } = built;
  built.line("Servers for Convex, any cloud.");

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

  test("the search fragment of createServer reaches its last label", () => {
    expect(
      searchIndex(built.dir)["/reference/resources/"]?.data[
        "createserver#createServer"
      ],
    ).toContain("See also: ");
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
    const capabilities = entryHtml(
      pub("reference/testing/index.html"),
      "createfakeadapter",
    ).match(/<code class="vd-name">capabilities<\/code>[\s\S]*?<\/li>/)?.[0];
    expect(capabilities).toContain(`<span class="vd-qual">optional</span>`);
    expect(capabilities).not.toContain("vd-default");
    expect(capabilities).toContain("by default everything");
  });

  test("the docs sidebar links the servers, the providers and the live tests", () => {
    const links = sidebarLinks(pub("servers/index.html"));
    for (const link of ["/servers/", "/providers/", "/verified-live/"])
      expect(links).toContain(link);
  });

  test("there are no guides: not on the homepage, in the menus or in llms.txt", () => {
    expect(guides(built.dir)).toEqual([]);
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
      /<a\s+href="https:\/\/github\.com\/sayedhfatimi\/fleetdeck"\s+target="_blank" rel="noreferrer"/,
    );
  });

  test("llms.txt: the text for agents names the client and the entry points, nothing of a sibling component", () => {
    const agents = agentsBlock(built.dir);
    for (const name of [
      "`Fleet`",
      "`envCredentials`",
      "`@sayedhfatimi/convex-fleet/convex.config`",
      "`/convex.config.js`",
      "`@sayedhfatimi/convex-fleet/test`",
      "https://convex-fleet.dev/reference/resources/index.md",
    ])
      expect(agents).toContain(name);
    for (const name of [
      "defineAccess",
      "sign-in adapter",
      "Email",
      "Objects",
      "uploadTo",
      "useUpload",
      "Secrets",
      "registerProvider",
      "fakeKmsProvider",
      "/react",
    ])
      expect(agents).not.toContain(name);
  });
});
