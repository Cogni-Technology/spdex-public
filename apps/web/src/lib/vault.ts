/**
 * Auto-buy vaults, as the app uses them: whether one can be offered here, what
 * a vault plan's vault is doing, and the four transactions the owner's wallet
 * signs around it — create (funded in the same transaction), fund, close, and a
 * buy the person triggers themselves.
 *
 * ## Where the truth lives
 *
 * On chain. The vault's terms are fixed in its code, and it says what has
 * happened: buys made, what they delivered, what it still holds. This browser
 * keeps nothing that matters. A `DcaPlan` here is only the shape the Guard
 * takes; for a vault that exists it is worked out from the vault
 * (`planFromVault`). A figure that can't be read is unknown (`null`, or a
 * state that says so), never zero.
 *
 * ## Time is the chain's
 *
 * A vault judges "due" by the timestamp of the block a buy lands in, so a
 * start, a countdown and whether a buy is due are worked out in chain time:
 * the latest block's timestamp, carried forward by this device's clock between
 * reads (`chainNow`). Never `Date.now()` alone: a lagging service, and the
 * local fork, can be days away from the wall clock.
 *
 * ## Every transaction goes through the Guard
 *
 * Each is built here from fresh reads and checked by the vault Guard
 * (`Engine.checkVault`) before the wallet is asked.
 *
 * Nothing here uses React; the hook (`useAutoBuy.ts`) wires it to the page.
 */

import { NATIVE_TOKEN, isNativeToken, type JsonRpc, type PreparedFees } from "@spdex/chain";
import { type Address, type DcaPlan, type GuardVerdict, type GuardViolation, type Hex } from "@spdex/core";
import {
  findVaultNonce,
  vaultTermsMismatches,
  type VaultClaim,
  type VaultTermsMismatch,
  type VaultTxPlan,
} from "@spdex/guard";
import {
  DEFAULT_TURN_BUCKETS,
  KEEPER_MIN_EXECUTE_GAS_LIMIT,
  MAINNET_DEPLOYMENT,
  buyFee,
  decodeVaultError,
  decodeVaultEvent,
  defaultCommunityWindow,
  encodeClose,
  encodeCreateVault,
  encodeFund,
  encodeTrigger,
  factoryAddress,
  factoryOfRelease,
  featuresOf,
  fundingRoom,
  predictVault,
  readVault,
  readVaultNonce,
  releaseOfFactory,
  releaseOfTerms,
  SOURCES,
  sourceOfRelease,
  sourceOfTerms,
  termsProblems,
  VAULT_LIMITS,
  vaultAvailability,
  vaultBudget,
  vaultsCreatedBy,
  vaultTopicsOf,
  whyNotNow,
  type BuyFee,
  type FactoryDeployment,
  type RawLog,
  type VaultAvailability,
  type VaultPlan,
  type VaultRelease,
  type VaultState,
  type SourceId,
  type VaultTerms,
} from "@spdex/vault";
import type { Engine } from "./engine.js";
import type { TxSender } from "./senders.js";
import { listedFactories } from "./vaultList.js";
import { networkLabel } from "./networks.js";
import { confirmTransaction } from "./wallet.js";
import { bpsPercentText, dateTime, ethText, formatAmount, formatCount, formatNumber } from "./format.js";

// ── Where vaults are offered ──────────────────────────────────────────────

/**
 * Chains mainnet's factory is offered on: Ethereum, and the local fork of it
 * (690069), which has the same contracts at the same addresses.
 *
 * A list rather than "wherever the deterministic deployer exists", because the
 * factory's markets are addresses on Ethereum: on any other chain its
 * deployment would name contracts that are something else there, or nothing.
 */
export const VAULT_CHAINS: ReadonlySet<number> = new Set([1, 690069]);

/**
 * The factory deployment new vaults are created with on `chainId` — the
 * latest release's, v2 — or null where none is offered.
 */
export function vaultDeployment(chainId: number): FactoryDeployment | null {
  return VAULT_CHAINS.has(chainId) ? MAINNET_DEPLOYMENT : null;
}

/**
 * Every release's factory on `chainId`, newest first, or null where vaults
 * aren't offered: what a vault is read, proved, funded, closed and searched
 * for against. New vaults are created on the newest alone (`vaultDeployment`),
 * and a v1 vault holds and buys for good, so the app lists, funds and closes
 * vaults from every listed factory (docs/DESIGN.md, decision 27).
 */
export function vaultFactories(chainId: number): Address[] | null {
  return VAULT_CHAINS.has(chainId) ? listedFactories() : null;
}

/** The one market every vault buys on: WETH → SPX, index 0 in the factory's list. */
export const VAULT_MARKET_INDEX = 0n;

// ── Chain time ────────────────────────────────────────────────────────────

/** The chain's clock as last read. */
export interface ChainClock {
  /** The next block's timestamp as the endpoint expects it, or the latest block's (`readChainClock`), unix seconds. */
  seconds: number;
  /** When that was read, by this device's clock (ms). */
  readAtMs: number;
}

const blockTime = (block: unknown): number | null => {
  const timestamp = (block as { timestamp?: unknown } | null)?.timestamp;
  return typeof timestamp === "string" && /^0x[0-9a-fA-F]+$/.test(timestamp) ? Number(BigInt(timestamp)) : null;
};

/**
 * The chain's time now: the pending block's timestamp, or the latest block's
 * where the endpoint won't give a pending one. Throws when it gives neither:
 * unknown, not zero.
 *
 * Pending first, because the latest block's time runs behind whenever the
 * chain is idle. A block is stamped when it is made, so after a quiet spell
 * the next one carries a time well past the last — six minutes on an idle
 * local fork, about twelve seconds on Ethereum. A start written as "latest +
 * 5 minutes" would then be due the moment its vault was mined, and every
 * countdown would overstate the wait by the idle gap. The pending block is
 * stamped with the time the endpoint would give the next block now; an
 * endpoint that has none answers null or an error, and the latest block is
 * the honest fallback.
 */
export async function readChainClock(rpc: JsonRpc, nowMs: number = Date.now()): Promise<ChainClock> {
  const read = (tag: "pending" | "latest") =>
    Promise.resolve()
      .then(() => rpc("eth_getBlockByNumber", [tag, false]))
      .then(blockTime, () => null);
  const [pending, latest] = await Promise.all([read("pending"), read("latest")]);
  // Never behind the latest block: a pending block older than it is some
  // endpoint's stale view, not the chain's time.
  const seconds = pending !== null && (latest === null || pending >= latest) ? pending : latest;
  if (seconds === null) throw new Error("the endpoint did not report the chain's time");
  return { seconds, readAtMs: nowMs };
}

/**
 * Chain time now, in unix seconds: the clock as read, carried forward by how
 * long ago that was on this device.
 *
 * The device's clock only measures the time since the read, never the time
 * itself, so a device and a chain days apart still agree on "in 3 minutes".
 * It is an estimate between reads — on an idle local fork no block is made
 * until a transaction arrives, and the vault judges by the block a buy lands
 * in — and each read resets it.
 */
export function chainNow(clock: ChainClock, nowMs: number): number {
  return clock.seconds + Math.max(0, Math.floor((nowMs - clock.readAtMs) / 1000));
}

/**
 * A vault plan's `startAt`, in chain time.
 *
 * The form works in this device's time — "now", or a moment the person
 * picked — and the vault in the chain's. What carries over is how far ahead
 * the first buy was asked for; anything not ahead is now, held back by
 * `vaultStartLead` so that the first buy keeps a community window too.
 */
export function vaultStartAt(
  requestedSeconds: number,
  deviceNowSeconds: number,
  chainNowSeconds: number,
  communityWindowSeconds: number,
): number {
  const ahead = Math.max(0, requestedSeconds - deviceNowSeconds);
  return chainNowSeconds + Math.max(ahead, vaultStartLead(communityWindowSeconds));
}

/**
 * How long a creation may take to be signed and land: a wallet's
 * confirmation and a private relay's inclusion, typically (the contracts
 * review's finding 4).
 */
export const VAULT_CREATION_SECONDS = 120;

/**
 * How far after the chain's now a vault's first buy must fall due, seconds,
 * so that its community window outlasts a creation that takes
 * `VAULT_CREATION_SECONDS` by the shortest window the factory allows (60 s).
 *
 * The window is measured from when a buy falls due, and a first buy "now"
 * falls due at `startAt`: a 75-second window would otherwise end before a
 * slow creation lands, and the first buy would be open to anyone from the
 * creation's block. 0 for a window of three minutes or more — the default
 * from a 12-minute interval up, daily plans' included — whose first buy is
 * still due at creation.
 */
export function vaultStartLead(communityWindowSeconds: number): number {
  const needed = VAULT_CREATION_SECONDS + Number(VAULT_LIMITS.MIN_COMMUNITY_WINDOW);
  return Math.max(0, needed - communityWindowSeconds);
}

