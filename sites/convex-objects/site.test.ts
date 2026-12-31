// What only convex-objects.dev has, on top of the checks every site runs.
import { expect, test } from "bun:test";
import {
  agentsBlock,
  labelTotals,
  searchIndex,
  sidebarLinks,
  withoutComments,
} from "../../scripts/built-site";
import { siteChecks } from "../../scripts/site-checks";

siteChecks("convex-objects", (built) => {
  const { pub } = built;

  test("the reference's labels, by kind", () => {
    expect(labelTotals(built.dir)).toEqual({
      Parameters: 44,
      Returns: 43,
      Errors: 32,
      Behaviour: 43,
      Example: 37,
      "See also": 127,
    });
  });

  test("the search fragment of downloadUrl is the whole entry", () => {
    expect(
      searchIndex(built.dir)["/reference/downloads/"]?.data[
        "downloadurl#downloadUrl"
      ],
    ).toEndWith("See also: downloadUrls, useTimeBucket, read, Downloads.");
  });

  test("a row keeps the words before its fields, and an error's whole message is its name", () => {
    const downloads = pub("reference/downloads/index.html");
    expect(downloads).toContain(
      `<code class="vd-name">opts</code><span class="vd-type"><a href="/reference/types/#downloadoptions">DownloadOptions</a></span><span class="vd-default">default <code>{}</code></span></span>Its fields:\n<ul>\n<li class="vd-row"><span class="vd-row-head"><code class="vd-name">ttl</code>`,
    );
    expect(downloads).toContain(
      `<li class="vd-row vd-def"><span class="vd-row-head"><code>at must be a time in ms, got</code>`,
    );
  });

  test("the docs sidebar links the uploads, a guide and changing provider", () => {
    const links = sidebarLinks(pub("uploads/index.html"));
    for (const link of [
      "/uploads/",
      "/guides/video-uploads/",
      "/providers/changing-provider/",
    ])
      expect(links).toContain(link);
  });

  test("the homepage has the profile pictures and changing provider cards", () => {
    const home = withoutComments(pub("index.html"));
    expect(home).toContain(
      `<a href="/guides/profile-pictures/">Profile pictures</a>`,
    );
    expect(home).toContain(
      `<a href="/providers/changing-provider/">Changing provider, ids unchanged</a>`,
    );
  });

  test("llms.txt: the text for agents names the client and the uploads reference, nothing of a sibling component", () => {
    const agents = agentsBlock(built.dir);
    expect(agents).toContain("`Objects`");
    expect(agents).toContain(
      "https://convex-objects.dev/reference/uploads/index.md",
    );
    // over the whole file, the pages' descriptions included
    for (const name of ["defineAccess", "Email", "sign-in adapter"])
      expect(pub("llms.txt")).not.toContain(name);
  });
});
