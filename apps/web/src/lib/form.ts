/**
 * The one form: how much, how often, how many times.
 *
 * Everything the summary says and the wallet is asked for is worked out here,
 * from the same figures, so the two can't differ. Free of React.
 */

import { NATIVE_TOKEN, TOKENS, type PreparedFees } from "@spdex/chain";
import type { DcaPlan } from "@spdex/core";
import { bpsPercentText, ethText, formatCount } from "./format.js";
import { weiOf, type Prices } from "./prices.js";
import {
  DEFAULT_VAULT_SLIPPAGE_BPS,
  VAULT_CAP_WEI,
  VAULT_GAS,
  defaultVaultWindow,
  vaultCapText,
  vaultCosts,
  vaultPlanProblems,
  type VaultChoices,
} from "./vault.js";

export interface Fields {
  /** Dollars. The plan is made in ETH, at the price when it is started. */
  amount: string;
  intervalSeconds: number;
  count: number;
}

export const DEFAULT_FIELDS: Fields = { amount: "25", intervalSeconds: 604_800, count: 12 };

/**
 * How often, with where the bar starts (`usual`) and ends (`most`), in buys. The
 * owner's figures (2026-12-15): two weeks, about three months, half a year. The
 * bar ends sooner where the vault is full. "Monthly" is every 30 days, as the
 * details say.
 */
export const INTERVALS = [
  { seconds: 86_400, label: "Daily", usual: 14, most: 60 },
  { seconds: 604_800, label: "Weekly", usual: 12, most: 24 },
  { seconds: 2_592_000, label: "Monthly", usual: 6, most: 12 },
] as const;

export const AMOUNT_PRESETS = ["5", "10", "25", "100"] as const;

/**
 * The smallest buy the form takes: $5, in millionths of a dollar. About where a
 * buy's fee pays for sending it on an ordinary day (docs/SPEC-VAULT-ONLY.md).
 * The contracts have no minimum.
 */
export const MIN_BUY_USD6 = 5_000_000n;

/**
 * What the form leaves in the wallet for closing the vault later: its gas at
 * 10 gwei, far above an ordinary day's fee. With every wei inside the vault,
 * nobody could pay to take it out again.
 */
export const CLOSE_RESERVE_WEI = VAULT_GAS.close * 10_000_000_000n;

/** A typed amount in base units, or null for anything that isn't a plain decimal. "1,000" reads as a thousand. */
export function parseDecimal(text: string, decimals: number): bigint | null {
  const trimmed = text.trim();
  const plain = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(trimmed) ? trimmed.replace(/,/g, "") : trimmed;
  const match = /^(\d{1,12})?(?:\.(\d*))?$/.exec(plain);
  if (match === null || (match[1] === undefined && !match[2])) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return null;
  return BigInt(match[1] ?? "0") * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
}

export interface Figures {
  /** What each buy spends, wei. */
  amountPerBuy: bigint;
  maxBuys: number;
  intervalSeconds: number;
  choices: VaultChoices;
  /** What goes into the vault: every buy and its buy fee. */
  fund: bigint;
  /** The buy fees inside `fund`. */
  buyFees: bigint;
  /** One buy's fee as a share of the buy, in basis points, rounded up. */
  feeBps: number;
  /** The network fee to create it, at today's price; null while unread. */
  createFee: bigint | null;
  /** What the wallet must hold: `fund`, the most creating can cost, and what closing later needs. */
  needed: bigint | null;
  /** How far short of that the wallet is; 0 when it isn't, null when unknown. */
  shortBy: bigint | null;
}

export type Quote = { ok: true; figures: Figures } | { ok: false; problem: string; field: "amount" | "count" | null };

const bad = (problem: string, field: "amount" | "count" | null): Quote => ({ ok: false, problem, field });

/** The most buys of this size that fit under the 0.5 ETH cap, fees included. */
export function buysUnderCap(amountPerBuy: bigint): number {
  const one = vaultCosts({ amountPerBuy, maxBuys: 1, fees: null });
  return one === null ? 0 : Number(VAULT_CAP_WEI / one.budget);
}

export interface Bar {
  /** The bar's right end, in buys. Its left end is 1. */
  most: number;
  /** The right end is where the vault is full, not where the bar usually ends. */
  full: boolean;
  /** Where it stands: the person's own number, or the usual one, held to `most`. */
  count: number;
}

/**
 * The bar that sets how many buys, and so the total. `chosen` is the number the
 * person dragged to, null until they have: it is kept as they set it, so a
 * bigger amount tried and undone puts the bar back where it was.
 */
