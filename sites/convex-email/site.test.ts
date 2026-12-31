// What only convex-email.dev has, on top of the checks every site runs.
import { expect, test } from "bun:test";
import {
  labelTotals,
  searchIndex,
  sidebarLinks,
  sidebarList,
  withoutComments,
} from "../../scripts/built-site";
import { siteChecks } from "../../scripts/site-checks";

siteChecks("convex-email", (built) => {
  const { pub } = built;

  /** The head of each row called `name`: its name, type, default and qualifier. */
  const heads = (html: string, name: string) =>
    [
      ...html.matchAll(
        new RegExp(
          `<span class="vd-row-head">(<code class="vd-name">${name}</code>.*?</span>)</span>`,
          "g",
        ),
      ),
    ].map(([, head]) => head);

  test("the reference's labels, by kind", () => {
    expect(labelTotals(built.dir)).toEqual({
      Parameters: 30,
      Returns: 29,
      Errors: 13,
      Behaviour: 30,
      Since: 20,
      Example: 21,
      "See also": 69,
    });
  });

  test("the parameters of send: a linked type, a default, a default that is a link", () => {
    const sending = pub("reference/sending/index.html");
    expect(heads(sending, "msg")).toEqual([
      `<code class="vd-name">msg</code><span class="vd-type"><a href="/reference/types/#sendinput">SendInput</a></span><span class="vd-qual vd-required">required</span>`,
    ]);
    const [stream] = heads(sending, "stream");
    expect(stream).toEndWith(
      `<span class="vd-default">default <code>&quot;transactional&quot;</code></span><span class="vd-qual">optional</span>`,
    );
    expect(sending).not.toContain(
      "Defaults to <code>&quot;transactional&quot;</code>",
    );
    expect(sending).toMatch(
      /<code class="vd-name">tenant<\/code><span class="vd-type">string<\/span><span class="vd-qual">optional<\/span><\/span>Defaults to the <a /,
    );
  });

  test("a parameter required inside its object, and a default without code", () => {
    const client = pub("reference/email-client/index.html");
    expect(heads(client, "url")).toEqual([
      expect.stringContaining(
        `<span class="vd-qual vd-required">required inside the object</span>`,
      ),
    ]);
    expect(heads(client, "burst")).toEqual([
      expect.stringMatching(/<span class="vd-default">default 1<\/span>$/),
    ]);
  });

  test("the HTTP handlers: an object type with a default, and answers named by a status and a body", () => {
    const http = pub("reference/http-handlers/index.html");
    const [opts] = heads(http, "opts");
    expect(opts).toContain(
      `<span class="vd-type">{ tenantPathPrefix?: string }</span><span class="vd-default">default <code>{}</code></span>`,
    );
    expect(http).toContain(
      `<li class="vd-row vd-def"><span class="vd-row-head"><code>200</code> <code>ok</code></span>`,
    );
  });

  test("an error's text is a definition row; a bullet that names several fields stays as written", () => {
    expect(pub("reference/sending/index.html")).toContain(
      `<li class="vd-row vd-def"><span class="vd-row-head"><code>a message needs html or text</code></span>`,
    );
    expect(pub("reference/types/index.html")).toContain(
      "<li><code>from</code> (<code>string</code>), <code>to</code>",
    );
  });

  test("the search fragment of send is the whole entry", () => {
    expect(
      searchIndex(built.dir)["/reference/sending/"]?.data["send#send"],
    ).toEndWith("SendInput.");
  });

  test("the reference sidebar lists a page's entries, a dotted level-3 name as a sub-entry", () => {
    const sidebar = (page: string) =>
      sidebarList(pub(`reference/${page}/index.html`), "hx:max-md:hidden");
    /** The class of the sidebar's link to `anchor`. */
    const linkClass = (html: string, anchor: string) =>
      new RegExp(`<a\\s[^>]*href="#${anchor}"[^>]*>`)
        .exec(html)?.[0]
        .match(/class="([^"]*)"/)?.[1]
        ?.split(/\s+/);

    const sending = sidebar("sending");
    expect(sending).toMatch(/href="#send"[^>]*>\s*<code>send<\/code>/);
    expect(sending).toMatch(
      /href="#attachmenturl"[^>]*>\s*<code>attachmentUrl<\/code>/,
    );
    const suppressions = sidebar("suppressions-and-unsubscribes");
    expect(linkClass(suppressions, "suppressionslist")).toContain(
      "vd-ref-entry-sub",
    );
    const group = linkClass(suppressions, "suppressions");
    expect(group).toContain("vd-ref-entry");
    expect(group).not.toContain("vd-ref-entry-sub");
  });

  test("the docs sidebar links the guides", () => {
    const links = sidebarLinks(pub("sending/index.html"));
    expect(links).toContain("/guides/");
    expect(links).toContain("/guides/newsletter/");
  });

  test("the guides link their example code on GitHub, and other pages here", () => {
    const desk = pub("guides/support-desk/index.html");
    expect(desk).toMatch(
      /href="https:\/\/github\.com\/sayedhfatimi\/convex-email\/blob\/[0-9a-f]{40}\/example\/convex\/guides\/supportDesk\.ts"/,
    );
    expect(desk).toContain(`<a href="/tenants/">Tenants</a>`);
    expect(desk).toContain(
      "<title>Build a support desk – convex-email</title>",
    );
    expect(pub("guides/team-inbox/index.html")).toContain(
      `href="/guides/support-desk/#replying-in-the-thread"`,
    );
  });

  test("the sitemap lists the pages, not their markdown copies", () => {
    const sitemap = pub("sitemap.xml");
    expect(sitemap).toContain(
      "<loc>https://convex-email.dev/guides/newsletter/</loc>",
    );
    expect(sitemap).not.toContain("index.md</loc>");
  });

  test("the homepage's title and headline, and a card for each kind of app", () => {
    const home = withoutComments(pub("index.html"));
    expect(home).toContain(
      "<title>convex-email: Email for Convex, both ways</title>",
    );
    expect(home).toMatch(/<h1[^>]*>\s*Email for Convex, both ways\.\s*<\/h1>/);
    for (const [path, title] of [
      ["support-desk/", "Support desk"],
      ["reply-by-email/", "Reply by email"],
      ["team-inbox/", "Team inbox per tenant"],
      ["team-inbox/#the-teams-screens", "Staff mailboxes and forwarding"],
      ["newsletter/", "Newsletter"],
      ["audit-trail/", "Audit trail"],
    ])
      expect(home).toContain(`<a href="/guides/${path}">${title}</a>`);
  });
});