// ── The terms a vault is created with ─────────────────────────────────────

/**
 * 2%: loose enough that ordinary movement between the pool the floor is read
 * from and the pair the buy trades on does not hold buys up, and still well
 * inside what a scheduled buy may lose.
 */
export const DEFAULT_VAULT_SLIPPAGE_BPS = 200;

/** What a vault holds that a plan has no field for. */
export interface VaultChoices {
  /** Basis points; one of `VAULT_SLIPPAGE_CHOICES` from the form. */
  maxSlippageBps: number;
  /** Wei of WETH paid for each buy: to the keeper that makes it, or back to the owner. */
  keeperReward: bigint;
  /**
   * Seconds after each buy falls due during which its fee can be paid only to
   * an SPX holder (or back to the owner): the community window, always the
   * default (`defaultVaultWindow`).
   */
  communityWindow: number;
}

/** The terms `createVault` takes for a plan: its figures, plus the market and the three choices. */
export function vaultPlanOf(
  plan: Pick<DcaPlan, "amountPerBuy" | "intervalSeconds" | "maxBuys" | "startAt">,
  choices: VaultChoices,
): VaultPlan {
  return {
    marketIndex: VAULT_MARKET_INDEX,
    amountPerBuy: BigInt(plan.amountPerBuy),
    interval: BigInt(plan.intervalSeconds),
    maxBuys: BigInt(plan.maxBuys),
    startAt: BigInt(plan.startAt),
    keeperReward: choices.keeperReward,
    maxSlippageBps: BigInt(choices.maxSlippageBps),
    communityWindow: BigInt(choices.communityWindow),
    // No turns: the vault can share a window out in turns, and the app turns
    // that on for new plans only if decision 29 of docs/DESIGN.md trips.
    turnBuckets: DEFAULT_TURN_BUCKETS,
  };
}

// ── The community window ──────────────────────────────────────────────────

/**
 * The community window every plan gets (decision 3
 * of docs/DESIGN.md): 30 minutes, or a quarter of the interval when that
 * is shorter — 75 seconds for a 5-minute plan, 15 minutes for an hourly one.
 * @spdex/vault's `defaultCommunityWindow`, in seconds as a number. Null for an
 * interval that isn't a whole number of seconds.
 */
export function defaultVaultWindow(intervalSeconds: number): number | null {
  if (!Number.isSafeInteger(intervalSeconds) || intervalSeconds <= 0) return null;
  return Number(defaultCommunityWindow(BigInt(intervalSeconds)));
}

/** The most that can go into a vault, `MAX_FUNDING` in VaultLimits.sol: 0.5 ETH. */
export const VAULT_CAP_WEI = 5n * 10n ** 17n;

/** "0.5 ETH" ("0,5 ETH" in German): the vault's cap, in the page's number format. */
export function vaultCapText(): string {
  return `${formatAmount(VAULT_CAP_WEI, 18)} ETH`;
}

/**
 * The factory's refusals of a plan's terms, in words that say what to change.
 * Written when asked for, so their figures follow the page's number format,
 * which is set after this module loads.
 */
function termsProblemText(name: string): string | undefined {
  switch (name) {
    case "UnknownMarket":
      return "spDEX's vault factory has no market for this token.";
    case "AmountOutOfRange":
      return `Each buy must be more than 0 and at most ${vaultCapText()}.`;
    case "IntervalOutOfRange":
      return "A vault buys at most every 5 minutes, and at least once every 366 days.";
    case "BuysOutOfRange":
      return `Choose between 1 and ${formatCount(1_000)} buys.`;
    case "SlippageOutOfRange":
      return "The price tolerance must be more than 0% and at most 5%.";
    case "RewardTooLarge":
      return `The buy fee can be at most ${bpsPercentText(Number(VAULT_LIMITS.MAX_REWARD_BPS))}% of the buy.`;
    case "FundingCapExceeded":
      return `You can put at most ${vaultCapText()} into a vault: every buy plus its buy fee. Buy less each time, or fewer times.`;
    case "StartOutOfRange":
      return "The first buy must be within a year of now.";
    case "FundingExceedsNeed":
      return "That's more than the plan's whole budget.";
    case "CommunityWindowOutOfRange":
      return "The community window must be 1 minute to an hour, and no more than a quarter of the time between buys.";
    default:
      return undefined;
  }
}

/**
 * The least a vault buy may be: 0.000001 ETH. The factory takes any amount
 * above zero, but the buy fee is a share of the buy, and under 60 wei it
 * rounds to nothing: a vault that pays nobody to trigger it. The floor sits
 * well above that, at a figure a person can read, and far below any buy worth
 * making; the form's notes say where buys stop being worth a keeper's while.
 */
export const MIN_VAULT_BUY_WEI = 10n ** 12n;

/**
 * Everything that would stop this plan becoming a vault, as sentences, or
 * `[]`: that it pays with ether and buys the vault's token, that each buy is
 * large enough to pay a buy fee (`MIN_VAULT_BUY_WEI`, spDEX's own floor), and
 * every term the factory checks (`termsProblems`, judged at chain time
 * `chainNowSeconds`). For the form, before anyone pays gas to hear the
 * factory say it, and for a creation from a card, whose plan may have come in
 * a link.
 */
export function vaultPlanProblems(
  plan: Pick<DcaPlan, "sell" | "buy" | "amountPerBuy" | "intervalSeconds" | "maxBuys" | "startAt">,
  choices: VaultChoices,
  chainNowSeconds: number,
  deployment: FactoryDeployment = MAINNET_DEPLOYMENT,
): string[] {
  const problems: string[] = [];
  if (!isNativeToken(plan.sell)) problems.push("A vault pays with ETH only.");
  if (plan.buy.toLowerCase() !== deployment.markets[0]!.tokenOut.toLowerCase()) problems.push("A vault buys SPX only.");
  let terms: VaultPlan;
  try {
    terms = vaultPlanOf(plan, choices);
  } catch {
    return [...problems, "The plan's figures aren't whole numbers."];
  }
  // Zero is the factory's to refuse, in its own words (`AmountOutOfRange`).
  if (terms.amountPerBuy > 0n && terms.amountPerBuy < MIN_VAULT_BUY_WEI) {
    problems.push("Each buy must be at least 0.000001 ETH so it can pay a buy fee.");
  }
  for (const name of termsProblems(terms, BigInt(chainNowSeconds), deployment)) {
    problems.push(termsProblemText(name) ?? `The vault factory would refuse these terms (${name}).`);
  }
  return problems;
}

// ── What a vault costs ────────────────────────────────────────────────────

/**
 * Gas each of the owner's vault transactions uses, rounded up from real
 * transactions on the fork (`packages/vault`'s integration test and its gas
 * report). For a v2 vault, the only kind created now: creating about
 * 177,000 and creating with the budget 216,263 (v1's were 175,446 and about
 * 214,650: the community window adds a word to the terms and the clone);
 * funding 54,447 and closing 52,484, the same for both releases.
 *
 * Buy now, a buy sent on its own, from @spdex/vault's forge measurements
 * on a busy oracle pool, the usual case for SPX on mainnet (`EXECUTE_GAS`'s
 * comment): a vault's first buy, which writes the most slots from zero, about
 * 303,300 for v2 paid back to its owner — `EXECUTE_GAS`'s 312,751 less the
 * registry check, which Buy now never makes — and a later one 237,089. A
 * v1 vault's buy is about 2,000 less; a quiet pool about 50,000 less again.
 * Not `EXECUTE_GAS`, which sizes a gas limit: quoted as what a buy costs, it
 * overstated a later buy by a third, and said triggering cost more than its
 * buy fee when it didn't.
 *
 * Estimates for a cost line, never a limit: the wallet sets each
 * transaction's own.
 */
export const VAULT_GAS = {
  create: 180_000n,
  createAndFund: 220_000n,
  fund: 55_000n,
  close: 53_000n,
  firstTrigger: 305_000n,
  trigger: 240_000n,
} as const;

/**
 * What a block would charge per gas right now: base fee plus tip.
 * `readWalletFees` (lib/fees.ts) bids `2 × baseFee + tip`, so the base fee is
 * recovered from its figures:
 * what a transaction sent now would pay, which is what the cost lines quote.
 */
export function feePerGasNow(fees: PreparedFees): bigint {
  if (fees.type === "legacy") return fees.gasPrice;
  return (fees.maxFeePerGas - fees.maxPriorityFeePerGas) / 2n + fees.maxPriorityFeePerGas;
}

