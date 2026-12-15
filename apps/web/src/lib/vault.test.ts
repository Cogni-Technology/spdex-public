/**
 * Vault plans in the app: every pure piece of vault.ts, pinned — chain time,
 * the terms and what they cost, whether a vault can be offered, what a read
 * of a vault means for its card, the four transactions (each checked against
 * the vault Guard's own static layer, so the builders and the Guard cannot
 * drift apart), sending, the history's narrowing and its honesty about what
 * it did not find, and the record of a creation under way.
 *
 * Nothing here touches a network: every endpoint is a script. What the chain
 * actually says about a vault is `test/integration/vault.test.ts`'s to prove.
 */

import { describe, expect, it, vi } from "vitest";
import { NATIVE_TOKEN, TOKENS, type JsonRpc, type PreparedFees } from "@spdex/chain";
import type { Address, DcaPlan, GuardVerdict, Hex } from "@spdex/core";
import { runVaultChecks } from "@spdex/guard";
import {
  MAINNET_DEPLOYMENT,
  MAINNET_REGISTRY,
  V1_MAINNET_FACTORY,
  buyFee,
  decodeVaultEvent,
  encodeClose,
  encodeCreateVault,
  encodeExecute,
  encodeExecuteV1,
  encodeFund,
  factoryAddress,
  predictVault,
  termsOfPlan,
  v1BuyFee,
  type VaultAvailability,
  type VaultState,
  type VaultTerms,
} from "@spdex/vault";
import type { TxSender } from "./senders.js";
import {
  CREATION_GRACE_MS,
  DEFAULT_VAULT_SLIPPAGE_BPS,
  MIN_VAULT_BUY_WEI,
  VAULT_EVENT_TOPICS,
  VAULT_GAS,
  VaultTxRefused,
  chainNow,
  closeVaultTx,
  createVaultTx,
  feePerGasNow,
  fundVaultTx,
  readChainClock,
  readVaultHistory,
  readVaultPlan,
  readVaultSupport,
  revertText,
  sendVaultTx,
  vaultCheckNote,
  settleCreation,
  triggerVaultTx,
  vaultClaim,
  vaultFactories,
  vaultCosts,
  vaultDeployment,
  vaultErrorText,
  vaultPlanOf,
  vaultPlanProblems,
  vaultPlanState,
  vaultStartAt,
  vaultStartLead,
  VAULT_CREATION_SECONDS,
  vaultSupportFrom,
  createVault,
  planFromVault,
  vaultPlanId,
  type VaultCreation,
} from "./vault.js";

const CHAIN = 690069;
const ETHER = 10n ** 18n;
const GWEI = 10n ** 9n;
const SPX = TOKENS.SPX.address;
const FACTORY = factoryAddress(MAINNET_DEPLOYMENT);
const OWNER = "0x00000000000000000000000000000000000000a1" as Address;
const STRANGER = "0x00000000000000000000000000000000000000b2" as Address;
const MARKET = MAINNET_DEPLOYMENT.markets[0]!;
const AMOUNT = ETHER / 100n;
/**
 * This release's buy fee for AMOUNT (`buyFee`): 126,000 gas at 0.15 gwei
 * (0.0000189 ETH) and 0.25% of the buy (0.000025 ETH), 0.44% of the buy.
 */
const REWARD = 43_900_000_000_000n;
const START = 1_000_000;
/** An hourly plan's default window: a quarter of the interval, 15 minutes. */
const WINDOW = 900n;

const TERMS: VaultTerms = {
  tokenOut: MARKET.tokenOut,
  pair: MARKET.pair,
  oraclePool: MARKET.oraclePool,
  amountPerBuy: AMOUNT,
  interval: 3_600n,
  maxBuys: 5n,
  startAt: BigInt(START),
  keeperReward: REWARD,
  maxSlippageBps: 200n,
  communityWindow: WINDOW,
  turnBuckets: 0n,
};
const NONCE = 3n;
const VAULT = predictVault({ factory: FACTORY, owner: OWNER, nonce: NONCE, terms: TERMS });

/** The same plan as a v1 vault, on v1's frozen factory, with v1's fee and no window. */
const V1_FACTORY = V1_MAINNET_FACTORY;
const V1_TERMS: VaultTerms = { ...TERMS, keeperReward: v1BuyFee(AMOUNT).reward, communityWindow: null, turnBuckets: null };
const V1_VAULT = predictVault({ factory: V1_FACTORY, owner: OWNER, nonce: NONCE, terms: V1_TERMS });

const PLAN: DcaPlan = {
  id: "dca-vault",
  chainId: CHAIN,
  sell: NATIVE_TOKEN,
  buy: SPX,
  amountPerBuy: AMOUNT.toString(),
  intervalSeconds: 3_600,
  maxBuys: 5,
  startAt: START,
  vault: VAULT,
};
const { vault: _none, ...UNCREATED } = PLAN;

/** A v2 vault two buys in, funded for the other three, waiting for its next buy, which opens a 15-minute window. */
function state(overrides: Partial<Omit<VaultState, "status">> & { status?: Partial<VaultState["status"]> } = {}): VaultState {
  const { status, ...rest } = overrides;
  return {
    address: VAULT,
    release: "v2",
    source: "v2",
    owner: OWNER,
    terms: TERMS,
    closed: false,
    buysDone: 2n,
    totalOut: 123_456n,
    totalRewards: 2n * REWARD,
    windowBuys: 1n,
    quote: { spotOut: 1_000n, floorOut: 900n, oracleDepth: 20n * ETHER },
    fromFactory: true,
    factory: FACTORY,
    chainTime: 1_005_000n,
    ...rest,
    status: {
      due: false,
      nextBuyAt: 1_007_200n,
      buysLeft: 3n,
      wethBalance: 3n * (AMOUNT + REWARD),
      funded: true,
      dueSince: 1_007_200n,
      windowEndsAt: 1_008_100n,
      turnEndsAt: 1_007_200n,
      turn: 0n,
      ...status,
    },
  };
}

/** Due now by the vault's own clock, the price inside the floor, inside its window: a trigger would buy. */
const dueNow = (overrides: Parameters<typeof state>[0] = {}) =>
  state({ ...overrides, status: { due: true, nextBuyAt: 1_004_000n, dueSince: 1_004_000n, windowEndsAt: 1_004_900n, ...overrides.status } });

/** The same, a v1 vault: no window, vouched for by v1's factory. */
const v1State = (overrides: Parameters<typeof state>[0] = {}) =>
  state({
    address: V1_VAULT,
    release: "v1",
    source: "v1",
    terms: V1_TERMS,
    windowBuys: null,
    factory: V1_FACTORY,
    ...overrides,
    status: {
      dueSince: null,
      windowEndsAt: null,
      turnEndsAt: null,
      turn: null,
      wethBalance: 3n * (AMOUNT + V1_TERMS.keeperReward),
      ...overrides.status,
    },
  });

const word = (value: bigint) => value.toString(16).padStart(64, "0");

/** A JSON-RPC endpoint from a table of methods; anything unlisted throws, as an endpoint without it would. */
function scripted(handlers: Record<string, (params: unknown[]) => unknown>): JsonRpc & { calls: { method: string; params: unknown[] }[] } {
  const calls: { method: string; params: unknown[] }[] = [];
  const rpc = (async (method: string, params: unknown[]) => {
    calls.push({ method, params });
    const handler = handlers[method];
    if (!handler) throw new Error(`the method ${method} does not exist`);
    return handler(params);
  }) as JsonRpc & { calls: typeof calls };
  rpc.calls = calls;
  return rpc;
}

describe("where vaults are offered", () => {
  it("offers mainnet's factory on Ethereum and the local fork, and nowhere else", () => {
    expect(vaultDeployment(1)).toBe(MAINNET_DEPLOYMENT);
    expect(vaultDeployment(CHAIN)).toBe(MAINNET_DEPLOYMENT);
    expect(vaultDeployment(11155111)).toBeNull();
  });

  /** New vaults on v2 alone; a v1 vault holds and buys for good, so it is read, funded and closed from v1's factory. */
  it("reads vaults from every release's factory, newest first, and creates on the newest alone", () => {
    expect(vaultFactories(CHAIN)).toEqual([FACTORY, V1_FACTORY]);
    expect(vaultFactories(1)).toEqual([FACTORY, V1_FACTORY]);
    expect(vaultFactories(11155111)).toBeNull();
    expect(factoryAddress(vaultDeployment(CHAIN)!)).toBe(vaultFactories(CHAIN)![0]);
  });
});

