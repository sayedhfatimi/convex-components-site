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
  built.line("Objects for Convex, any store.");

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

  test("the search fragment of downloadUrl reaches its last label", () => {
    expect(
      searchIndex(built.dir)["/reference/downloads/"]?.data[
        "downloadurl#downloadUrl"
      ],
    ).toContain("See also: ");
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
    expect(home).toContain(`<a href="/guides/profile-pictures/">`);
    expect(home).toContain(`<a href="/providers/changing-provider/">`);
  });

  test("llms.txt: the text for agents names the client, the entry points and the uploads reference, nothing of a sibling component", () => {
    const agents = agentsBlock(built.dir);
    for (const name of [
      "`Objects`",
      "`@sayedhfatimi/convex-objects/convex.config`",
      "`/convex.config.js`",
      "`uploadTo`",
      "`useUpload`",
      "`useTimeBucket`",
      "`@sayedhfatimi/convex-objects/react`",
      "`@sayedhfatimi/convex-objects/test`",
      "https://convex-objects.dev/reference/uploads/index.md",
    ])
      expect(agents).toContain(name);
    for (const name of [
      "defineAccess",
      "sign-in adapter",
      "Email",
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