export interface VaultCosts {
  /**
   * The buy fee each buy pays the keeper that makes it (`buyFee`): one batched
   * buy's network cost plus 0.25% of the buy, never above 0.69% of the buy. It
   * depends only on the amount and this release, so it is known before any
   * fee is read.
   */
  fee: BuyFee;
  /** Every buy fee the plan will pay: `maxBuys × fee.reward`. */
  rewardsTotal: bigint;
  /** What creating and funding the vault sends: every buy and its buy fee, `vaultBudget`. */
  budget: bigint;
  /**
   * About what creating and funding costs in gas at today's fees, wei: an
   * estimate. Null until current fees are read, the only figure here that
   * waits for them.
   */
  createFee: bigint | null;
}

/**
 * The figures the vault choice card shows: each buy's fee, in ETH and as a
 * share of the buy, the budget the creation sends, and roughly what creating
 * costs in gas once fees are read. Null for figures that don't make a plan
 * yet.
 */
export function vaultCosts(input: { amountPerBuy: bigint; maxBuys: number; fees: PreparedFees | null }): VaultCosts | null {
  if (input.amountPerBuy <= 0n || !Number.isSafeInteger(input.maxBuys) || input.maxBuys < 1) return null;
  const fee = buyFee(input.amountPerBuy);
  const maxBuys = BigInt(input.maxBuys);
  return {
    fee,
    rewardsTotal: maxBuys * fee.reward,
    budget: vaultBudget({ maxBuys, amountPerBuy: input.amountPerBuy, keeperReward: fee.reward }),
    createFee: input.fees === null ? null : VAULT_GAS.createAndFund * feePerGasNow(input.fees),
  };
}

// ── Can a vault be offered here? ──────────────────────────────────────────

export type VaultSupport =
  /** Not a chain vaults are offered on. */
  | { kind: "unsupported"; reason: string }
  /** The factory is deployed and its market healthy: a vault can be created, and would buy. */
  | { kind: "available"; factory: Address; availability: VaultAvailability }
  /** The factory isn't deployed yet, and its deployment would succeed: one transaction anyone can send. */
  | { kind: "deployable"; factory: Address; reason: string; availability: VaultAvailability }
  /** Something else is in the way, or couldn't be checked; `reason` says which. */
  | { kind: "unavailable"; factory: Address | null; reason: string; availability: VaultAvailability | null };

const sentence = (text: string): string => {
  const trimmed = text.trim().replace(/\.$/, "");
  return trimmed.length === 0 ? "" : `${trimmed[0]!.toUpperCase()}${trimmed.slice(1)}.`;
};

/** How `vaultAvailability`'s answer reads to the form. */
export function vaultSupportFrom(chainId: number, availability: VaultAvailability): VaultSupport {
  if (vaultDeployment(chainId) === null) return unsupported(chainId);
  const { factory } = availability;
  if (availability.available) return { kind: "available", factory, availability };
  const reason = availability.reasons.map(sentence).join(" ") || "Vaults can't be offered right now.";
  // The deployment's own simulation ran the listing checks, which are the
  // market's health as the factory judges it; a health read that failed
  // besides is not a reason to withhold it. With the SPX holder registry not
  // there either, the factory's deployment can't be simulated until it is:
  // the registry goes first (`deployVaultFactory`), and the factory's checks
  // are run then, before its own transaction.
  if (availability.factoryDeployed === false && (availability.factoryDeployable === true || availability.registryDeployed === false)) {
    return { kind: "deployable", factory, reason, availability };
  }
  return { kind: "unavailable", factory, reason, availability };
}

const unsupportedReason = (chainId: number): string =>
  `Vaults aren't offered on ${networkLabel(chainId)}: spDEX's vault factory buys on Ethereum's SPX market only.`;

const unsupported = (chainId: number): VaultSupport => ({ kind: "unsupported", reason: unsupportedReason(chainId) });

/** Whether a vault can be offered on `chainId` right now: the factory, and the health of its market. */
export async function readVaultSupport(rpc: JsonRpc, chainId: number): Promise<VaultSupport> {
  const deployment = vaultDeployment(chainId);
  if (deployment === null) return unsupported(chainId);
  try {
    return vaultSupportFrom(chainId, await vaultAvailability(rpc, { deployment, marketIndex: Number(VAULT_MARKET_INDEX) }));
  } catch (error) {
    return {
      kind: "unavailable",
      factory: null,
      reason: `spDEX couldn't check whether a vault can be offered: ${messageOf(error)}`,
      availability: null,
    };
  }
}

// ── A vault plan's vault, as the card shows it ────────────────────────────

/** A vault's figures, all from the chain at one block. */
export interface VaultFigures {
  vault: Address;
  owner: Address;
  /** Whether the connected account owns it; null with no wallet connected. */
  mine: boolean | null;
  /** The vault's own terms: what is actually agreed. */
  terms: VaultTerms;
  closed: boolean;
  buysDone: number;
  maxBuys: number;
  buysLeft: number;
  /** WETH (wei) the buys have spent: exactly `buysDone × amountPerBuy`, every buy being that size. */
  spent: bigint;
  /** What the buys delivered to the owner, raw units of the token, measured at the owner. */
  received: bigint;
  /** WETH (wei) paid to keepers so far. */
  rewardsPaid: bigint;
  /** WETH (wei) the vault holds. */
  balance: bigint;
  /** Whether that covers the next buy and its buy fee. */
  funded: boolean;
  /** The most funding would add right now (`fundingRoom`); 0 when the vault holds what its buys need. */
  fundingRoom: bigint;
  /** Every check a buy makes but the price floor passes now (`status().due`). */
  due: boolean;
  /** When the next buy may happen by the clock alone, chain time; null when none will. */
  nextBuyAt: number | null;
  /** A buy triggered now would go through, as far as a read can tell (`whyNotNow` is null). */
  canTrigger: boolean;
  /** Why it would not, in words, or null. */
  waitingFor: string | null;
  /** What a buy would deliver now and the least it may; null when the price reference can't answer. */
  quote: VaultState["quote"];
  /** The block time these figures describe, with the device time they were read at, for countdowns. */
  clock: ChainClock | null;
  /** Where the vault's terms differ from the plan in the config; empty when they agree. */
  mismatches: VaultTermsMismatch[];
  /** Whether a factory says it made this vault; null when none was asked or none answered. */
  fromFactory: boolean | null;
  /** Which release the vault is: its factory's, the release id shown in Details. */
  release: VaultRelease;
  /**
   * The source the vault was built from, which says what it can do
   * (`SOURCES[source].features`): pay whoever triggers (v1), or the `rewardTo`
   * named, with a community window and, possibly, turns (v2 on).
   */
  source: SourceId;
  /** The factory that vouches for it, lowercase: what a claim on it is proved against; null when none does. */
  factory: Address | null;
  /** Its community window, seconds; null for a v1 vault, which has none. */
  communityWindow: number | null;
  /** When its next buy falls (or fell) due, chain time: the window's start. Null for v1, or with no buy left. */
  dueSince: number | null;
  /** When that buy's community window ends, chain time; null as `dueSince`. */
  windowEndsAt: number | null;
  /** Buys made inside their window and paid to an SPX holder; null for v1, or when unread — never 0 for unknown. */
  windowBuys: number | null;
  /**
   * How many turns the first half of each window is shared out in: 0 for none,
   * which every vault the app creates has; null for a vault whose source has no
   * turns (v1).
   */
  turnBuckets: number | null;
  /** When the next buy's turn ends, chain time: until then only holders in its bucket may be paid. Null without turns. */
  turnEndsAt: number | null;
}

export type VaultPlanState =
  /** Not read yet. */
  | { kind: "loading" }
  /**
   * Nothing can be said about the vault: the plan is for another chain, vaults
   * aren't offered on this one, the read failed, the factory didn't say
   * whether it made the vault, or the address holds no vault from spDEX's
   * factory. `reason` is a sentence; `detail` the raw error, for Details.
   */
  | {
      kind: "unavailable";
      code: "chain" | "unsupported" | "unreadable" | "unconfirmed" | "not-a-vault";
      reason: string;
      detail?: string;
    }
  /** The plan has no vault yet: nothing is bought until it is created. `note` says what happened to an earlier attempt. */
  | { kind: "not-created"; note: string | null }
  /**
   * A creation is under way, or was sent (or may have been) and hasn't been
   * seen on chain yet. `vault` is where it will land, once worked out.
   */
  | { kind: "creating"; vault: Address | null; hash: Hex | null }
  /** The vault, owned by the connected account (`mine: true`), or by an account unknown until a wallet connects. */
  | ({ kind: "active" } & VaultFigures)
  /** Someone else's vault, from their link: shown, never funded or closed from here. */
  | ({ kind: "someone-else" } & VaultFigures);

/**
 * What a read of a plan's vault means for its card. Pure: `read` is what
 * `readVault` returned (null: the address doesn't answer like a vault).
 */