describe("chain time", () => {
  it("reads the latest block's timestamp where there is no pending one, and refuses an answer without either", async () => {
    const rpc = scripted({ eth_getBlockByNumber: ([tag]) => (tag === "pending" ? null : { timestamp: "0xf4240" }) });
    expect(await readChainClock(rpc, 5_000)).toEqual({ seconds: 1_000_000, readAtMs: 5_000 });
    const refused = scripted({
      eth_getBlockByNumber: ([tag]) => {
        if (tag === "pending") throw new Error("pending is not supported");
        return { timestamp: "0xf4240" };
      },
    });
    expect((await readChainClock(refused, 5_000)).seconds).toBe(1_000_000);
    await expect(readChainClock(scripted({ eth_getBlockByNumber: () => ({}) }))).rejects.toThrow(/chain's time/);
  });

  /**
   * On an idle chain the latest block is stamped when it was made, minutes
   * ago on the local fork (the reviewers measured 362 s), and the next block
   * will carry the time it is made. A start of "latest + 5 minutes" was then
   * due the moment its vault was mined. The pending block's time is what the
   * next block would get now.
   */
  it("prefers the pending block's timestamp, which an idle chain's latest block runs behind", async () => {
    const latest = 1_789_761_832;
    const pending = latest + 362;
    const rpc = scripted({
      eth_getBlockByNumber: ([tag]) => ({ timestamp: `0x${(tag === "pending" ? pending : latest).toString(16)}` }),
    });
    const clock = await readChainClock(rpc, 5_000);
    expect(clock.seconds).toBe(pending);
    // "In 5 minutes" is five minutes after the next block, not after the last one.
    expect(vaultStartAt(1_300, 1_000, clock.seconds, 1_800)).toBe(pending + 300);
    // A pending block behind the latest is a stale view, not the chain's time.
    const stale = scripted({
      eth_getBlockByNumber: ([tag]) => ({ timestamp: `0x${(tag === "pending" ? latest - 50 : latest).toString(16)}` }),
    });
    expect((await readChainClock(stale)).seconds).toBe(latest);
  });

  it("carries the chain's clock forward by the time elapsed here, never backwards", () => {
    const clock = { seconds: 1_000_000, readAtMs: 50_000 };
    expect(chainNow(clock, 50_000)).toBe(1_000_000);
    expect(chainNow(clock, 110_900)).toBe(1_000_060);
    // A device clock set back after the read is not a chain going backwards.
    expect(chainNow(clock, 10_000)).toBe(1_000_000);
  });

  it("puts a vault's start in chain time: now is the chain's now, and a later start keeps its distance", () => {
    // The device is five days ahead of the chain, as the local fork is.
    const device = 1_790_000_000;
    const chain = device - 5 * 86_400;
    // A daily plan's 30-minute window outlasts any creation: now is now.
    expect(vaultStartAt(device, device, chain, 1_800)).toBe(chain);
    expect(vaultStartAt(device + 3_600, device, chain, 1_800)).toBe(chain + 3_600);
    expect(vaultStartAt(device - 60, device, chain, 1_800)).toBe(chain);
  });

  /**
   * A first buy "now" falls due at `startAt`, and its community window ends
   * `communityWindow` later. A 5-minute plan's 75 seconds were over before a
   * creation slower than that landed, and its first buy was open to anyone
   * from the creation's block: v2's first claim lost on the very buy the
   * 2026-10-02 incident took.
   */
  it("holds a short window's first buy back, so that it keeps a community window after a slow creation", () => {
    const device = 1_790_000_000;
    const chain = device - 5 * 86_400;
    expect(VAULT_CREATION_SECONDS).toBe(120);
    // 120 s to land, and still the factory's shortest window (60 s) after it.
    expect(vaultStartLead(75)).toBe(105);
    expect(vaultStartLead(60)).toBe(120);
    expect(vaultStartLead(179)).toBe(1);
    expect(vaultStartLead(180)).toBe(0);
    expect(vaultStartLead(1_800)).toBe(0);
    for (const window of [60, 75, 179, 180, 225, 900, 1_800, 3_600]) {
      const startAt = vaultStartAt(device, device, chain, window);
      // A creation that lands up to 120 s after the clock was read finds the
      // first buy's window open for at least a minute.
      expect(startAt + window - (chain + VAULT_CREATION_SECONDS)).toBeGreaterThanOrEqual(60);
      // And no later than it needs to be: a window of 3 minutes or more is due at once.
      expect(startAt).toBe(chain + Math.max(0, 180 - window));
    }
    // A start the person picked further ahead than that keeps its time; one
    // nearer than the lead is held back to it.
    expect(vaultStartAt(device + 600, device, chain, 75)).toBe(chain + 600);
    expect(vaultStartAt(device + 30, device, chain, 75)).toBe(chain + 105);
    expect(vaultStartAt(device - 60, device, chain, 75)).toBe(chain + 105);
  });
});

describe("the terms a vault is created with", () => {
  const choices = { maxSlippageBps: DEFAULT_VAULT_SLIPPAGE_BPS, keeperReward: REWARD, communityWindow: 900 };

  it("are the plan's figures, the one market, and the three choices a plan has no field for", () => {
    expect(vaultPlanOf(PLAN, choices)).toEqual({
      marketIndex: 0n,
      amountPerBuy: AMOUNT,
      interval: 3_600n,
      maxBuys: 5n,
      startAt: BigInt(START),
      keeperReward: REWARD,
      maxSlippageBps: 200n,
      communityWindow: WINDOW,
      // No turns: dormant until decision 29 of docs/DESIGN.md calls for them.
      turnBuckets: 0n,
    });
    expect(termsOfPlan(vaultPlanOf(PLAN, choices))).toEqual(TERMS);
  });

  it("refuse a community window the factory wouldn't take, in words that say what to change", () => {
    const refusal = "The community window must be 1 minute to an hour, and no more than a quarter of the time between buys.";
    // An hourly plan: a quarter of the interval is 15 minutes.
    expect(vaultPlanProblems(PLAN, { ...choices, communityWindow: 900 }, START)).toEqual([]);
    expect(vaultPlanProblems(PLAN, { ...choices, communityWindow: 901 }, START)).toEqual([refusal]);
    expect(vaultPlanProblems(PLAN, { ...choices, communityWindow: 59 }, START)).toEqual([refusal]);
    expect(vaultPlanProblems(PLAN, { ...choices, communityWindow: 60 }, START)).toEqual([]);
    // A daily plan: an hour at most, though a quarter of its interval is six.
    const daily = { ...PLAN, intervalSeconds: 86_400 };
    expect(vaultPlanProblems(daily, { ...choices, communityWindow: 3_600 }, START)).toEqual([]);
    expect(vaultPlanProblems(daily, { ...choices, communityWindow: 3_601 }, START)).toEqual([refusal]);
  });

  it("find nothing wrong with a plan the factory would take", () => {
    expect(vaultPlanProblems(PLAN, choices, START)).toEqual([]);
  });

  it("say what the factory would refuse, in words that say what to change", () => {
    expect(vaultPlanProblems({ ...PLAN, sell: TOKENS.WETH.address }, choices, START)).toContain("A vault pays with ETH only.");
    expect(vaultPlanProblems({ ...PLAN, buy: TOKENS.USDC.address }, choices, START)).toContain("A vault buys SPX only.");
    expect(vaultPlanProblems({ ...PLAN, amountPerBuy: (ETHER / 5n).toString() }, choices, START)).toEqual([
      "You can put at most 0.5 ETH into a vault: every buy plus its buy fee. Buy less each time, or fewer times.",
    ]);
    // One wei past 0.69% of the buy, the network cost included: the factory's limit, and so the app's.
    expect(vaultPlanProblems(PLAN, { ...choices, keeperReward: (AMOUNT * 69n) / 10_000n }, START)).toEqual([]);
    expect(vaultPlanProblems(PLAN, { ...choices, keeperReward: (AMOUNT * 69n) / 10_000n + 1n }, START)).toEqual([
      "The buy fee can be at most 0.69% of the buy.",
    ]);
    expect(vaultPlanProblems(PLAN, { ...choices, maxSlippageBps: 600 }, START)).toEqual([
      "The price tolerance must be more than 0% and at most 5%.",
    ]);
    // Judged against chain time: two years on, the same start is refused.
    expect(vaultPlanProblems(PLAN, choices, START + 2 * 366 * 86_400)).toEqual(["The first buy must be within a year of now."]);
  });
});

describe("what a vault costs", () => {
  const eip1559: PreparedFees = { type: "eip1559", maxFeePerGas: 2n * 3n * GWEI + GWEI, maxPriorityFeePerGas: GWEI };

  it("prices gas at what a block charges now, base fee plus tip", () => {
    expect(feePerGasNow(eip1559)).toBe(4n * GWEI);
    expect(feePerGasNow({ type: "legacy", gasPrice: 7n * GWEI })).toBe(7n * GWEI);
  });

  it("charges this release's buy fee, and the budget as the factory counts it", () => {
    const costs = vaultCosts({ amountPerBuy: AMOUNT, maxBuys: 10, fees: eip1559 })!;
    expect(costs.fee).toEqual(buyFee(AMOUNT));
    expect(costs.fee.reward).toBe(REWARD);
    expect(costs.rewardsTotal).toBe(10n * REWARD);
    expect(costs.budget).toBe(10n * (AMOUNT + REWARD));
    expect(costs.createFee).toBe(VAULT_GAS.createAndFund * 4n * GWEI);
  });

  /** The buy fee depends on the amount and the release, never on the moment: only the creation's gas waits for fees. */
  it("knows the buy fee and the budget before any fee is read", () => {
    const unread = vaultCosts({ amountPerBuy: AMOUNT, maxBuys: 10, fees: null })!;
    const read = vaultCosts({ amountPerBuy: AMOUNT, maxBuys: 10, fees: eip1559 })!;
    expect(unread).toEqual({ ...read, createFee: null });
    const dear = vaultCosts({ amountPerBuy: AMOUNT, maxBuys: 10, fees: { type: "legacy", gasPrice: 200n * GWEI } })!;
    expect(dear.fee).toEqual(read.fee);
  });

  it("holds a small buy's fee at 0.69%, and says it did", () => {
    const costs = vaultCosts({ amountPerBuy: 10n ** 15n, maxBuys: 3, fees: eip1559 })!;
    expect(costs.fee).toMatchObject({ reward: 6_900_000_000_000n, atCeiling: true, shareBps: 69 });
  });

  it("has no figures before there is a plan to cost", () => {
    expect(vaultCosts({ amountPerBuy: 0n, maxBuys: 10, fees: eip1559 })).toBeNull();
    expect(vaultCosts({ amountPerBuy: AMOUNT, maxBuys: 0, fees: eip1559 })).toBeNull();
  });

  it("refuses a buy too small to pay a buy fee, before the factory would take it", () => {
    const choices = { maxSlippageBps: DEFAULT_VAULT_SLIPPAGE_BPS, keeperReward: 0n, communityWindow: 900 };
    const small = { ...PLAN, amountPerBuy: (MIN_VAULT_BUY_WEI - 1n).toString() };
    expect(vaultPlanProblems(small, choices, START)).toEqual(["Each buy must be at least 0.000001 ETH so it can pay a buy fee."]);
    expect(vaultPlanProblems({ ...PLAN, amountPerBuy: MIN_VAULT_BUY_WEI.toString() }, choices, START)).toEqual([]);
    // Nothing at all is the factory's own refusal, in its words.
    expect(vaultPlanProblems({ ...PLAN, amountPerBuy: "0" }, choices, START)).toEqual(["Each buy must be more than 0 and at most 0.5 ETH."]);
  });
});

describe("whether a vault can be offered", () => {
  const availability = (overrides: Partial<VaultAvailability> = {}): VaultAvailability => ({
    available: true,
    factory: FACTORY,
    factoryDeployed: true,
    registryDeployed: true,
    factoryDeployable: null,
    market: { index: 0, ...MARKET },
    marketHealthy: true,
    oracleDepth: 20n * ETHER,
    marketGapBps: 10n,
    reasons: [],
    ...overrides,
  });

  it("is available when the factory is there and its market healthy", () => {
    expect(vaultSupportFrom(CHAIN, availability())).toMatchObject({ kind: "available", factory: FACTORY });
  });

  it("offers the factory's deployment when it is absent and its deployment would succeed", () => {
    const support = vaultSupportFrom(
      CHAIN,
      availability({
        available: false,
        factoryDeployed: false,
        factoryDeployable: true,
        reasons: ["the vault factory is not deployed on this chain yet; deploying it is one transaction anyone can send"],
      }),
    );
    expect(support).toMatchObject({
      kind: "deployable",
      reason: "The vault factory is not deployed on this chain yet; deploying it is one transaction anyone can send.",
    });
  });

  /**
   * The factory names the SPX holder registry, and its constructor refuses one
   * with no code: where neither is there, its listing checks can't run until
   * the registry is, and setting up is the registry, then the factory.
   */
  it("offers the setup where the registry the factory needs is missing too", () => {
    const support = vaultSupportFrom(
      CHAIN,
      availability({
        available: false,
        factoryDeployed: false,
        registryDeployed: false,
        factoryDeployable: null,
        reasons: ["the vault factory is not deployed on this chain yet, nor the SPX holder registry it needs first"],
      }),
    );
    expect(support.kind).toBe("deployable");
    // Not where the factory's own deployment would be refused.
    expect(vaultSupportFrom(CHAIN, availability({ available: false, factoryDeployed: false, registryDeployed: true, factoryDeployable: false })).kind).toBe(
      "unavailable",
    );
  });

  it("says why when something else is in the way", () => {
    const support = vaultSupportFrom(
      CHAIN,
      availability({ available: false, marketHealthy: false, reasons: ["the market's v2 pair holds no liquidity"] }),
    );
    expect(support).toEqual(expect.objectContaining({ kind: "unavailable", reason: "The market's v2 pair holds no liquidity." }));
    expect(
      vaultSupportFrom(CHAIN, availability({ available: false, factoryDeployed: false, factoryDeployable: false, reasons: ["refused"] })).kind,
    ).toBe("unavailable");
  });

  it("refuses a chain vaults aren't offered on without asking its endpoint anything", async () => {
    const rpc = scripted({});
    expect(await readVaultSupport(rpc, 11155111)).toEqual({
      kind: "unsupported",
      reason: "Vaults aren't offered on Sepolia test network (chain 11155111): spDEX's vault factory buys on Ethereum's SPX market only.",
    });
    expect(rpc.calls).toEqual([]);
  });

  it("offers the deployment on a chain where the factory's address has no code, having simulated it", async () => {
    // The factory's address answers with no code, the registry's with some;
    // the plain creation that `simulateFactoryDeployment` runs succeeds; the
    // market read fails.
    const rpc = scripted({
      eth_getCode: ([address]) => (address === MAINNET_REGISTRY ? "0x6080" : "0x"),
      eth_call: (params) => {
        const call = params[0] as { to?: string };
        if (call.to === undefined) return "0x6080";
        throw new Error("upstream unavailable");
      },
    });
    const support = await readVaultSupport(rpc, CHAIN);
    expect(support.kind).toBe("deployable");
    if (support.kind !== "deployable") return;
    expect(support.factory).toBe(FACTORY);
    expect(support.reason).toMatch(/not deployed on this chain yet; deploying it is one transaction anyone can send/);
    expect(support.reason).toMatch(/could not read the market/i);
  });

  it("is unavailable, with the endpoint's word, when nothing could be read", async () => {
    const support = await readVaultSupport(scripted({}), CHAIN);
    expect(support.kind).toBe("unavailable");
    if (support.kind === "unavailable") expect(support.reason).toMatch(/could not check whether the vault factory is deployed/i);
  });
});

describe("a vault plan's vault, as its card shows it", () => {
  it("is the owner's, with every figure from the chain", () => {
    const read = vaultPlanState({ plan: PLAN, account: OWNER, read: state(), readAtMs: 7_000 });
    expect(read).toMatchObject({
      kind: "active",
      mine: true,
      vault: VAULT,
      owner: OWNER,
      buysDone: 2,
      maxBuys: 5,
      buysLeft: 3,
      spent: 2n * AMOUNT,
      received: 123_456n,
      rewardsPaid: 2n * REWARD,
      balance: 3n * (AMOUNT + REWARD),
      funded: true,
      fundingRoom: 0n,
      due: false,
      nextBuyAt: 1_007_200,
      canTrigger: false,
      clock: { seconds: 1_005_000, readAtMs: 7_000 },
      mismatches: [],
      release: "v2",
      source: "v2",
      factory: FACTORY,
      communityWindow: 900,
      dueSince: 1_007_200,
      windowEndsAt: 1_008_100,
      windowBuys: 1,
      turnBuckets: 0,
      turnEndsAt: null,
    });
    // In words, and at this device's time: the keeper's log line ("next buy
    // due at 2026-…Z (chain time)") no longer reaches the card.
    if (read.kind === "active") expect(read.waitingFor).toMatch(/^Its next buy isn't due until /);
    if (read.kind === "active") expect(read.waitingFor).not.toMatch(/chain time|T\d\d:/);
  });

  /** A v1 vault is shown as it always was: no window, and nothing unknown made to look like none. */
  it("reads a v1 vault, vouched for by v1's factory, with no window", () => {
    const read = vaultPlanState({ plan: { ...PLAN, vault: V1_VAULT }, account: OWNER, read: v1State(), readAtMs: 0 });
    expect(read).toMatchObject({
      kind: "active",
      release: "v1",
      source: "v1",
      factory: V1_FACTORY,
      communityWindow: null,
      dueSince: null,
      windowEndsAt: null,
      windowBuys: null,
      turnBuckets: null,
      turnEndsAt: null,
      mismatches: [],
    });
    // A v2 vault whose window count couldn't be read: unknown, never none.
    expect(vaultPlanState({ plan: PLAN, account: OWNER, read: state({ windowBuys: null }), readAtMs: 0 })).toMatchObject({ windowBuys: null });
  });

  it("can't say whose it is with no wallet connected, and is someone else's for another account", () => {
    expect(vaultPlanState({ plan: PLAN, account: null, read: state(), readAtMs: 0 })).toMatchObject({ kind: "active", mine: null });
    expect(vaultPlanState({ plan: PLAN, account: STRANGER, read: state(), readAtMs: 0 })).toMatchObject({
      kind: "someone-else",
      mine: false,
      owner: OWNER,
    });
  });

  it("can be triggered only when a read says the buy would go through", () => {
    expect(vaultPlanState({ plan: PLAN, account: OWNER, read: dueNow(), readAtMs: 0 })).toMatchObject({ canTrigger: true, waitingFor: null });
    const priced = vaultPlanState({
      plan: PLAN,
      account: OWNER,
      read: dueNow({ quote: { spotOut: 800n, floorOut: 900n, oracleDepth: 20n * ETHER } }),
      readAtMs: 0,
    });
    expect(priced).toMatchObject({ canTrigger: false, due: true });
    if (priced.kind === "active") expect(priced.waitingFor).toBe("The price is 11.11% outside this vault's allowance right now, so the buy waits for the market.");
    const thin = vaultPlanState({
      plan: PLAN,
      account: OWNER,
      read: dueNow({ quote: { spotOut: 1_000n, floorOut: 900n, oracleDepth: ETHER } }),
      readAtMs: 0,
    });
    if (thin.kind === "active") expect(thin.waitingFor).toBe("The market the price is checked against is too thin right now, so the vault won't buy.");
    const unpriced = vaultPlanState({ plan: PLAN, account: OWNER, read: dueNow({ quote: null }), readAtMs: 0 });
    if (unpriced.kind === "active") expect(unpriced.waitingFor).toMatch(/^The 10-minute average price can't be read right now/);
  });

  it("counts what funding would add, and nothing once closed", () => {
    const short = state({ status: { wethBalance: AMOUNT + REWARD, funded: true } });
    expect(vaultPlanState({ plan: PLAN, account: OWNER, read: short, readAtMs: 0 })).toMatchObject({ fundingRoom: 2n * (AMOUNT + REWARD) });
    expect(vaultPlanState({ plan: PLAN, account: OWNER, read: state({ closed: true }), readAtMs: 0 })).toMatchObject({ fundingRoom: 0n });
  });

  it("names where the vault's terms differ from the plan", () => {
    const read = vaultPlanState({ plan: { ...PLAN, maxBuys: 7 }, account: OWNER, read: state(), readAtMs: 0 });
    expect(read).toMatchObject({ mismatches: [{ field: "maxBuys", plan: "7", vault: "5" }] });
  });

  it("is no vault when nothing there answers like one, or the factory disowns it", () => {
    expect(vaultPlanState({ plan: PLAN, account: OWNER, read: null, readAtMs: 0 })).toMatchObject({
      kind: "unavailable",
      code: "not-a-vault",
    });
    expect(vaultPlanState({ plan: PLAN, account: OWNER, read: state({ fromFactory: false }), readAtMs: 0 })).toMatchObject({
      kind: "unavailable",
      code: "not-a-vault",
    });
    // Unknown is not "yes" either. The factory answers nothing when it has no
    // code — every chain it isn't deployed on — and there any contract that
    // answers a vault's views, with `owner()` naming the viewer, was shown as
    // their funded, due vault. Only the factory's yes shows figures.
    expect(vaultPlanState({ plan: PLAN, account: OWNER, read: state({ fromFactory: null }), readAtMs: 0 })).toMatchObject({
      kind: "unavailable",
      code: "unconfirmed",
      reason: expect.stringMatching(/can't confirm that its vault factory made .* shows none of its figures and sends nothing to it/),
    });
  });

  it("is not read at all on another chain, or where vaults aren't offered, or before the vault exists", async () => {
    const rpc = scripted({});
    const base = { account: OWNER };
    expect(await readVaultPlan(rpc, { ...base, plan: PLAN, chainId: 1 })).toMatchObject({ kind: "unavailable", code: "chain" });
    expect(await readVaultPlan(rpc, { ...base, plan: { ...PLAN, chainId: 11155111 }, chainId: 11155111 })).toMatchObject({
      kind: "unavailable",
      code: "unsupported",
    });
    expect(await readVaultPlan(rpc, { ...base, plan: UNCREATED, chainId: CHAIN })).toEqual({ kind: "not-created", note: null });
    expect(rpc.calls).toEqual([]);
  });

  it("is unknown, never empty, when the read fails", async () => {
    const read = await readVaultPlan(scripted({}), { plan: PLAN, chainId: CHAIN, account: OWNER });
    expect(read).toMatchObject({ kind: "unavailable", code: "unreadable" });
  });

  /**
   * A rate-limit page or a proxy's error comes back as a JSON parse error,
   * and it was shown on the card as it was ("Unexpected token 'd', "down" is
   * not valid JSON"). The sentence says what it means; the service's own words
   * go to Details.
   */
  it("says a failed read in plain words, keeping the service's own for Details", async () => {
    const down = scripted({
      eth_call: () => {
        throw new Error(`Unexpected token 'd', "down" is not valid JSON`);
      },
    });
    const read = await readVaultPlan(down, { plan: PLAN, chainId: CHAIN, account: OWNER });
    expect(read).toMatchObject({ kind: "unavailable", code: "unreadable", detail: expect.stringContaining("is not valid JSON") });
    if (read.kind === "unavailable") {
      expect(read.reason).toBe(
        "spDEX couldn't read this vault from your connection right now. It tries again every 30 seconds; until then, what the vault holds is unknown.",
      );
    }
  });
});

describe("where a vault came from", () => {
  it("finds the nonce that puts a vault with its terms at its address, below the owner's count on its factory", async () => {
    const rpc = scripted({ eth_call: () => `0x${word(5n)}` });
    expect(await vaultClaim(rpc, state())).toEqual({ address: VAULT, owner: OWNER, nonce: NONCE, terms: TERMS, release: "v2" });
    // The count is asked of the factory that vouched for it.
    expect((rpc.calls[0]!.params[0] as { to: string }).to).toBe(FACTORY);
  });

  /** A v1 vault is v1's factory's, with v1's layout: claimed as v1, so the Guard proves it there. */
  it("claims a v1 vault on v1's factory, as v1", async () => {
    const rpc = scripted({ eth_call: () => `0x${word(5n)}` });
    expect(await vaultClaim(rpc, v1State())).toEqual({ address: V1_VAULT, owner: OWNER, nonce: NONCE, terms: V1_TERMS, release: "v1" });
    expect((rpc.calls[0]!.params[0] as { to: string }).to).toBe(V1_FACTORY);
    // Its release from its terms when the read named no factory.
    expect(await vaultClaim(rpc, { address: V1_VAULT, owner: OWNER, terms: V1_TERMS })).toMatchObject({ release: "v1" });
  });

  it("finds none for a vault the factory didn't make on these terms, or one claimed on the other release's factory", async () => {
    const rpc = scripted({ eth_call: () => `0x${word(5n)}` });
    expect(await vaultClaim(rpc, state({ terms: { ...TERMS, maxBuys: 6n } }))).toBeNull();
    // Nor below a count that doesn't reach its nonce.
    expect(await vaultClaim(scripted({ eth_call: () => `0x${word(NONCE)}` }), state())).toBeNull();
    // v2 terms said to be vouched for by v1's factory: nothing to claim.
    expect(await vaultClaim(rpc, state({ factory: V1_FACTORY }))).toBeNull();
  });
});

describe("the four transactions", () => {
  const choices = { maxSlippageBps: 200, keeperReward: REWARD, communityWindow: 900 };
  const claim = { address: VAULT, owner: OWNER, nonce: NONCE, terms: TERMS, release: "v2" as const };
  const v1Claim = { address: V1_VAULT, owner: OWNER, nonce: NONCE, terms: V1_TERMS, release: "v1" as const };

  it("creates the plan's vault where the factory will put it, and passes the Guard's static checks", () => {
    const terms = vaultPlanOf(UNCREATED, choices);
    const budget = 5n * (AMOUNT + REWARD);
    const { tx, vault } = createVaultTx({
      chainId: CHAIN,
      account: OWNER,
      plan: UNCREATED,
      terms,
      nonce: NONCE,
      nowSeconds: BigInt(START),
      value: budget,
      factory: FACTORY,
    });
    expect(vault).toBe(VAULT);
    expect(tx.calls).toEqual([{ to: FACTORY, data: encodeCreateVault(terms), value: budget }]);
    expect(tx.intent).toMatchObject({ action: "create", account: OWNER, nonce: NONCE, nowSeconds: BigInt(START) });
    expect(runVaultChecks(tx, CHAIN)).toEqual([]);
    // One wei past the budget is the Guard's to refuse, not the builder's to hide.
    const over = createVaultTx({ chainId: CHAIN, account: OWNER, plan: UNCREATED, terms, nonce: NONCE, nowSeconds: BigInt(START), value: budget + 1n, factory: FACTORY });
    expect(runVaultChecks(over.tx, CHAIN).map((v) => v.code)).toContain("VAULT_MALFORMED");
  });

  it("funds, closes and triggers the plan's own vault, each passing the Guard's static checks", () => {
    const fund = fundVaultTx({ chainId: CHAIN, account: OWNER, plan: PLAN, claim, buysDone: 2n, wethBalance: AMOUNT + REWARD, value: 2n * (AMOUNT + REWARD) });
    expect(fund.calls).toEqual([{ to: VAULT, data: encodeFund(), value: 2n * (AMOUNT + REWARD) }]);
    expect(runVaultChecks(fund, CHAIN)).toEqual([]);

    const close = closeVaultTx({ chainId: CHAIN, account: OWNER, plan: PLAN, claim });
    expect(close.calls).toEqual([{ to: VAULT, data: encodeClose(), value: 0n }]);
    expect(runVaultChecks(close, CHAIN)).toEqual([]);

    // Buy now on a v2 vault: execute(owner), which its community window
    // never refuses, the fee named back to the owner.
    const trigger = triggerVaultTx({ chainId: CHAIN, account: OWNER, plan: PLAN, claim, floorOut: 900n });
    expect(trigger.calls).toEqual([{ to: VAULT, data: encodeExecute(OWNER), value: 0n }]);
    expect(trigger.intent).toMatchObject({ action: "trigger", rewardTo: OWNER });
    expect(runVaultChecks(trigger, CHAIN)).toEqual([]);
    // From anyone else it is refused: the card offers it to the owner alone.
    const theirs = triggerVaultTx({ chainId: CHAIN, account: STRANGER, plan: PLAN, claim, floorOut: 900n });
    expect(theirs.calls[0]!.data).toBe(encodeExecute(OWNER));
    expect(runVaultChecks(theirs, CHAIN).map((v) => v.code)).toContain("VAULT_MALFORMED");
  });

  /** A v1 vault is funded, closed and triggered as it always was: no move to v2 (decision 27). */
  it("funds, closes and triggers a v1 vault with v1's calls, each passing the Guard's static checks", () => {
    const v1Plan = { ...PLAN, vault: V1_VAULT };
    const perBuy = AMOUNT + V1_TERMS.keeperReward;
    const fund = fundVaultTx({ chainId: CHAIN, account: OWNER, plan: v1Plan, claim: v1Claim, buysDone: 2n, wethBalance: perBuy, value: 2n * perBuy });
    expect(runVaultChecks(fund, CHAIN)).toEqual([]);
    expect(runVaultChecks(closeVaultTx({ chainId: CHAIN, account: OWNER, plan: v1Plan, claim: v1Claim }), CHAIN)).toEqual([]);
    // execute(), selector 0x61461954, which pays whoever sends it: the owner, here.
    const trigger = triggerVaultTx({ chainId: CHAIN, account: OWNER, plan: v1Plan, claim: v1Claim, floorOut: 900n });
    expect(trigger.calls).toEqual([{ to: V1_VAULT, data: encodeExecuteV1(), value: 0n }]);
    expect(trigger.calls[0]!.data).toBe("0x61461954");
    expect(trigger.intent).toMatchObject({ rewardTo: OWNER });
    expect(runVaultChecks(trigger, CHAIN)).toEqual([]);
  });
});

describe("sending a vault transaction", () => {
  const HASH = `0x${"ab".repeat(32)}` as Hex;
  const claim = { address: VAULT, owner: OWNER, nonce: NONCE, terms: TERMS, release: "v2" as const };
  const close = closeVaultTx({ chainId: CHAIN, account: OWNER, plan: PLAN, claim });
  const fund = fundVaultTx({ chainId: CHAIN, account: OWNER, plan: PLAN, claim, buysDone: 2n, wethBalance: 0n, value: AMOUNT });
  const verified: GuardVerdict = { level: "verified", signable: true, violations: [], warnings: [] };
  const receiptLogs = [{ address: VAULT, topics: [VAULT_EVENT_TOPICS.v2.Closed], data: `0x${word(123n)}` }];

  function sender(rpc: JsonRpc, account: Address = OWNER) {
    const send = vi.fn(async () => ({ hash: HASH }));
    const tx: TxSender = { account, send, confirm: { rpc, timeoutMs: 5_000 } };
    return { tx, send };
  }
  const chain = () => scripted({ eth_getTransactionReceipt: () => ({ status: "0x1", logs: receiptLogs }) });

  it("checks, sends from the owner's wallet, waits, and hands back the receipt's logs", async () => {
    const rpc = chain();
    const { tx, send } = sender(rpc);
    const steps: string[] = [];
    const sent: string[] = [];
    const out = await sendVaultTx(close, {
      engine: { checkVault: async () => verified },
      sender: tx,
      rpc,
      sendLabel: "Confirm closing",
      onStep: (step) => steps.push(step.phase),
      onSent: (hash) => void sent.push(hash),
    });
    // With the chain it was checked for: a wallet switched meanwhile is refused before it signs.
    expect(send).toHaveBeenCalledWith({ to: VAULT, data: encodeClose(), value: 0n, chainId: CHAIN });
    expect(out.hash).toBe(HASH);
    expect(out.logs).toEqual(receiptLogs);
    expect(steps).toEqual(["check", "send", "confirm"]);
    expect(sent).toEqual([HASH]);
    expect(decodeVaultEvent(out.logs[0]!)).toMatchObject({ name: "Closed", amount: 123n });
  });

  it("sends nothing the Guard refuses, and says the vault's own reason when its simulation reverted", async () => {
    const { tx, send } = sender(chain());
    const reverted: GuardVerdict = {
      level: "rejected",
      signable: false,
      violations: [{ code: "SIMULATION_REVERTED", message: `execution reverted: custom error 0xd6e7da92${word(800n)}${word(900n)}` }],
      warnings: [],
    };
    const refusal = sendVaultTx(close, { engine: { checkVault: async () => reverted }, sender: tx, rpc: chain(), sendLabel: "" });
    await expect(refusal).rejects.toBeInstanceOf(VaultTxRefused);
    await expect(refusal).rejects.toMatchObject({
      codes: ["SIMULATION_REVERTED"],
      vaultReason: "The price is outside this vault's allowance right now, so it won't buy. It waits for the market.",
    });
    expect(send).not.toHaveBeenCalled();
  });

  it("never sends ether unchecked, even on a verdict the Guard would call signable", async () => {
    const { tx, send } = sender(chain());
    const unverified: GuardVerdict = {
      level: "unverified",
      signable: true,
      violations: [],
      warnings: [{ code: "SIMULATION_UNAVAILABLE", message: "no simulation" }],
    };
    await expect(sendVaultTx(fund, { engine: { checkVault: async () => unverified }, sender: tx, rpc: chain(), sendLabel: "" })).rejects.toMatchObject({
      codes: ["SIMULATION_UNAVAILABLE"],
    });
    expect(send).not.toHaveBeenCalled();
    // A close sends none, and follows the verdict: closing must stay possible on an endpoint that can't simulate.
    await expect(sendVaultTx(close, { engine: { checkVault: async () => unverified }, sender: tx, rpc: chain(), sendLabel: "" })).resolves.toMatchObject({
      hash: HASH,
    });
  });

  it("says, before the wallet asks and after, when a close or a buy couldn't be test-run", async () => {
    const { tx } = sender(chain());
    const unchecked: GuardVerdict = {
      level: "unverified",
      signable: true,
      violations: [],
      warnings: [{ code: "SIMULATION_UNAVAILABLE", message: "no simulation" }],
    };
    const labels: string[] = [];
    await sendVaultTx(close, {
      engine: { checkVault: async () => unchecked },
      sender: tx,
      rpc: chain(),
      sendLabel: "Confirm closing the vault in your wallet…",
      onStep: (step) => void labels.push(step.label),
    });
    expect(labels[1]).toBe("Not checked: the safety check couldn't run in advance. Confirm closing the vault in your wallet…");
    expect(vaultCheckNote(verified)).toBeNull();
  });

  it("refuses to send from any account but the one it was checked for", async () => {
    const check = vi.fn(async () => verified);
    const { tx, send } = sender(chain(), STRANGER);
    await expect(sendVaultTx(close, { engine: { checkVault: check }, sender: tx, rpc: chain(), sendLabel: "" })).rejects.toThrow(/not 0x0+a1/);
    expect(check).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("reports a transaction that reverted on chain by its hash", async () => {
    const rpc = scripted({ eth_getTransactionReceipt: () => ({ status: "0x0", logs: [] }) });
    const { tx } = sender(rpc);
    await expect(sendVaultTx(close, { engine: { checkVault: async () => verified }, sender: tx, rpc, sendLabel: "" })).rejects.toMatchObject({
      name: "VaultTxFailed",
      hash: HASH,
    });
  });

  /**
   * A buy estimated on a quiet pool needs about 57,000 more gas when a trade
   * lands on the pool first, more than an estimate's 20% covers: "Trigger
   * now" ran out of gas and the owner paid the fee. The keeper's floor goes
   * with the call; the other three need none.
   */
  it("sends a trigger with the keeper's gas floor, and nothing else with one", async () => {
    const { tx, send } = sender(chain());
    const trigger = triggerVaultTx({ chainId: CHAIN, account: OWNER, plan: PLAN, claim, floorOut: 900n });
    await sendVaultTx(trigger, { engine: { checkVault: async () => verified }, sender: tx, rpc: chain(), sendLabel: "" });
    expect(send).toHaveBeenCalledWith({ to: VAULT, data: encodeExecute(OWNER), value: 0n, chainId: CHAIN, gasFloor: 396_000n });
    await sendVaultTx(fund, { engine: { checkVault: async () => verified }, sender: tx, rpc: chain(), sendLabel: "" });
    expect(send).toHaveBeenLastCalledWith({ to: VAULT, data: encodeFund(), value: AMOUNT, chainId: CHAIN });
  });
});

describe("creating a vault", () => {
  const HASH = `0x${"ef".repeat(32)}` as Hex;
  const verified: GuardVerdict = { level: "verified", signable: true, violations: [], warnings: [] };
  const choices = { maxSlippageBps: 200, keeperReward: REWARD, communityWindow: 900 };
  const plan: DcaPlan = { ...UNCREATED, startAt: 1_005_000 };

  /** An endpoint for one creation: chain time, the factory's nonce, and the receipt's logs. */
  const endpoint = (logs: unknown[] | null) =>
    scripted({
      eth_getBlockByNumber: () => ({ timestamp: `0x${(1_005_000).toString(16)}` }),
      eth_call: () => `0x${word(NONCE)}`,
      eth_getTransactionReceipt: () => (logs === null ? null : { status: "0x1", logs }),
    });
  // The confirmation reads its own receipt; what `createVault` reads after it is the engine's.
  const confirmed = scripted({ eth_getTransactionReceipt: () => ({ status: "0x1", logs: [] }) });
  const deps = (rpc: JsonRpc) => ({
    engine: { checkVault: async () => verified, vaultFactory: FACTORY, rpc } as never,
    sender: {
      account: OWNER,
      kind: "wallet" as const,
      send: async () => ({ hash: HASH }),
      confirm: { rpc: confirmed, timeoutMs: 5_000 },
    },
    chainId: CHAIN,
  });

  /**
   * The prediction was made from a nonce read before the wallet was asked; the
   * same account creating a vault elsewhere meanwhile moves this one to the
   * next nonce's address. Recorded, a guess would have pointed the plan for
   * good at an empty address and orphaned the real vault.
   */
  it("returns no address when the receipt doesn't name the vault, rather than the prediction", async () => {
    const prepared: Address[] = [];
    const out = await createVault({ ...deps(endpoint([])), onPrepared: (p) => void prepared.push(p.vault) }, { plan, choices, fund: 0n });
    expect(out.vault).toBeNull();
    expect(prepared).toHaveLength(1);
    const unread = await createVault(deps(endpoint(null)), { plan, choices, fund: 0n });
    expect(unread.vault).toBeNull();
  });
});

describe("a vault's refusals, in words", () => {
  it("names the vault's and the factory's errors, and leaves anything else to the raw message", () => {
    expect(vaultErrorText({ name: "TooSoon", args: [1n] })).toBe("The vault's next buy isn't due yet.");
    expect(vaultErrorText({ name: "FundingCapExceeded", args: [1n, 2n] })).toMatch(/at most 0\.5 ETH/);
    expect(vaultErrorText({ name: "Unauthorized", args: [] })).toBe("Only the vault's owner can do that.");
    expect(vaultErrorText({ name: "SomethingElse", args: [] })).toBeNull();
    expect(vaultErrorText(null)).toBeNull();
  });

  it("names v2's refusals: a fee paid to someone who may not be paid it inside the window, or to no one", () => {
    expect(vaultErrorText({ name: "NotEligible", args: [STRANGER, 1n] })).toBe(
      "Inside its community window, a buy's fee can be paid only to a community keeper (an account proven to hold 690 SPX) or the vault's owner.",
    );
    expect(vaultErrorText({ name: "BadRewardTo", args: [STRANGER] })).toBe("A buy's fee can't be paid to that address.");
    expect(vaultErrorText({ name: "CommunityWindowOutOfRange", args: [] })).toMatch(/^The community window must be 1 minute to an hour/);
    // NotEligible(address,uint256), 0x5863fc24, inside a revert.
    expect(revertText(`reverted: 0x5863fc24${word(BigInt(STRANGER))}${word(5n)}`)).toMatch(/^Inside its community window/);
  });

  it("finds the vault's error inside a revert message", () => {
    expect(revertText(`reverted with 0xe86f59ea${word(5n)}`)).toBe("The vault's next buy isn't due yet.");
    expect(revertText("0x82b42900")).toBe("Only the vault's owner can do that.");
    expect(revertText("execution reverted")).toBeNull();
    expect(revertText("reverted: 0xdeadbeef")).toBeNull();
  });
});

describe("the vault's event topics", () => {
  /** Re-exported from @spdex/vault, never copied by hand: v2's `Bought` has its own topic, and a reader that missed it hid every v2 buy. */
  it("are each release's own: each decodes as its event, v2's Bought with who was paid and when it fell due", () => {
    const keeper = `0x${"0".repeat(24)}${STRANGER.slice(2)}`;
    const holder = `0x${"0".repeat(24)}${OWNER.slice(2)}`;
    // v1's Bought data: amountIn, amountOut, reward, floorOut, buyNumber, oracleDepth.
    const v1 = `0x${[AMOUNT, 777n, REWARD, 700n, 3n, 20n * ETHER].map(word).join("")}`;
    expect(decodeVaultEvent({ address: VAULT, topics: [VAULT_EVENT_TOPICS.v1.Bought, `0x${word(4n)}`, keeper], data: v1 })).toMatchObject({
      name: "Bought",
      source: "v1",
      slot: 4n,
      amountIn: AMOUNT,
      amountOut: 777n,
      keeper: STRANGER,
      rewardTo: STRANGER,
      reward: REWARD,
      floorOut: 700n,
      buyNumber: 3n,
      oracleDepth: 20n * ETHER,
      dueSince: null,
    });
    // v2's adds rewardTo (indexed) and dueSince.
    const v2 = `0x${[AMOUNT, 777n, REWARD, 700n, 3n, 20n * ETHER, 1_004_000n].map(word).join("")}`;
    expect(decodeVaultEvent({ address: VAULT, topics: [VAULT_EVENT_TOPICS.v2.Bought, `0x${word(4n)}`, keeper, holder], data: v2 })).toMatchObject({
      name: "Bought",
      source: "v2",
      keeper: STRANGER,
      rewardTo: OWNER,
      dueSince: 1_004_000n,
    });
    expect(VAULT_EVENT_TOPICS.v1.Bought).not.toBe(VAULT_EVENT_TOPICS.v2.Bought);
    expect(VAULT_EVENT_TOPICS.v1.Funded).toBe(VAULT_EVENT_TOPICS.v2.Funded);
    expect(decodeVaultEvent({ address: VAULT, topics: [VAULT_EVENT_TOPICS.v2.Funded], data: `0x${word(9n)}` })).toMatchObject({ name: "Funded", amount: 9n });
    expect(decodeVaultEvent({ address: VAULT, topics: [VAULT_EVENT_TOPICS.v2.Closed], data: `0x${word(9n)}` })).toMatchObject({ name: "Closed", amount: 9n });
  });
});

describe("a vault's history", () => {
  const HEAD = 50_000n;
  const HEAD_TIME = 2_000_000;
  const hex = (n: bigint) => `0x${n.toString(16)}`;
  const topic = (address: Address) => `0x${"0".repeat(24)}${address.slice(2)}`;
  const keeper = topic(STRANGER);
  /** A block's time on this scripted chain: twelve seconds a block back from the head. */
  const timeOf = (block: bigint) => HEAD_TIME - Number(HEAD - block) * 12;
  /** A v2 buy: by `who.keeper`, paid to `who.rewardTo`, due since `who.dueSince` (the block's time by default). */
  const bought = (block: bigint, index = 0, emitter: string = VAULT, who: { keeper?: Address; rewardTo?: Address; dueSince?: number } = {}) => ({
    address: emitter,
    topics: [VAULT_EVENT_TOPICS.v2.Bought, `0x${word(1n)}`, topic(who.keeper ?? STRANGER), topic(who.rewardTo ?? who.keeper ?? STRANGER)],
    data: `0x${[AMOUNT, 777n, REWARD, 700n, 1n, 20n * ETHER, BigInt(who.dueSince ?? timeOf(block))].map(word).join("")}`,
    blockNumber: hex(block),
    transactionHash: `0x${block.toString(16).padStart(64, "0")}`,
    logIndex: hex(BigInt(index)),
  });
  /** A v1 buy, as v1's vaults log it: no rewardTo, no dueSince. */
  const boughtV1 = (block: bigint, index = 0) => ({
    address: VAULT,
    topics: [VAULT_EVENT_TOPICS.v1.Bought, `0x${word(1n)}`, keeper],
    data: `0x${[AMOUNT, 777n, REWARD, 700n, 1n, 20n * ETHER].map(word).join("")}`,
    blockNumber: hex(block),
    transactionHash: `0x${block.toString(16).padStart(64, "0")}`,
    logIndex: hex(BigInt(index)),
  });
  const funded = (block: bigint) => ({
    address: VAULT,
    topics: [VAULT_EVENT_TOPICS.v2.Funded],
    data: `0x${word(5n)}`,
    blockNumber: hex(block),
    transactionHash: `0x${"f".repeat(64)}`,
    logIndex: "0x0",
  });

  /** An endpoint holding `logs`, refusing any range wider than `maxRange` blocks; `senders` are transactions' senders, by hash. */
  function chain(logs: ReturnType<typeof bought>[], maxRange = 1_000_000n, senders: Record<string, Address> = {}) {
    return scripted({
      eth_getTransactionByHash: (params) => {
        const from = senders[params[0] as string];
        return from === undefined ? null : { from };
      },
      eth_blockNumber: () => hex(HEAD),
      eth_getBlockByNumber: (params) => {
        const block = BigInt(params[0] as string);
        return { timestamp: hex(BigInt(HEAD_TIME) - (HEAD - block) * 12n) };
      },
      eth_getLogs: (params) => {
        const filter = params[0] as { fromBlock: string; toBlock: string; address: string };
        const from = BigInt(filter.fromBlock);
        const to = BigInt(filter.toBlock);
        if (to - from + 1n > maxRange) throw new Error("block range too large");
        return logs.filter((log) => {
          const at = BigInt(log.blockNumber);
          return at >= from && at <= to;
        });
      },
    });
  }

  it("reads the newest window once when it holds every buy, newest first, each with its block's time", async () => {
    const rpc = chain([bought(49_000n), bought(49_500n), funded(48_900n), bought(49_500n, 1, STRANGER)]);
    const history = await readVaultHistory(rpc, { vault: VAULT, buysDone: 2, startAt: HEAD_TIME - 100_000, chainId: 1 });
    expect(history.missingBuys).toBe(0);
    expect(history.note).toBeNull();
    // A look-alike from another address is not this vault's buy.
    expect(history.entries.map((e) => [e.kind, e.blockNumber])).toEqual([
      ["bought", 49_500n],
      ["bought", 49_000n],
      ["funded", 48_900n],
    ]);
    expect(history.entries[0]).toMatchObject({ amountIn: AMOUNT, amountOut: 777n, keeper: STRANGER, reward: REWARD, at: HEAD_TIME - 500 * 12 });
    expect(rpc.calls.filter((c) => c.method === "eth_getLogs")).toHaveLength(1);
  });

  it("narrows the window when the endpoint refuses a wide one, and walks back until every buy is found", async () => {
    const rpc = chain([bought(49_950n), bought(49_700n), bought(49_200n)], 500n);
    const history = await readVaultHistory(rpc, { vault: VAULT, buysDone: 3, startAt: HEAD_TIME - 1_000_000, chainId: 1 });
    expect(history.missingBuys).toBe(0);
    expect(history.entries).toHaveLength(3);
    const ranges = rpc.calls
      .filter((c) => c.method === "eth_getLogs")
      .map((c) => {
        const f = c.params[0] as { fromBlock: string; toBlock: string };
        return BigInt(f.toBlock) - BigInt(f.fromBlock) + 1n;
      });
    expect(ranges.slice(0, 3)).toEqual([10_000n, 2_000n, 500n]);
  });

  it("says earlier buys aren't shown rather than guessing, when it reaches the vault's start without them", async () => {
    // Started 100 blocks' worth of time ago on Ethereum (a block a slot at
    // most), and the vault counts one more buy than the logs hold.
    const rpc = chain([bought(49_990n)]);
    const history = await readVaultHistory(rpc, { vault: VAULT, buysDone: 2, startAt: HEAD_TIME - 1_200, chainId: 1 });
    expect(history.missingBuys).toBe(1);
    expect(history.fromBlock).toBe(HEAD - 101n);
    expect(history.note).toBe(
      "Earlier buys not shown: spDEX read the vault's logs back to block 49899, which holds 1 of its 2 buys. The totals above count every buy.",
    );
  });

  it("bounds the walk back, and says so, on an endpoint that serves ten blocks at a time", async () => {
    const rpc = chain([bought(10n)], 10n);
    const history = await readVaultHistory(rpc, { vault: VAULT, buysDone: 1, startAt: 0, chainId: CHAIN, maxQueries: 8 });
    expect(rpc.calls.filter((c) => c.method === "eth_getLogs")).toHaveLength(8);
    expect(history.missingBuys).toBe(1);
    expect(history.note).toMatch(/^Earlier buys not shown: spDEX read the vault's logs back to block 49961,/);
  });

  /**
   * A local fork mines a block per transaction and stamps several with the
   * same second, so a bound from time — one block a second — landed above a
   * buy it was meant to reach, and the card said a buy it held was "not
   * shown". Off Ethereum no bound comes from time.
   */
  it("off Ethereum, finds a buy many blocks back in the same second", async () => {
    const base = chain([bought(HEAD - 40n)]);
    const sameSecond: JsonRpc = async (method, params) =>
      method === "eth_getBlockByNumber" ? { timestamp: hex(BigInt(HEAD_TIME)) } : base(method, params);
    const history = await readVaultHistory(sameSecond, { vault: VAULT, buysDone: 1, startAt: HEAD_TIME - 2, chainId: CHAIN });
    expect(history.missingBuys).toBe(0);
    expect(history.note).toBeNull();
    expect(history.entries.map((e) => e.blockNumber)).toEqual([HEAD - 40n]);
  });

  it("says the endpoint refused, when it would serve no window at all", async () => {
    const rpc = chain([], 0n);
    const history = await readVaultHistory(rpc, { vault: VAULT, buysDone: 1, startAt: 0, chainId: CHAIN });
    expect(history.entries).toEqual([]);
    expect(history.note).toMatch(/wouldn't serve the vault's older logs \(block range too large\)/);
  });

  it("reads both releases' buys, asking for both Bought topics, and says which release each is", async () => {
    const rpc = chain([boughtV1(49_000n), bought(49_500n)]);
    const history = await readVaultHistory(rpc, { vault: VAULT, buysDone: 2, startAt: HEAD_TIME - 100_000, chainId: 1 });
    expect(history.missingBuys).toBe(0);
    expect(history.entries.map((e) => [e.source, e.rewardTo, e.dueSince])).toEqual([
      ["v2", STRANGER, timeOf(49_500n)],
      ["v1", STRANGER, null],
    ]);
    const filter = rpc.calls.find((c) => c.method === "eth_getLogs")!.params[0] as { topics: string[][] };
    expect(filter.topics[0]).toEqual(expect.arrayContaining([VAULT_EVENT_TOPICS.v1.Bought, VAULT_EVENT_TOPICS.v2.Bought, VAULT_EVENT_TOPICS.v2.Funded]));
  });

  it("shows a buy with no date when its block's time can't be read", async () => {
    const rpc = chain([bought(49_999n)]);
    const flaky: JsonRpc = async (method, params) => {
      if (method === "eth_getBlockByNumber" && params[0] === hex(49_999n)) throw new Error("unavailable");
      return rpc(method, params);
    };
    const history = await readVaultHistory(flaky, { vault: VAULT, buysDone: 1, startAt: HEAD_TIME - 100, chainId: 1 });
    expect(history.entries[0]?.at).toBeNull();
  });
});

describe("remembering a creation", () => {
  const creation: VaultCreation = { owner: OWNER, vault: VAULT, factory: FACTORY, nonce: "3", hash: null, at: 1_000 };

  const noCode = { eth_getCode: () => "0x" };

  it("is failed when the creation reverted on chain", async () => {
    const rpc = scripted({ ...noCode, eth_getTransactionReceipt: () => ({ status: "0x0", logs: [] }) });
    const outcome = await settleCreation(rpc, { plan: UNCREATED, creation: { ...creation, hash: `0x${"cd".repeat(32)}` }, nowMs: 2_000 });
    expect(outcome).toEqual({ kind: "failed", note: "The last attempt to create the vault failed on chain; only its network fee was spent. Create it again." });
  });

  it("is still pending while the network holds it, or within the grace", async () => {
    const held = scripted({ ...noCode, eth_getTransactionReceipt: () => null, eth_getTransactionByHash: () => ({ hash: "0x" }) });
    expect(await settleCreation(held, { plan: UNCREATED, creation: { ...creation, hash: `0x${"cd".repeat(32)}` }, nowMs: 10 ** 12 })).toEqual({
      kind: "pending",
    });
    const unknown = scripted({ ...noCode });
    expect(await settleCreation(unknown, { plan: UNCREATED, creation, nowMs: creation.at + CREATION_GRACE_MS - 1 })).toEqual({
      kind: "pending",
    });
  });

  it("is failed once the grace has passed with no trace of it", async () => {
    const unknown = scripted({ ...noCode, eth_getTransactionReceipt: () => null, eth_getTransactionByHash: () => null });
    const outcome = await settleCreation(unknown, { plan: UNCREATED, creation: { ...creation, hash: `0x${"cd".repeat(32)}` }, nowMs: creation.at + CREATION_GRACE_MS });
    // Unknown, said as unknown: a creation sent through a wallet's own
    // private service can land later, and a retry then makes a second vault.
    expect(outcome).toMatchObject({ kind: "failed", note: expect.stringMatching(/^spDEX hasn't seen the last attempt .* wait for it rather than creating a second vault\.$/) });
    expect(outcome).not.toMatchObject({ note: expect.stringMatching(/never reached the network|nothing was spent/) });
  });

  /**
   * A factory's `VaultCreated` for `owner`'s vault, as a receipt carries it:
   * v2's (`TERMS`, with its window) by default, or v1's (`V1_TERMS`, without).
   */
  const vaultCreated = (emitter: string, owner: Address, release: "v1" | "v2" = "v2") => {
    const address = (a: string) => word(BigInt(a));
    const terms = release === "v1" ? V1_TERMS : TERMS;
    return {
      address: emitter,
      topics: [VAULT_EVENT_TOPICS[release].VaultCreated, `0x${address(owner)}`, `0x${address(release === "v1" ? V1_VAULT : VAULT)}`],
      data: `0x${[
        word(0n),
        address(terms.tokenOut),
        address(terms.pair),
        address(terms.oraclePool),
        word(terms.amountPerBuy),
        word(terms.interval),
        word(terms.maxBuys),
        word(terms.startAt),
        word(terms.keeperReward),
        word(terms.maxSlippageBps),
        ...(terms.communityWindow === null ? [] : [word(terms.communityWindow)]),
        ...(terms.turnBuckets === null ? [] : [word(terms.turnBuckets)]),
        // funded: what the creation sent, which it doesn't here.
        word(0n),
      ].join("")}`,
    };
  };

  it("is created when the receipt shows the factory made this owner's vault, and only the factory's word counts", async () => {
    expect(decodeVaultEvent(vaultCreated(FACTORY, OWNER))).toMatchObject({ name: "VaultCreated", owner: OWNER, vault: VAULT, terms: TERMS });
    const hash = `0x${"cd".repeat(32)}` as Hex;
    const late = creation.at + CREATION_GRACE_MS;
    const receipt = (logs: unknown[]) =>
      scripted({ ...noCode, eth_getTransactionReceipt: () => ({ status: "0x1", logs }), eth_getTransactionByHash: () => null });
    expect(await settleCreation(receipt([vaultCreated(FACTORY, OWNER)]), { plan: UNCREATED, creation: { ...creation, hash }, nowMs: late })).toEqual({
      kind: "created",
      vault: VAULT,
    });
    // A look-alike from another emitter, or the factory's word about another owner, is not this creation.
    for (const log of [vaultCreated(STRANGER, OWNER), vaultCreated(FACTORY, STRANGER)]) {
      const outcome = await settleCreation(receipt([log]), { plan: UNCREATED, creation: { ...creation, hash }, nowMs: late });
      expect(outcome.kind).toBe("failed");
    }
    // Nor is another release's factory's word, when the creation says where it was sent.
    expect((await settleCreation(receipt([vaultCreated(V1_FACTORY, OWNER, "v1")]), { plan: UNCREATED, creation: { ...creation, hash }, nowMs: late })).kind).toBe(
      "failed",
    );
  });

  /** One sent before the app created on v2, recorded without its factory: every release's factory is asked. */
  it("settles a creation recorded before releases were told apart, under whichever release's factory made it", async () => {
    const hash = `0x${"cd".repeat(32)}` as Hex;
    const { factory: _f, ...older } = { ...creation, vault: V1_VAULT, hash };
    const receipt = scripted({
      ...noCode,
      eth_getTransactionReceipt: () => ({ status: "0x1", logs: [vaultCreated(V1_FACTORY, OWNER, "v1")] }),
      eth_getTransactionByHash: () => null,
    });
    expect(await settleCreation(receipt, { plan: UNCREATED, creation: older, nowMs: creation.at + CREATION_GRACE_MS })).toEqual({
      kind: "created",
      vault: V1_VAULT,
    });
  });
});

describe("a plan worked out from its vault", () => {
  it("rebuilds a vault's plan from its own terms: a paused vault plan pointing at it, which its card sees as agreeing", () => {
    const plan = planFromVault({ vault: VAULT, terms: TERMS, chainId: CHAIN });
    expect(plan).toEqual({
      id: vaultPlanId(VAULT),
      chainId: CHAIN,
      sell: NATIVE_TOKEN,
      buy: SPX,
      amountPerBuy: AMOUNT.toString(),
      intervalSeconds: 3_600,
      maxBuys: 5,
      startAt: START,
      vault: VAULT,
    });
    const card = vaultPlanState({ plan, account: OWNER, read: state(), readAtMs: 0 });
    expect(card).toMatchObject({ kind: "active", mine: true, mismatches: [] });
  });

  it("closes through the vault Guard's checks with that plan, as a card's close does, for its owner only", () => {
    const plan = planFromVault({ vault: VAULT, terms: TERMS, chainId: CHAIN });
    const claim = { address: VAULT, owner: OWNER, nonce: NONCE, terms: TERMS, release: "v2" as const };
    expect(runVaultChecks(closeVaultTx({ chainId: CHAIN, account: OWNER, plan, claim }), CHAIN)).toEqual([]);
    expect(runVaultChecks(closeVaultTx({ chainId: CHAIN, account: STRANGER, plan, claim }), CHAIN).map((v) => v.code)).toContain(
      "VAULT_MALFORMED",
    );
    // A plan rebuilt for another vault doesn't close this one.
    const elsewhere = planFromVault({ vault: `0x${"beef".padStart(40, "0")}` as Address, terms: TERMS, chainId: CHAIN });
    expect(runVaultChecks(closeVaultTx({ chainId: CHAIN, account: OWNER, plan: elsewhere, claim }), CHAIN).map((v) => v.code)).toContain(
      "VAULT_MALFORMED",
    );
  });
});