export function buysBar(fields: Pick<Fields, "amount" | "intervalSeconds">, chosen: number | null, prices: Prices): Bar {
  const every = INTERVALS.find(({ seconds }) => seconds === fields.intervalSeconds) ?? INTERVALS[1];
  const typed = parseDecimal(fields.amount, 6);
  const wei = typed === null ? null : weiOf(typed, prices.eth);
  // An amount too big for even one buy: one, and `quote` says why.
  const fits = wei === null || wei === 0n ? every.most : Math.max(1, buysUnderCap(wei));
  const most = Math.min(every.most, fits);
  return { most, full: fits < every.most, count: Math.min(chosen ?? every.usual, most) };
}

export function quote(fields: Fields, input: { prices: Prices; fees: PreparedFees | null; balance: bigint | null }): Quote {
  const typed = parseDecimal(fields.amount, 6);
  if (typed === null) return bad("Type an amount in dollars, like 25.", "amount");
  if (typed < MIN_BUY_USD6) return bad("The smallest buy is $5.", "amount");
  const amountPerBuy = weiOf(typed, input.prices.eth);
  if (amountPerBuy === null) return bad("The dollar price of ETH can't be read right now. Try again in a moment.", null);

  const maxBuys = fields.count;
  if (!Number.isSafeInteger(maxBuys) || maxBuys < 1) return bad("Choose how many buys, 1 or more.", "count");
  const most = buysUnderCap(amountPerBuy);
  if (most === 0) return bad(`Each buy and its fee must fit in one vault, which holds at most ${vaultCapText()}.`, "amount");
  if (maxBuys > most) {
    return bad(`One vault holds at most ${vaultCapText()}: ${formatCount(most)} ${most === 1 ? "buy" : "buys"} of this size. Choose fewer, or buy less each time.`, "count");
  }

  const costs = vaultCosts({ amountPerBuy, maxBuys, fees: input.fees });
  const communityWindow = defaultVaultWindow(fields.intervalSeconds);
  if (costs === null || communityWindow === null) return bad("These figures don't make a plan.", null);
  const choices: VaultChoices = { maxSlippageBps: DEFAULT_VAULT_SLIPPAGE_BPS, keeperReward: costs.fee.reward, communityWindow };
  const plan = buildPlan({ amountPerBuy, maxBuys, intervalSeconds: fields.intervalSeconds }, { id: "dca-00000000", chainId: 1, startAt: 1 });
  const problem = vaultPlanProblems(plan, choices, 1)[0];
  if (problem !== undefined) return bad(problem, "amount");

  const perGas = input.fees === null ? null : input.fees.type === "legacy" ? input.fees.gasPrice : input.fees.maxFeePerGas;
  const needed = perGas === null ? null : costs.budget + VAULT_GAS.createAndFund * perGas + CLOSE_RESERVE_WEI;
  return {
    ok: true,
    figures: {
      amountPerBuy,
      maxBuys,
      intervalSeconds: fields.intervalSeconds,
      choices,
      fund: costs.budget,
      buyFees: costs.rewardsTotal,
      feeBps: Number((costs.fee.reward * 10_000n + amountPerBuy - 1n) / amountPerBuy),
      createFee: costs.createFee,
      needed,
      shortBy: needed === null || input.balance === null ? null : needed > input.balance ? needed - input.balance : 0n,
    },
  };
}

/** The plan as the vault code and the Guard take it: ETH in, SPX out, bought by a vault. */
export function buildPlan(
  figures: Pick<Figures, "amountPerBuy" | "maxBuys" | "intervalSeconds">,
  options: { id: string; chainId: number; startAt: number },
): DcaPlan {
  return {
    id: options.id,
    chainId: options.chainId,
    sell: NATIVE_TOKEN,
    buy: TOKENS.SPX.address,
    amountPerBuy: figures.amountPerBuy.toString(),
    intervalSeconds: figures.intervalSeconds,
    maxBuys: figures.maxBuys,
    startAt: options.startAt,
  };
}

/** "dca-" and eight hex digits: only a name for the attempt, never sent anywhere. */
export function newPlanId(random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  return `dca-${[...random(new Uint8Array(4))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** "0.35%", and never less than it is. */
export function feeShareText(feeBps: number): string {
  return `${bpsPercentText(feeBps)}%`;
}

export function shortText(shortBy: bigint): string {
  return `${ethText(shortBy, 3, "up")} ETH`;
}