export function vaultPlanState(input: {
  plan: DcaPlan;
  account: Address | null;
  read: VaultState | null;
  readAtMs: number;
}): VaultPlanState {
  const { plan, read } = input;
  const vault = (plan.vault ?? "").toLowerCase();
  if (read === null) {
    return {
      kind: "unavailable",
      code: "not-a-vault",
      reason: `There's no vault at ${vault}: nothing there answers like one. spDEX won't send anything to it.`,
    };
  }
  if (read.fromFactory === false) {
    return {
      kind: "unavailable",
      code: "not-a-vault",
      reason: `${vault} isn't a vault spDEX's factory made, so spDEX won't send anything to it or trust what it says.`,
    };
  }
  // Only the factory's yes is trusted. It answers nothing when it has no code
  // (Multicall3 reads a call to an empty address as "0x"), which is every
  // chain it hasn't been deployed on yet — and there any contract that answers
  // a vault's views, with `owner()` naming whoever looks, would otherwise be
  // shown as their funded, due vault. Its figures are that contract's claims,
  // so none is shown until the factory vouches for it.
  if (read.fromFactory !== true) {
    return {
      kind: "unavailable",
      code: "unconfirmed",
      reason: `spDEX can't confirm that its vault factory made ${vault}: the factory didn't answer. Until it does, spDEX shows none of its figures and sends nothing to it.`,
    };
  }
  const owner = read.owner;
  const mine = input.account === null ? null : input.account.toLowerCase() === owner;
  const why = vaultWaitReason(read, input.readAtMs);
  const figures: VaultFigures = {
    vault: read.address,
    owner,
    mine,
    terms: read.terms,
    closed: read.closed,
    buysDone: Number(read.buysDone),
    maxBuys: Number(read.terms.maxBuys),
    buysLeft: Number(read.status.buysLeft),
    spent: read.buysDone * read.terms.amountPerBuy,
    received: read.totalOut,
    rewardsPaid: read.totalRewards,
    balance: read.status.wethBalance,
    funded: read.status.funded,
    fundingRoom: read.closed ? 0n : fundingRoom(read),
    due: read.status.due,
    nextBuyAt: read.status.nextBuyAt === null ? null : Number(read.status.nextBuyAt),
    canTrigger: why === null,
    waitingFor: why,
    quote: read.quote,
    clock: read.chainTime === null ? null : { seconds: Number(read.chainTime), readAtMs: input.readAtMs },
    mismatches: vaultTermsMismatches(plan, read.terms),
    fromFactory: read.fromFactory,
    release: read.release,
    source: read.source,
    factory: read.factory,
    communityWindow: read.terms.communityWindow === null ? null : Number(read.terms.communityWindow),
    dueSince: read.status.dueSince === null ? null : Number(read.status.dueSince),
    windowEndsAt: read.status.windowEndsAt === null ? null : Number(read.status.windowEndsAt),
    windowBuys: read.windowBuys === null ? null : Number(read.windowBuys),
    turnBuckets: read.terms.turnBuckets === null ? null : Number(read.terms.turnBuckets),
    turnEndsAt:
      read.terms.turnBuckets === null || read.terms.turnBuckets === 0n || read.status.turnEndsAt === null
        ? null
        : Number(read.status.turnEndsAt),
  };
  return mine === false ? { kind: "someone-else", ...figures } : { kind: "active", ...figures };
}

/**
 * Why a buy triggered now would not go through, as a sentence for the card,
 * or null when a read says it would.
 *
 * Whether is `whyNotNow`'s (@spdex/vault) to say, as it is for Buy now;
 * this only says why in words a person reads. `whyNotNow` words it for a
 * log — an ISO timestamp in chain time,
 * "its oracle pool is too thin" — and those words reached the card as they
 * were. The cases are its own, in its order. A moment is shown in this
 * device's clock (`deviceTimeOf`), as every other time on the card is.
 */
export function vaultWaitReason(read: VaultState, readAtMs: number): string | null {
  if (whyNotNow(read) === null) return null;
  if (read.closed) return "It's closed.";
  if (read.status.buysLeft === 0n) return "Every buy is done.";
  if (!read.status.funded) return "It doesn't hold enough for its next buy and its buy fee.";
  const next = read.status.nextBuyAt;
  if (next === null) return "No buy is due.";
  const waitingForTheClock = read.chainTime === null ? !read.status.due : next > read.chainTime;
  if (waitingForTheClock) {
    return read.chainTime === null
      ? "Its next buy isn't due yet."
      : `Its next buy isn't due until ${dateTime(deviceTimeOf(Number(next), Number(read.chainTime), readAtMs) * 1000)}.`;
  }
  if (read.quote === null) return "The 10-minute average price can't be read right now, so the vault won't buy.";
  if (read.quote.oracleDepth < VAULT_LIMITS.MIN_ORACLE_DEPTH) {
    return "The market the price is checked against is too thin right now, so the vault won't buy.";
  }
  if (read.quote.spotOut < read.quote.floorOut) {
    const shortBps = ((read.quote.floorOut - read.quote.spotOut) * 10_000n) / read.quote.floorOut;
    const percent = formatNumber(Number(shortBps) / 100, { maximumFractionDigits: 2 });
    return `The price is ${percent}% outside this vault's allowance right now, so the buy waits for the market.`;
  }
  return "No buy is due.";
}

/**
 * Read a plan's vault, as its card shows it, from whichever release's factory
 * vouches for it (`vaultFactories`, or `factories` when given). Never throws:
 * a failure is a state that says so.
 */
export async function readVaultPlan(
  rpc: JsonRpc,
  input: { plan: DcaPlan; chainId: number; account: Address | null; factories?: readonly Address[]; nowMs?: number },
): Promise<VaultPlanState> {
  const { plan } = input;
  if (plan.chainId !== input.chainId) {
    return {
      kind: "unavailable",
      code: "chain",
      reason: `This vault is on ${networkLabel(plan.chainId)}; spDEX is on ${networkLabel(input.chainId)} now.`,
    };
  }
  const factories = input.factories ?? vaultFactories(input.chainId);
  if (factories === null) {
    return { kind: "unavailable", code: "unsupported", reason: unsupportedReason(input.chainId) };
  }
  if (plan.vault === undefined) return { kind: "not-created", note: null };
  try {
    const read = await readVault(rpc, plan.vault.toLowerCase() as Address, { factories });
    return vaultPlanState({ plan, account: input.account, read, readAtMs: input.nowMs ?? Date.now() });
  } catch (error) {
    // The endpoint's own words go to Details: a rate-limit page or a proxy's
    // error comes back as a JSON parse error, which says nothing to a person.
    return {
      kind: "unavailable",
      code: "unreadable",
      reason: "spDEX couldn't read this vault from your connection right now. It tries again every 30 seconds; until then, what the vault holds is unknown.",
      detail: messageOf(error),
    };
  }
}

// ── The card's pill and line ──────────────────────────────────────────────

// ── The card's figures ────────────────────────────────────────────────────

/**
 * A moment in chain time as this device's clock would read it: the gap to
 * chain time now, carried over. For showing a time — "Tue 14:05" — to a
 * person whose clock may be days from the chain's (the local fork's is).
 */
export function deviceTimeOf(chainSeconds: number, chainNowSeconds: number, nowMs: number): number {
  return Math.floor(nowMs / 1000) + (chainSeconds - chainNowSeconds);
}

// ── Vaults on chain no plan points at ─────────────────────────────────────

/**
 * The id a vault gets when it is added back to the plans: from its address,
 * so the same vault can't be added twice. A second click, or a second tab,
 * is refused as a plan that already exists rather than making two cards that
 * point at one vault.
 */
export function vaultPlanId(vault: Address): string {
  return `vault-${vault.toLowerCase().slice(2, 12)}`;
}

/**
 * The plan a vault on chain describes: what "Add back to my plans" writes, and
 * what closing it is checked against, since the vault Guard holds every vault
 * transaction to a plan that points at its vault.
 *
 * Every figure is the vault's own. Its terms are fixed in its code, so a plan
 * rebuilt from them agrees with the vault by construction, and its card shows
 * no difference. It is paused, as every vault plan is, because its vault runs
 * it rather than this tab. Two things a vault holds have no field in a plan
 * (the price allowance and the buy fee); the card reads both from the
 * vault, as it does for any vault plan.
 */
export function planFromVault(input: { vault: Address; terms: VaultTerms; chainId: number }): DcaPlan {
  return {
    id: vaultPlanId(input.vault),
    chainId: input.chainId,
    sell: NATIVE_TOKEN,
    buy: lower(input.terms.tokenOut),
    amountPerBuy: input.terms.amountPerBuy.toString(),
    intervalSeconds: Number(input.terms.interval),
    maxBuys: Number(input.terms.maxBuys),
    startAt: Number(input.terms.startAt),
    vault: lower(input.vault),
  };
}

