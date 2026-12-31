// What only convex-secrets.dev has, on top of the checks every site runs.
import { expect, test } from "bun:test";
import {
  agentsBlock,
  labelTotals,
  searchIndex,
  sidebarLinks,
  withoutComments,
} from "../../scripts/built-site";
import { siteChecks } from "../../scripts/site-checks";

siteChecks("convex-secrets", (built) => {
  const { pub } = built;

  test("the reference's labels, by kind", () => {
    expect(labelTotals(built.dir)).toEqual({
      Parameters: 25,
      Returns: 24,
      Errors: 21,
      Behaviour: 18,
      Example: 15,
      "See also": 18,
      Fields: 3,
    });
  });

  test("the search fragment of releaseKey is the whole entry", () => {
    expect(
      searchIndex(built.dir)["/reference/release/"]?.data[
        "releasekey#releaseKey"
      ],
    ).toEndWith("See also: Releasing keys, Security.");
  });

  test("the docs sidebar links the keyrings, the groups and the live tests", () => {
    const links = sidebarLinks(pub("keyrings/index.html"));
    for (const link of [
      "/keyrings/",
      "/groups-and-secrets/",
      "/verified-live/",
    ])
      expect(links).toContain(link);
  });

  test("the homepage has a card for each guide, and no API reference button", () => {
    const home = withoutComments(pub("index.html"));
    // the navbar links /guides/ by itself
    expect(home).toContain(`href="/guides/users-api-keys/"`);
    expect(home).toContain(`href="/guides/env-to-kms/"`);
    expect(home).not.toMatch(/class="not-prose [^"]*"[^>]*>API reference/);
  });

  test("the homepage claims live testing once, for AWS KMS, and links the evidence", () => {
    const home = pub("index.html");
    expect(withoutComments(home)).toMatch(
      /<a href="\/verified-live\/"[^>]*>\s*AWS KMS tested live\u00a0→/,
    );
    // over the whole HTML, the head's descriptions included
    expect(home.match(/tested live|live[- ]tested/gi)).toHaveLength(1);
    expect(home).not.toMatch(/verified live|\bproven\b/i);
  });

  test("llms.txt: the text for agents names the fake KMS and the test entry, nothing of a sibling component", () => {
    const agents = agentsBlock(built.dir);
    for (const name of [
      "registerProvider",
      "fakeKmsProvider",
      "`@sayedhfatimi/convex-secrets/test`",
    ])
      expect(agents).toContain(name);
    for (const name of [
      "defineAccess",
      "Email",
      "sign-in adapter",
      "Objects",
      "uploadTo",
      "useUpload",
      "/react",
      "Fleet",
      "envCredentials",
      "bootedHandler",
      "FleetDeck",
    ])
      expect(agents).not.toContain(name);
  });

  test("llms.txt has one Guides group", () => {
    expect(pub("llms.txt").match(/^## Guides$/gm)).toHaveLength(1);
  });
});
