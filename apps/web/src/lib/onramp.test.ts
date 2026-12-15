/**
 * The card on-ramps' table (lib/onramp.ts): plain links that carry nothing
 * of the person's, and "Sent ETH but it's not here?" after ten minutes.
 */

import { describe, expect, it } from "vitest";
import { ON_RAMPS, onRampLink, OUTBOUND_LINK } from "./onramp.js";

describe("the on-ramp table", () => {
  it("names MoonPay, alone for now", () => {
    expect(ON_RAMPS.map((ramp) => ramp.name)).toEqual(["MoonPay"]);
  });

  it("links each to a plain https page: no query string, no fragment, no address, no tag", () => {
    for (const ramp of ON_RAMPS) {
      const link = onRampLink(ramp);
      const url = new URL(link);
      expect(url.protocol, ramp.id).toBe("https:");
      expect(url.search, ramp.id).toBe("");
      expect(url.hash, ramp.id).toBe("");
      expect(link, ramp.id).not.toContain("?");
      expect(link, ramp.id).not.toMatch(/0x[0-9a-fA-F]{40}/);
      expect(link.toLowerCase(), ramp.id).not.toMatch(/ref|utm|affiliate|partner|apikey|wallet/);
      expect(url.username + url.password, ramp.id).toBe("");
    }
  });

  it("opens links in a new tab with no opener and no referrer", () => {
    expect(OUTBOUND_LINK).toEqual({ target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" });
  });
});