// ── A reset, an import or a shared link ───────────────────────────────────

// ── Where a vault came from ───────────────────────────────────────────────

/**
 * The claim the vault Guard proves a vault by: its address, owner and terms
 * as read, its release, and the factory nonce it was created with, found by
 * predicting each one below the owner's count on that release's factory
 * (`findVaultNonce`). The factory is the one that vouched for it when read
 * (`VaultState.factory`), else the one its release has on mainnet; the release
 * is the read's, else that factory's, else the newest built from the source
 * its terms are shaped as. Null when the terms are not that release's
 * source's shape, or none puts a vault with those terms at that address: it is
 * not that factory's vault for that owner, and the Guard would refuse it anyway.
 */
export async function vaultClaim(
  rpc: JsonRpc,
  state: Pick<VaultState, "address" | "owner" | "terms"> & Partial<Pick<VaultState, "factory" | "release">>,
): Promise<VaultClaim | null> {
  const vouching = state.factory ? lower(state.factory) : null;
  const release = state.release ?? (vouching === null ? null : releaseOfFactory(vouching)) ?? releaseOfTerms(state.terms);
  const factory = vouching ?? lower(factoryOfRelease(release));
  // The vouching factory is the release's own, and the terms its source's
  // shape, or something is wrong with the read.
  if (releaseOfFactory(factory) !== null && releaseOfFactory(factory) !== release) return null;
  if (sourceOfTerms(state.terms) !== sourceOfRelease(release).id) return null;
  const below = await readVaultNonce(rpc, factory, state.owner);
  const nonce = findVaultNonce({ factory, owner: state.owner, terms: state.terms, vault: state.address, below });
  return nonce === null ? null : { address: state.address, owner: state.owner, nonce, terms: state.terms, release };
}

// ── The four transactions ─────────────────────────────────────────────────

const lower = (address: string): Address => address.toLowerCase() as Address;

/**
 * Creating the plan's vault, funded with `value` wei in the same transaction
 * (up to `vaultBudget`; 0 creates it empty), and the address it will land at.
 * `nonce` is the factory's count for the account (`readVaultNonce`) and
 * `nowSeconds` chain time: the Guard predicts the address from the one and
 * judges the start by the other.
 */
export function createVaultTx(input: {
  chainId: number;
  account: Address;
  plan: DcaPlan;
  terms: VaultPlan;
  nonce: bigint;
  nowSeconds: bigint;
  value: bigint;
  factory: Address;
  deployment?: FactoryDeployment;
}): { tx: VaultTxPlan; vault: Address } {
  const account = lower(input.account);
  const deployment = input.deployment ?? MAINNET_DEPLOYMENT;
  const market = deployment.markets[Number(input.terms.marketIndex)];
  if (!market) throw new Error(`the vault factory has no market ${input.terms.marketIndex}`);
  const vault = predictVault({
    factory: input.factory,
    owner: account,
    nonce: input.nonce,
    terms: {
      tokenOut: lower(market.tokenOut),
      pair: lower(market.pair),
      oraclePool: lower(market.oraclePool),
      amountPerBuy: input.terms.amountPerBuy,
      interval: input.terms.interval,
      maxBuys: input.terms.maxBuys,
      startAt: input.terms.startAt,
      keeperReward: input.terms.keeperReward,
      maxSlippageBps: input.terms.maxSlippageBps,
      communityWindow: input.terms.communityWindow,
      turnBuckets: input.terms.turnBuckets,
    },
  });
  return {
    vault,
    tx: {
      version: 1,
      intent: {
        version: 1,
        action: "create",
        chainId: input.chainId,
        account,
        plan: input.plan,
        terms: input.terms,
        nonce: input.nonce,
        nowSeconds: input.nowSeconds,
      },
      calls: [{ to: lower(input.factory), data: encodeCreateVault(input.terms), value: input.value }],
    },
  };
}

/** Funding a vault with `value` wei: at most `fundingRoom`, which the Guard recomputes. */
export function fundVaultTx(input: {
  chainId: number;
  account: Address;
  plan: DcaPlan;
  claim: VaultClaim;
  buysDone: bigint;
  wethBalance: bigint;
  value: bigint;
}): VaultTxPlan {
  return {
    version: 1,
    intent: {
      version: 1,
      action: "fund",
      chainId: input.chainId,
      account: lower(input.account),
      plan: input.plan,
      vault: input.claim,
      buysDone: input.buysDone,
      wethBalance: input.wethBalance,
    },
    calls: [{ to: input.claim.address, data: encodeFund(), value: input.value }],
  };
}

/** Closing a vault: everything it holds goes back to its owner, as ether. */
export function closeVaultTx(input: { chainId: number; account: Address; plan: DcaPlan; claim: VaultClaim }): VaultTxPlan {
  return {
    version: 1,
    intent: { version: 1, action: "close", chainId: input.chainId, account: lower(input.account), plan: input.plan, vault: input.claim },
    calls: [{ to: input.claim.address, data: encodeClose(), value: 0n }],
  };
}

/**
 * Triggering a due buy, Buy now: the owner is held to receive at least
 * `floorOut`, and the buy fee goes back to the owner. A vault whose source
 * takes `rewardTo` (v2 on) is sent `execute(owner)`, which its community window
 * and its turns never refuse; a v1 vault `execute()`, which pays whoever sends
 * it — the owner, who is the only one the card offers Buy now to
 * (`encodeTrigger`).
 */
export function triggerVaultTx(input: {
  chainId: number;
  account: Address;
  plan: DcaPlan;
  claim: VaultClaim;
  floorOut: bigint;
}): VaultTxPlan {
  const account = lower(input.account);
  const owner = lower(input.claim.owner);
  return {
    version: 1,
    intent: {
      version: 1,
      action: "trigger",
      chainId: input.chainId,
      account,
      plan: input.plan,
      vault: input.claim,
      floorOut: input.floorOut,
      rewardTo: featuresOf(input.claim.release).executeTakesRewardTo ? owner : account,
    },
    calls: [{ to: input.claim.address, data: encodeTrigger({ release: input.claim.release, owner }), value: 0n }],
  };
}

// ── Sending ───────────────────────────────────────────────────────────────

/** The part of the Engine the transactions need. */
export type VaultEngine = Pick<Engine, "checkVault" | "vaultFactory" | "rpc">;

/** The Guard refused a vault transaction. Nothing was sent. */
export class VaultTxRefused extends Error {
  readonly codes: string[];
  readonly violations: GuardViolation[];
  /** The vault's own refusal, in words, when a simulation reverted with one. */
  readonly vaultReason: string | null;
  constructor(readonly verdict: GuardVerdict) {
    const all = [...verdict.violations, ...verdict.warnings];
    const codes = [...new Set(all.map((v) => v.code))];
    const first = all[0]?.message;
    const reverted = all.find((v) => v.code === "SIMULATION_REVERTED");
    const vaultReason = reverted === undefined ? null : revertText(reverted.message);
    super(
      `the safety check refused this vault transaction (${codes.join(", ") || "no reason given"})` +
        (first ? `: ${first}` : "") +
        ". Nothing was sent.",
    );
    this.name = "VaultTxRefused";
    this.codes = codes;
    this.violations = all;
    this.vaultReason = vaultReason;
  }
}

/**
 * A vault transaction was sent and then did not succeed: it reverted, or was
 * not seen confirming in time (and may still land). The hash is what to look
 * for; the message is the confirmation's own.
 */
export class VaultTxFailed extends Error {
  readonly code?: number;
  constructor(
    readonly hash: Hex,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "VaultTxFailed";
  }
}

/** A step of a vault transaction, for the card's status line. */
export interface VaultStep {
  phase: "check" | "send" | "confirm";
  label: string;
}

export interface VaultHooks {
  onStep?(step: VaultStep): void;
  /** The hash as soon as the wallet gives it, before its confirmation is awaited. */
  onSent?(hash: Hex): void | Promise<void>;
}

interface Receipt {
  status?: string;
  logs?: RawLog[];
}

/**
 * What the card says about a vault transaction the Guard let through
 * `unverified`, or null for a verified one.
 *
 * Only a close or a buy gets here: they send no ether, so they may be signed
 * when the service can't test-run one.
 */
export function vaultCheckNote(verdict: GuardVerdict): string | null {
  if (verdict.level !== "unverified") return null;
  if (verdict.warnings.some((w) => w.code === "SIMULATION_UNAVAILABLE")) return "Not checked: the safety check couldn't run in advance.";
  return null;
}

/**
 * Check a vault transaction, send it from the owner's wallet, and wait for
 * it: its hash and the logs it emitted.
 *
 * Signed only on a signable verdict for exactly the account that sends. One
 * that sends ether must also be `verified`: the Guard already refuses it
 * otherwise, and saying it twice costs nothing where a mistake would cost the
 * ether (see packages/guard/src/vault.ts).
 */
