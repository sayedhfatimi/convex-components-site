// What only convex-email.dev has, on top of the checks every site runs.
import { expect, test } from "bun:test";
import {
  agentsBlock,
  entryHtml,
  labelTotals,
  searchIndex,
  sidebarLinks,
  withoutComments,
} from "../../scripts/built-site";
import { siteChecks } from "../../scripts/site-checks";

siteChecks("convex-email", (built) => {
  const { pub } = built;
  built.line("Email for Convex, both ways.");

  /** The head of the row of an entry's parameter: its name, type, default and qualifier. */
  const head = (page: string, entry: string, name: string) =>
    entryHtml(pub(`reference/${page}/index.html`), entry).match(
      new RegExp(
        `<span class="vd-row-head">(<code class="vd-name">${name}</code>.*?</span>)</span>`,
      ),
    )?.[1];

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
    expect(head("sending", "send", "msg")).toBe(
      `<code class="vd-name">msg</code><span class="vd-type"><a href="/reference/types/#sendinput">SendInput</a></span><span class="vd-qual vd-required">required</span>`,
    );
    expect(head("sending", "send", "stream")).toEndWith(
      `<span class="vd-default">default <code>&quot;transactional&quot;</code></span><span class="vd-qual">optional</span>`,
    );
    const send = entryHtml(pub("reference/sending/index.html"), "send");
    expect(send).not.toContain(
      "Defaults to <code>&quot;transactional&quot;</code>",
    );
    expect(send).toMatch(
      /<code class="vd-name">tenant<\/code><span class="vd-type">string<\/span><span class="vd-qual">optional<\/span><\/span>Defaults to the <a /,
    );
  });

  test("a parameter required inside its object, and a default without code", () => {
    expect(head("email-client", "unsubscribe", "url")).toContain(
      `<span class="vd-qual vd-required">required inside the object</span>`,
    );
    expect(head("email-client", "inboundfetchrate", "burst")).toEndWith(
      `<span class="vd-default">default 1</span>`,
    );
  });

  test("the HTTP handlers: an object type with a default, and answers named by a status and a body", () => {
    expect(head("http-handlers", "webhookhandler", "opts")).toContain(
      `<span class="vd-type">{ tenantPathPrefix?: string }</span><span class="vd-default">default <code>{}</code></span>`,
    );
    expect(pub("reference/http-handlers/index.html")).toContain(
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

  test("the search fragment of send reaches its last label", () => {
    expect(
      searchIndex(built.dir)["/reference/sending/"]?.data["send#send"],
    ).toContain("See also: ");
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

  test("the homepage has a card for each kind of app", () => {
    const home = withoutComments(pub("index.html"));
    for (const path of [
      "support-desk/",
      "reply-by-email/",
      "team-inbox/",
      "team-inbox/#the-teams-screens",
      "newsletter/",
      "audit-trail/",
    ])
      expect(home).toContain(`<a href="/guides/${path}">`);
  });

  test("llms.txt: the text for agents names the client and the entry points, nothing of a sibling component", () => {
    const agents = agentsBlock(built.dir);
    for (const name of [
      "`Email`",
      "`@sayedhfatimi/convex-email/convex.config.js`",
      "`/convex.config`",
      "`@sayedhfatimi/convex-email/test`",
    ])
      expect(agents).toContain(name);
    for (const name of [
      "defineAccess",
      "sign-in adapter",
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
