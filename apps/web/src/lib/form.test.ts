/** The form's figures: what is shown, what is asked for, and what is refused. */

import { describe, expect, it } from "vitest";
import { VAULT_LIMITS } from "@spdex/vault";
import { CLOSE_RESERVE_WEI, DEFAULT_FIELDS, buysBar, buysUnderCap, newPlanId, parseDecimal, quote, type Fields } from "./form.js";
import { VAULT_CAP_WEI, VAULT_GAS } from "./vault.js";

const ETHER = 10n ** 18n;
const GWEI = 10n ** 9n;
/** $2,500 an ether, in millionths of a dollar per wei × 1e18. */
const PRICES = { eth: 2_500_000_000n, spx: null };
const FEES = { type: "eip1559", maxFeePerGas: 2n * GWEI, maxPriorityFeePerGas: GWEI / 10n } as const;
const at = (fields: Partial<Fields>, balance: bigint | null = ETHER, prices = PRICES as { eth: bigint | null; spx: null }) =>
  quote({ ...DEFAULT_FIELDS, ...fields }, { prices, fees: FEES, balance });
const figures = (fields: Partial<Fields>, balance?: bigint | null) => {
  const result = at(fields, balance);
  if (!result.ok) throw new Error(result.problem);
  return result.figures;
};

describe("a typed amount", () => {
  it("reads plain decimals, and thousands written with commas", () => {
    expect(parseDecimal("25", 6)).toBe(25_000_000n);
    expect(parseDecimal(" 0.5 ", 6)).toBe(500_000n);
    expect(parseDecimal(".5", 6)).toBe(500_000n);
    expect(parseDecimal("1,000", 6)).toBe(1_000_000_000n);
  });
  it("guesses at nothing else: a decimal comma is never read as a thousand", () => {
    for (const text of ["", ".", "1,5", "0,01", "1e3", "-5", "$5", "0.0000001", "1.2.3"]) expect(parseDecimal(text, 6), text).toBeNull();
  });
});

describe("the figures", () => {
  it("turn dollars into ETH once, and hold every buy and its fee", () => {
    const f = figures({});
    expect(f.amountPerBuy).toBe(ETHER / 100n);
    expect(f.fund).toBe(12n * (f.amountPerBuy + f.choices.keeperReward));
    expect(f.fund - f.buyFees).toBe(12n * f.amountPerBuy);
    expect(f.feeBps).toBeLessThanOrEqual(Number(VAULT_LIMITS.MAX_REWARD_BPS));
  });

  it("need enough for the vault, the most creating can cost, and closing later", () => {
    const f = figures({});
    expect(f.needed).toBe(f.fund + VAULT_GAS.createAndFund * FEES.maxFeePerGas + CLOSE_RESERVE_WEI);
    expect(figures({}, f.needed).shortBy).toBe(0n);
    expect(figures({}, f.needed! - 1n).shortBy).toBe(1n);
    expect(figures({}, null).shortBy).toBeNull();
  });

  it("stay under the 0.5 ETH cap, and say how many buys fit", () => {
    const most = buysUnderCap(ETHER / 10n);
    expect(most).toBe(4);
    expect(figures({ amount: "250", count: 4 }).fund).toBeLessThanOrEqual(VAULT_CAP_WEI);
    expect(at({ amount: "250", count: 5 })).toMatchObject({ ok: false, field: "count" });
    expect(at({ amount: "1250", count: 1 })).toMatchObject({ ok: false, field: "amount" });
  });

  it("refuse to guess when ETH's price is unknown", () => {
    expect(at({}, ETHER, { eth: null, spx: null })).toMatchObject({ ok: false, field: null });
  });

  it("take five dollars a day, and nothing smaller", () => {
    expect(figures({ amount: "5", intervalSeconds: 86_400 }).amountPerBuy).toBe(ETHER / 500n);
    expect(at({ amount: "4.99" })).toMatchObject({ ok: false, field: "amount", problem: "The smallest buy is $5." });
  });

  it("refuse a count or an amount that isn't one", () => {
    for (const count of [0, 1.5, -1, Number.NaN]) expect(at({ count }), String(count)).toMatchObject({ ok: false, field: "count" });
    for (const amount of ["", "0", "abc"]) expect(at({ amount }), amount).toMatchObject({ ok: false, field: "amount" });
  });
});

it("names a plan with eight random hex digits", () => {
  expect(newPlanId((bytes) => bytes.fill(10))).toBe("dca-0a0a0a0a");
});

describe("the bar", () => {
  const [DAY, WEEK, MONTH] = [86_400, 604_800, 2_592_000];
  const bar = (amount: string, intervalSeconds: number, chosen: number | null = null) => buysBar({ amount, intervalSeconds }, chosen, PRICES);

  it("starts at two weeks of days, twelve weeks, or six months", () => {
    expect(bar("5", DAY)).toEqual({ most: 60, full: false, count: 14 });
    expect(bar("5", WEEK)).toEqual({ most: 24, full: false, count: 12 });
    expect(bar("5", MONTH)).toEqual({ most: 12, full: false, count: 6 });
  });

  it("ends where the vault is full, and every stop on it can be started", () => {
    expect(bar("250", WEEK)).toEqual({ most: 4, full: true, count: 4 });
    for (const [amount, every] of [["250", WEEK], ["25", DAY], ["37.5", DAY], ["100", WEEK]] as const) {
      const { most } = bar(amount, every);
      for (const count of [1, most]) expect(figures({ amount, intervalSeconds: every, count }, null).fund).toBeLessThanOrEqual(VAULT_CAP_WEI);
      if (bar(amount, every).full) expect(at({ amount, intervalSeconds: every, count: most + 1 })).toMatchObject({ ok: false, field: "count" });
    }
  });

  it("keeps the number a person chose, through an amount that can't hold it", () => {
    expect(bar("5", DAY, 30).count).toBe(30);
    expect(bar("250", DAY, 30).count).toBe(4);
    expect(bar("5", DAY, 30).count).toBe(30);
  });

  it("still stands somewhere for an amount that is no amount, or too big for one buy", () => {
    expect(bar("", WEEK)).toEqual({ most: 24, full: false, count: 12 });
    expect(bar("5000", WEEK)).toEqual({ most: 1, full: true, count: 1 });
    expect(buysBar({ amount: "25", intervalSeconds: WEEK }, null, { eth: null, spx: null }).count).toBe(12);
  });
});