export async function sendVaultTx(
  tx: VaultTxPlan,
  deps: { engine: Pick<Engine, "checkVault">; sender: TxSender; rpc: JsonRpc; sendLabel: string } & VaultHooks,
): Promise<{ hash: Hex; logs: RawLog[]; verdict: GuardVerdict }> {
  const call = tx.calls[0];
  if (tx.calls.length !== 1 || call === undefined) throw new Error("a vault transaction is exactly one call");
  if (deps.sender.account.toLowerCase() !== tx.intent.account.toLowerCase()) {
    throw new Error(`the connected wallet is ${deps.sender.account}, not ${tx.intent.account}, which this was checked for`);
  }
  deps.onStep?.({ phase: "check", label: "Running the safety check…" });
  const verdict = await deps.engine.checkVault(tx);
  if (!verdict.signable) throw new VaultTxRefused(verdict);
  if (call.value > 0n && verdict.level !== "verified") throw new VaultTxRefused({ ...verdict, level: "rejected", signable: false });

  const note = vaultCheckNote(verdict);
  deps.onStep?.({ phase: "send", label: note === null ? deps.sendLabel : `${note} ${deps.sendLabel}` });
  // The chain goes with the call, so a wallet switched to another network
  // while the check ran is refused before it signs (`SendableCall.chainId`).
  // A buy carries Buy now's gas floor: its estimate describes the pool as
  // it is now, and a trade landing on the pool first puts the buy on a path
  // about 57,000 gas dearer, more than an estimate's 20% covers — it would
  // run out of gas and still cost its fee (`KEEPER_MIN_EXECUTE_GAS_LIMIT`).
  const sent = await deps.sender.send({
    to: call.to,
    data: call.data,
    value: call.value,
    chainId: tx.intent.chainId,
    ...(tx.intent.action === "trigger" ? { gasFloor: KEEPER_MIN_EXECUTE_GAS_LIMIT } : {}),
  });
  const sentHash = sent.hash.toLowerCase() as Hex;
  await deps.onSent?.(sentHash);
  deps.onStep?.({ phase: "confirm", label: "Waiting for the network…" });
  // The hash that was mined: a wallet's "Speed up" replaces the one sent.
  let hash: Hex;
  try {
    hash = (await confirmTransaction(sentHash, deps.sender.confirm)).toLowerCase() as Hex;
  } catch (error) {
    throw new VaultTxFailed(sentHash, error);
  }
  let logs: RawLog[] = [];
  try {
    const receipt = (await deps.rpc("eth_getTransactionReceipt", [hash])) as Receipt | null;
    logs = receipt?.logs ?? [];
  } catch {
    // Confirmed, and its logs unreadable for a moment: the caller reads the
    // vault itself, which is where its figures come from anyway.
  }
  return { hash, logs, verdict };
}

export interface VaultOpDeps extends VaultHooks {
  engine: VaultEngine;
  /** The owner's wallet (`walletSender`): a person confirms each transaction. */
  sender: TxSender;
  chainId: number;
}

/**
 * Create the plan's vault and fund it in one transaction.
 *
 * Reads chain time and the account's factory nonce, predicts where the vault
 * will land, hands that to `onPrepared` — the caller records it before
 * anything is sent, so a tab closed mid-creation leaves an address to look
 * for — then checks, sends and confirms. The address returned is the one the
 * factory announced in the receipt: record that one, since a plan's vault can
 * be written only once.
 *
 * `vault` is null when the receipt's logs couldn't be read, or named no vault
 * for this owner. The prediction is not a stand-in for it: it was made from a
 * nonce read before the wallet was asked, and the same account creating a
 * vault from another tab or device in between moves this one to the next
 * nonce's address. Recorded, a guess would point the plan for good at an
 * address with no code and leave the real vault untracked. The caller keeps
 * the creation (with its hash) instead, and `settleCreation` confirms it from
 * the code at the address or the receipt, as it does for a tab that closed.
 */
export async function createVault(
  deps: VaultOpDeps & {
    onPrepared?(prepared: { vault: Address; nonce: bigint }): void | Promise<void>;
  },
  input: { plan: DcaPlan; choices: VaultChoices; fund: bigint },
): Promise<{ vault: Address | null; hash: Hex; verdict: GuardVerdict }> {
  const rpc = deps.engine.rpc;
  const factory = deps.engine.vaultFactory;
  const account = lower(deps.sender.account);
  const deployment = vaultDeployment(deps.chainId);
  if (deployment === null) throw new Error(`vaults aren't offered on ${networkLabel(deps.chainId)}`);
  if (factory !== lower(factoryAddress(deployment))) throw new Error("the engine's vault factory isn't this chain's");
  const [clock, nonce] = await Promise.all([readChainClock(rpc), readVaultNonce(rpc, factory, account)]);
  const terms = vaultPlanOf(input.plan, input.choices);
  const { tx, vault } = createVaultTx({
    chainId: deps.chainId,
    account,
    plan: input.plan,
    terms,
    nonce,
    nowSeconds: BigInt(clock.seconds),
    value: input.fund,
    factory,
    deployment,
  });
  await deps.onPrepared?.({ vault, nonce });
  const sent = await sendVaultTx(tx, {
    ...deps,
    rpc,
    sendLabel:
      input.fund > 0n ? "Confirm creating and funding the vault in your wallet…" : "Confirm creating the vault in your wallet…",
  });
  const created = vaultsCreatedBy(factory, sent.logs).filter((event) => event.owner === account);
  return { vault: created.length === 1 ? created[0]!.vault : null, hash: sent.hash, verdict: sent.verdict };
}

/**
 * Read a plan's vault fresh and prove where it came from, for a transaction
 * about to be built on it. Throws a sentence when there is nothing to build
 * on.
 */
async function freshVault(engine: VaultEngine, plan: DcaPlan): Promise<{ state: VaultState; claim: VaultClaim }> {
  if (plan.vault === undefined) throw new Error("This plan has no vault yet.");
  const state = await readVault(engine.rpc, lower(plan.vault), { factories: vaultFactories(plan.chainId) ?? listedFactories() });
  if (state === null) throw new Error(`There's no vault at ${plan.vault}. Nothing was sent.`);
  const claim = await vaultClaim(engine.rpc, state);
  if (claim === null) {
    throw new Error(`${plan.vault} isn't a vault spDEX's factory made for its owner on these terms. Nothing was sent.`);
  }
  return { state, claim };
}

/**
 * Fund the plan's vault with `amount` wei, or with everything its remaining
 * buys and their buy fees still need when `amount` is left out.
 */
export async function fundVault(deps: VaultOpDeps, input: { plan: DcaPlan; amount?: bigint }): Promise<{ hash: Hex; amount: bigint }> {
  const account = lower(deps.sender.account);
  const { state, claim } = await freshVault(deps.engine, input.plan);
  if (state.owner !== account) throw new Error(`Only the vault's owner, ${state.owner}, can fund it. Nothing was sent.`);
  if (state.closed) throw new Error("The vault is closed; a closed vault can't be funded. Nothing was sent.");
  const room = fundingRoom(state);
  if (room === 0n) throw new Error("The vault already holds what its remaining buys and their buy fees need. Nothing was sent.");
  const amount = input.amount ?? room;
  if (amount <= 0n || amount > room) {
    throw new Error(`The vault can take at most ${ethText(room, 6)} ETH more right now. Nothing was sent.`);
  }
  const tx = fundVaultTx({
    chainId: deps.chainId,
    account,
    plan: input.plan,
    claim,
    buysDone: state.buysDone,
    wethBalance: state.status.wethBalance,
    value: amount,
  });
  const sent = await sendVaultTx(tx, { ...deps, rpc: deps.engine.rpc, sendLabel: "Confirm funding the vault in your wallet…" });
  return { hash: sent.hash, amount };
}

/**
 * Close the plan's vault: everything it holds comes back to the owner, as
 * ether (or as WETH when the owner can't take ether). The only stop a vault
 * has. `returned` is what the vault announced it sent, or null when its
 * receipt couldn't be read.
 */
export async function closeVault(
  deps: VaultOpDeps,
  input: { plan: DcaPlan },
): Promise<{ hash: Hex; returned: bigint | null; note: string | null }> {
  const account = lower(deps.sender.account);
  const { state, claim } = await freshVault(deps.engine, input.plan);
  if (state.owner !== account) throw new Error(`Only the vault's owner, ${state.owner}, can close it. Nothing was sent.`);
  if (state.closed) throw new Error("The vault is already closed. Nothing was sent.");
  const tx = closeVaultTx({ chainId: deps.chainId, account, plan: input.plan, claim });
  const sent = await sendVaultTx(tx, { ...deps, rpc: deps.engine.rpc, sendLabel: "Confirm closing the vault in your wallet…" });
  const closed = sent.logs.map(decodeVaultEvent).find((event) => event?.name === "Closed" && event.emitter === state.address);
  return { hash: sent.hash, returned: closed?.name === "Closed" ? closed.amount : null, note: vaultCheckNote(sent.verdict) };
}

