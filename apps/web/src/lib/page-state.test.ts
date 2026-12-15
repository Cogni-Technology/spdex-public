/** The small records and words around an auto-buy: a creation under way, an earlier app's plans, errors, formats. */

import { describe, expect, it } from "vitest";
import { ConnectionDown } from "./connection.js";
import { loadCreation, saveCreation, type PendingCreation } from "./creation.js";
import { dismissEarlierPlans, hasEarlierPlans } from "./earlier.js";
import { mayHaveBeenSent, troubleOf } from "./errors.js";
import { buildPlan } from "./form.js";
import { compactDuration, ethText, everyLabel, usdText } from "./format.js";
import { cardStatus, nextBuy } from "./status.js";
import { WalletChainChanged } from "./submit.js";
import { VaultTxFailed, VaultTxRefused, type VaultFigures } from "./vault.js";

const OWNER = `0x${"a1".repeat(20)}` as const;
const VAULT = `0x${"b2".repeat(20)}` as const;

function storage(seed: Record<string, string> = {}) {
  const kept = new Map(Object.entries(seed));
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
}

describe("a creation under way", () => {
  const pending: PendingCreation = {
    plan: buildPlan({ amountPerBuy: 10n ** 16n, maxBuys: 3, intervalSeconds: 604_800 }, { id: "dca-0a0a0a0a", chainId: 1, startAt: 1_800_000_000 }),
    creation: { owner: OWNER, vault: VAULT, factory: VAULT, nonce: "0", hash: null, at: 5 },
  };
  it("is kept for its account and chain alone, until forgotten", () => {
    const store = storage();
    expect(saveCreation(1, OWNER, pending, store)).toBe(true);
    expect(loadCreation(1, OWNER.toUpperCase().replace("0X", "0x"), store)).toEqual(pending);
    expect(loadCreation(1, VAULT, store)).toBeNull();
    expect(loadCreation(690069, OWNER, store)).toBeNull();
    saveCreation(1, OWNER, null, store);
    expect(store.kept.size).toBe(0);
  });
  it("is nothing when storage holds anything else, or can't be used", () => {
    const key = `spdex.creation.v1:1:${OWNER}`;
    for (const raw of ["", "{", "null", "[]", JSON.stringify({ ...pending, creation: { ...pending.creation, vault: "0x1" } })]) {
      expect(loadCreation(1, OWNER, storage({ [key]: raw })), raw).toBeNull();
    }
    expect(saveCreation(1, OWNER, pending, null)).toBe(false);
  });
});

describe("plans from the earlier app", () => {
  const config = (signer: string) => ({ "spdex.config.v1": JSON.stringify({ dca: { plans: [{ signer }] } }) });
  it("are mentioned once, only where one waited for confirmations, and left as they were", () => {
    const store = storage(config("wallet"));
    expect(hasEarlierPlans(store)).toBe(true);
    dismissEarlierPlans(store);
    expect(hasEarlierPlans(store)).toBe(false);
    expect(store.kept.get("spdex.config.v1")).toBe(config("wallet")["spdex.config.v1"]);
    expect(hasEarlierPlans(storage(config("vault")))).toBe(false);
    expect(hasEarlierPlans(storage({ "spdex.config.v1": "{" }))).toBe(false);
  });
});

describe("a creation that ended in an error", () => {
  const no = Object.assign(new Error("denied"), { code: 4001 });
  const refused = new VaultTxRefused({ level: "rejected", signable: false, violations: [{ code: "SIMULATION_UNAVAILABLE", message: "no" }], warnings: [] } as never);
  it("may have been sent only when the wallet was asked and gave no clear no", () => {
    expect(mayHaveBeenSent(new Error("the wallet went away"), true)).toBe(true);
    expect(mayHaveBeenSent(new VaultTxFailed(`0x${"ab".repeat(32)}`, new Error("not mined")), true)).toBe(true);
    for (const error of [no, new ConnectionDown(), new WalletChainChanged(1, 5), refused]) expect(mayHaveBeenSent(error, true)).toBe(false);
    expect(mayHaveBeenSent(new Error("anything"), false)).toBe(false);
  });
  it("is told to the person with whether anything was sent", () => {
    for (const error of [no, new ConnectionDown(), refused]) expect(troubleOf(error).text).toContain("Nothing was sent.");
    expect(troubleOf(new VaultTxFailed(`0x${"ab".repeat(32)}`, new Error("not mined")))).toMatchObject({ title: "Sent, but not confirmed", hash: `0x${"ab".repeat(32)}` });
  });
});

describe("a vault's status", () => {
  const nowMs = 1_000_000_000;
  const clock = { seconds: 5_000, readAtMs: nowMs };
  const base = { closed: false, buysLeft: 2, balance: 1n, funded: true, canTrigger: false, due: false, nextBuyAt: 5_000 + 90_000, waitingFor: null, clock } as unknown as VaultFigures;
  const kind = (over: Partial<VaultFigures>) => cardStatus({ ...base, ...over }, nowMs).kind;
  it("puts what it is before when it buys", () => {
    expect(kind({})).toBe("running");
    expect(kind({ closed: true, canTrigger: true })).toBe("closed");
    expect(kind({ buysLeft: 0 })).toBe("finished");
    expect(kind({ funded: false, canTrigger: true })).toBe("needs-eth");
    expect(kind({ canTrigger: true, due: true })).toBe("due");
    expect(kind({ due: true, waitingFor: "The price is off." })).toBe("waiting");
  });
  it("says nothing of a buy just due, and says so once it is an hour late", () => {
    const line = (nextBuyAt: number) => cardStatus({ ...base, canTrigger: true, due: true, nextBuyAt }, nowMs).line;
    expect(line(5_000 - 3_599)).toBeNull();
    expect(line(5_000 - 3_600)).toContain("This buy is late");
  });
  it("counts down in the chain's time, and says unknown for what it can't read", () => {
    expect(nextBuy(base, nowMs).value).toBe("in 1d 1h");
    expect(nextBuy({ ...base, clock: null }, nowMs).value).toBeNull();
    expect(nextBuy({ ...base, nextBuyAt: 4_000 }, nowMs).value).toBe("Due now");
  });
});

describe("figures in words", () => {
  it("never rounds money to nothing", () => {
    expect(usdText(25_000_000n)).toBe("$25.00");
    expect(usdText(1_234_567_890n)).toBe("$1,234.57");
    expect(usdText(1n)).toBe("< $0.01");
    expect(usdText(0n)).toBe("$0.00");
    expect(ethText(1n)).toBe("0.000000000000000001");
    expect(ethText(1_000_000_000_000_001n, 4, "up")).toBe("0.001001");
  });
  it("says an interval the way a person would", () => {
    expect([86_400, 604_800, 1_209_600, 2_592_000].map(everyLabel)).toEqual(["every day", "every week", "every 2 weeks", "every 30 days"]);
    expect(compactDuration(59_000)).toBe("< 1m");
  });
});
