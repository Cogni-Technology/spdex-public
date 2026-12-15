import { describe, expect, it } from "vitest";
import { DISCLAIMER_VERSION } from "./disclaimer.js";
import { ACCEPTED_FOR_MS, DRAFT_PREF, readHandoff, withHandoff, type Handoff } from "./handoff.js";
import { walletAppLinks } from "./walletLinks.js";

const NOW = 1_797_360_000_000;
const PLAN: Handoff = { amount: "5", intervalSeconds: 86_400, chosen: 33 };
const search = (plan: Handoff, at: number | null = NOW) => new URL(withHandoff("https://www.spdex.io/", plan, at)).search;

describe("the form carried into a wallet app", () => {
  it("arrives as it left, accepted disclaimer included", () => {
    expect(readHandoff(search(PLAN), NOW + 5_000)).toEqual({ plan: PLAN, accepted: true });
    const untouched = { amount: "37.50", intervalSeconds: 604_800, chosen: null };
    expect(readHandoff(search(untouched), NOW)).toEqual({ plan: untouched, accepted: true });
  });

  it("survives each wallet's own link, whole", () => {
    const address = withHandoff("https://www.spdex.io/", PLAN, NOW);
    const [metamask, coinbase, trust] = walletAppLinks(address);
    expect(`https://${metamask!.href.split("/dapp/")[1]}`).toBe(address);
    expect(new URL(coinbase!.href).searchParams.get("cb_url")).toBe(address);
    expect(new URL(trust!.href).searchParams.get("url")).toBe(address);
    // Plain characters only, so nothing on the way has anything to re-encode.
    expect(new URL(address).search).toMatch(/^\?plan=[\w.-]+$/);
  });

  it("keeps the rest of the address, and replaces a plan it already had", () => {
    const again = withHandoff("https://g.example/ipfs/bafy/?a=b&plan=10_604800_0", PLAN, null);
    expect(again).toBe("https://g.example/ipfs/bafy/?a=b&plan=5_86400_33");
  });

  it("stops vouching for the disclaimer after ten minutes, or for another version, but keeps the plan", () => {
    expect(readHandoff(search(PLAN), NOW + ACCEPTED_FOR_MS + 1_000)).toEqual({ plan: PLAN, accepted: false });
    expect(readHandoff(search(PLAN, null), NOW)).toEqual({ plan: PLAN, accepted: false });
    expect(readHandoff(search(PLAN).replace(DISCLAIMER_VERSION, "2026-10d"), NOW).accepted).toBe(false);
    // A time from the future can't keep a link good for longer.
    expect(readHandoff(search(PLAN, NOW + 3_600_000), NOW).accepted).toBe(false);
  });

  it("is kept in the browser the same way, and a bad record reads as an untouched form", () => {
    expect(DRAFT_PREF.parse(DRAFT_PREF.format(PLAN))).toEqual(PLAN);
    expect(DRAFT_PREF.format(null)).toBeNull();
    for (const bad of [null, "", "{}", "5_60_3", "_86400_3"]) expect(DRAFT_PREF.parse(bad)).toBeNull();
  });

  it("ignores what it wouldn't have written", () => {
    for (const bad of ["", "?plan=", "?plan=5", "?plan=abc_86400_3", "?plan=5_60_3", "?plan=-5_86400_3", `?plan=${"9".repeat(90)}`, "?plan=%3Cscript%3E_86400_3"]) {
      expect(readHandoff(bad, NOW), bad).toEqual({ plan: null, accepted: false });
    }
    for (const count of ["61", "-1", "1.5", "x", "0"]) expect(readHandoff(`?plan=5_86400_${count}`, NOW).plan?.chosen, count).toBeNull();
    expect(readHandoff(search({ ...PLAN, amount: "1,5" }), NOW)).toEqual({ plan: null, accepted: true });
  });
});