/**
 * Trigger the plan's due buy from the connected wallet, the vault's owner's,
 * which the buy fee comes back to: named as who is paid on a v2 vault, any
 * moment the buy is due, its community window included; the caller, which
 * the owner is, on a v1 vault. Refused, with the vault's own reason, unless a
 * read says it would go through now, and by the Guard unless the wallet is the
 * owner's. `received` and `reward` are what the vault announced, or null when
 * its receipt couldn't be read.
 */
export async function triggerVault(
  deps: VaultOpDeps,
  input: { plan: DcaPlan },
): Promise<{ hash: Hex; received: bigint | null; reward: bigint | null; note: string | null }> {
  const account = lower(deps.sender.account);
  const { state, claim } = await freshVault(deps.engine, input.plan);
  const why = vaultWaitReason(state, Date.now());
  if (why !== null) throw new Error(`The vault won't buy right now. ${why} Nothing was sent.`);
  if (state.quote === null) throw new Error("The vault's price reference can't answer right now. Nothing was sent.");
  const tx = triggerVaultTx({ chainId: deps.chainId, account, plan: input.plan, claim, floorOut: state.quote.floorOut });
  const sent = await sendVaultTx(tx, { ...deps, rpc: deps.engine.rpc, sendLabel: "Confirm the buy in your wallet…" });
  const bought = sent.logs.map(decodeVaultEvent).find((event) => event?.name === "Bought" && event.emitter === state.address);
  return {
    hash: sent.hash,
    received: bought?.name === "Bought" ? bought.amountOut : null,
    reward: bought?.name === "Bought" ? bought.reward : null,
    note: vaultCheckNote(sent.verdict),
  };
}

// ── A vault's refusals, in words ──────────────────────────────────────────

/**
 * A vault or factory error, as a sentence, or null for one that is neither's
 * (an out-of-gas, a pool's own revert) — the caller shows the raw message then.
 */
export function vaultErrorText(error: { name: string; args: readonly unknown[] } | null): string | null {
  if (error === null) return null;
  const terms = termsProblemText(error.name);
  if (terms !== undefined) return terms;
  switch (error.name) {
    case "TooSoon":
    case "NotStarted":
      return "The vault's next buy isn't due yet.";
    case "NoBuysLeft":
      return "Every buy this vault was set up for is done.";
    case "VaultClosed":
      return "The vault is closed.";
    case "InsufficientBalance":
      return "The vault doesn't hold enough for its next buy and its buy fee.";
    case "OracleTooThin":
      return "The market the price is checked against is too thin right now, so the vault won't buy.";
    case "PriceBelowFloor":
      return "The price is outside this vault's allowance right now, so it won't buy. It waits for the market.";
    case "DeliveredShort":
      return "The token delivered less than the market sent, so the vault refused the buy.";
    case "Unauthorized":
      return "Only the vault's owner can do that.";
    case "FullyFunded":
      return "The vault already holds what its remaining buys need.";
    case "NothingToFund":
      return "Nothing was sent to fund the vault.";
    case "UnknownMarket":
      return termsProblemText("UnknownMarket")!;
    case "NotEligible":
      return "Inside its community window, a buy's fee can be paid only to a community keeper (an account proven to hold 690 SPX) or the vault's owner.";
    case "BadRewardTo":
      return "A buy's fee can't be paid to that address.";
    default:
      return null;
  }
}

/** The vault's reason inside a revert message, when the message carries its data. */
export function revertText(message: string): string | null {
  const data = /0x[0-9a-fA-F]{8,}/.exec(message)?.[0];
  return data === undefined ? null : vaultErrorText(decodeVaultError(data));
}

// ── History ───────────────────────────────────────────────────────────────

export interface VaultHistoryEntry {
  kind: "bought" | "funded" | "closed";
  hash: Hex;
  blockNumber: bigint;
  logIndex: number;
  /** Unix seconds (chain time) of its block; null when that couldn't be read. */
  at: number | null;
  /**
   * A buy: WETH in, tokens delivered to the owner, who called `execute`
   * (`keeper`: an account, the owner, or a batcher) and what the buy fee was.
   */
  amountIn?: bigint;
  amountOut?: bigint;
  keeper?: Address;
  reward?: bigint;
  /** A buy: which source's `Bought` it is laid out as, which says whether it paid `rewardTo` or its caller. */
  source?: SourceId;
  /**
   * A buy: who was paid its buy fee — the `rewardTo` its trigger named (v2 on),
   * or the caller (v1, which pays whoever calls: the same as `keeper`).
   */
  rewardTo?: Address;
  /** A buy: when it fell due, unix seconds, chain time (v2); null for v1, which never logged it. */
  dueSince?: number | null;
  /** A buy: the vault's community window, seconds (v2); null for v1, or when the reader wasn't told it. */
  communityWindow?: number | null;
  /** A funding or a closing: the amount, wei. */
  amount?: bigint;
}

export interface VaultHistory {
  /** Newest first. */
  entries: VaultHistoryEntry[];
  /** The blocks the logs were read over. */
  fromBlock: bigint;
  toBlock: bigint;
  /** Buys the vault counts that these logs don't show: 0 when every buy is here. */
  missingBuys: number;
  /** Why the history is partial, as a sentence; null when it isn't. */
  note: string | null;
}

/**
 * The topics a vault's history is read with: every source's `Bought` (v2's
 * carries `rewardTo` and `dueSince`, so its signature, and its topic, differ
 * from v1's), and `Funded` and `Closed`, which are the same in all. From
 * @spdex/vault's `vaultTopicsOf`, never copied by hand: a v2 buy read with
 * v1's topic alone would be filtered out by the endpoint, and every v2 buy
 * reported "not shown".
 */
const EVENT_TOPICS = [...new Set([...vaultTopicsOf("Bought"), ...vaultTopicsOf("Funded"), ...vaultTopicsOf("Closed")])];

/**
 * Log windows to try, widest first. Hosted endpoints cap `eth_getLogs`
 * ranges — some at ten blocks — so the reader steps down on a refusal, as
 * the pool statistics' volume reader does.
 */
const HISTORY_WINDOWS = [10_000n, 2_000n, 500n, 100n, 10n];

/** The most log queries one history read makes; past that, earlier buys are "not shown". */
export const MAX_HISTORY_QUERIES = 20;

/** Blocks whose times are looked up for the newest entries; older ones show no date. */
const MAX_TIMED_BLOCKS = 20;

/**
 * A vault's history from its own `Bought`, `Funded` and `Closed` logs, best
 * effort, newest first.
 *
 * Read backwards from the latest block in windows the endpoint accepts, and
 * stopped as soon as every buy the vault counts (`buysDone`) has been found —
 * so the usual read is one query — or at the vault's start, before which no
 * buy can be, or after `MAX_HISTORY_QUERIES`. Buys still not found are
 * reported as missing ("earlier buys not shown"), never guessed at: the vault's
 * own totals stay the figures to trust.
 *
 * The start is turned into a block only on Ethereum, which makes at most one
 * block a 12-second slot, so a block counted back that way is never later
 * than the first one after the start. Nowhere else is there such a bound: a
 * local fork mines a block per transaction and stamps several with the same
 * second, so a bound worked out from time (one block a second, as this once
 * assumed) can land above the buy it was meant to reach, and the card then
 * said a buy it holds was "not shown". There the walk is bounded by
 * `MAX_HISTORY_QUERIES` alone.
 *
 * Buys of every release are read. Each says who was paid (`rewardTo`) and,
 * from v2 on, when it fell due; with the vault's `owner` and `communityWindow` (from a
 * read of the vault) each also says who made it (`maker`, `buyMaker`): its
 * owner, a community keeper inside the window, anyone after it, the fee
 * returned to the owner by someone else, or, for v1, a keeper. Without them,
 * or without its block's time, a buy's maker is null: unknown, never guessed.
 */
export async function readVaultHistory(
  rpc: JsonRpc,
  input: {
    vault: Address;
    buysDone: number;
    startAt: number;
    chainId: number;
    maxQueries?: number;
    /** The vault's community window, seconds (`VaultTerms.communityWindow`): null for v1. */
    communityWindow?: bigint | null;
  },
): Promise<VaultHistory> {
  const vault = lower(input.vault);
  const head = BigInt((await rpc("eth_blockNumber", [])) as string);
  let lowest = 0n;
  if (input.chainId === 1) {
    const headBlock = (await rpc("eth_getBlockByNumber", [`0x${head.toString(16)}`, false])) as { timestamp?: string } | null;
    const headTime = headBlock?.timestamp ? Number(BigInt(headBlock.timestamp)) : null;
    const sinceStart = headTime === null ? null : BigInt(Math.max(0, Math.ceil((headTime - input.startAt) / 12)) + 1);
    lowest = sinceStart === null ? 0n : head > sinceStart ? head - sinceStart : 0n;
  }

  const entries: VaultHistoryEntry[] = [];
  let bought = 0;
  let to = head;
  let from = head + 1n;
  let windowIndex = 0;
  let queries = 0;
  let answered = 0;
  let refusal: string | null = null;
  const maxQueries = input.maxQueries ?? MAX_HISTORY_QUERIES;

  // At least one answered query, for a funding or a closing since the start;
  // then on only while buys are missing.
  while ((answered === 0 || bought < input.buysDone) && to >= lowest && queries < maxQueries) {
    const window = HISTORY_WINDOWS[windowIndex]!;
    const start = to + 1n > window ? to + 1n - window : 0n;
    const low = start < lowest ? lowest : start;
    queries += 1;
    let logs: (RawLog & { blockNumber?: string; transactionHash?: string; logIndex?: string })[];
    try {
      logs = (await rpc("eth_getLogs", [
        { address: vault, fromBlock: `0x${low.toString(16)}`, toBlock: `0x${to.toString(16)}`, topics: [EVENT_TOPICS] },
      ])) as typeof logs;
    } catch (error) {
      if (windowIndex + 1 < HISTORY_WINDOWS.length) {
        windowIndex += 1;
        continue;
      }
      refusal = messageOf(error);
      break;
    }
    answered += 1;
    for (const log of logs) {
      const event = decodeVaultEvent(log);
      if (event === null || event.emitter !== vault || !log.blockNumber || !log.transactionHash) continue;
      const base = {
        hash: log.transactionHash.toLowerCase() as Hex,
        blockNumber: BigInt(log.blockNumber),
        logIndex: log.logIndex ? Number(BigInt(log.logIndex)) : 0,
        at: null,
      };
      if (event.name === "Bought") {
        bought += 1;
        entries.push({
          ...base,
          kind: "bought",
          amountIn: event.amountIn,
          amountOut: event.amountOut,
          keeper: event.keeper,
          reward: event.reward,
          source: event.source,
          rewardTo: event.rewardTo,
          dueSince: event.dueSince === null ? null : Number(event.dueSince),
          communityWindow:
            SOURCES[event.source].features.communityWindow && input.communityWindow != null ? Number(input.communityWindow) : null,
        });
      } else if (event.name === "Funded") {
        entries.push({ ...base, kind: "funded", amount: event.amount });
      } else if (event.name === "Closed") {
        entries.push({ ...base, kind: "closed", amount: event.amount });
      }
    }
    from = low;
    if (low === 0n) break;
    to = low - 1n;
  }

  entries.sort((a, b) => (a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber > b.blockNumber ? -1 : 1));
  const blocks = [...new Set(entries.map((e) => e.blockNumber))].slice(0, MAX_TIMED_BLOCKS);
  const times = new Map<bigint, number>();
  await Promise.all(
    blocks.map(async (block) => {
      try {
        const read = (await rpc("eth_getBlockByNumber", [`0x${block.toString(16)}`, false])) as { timestamp?: string } | null;
        if (read?.timestamp) times.set(block, Number(BigInt(read.timestamp)));
      } catch {
        // Its row shows no date: unknown, not a guess.
      }
    }),
  );
  for (const entry of entries) entry.at = times.get(entry.blockNumber) ?? null;

  const missingBuys = Math.max(0, input.buysDone - bought);
  let note: string | null = null;
  if (missingBuys > 0) {
    const shown = `${formatCount(bought)} of its ${formatCount(input.buysDone)} buys`;
    note =
      refusal !== null
        ? `Earlier buys not shown: your connection wouldn't serve the vault's older logs (${refusal}). This shows ${shown}; the totals above count every buy.`
        : `Earlier buys not shown: spDEX read the vault's logs back to block ${from.toString()}, which holds ${shown}. The totals above count every buy.`;
  }
  return { entries, fromBlock: from > head ? head : from, toBlock: head, missingBuys, note };
}

// ── Remembering a creation ────────────────────────────────────────────────

/**
 * A vault creation this browser started: where the vault will land and the
 * transaction that makes it, recorded before anything is sent. A plan's vault
 * can be written into the config only once and only from what the chain
 * shows, so this is how a tab closed mid-creation — or a wallet whose answer
 * was lost — still finds the vault afterwards instead of offering to create a
 * second one.
 */
export interface VaultCreation {
  owner: Address;
  /** The predicted address: where the factory puts this owner's vault for this nonce and these terms. */
  vault: Address;
  /**
   * The factory it was sent to, lowercase: the one its receipt's `VaultCreated`
   * is read from. Absent from a creation recorded before releases were told
   * apart; every release's factory is asked then.
   */
  factory?: Address;
  nonce: string;
  /** The creation's hash, once the wallet gave one. */
  hash: Hex | null;
  /** Device time it was recorded, ms. */
  at: number;
}

/**
 * How long a creation nobody can find is still treated as on its way: a
 * wallet may broadcast through a node of its own, and the transaction reach
 * this endpoint's view only later.
 */
export const CREATION_GRACE_MS = 30 * 60_000;

export type CreationOutcome =
  /** The vault is there, the factory's, the owner's and on the plan's terms: record it. */
  | { kind: "created"; vault: Address }
  /** Not seen yet, and may still land. */
  | { kind: "pending" }
  /** It will not land: reverted, or gone past the grace with no trace. `note` says which. */
  | { kind: "failed"; note: string };

/**
 * What became of a creation this browser started. The vault's code at the
 * predicted address settles it — the address commits to the factory, the
 * owner and every term, so a vault there is this creation's — then the
 * transaction's receipt, then time.
 *
 * The receipt is read for the factory the creation was sent to
 * (`creation.factory`); a creation recorded without one, before releases were
 * told apart, is looked for under every release's factory (`factories`, by
 * default all of them), so one under way when the app moved to v2 still
 * settles.
 */
export async function settleCreation(
  rpc: JsonRpc,
  input: { plan: DcaPlan; creation: VaultCreation; factories?: readonly Address[]; nowMs: number },
): Promise<CreationOutcome> {
  const { creation, plan } = input;
  const vault = lower(creation.vault);
  const factories = creation.factory !== undefined ? [lower(creation.factory)] : (input.factories ?? listedFactories());
  if (((await rpc("eth_getCode", [vault, "latest"])) as string) !== "0x") {
    const state = await readVault(rpc, vault, { factories });
    if (state !== null && state.fromFactory === true && state.owner === lower(creation.owner) && vaultTermsMismatches(plan, state.terms).length === 0) {
      return { kind: "created", vault };
    }
    return { kind: "failed", note: `Something other than this plan's vault is at ${vault}, so spDEX didn't record it.` };
  }
  if (creation.hash !== null) {
    const receipt = (await rpc("eth_getTransactionReceipt", [creation.hash])) as Receipt | null;
    if (receipt?.status !== undefined) {
      if (BigInt(receipt.status) === 0n) {
        return { kind: "failed", note: "The last attempt to create the vault failed on chain; only its network fee was spent. Create it again." };
      }
      const made = factories
        .flatMap((factory) => vaultsCreatedBy(factory, receipt.logs ?? []))
        .find((event) => event.owner === lower(creation.owner));
      if (made !== undefined) return { kind: "created", vault: made.vault };
    }
    const known = await Promise.resolve(rpc("eth_getTransactionByHash", [creation.hash])).catch(() => null);
    if (known != null) return { kind: "pending" };
  }
  if (input.nowMs - creation.at < CREATION_GRACE_MS) return { kind: "pending" };
  // Not "it never reached the network": a transaction sent through a wallet's
  // own private service, or stuck unseen in a queue, can land after this —
  // and a retry then makes a second funded vault. What is known is what
  // this endpoint shows, and that is what the note says.
  return {
    kind: "failed",
    note:
      "spDEX hasn't seen the last attempt to create this vault in 30 minutes, and your connection doesn't know its transaction. " +
      "It most likely never went out. If your wallet shows it as sent or pending, wait for it rather than creating a second vault.",
  };
}

function messageOf(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.length > 160 ? `${raw.slice(0, 160)}…` : raw;
}

// Re-exported so the UI has one import for a vault's figures.
export { FACTORY_LIMITS, KEEPER_MIN_EXECUTE_GAS_LIMIT, VAULT_EVENT_TOPICS, VAULT_LIMITS, describeMarketGap } from "@spdex/vault";
export type { VaultAvailability, VaultRelease, VaultState, VaultTerms } from "@spdex/vault";
export type { VaultTermsMismatch } from "@spdex/guard";
