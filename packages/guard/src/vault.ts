/**
 * The Guard, applied to an auto-buy vault.
 *
 * A vault plan's buys are not signed by anyone this app controls: a contract
 * holds the budget and makes each buy itself, whoever triggers it. What the
 * user's wallet does sign are the four transactions the host composes around
 * it: create it (funding it in the same transaction), fund it, close it and
 * take everything back, and make a due buy themselves. Each moves the user's
 * money or decides where it will sit, so each passes through here: the host
 * wrote them, and that has never been an exemption. The vault's address and
 * state come from reads over the network, and a bug in either looks, at the
 * moment of signing, exactly like an attack.
 *
 * ## Every release
 *
 * Releases are data (`DEPLOYMENTS`, `@spdex/vault`'s releases.ts), and what
 * a release's vaults can do is its source's (`SOURCES[source].features`),
 * read from the ABIs by the build. Nothing here names a release: it asks
 * whether a release's `execute` takes `rewardTo`, whether its terms carry a
 * community window and turns. v1's factory and every vault it made run
 * unchanged for good: a 112-byte clone of terms, and `execute()`, which pays
 * the buy fee to whoever calls. v2's adds a community window and its turns to
 * each vault's terms (117 bytes) and `execute(rewardTo)`, which pays whoever
 * its caller names and, inside the window, only the owner or an eligible SPX
 * holder. Every release's vault is still funded, closed and triggered here;
 * vaults are created only on the latest release.
 *
 * ## What is proved without the chain
 *
 * Every call is compared byte for byte with a fresh encoding by the same
 * functions the host uses (`@spdex/vault`), and aimed at the one place it may
 * go: a creation at the factory `factoryAddress(deployment)` computes — an
 * address that commits to the factory's code, its list of markets and the
 * registry its vaults ask — and everything else at the plan's vault.
 *
 * Whether that vault is a real one, and the account's, is proved the same way,
 * with no read at all. A vault's address is where its factory's CREATE2 puts
 * a clone carrying its owner and its terms (`predictVault`), so an address
 * equal to the prediction for this account, a nonce and these terms can only
 * be the factory's vault for this account on exactly these terms. The host
 * supplies the owner, nonce, terms and release from its reads; none of it is
 * believed, because a lie changes the prediction: a claim is predicted from
 * its release's factory, computed from that release's source and recorded
 * arguments, and its source's clone layout, so a vault claimed as another
 * release's is a vault that isn't there. That is
 * what lets the static layer hold funding to what the terms allow, compare
 * the terms with the plan the user wrote, and encode a buy as its release
 * takes it.
 *
 * A creation's buy fee (`keeperReward`) is also held to the 0.69% ceiling
 * (`@spdex/vault`'s fee.ts): the whole fee, the network cost included, and
 * the most anyone who triggers a buy is ever paid for it. It is the factory's
 * own `MAX_REWARD_BPS`, so the factory would refuse more as well; the Guard
 * says so first, by name and figure, before anyone pays gas to hear it. Only
 * creations: an existing vault is funded, closed and triggered whatever its
 * terms say, since refusing those would trap its owner's money.
 *
 * ## What only simulation shows
 *
 * That the code is there. The factory and each vault live at addresses fixed
 * before they exist, and ether sent to one that has no code yet succeeds and
 * is lost. So a transaction that sends ether — a creation that funds, or a
 * funding — is never signed unchecked: without a simulation it is refused
 * whatever `requireSimulation` says. One that sends none — closing, triggering,
 * an unfunded creation — can at worst waste its fee, and follows the setting
 * as a swap does. Closing in particular must stay possible on an endpoint
 * that cannot simulate; a Guard that refused it would be keeping the user from
 * their own money.
 *
 * Then the effects, with WETH counted from its `Deposit` and `Withdrawal`
 * events as well as its transfers, because wrapping moves WETH balances
 * without a `Transfer`:
 *
 *   create   the factory announces exactly one vault — for this account, on
 *            these terms, at the predicted address — and it holds, as WETH,
 *            every wei the account sent.
 *   fund     what left the account arrived as the vault's WETH; anything the
 *            vault did not need came back.
 *   close    the account only receives, and receives at least what the vault
 *            gave up.
 *   trigger  one buy, made by this account and paid to the `rewardTo` it
 *            names: a v2 vault's owner, who must be the account (Buy now
 *            is the owner's own, and its fee comes back to them), or for a
 *            v1 vault the account itself, which v1 pays whoever calls. The
 *            owner receives at least the floor read beforehand, the fee's
 *            recipient at least the fee, and the vault parts with no more
 *            than one buy and that fee.
 *
 * And for all four: nothing leaves the account beyond the ether it sends, and
 * the account grants no allowance.
 *
 * ## What it cannot catch
 *
 * The vault is unaudited, and this checks the vault's behaviour in one
 * simulation against the rules above, not the contract. A price that moves
 * between the simulation and the block can still refuse a buy on chain; the
 * vault's own floor is what then protects the owner, and the transaction's fee
 * is lost.
 *
 * It rests on one service's word. A service that lies about the state and
 * fakes the simulation to match is not caught here; what it can't do is send
 * the ether anywhere but a factory or a vault of the account's, since those
 * addresses are computed, not read.
 */

import type { SimLog, SimulationProvider } from "@spdex/chain";
import { NATIVE_TOKEN, SimulationUnavailableError } from "@spdex/chain";
import {
  BaseUnitsSchema,
  rejected,
  unverified,
  verified,
  type Address,
  type Call,
  type DcaPlan,
  type GuardVerdict,
  type GuardViolation,
  type Hex,
} from "@spdex/core";
import {
  BUY_FEE_CEILING_BPS,
  DEPLOYMENTS,
  LATEST_RELEASE,
  MAINNET_DEPLOYMENT,
  SOURCES,
  V1_MAINNET_DEPLOYMENT,
  deploymentOf,
  decodeVaultEvent,
  encodeClose,
  encodeCreateVault,
  encodeExecute,
  encodeExecuteV1,
  encodeFund,
  factoryAddress,
  feeCeiling,
  feeShareText,
  predictVault,
  termsOfPlan,
  termsProblems,
  vaultBudget,
  vaultsCreatedBy,
  withinFeeCeiling,
  type FactoryDeployment,
  type SourceFeatures,
  type V1FactoryDeployment,
  type VaultEvent,
  type VaultPlan,
  type VaultRelease,
  type VaultTerms,
} from "@spdex/vault";
import { deltaFor, observeEffects, type ObservedEffects } from "./effects.js";

// ─── What the host hands over ─────────────────────────────────────────────────

/**
 * What the host does with the account's own vault. The static layer admits
 * these and no other, and `VaultGuard`'s effects check has a case for each and
 * a `never` for anything else, so an action added here without its checks
 * fails to compile rather than coming back verified.
 */
export const VAULT_ACTIONS = ["create", "fund", "close", "trigger"] as const;
export type VaultAction = (typeof VAULT_ACTIONS)[number];

/**
 * A vault as the host read it. None of it is trusted: it is accepted only when
 * `address` is where `release`'s factory puts a vault for `owner` with `nonce`
 * and `terms` (see the header), and then every field is the vault's own.
 */
export interface VaultClaim {
  address: Address;
  owner: Address;
  /** The factory nonce the vault was created with; `findVaultNonce` finds it. */
  nonce: bigint;
  /** Its release's source's shape: v1's have `communityWindow` and `turnBuckets` null, v2's both. */
  terms: VaultTerms;
  /**
   * Which release's factory made it, as `readVault` reports it (the factory
   * that vouches for it): one of `DEPLOYMENTS`. Never inferred here from the
   * terms' shape: it says which factory and which clone layout the address is
   * predicted with, so a claim that names the wrong one names no vault at all.
   */
  release: VaultRelease;
}

interface VaultIntentBase {
  version: 1;
  chainId: number;
  /** Who signs and sends: the connected wallet. */
  account: Address;
  /** The plan as this browser's config holds it — never as a vault or a link describes it. */
  plan: DcaPlan;
}

export interface VaultCreateIntent extends VaultIntentBase {
  action: "create";
  /** The terms to create with: the plan's own, plus the market, the keeper's reward and the slippage. */
  terms: VaultPlan;
  /** The factory's `nonces(account)` before this creation (`readVaultNonce`): where the vault will land. */
  nonce: bigint;
  /** Chain time — the latest block's timestamp — which the factory judges `startAt` by. */
  nowSeconds: bigint;
}

export interface VaultFundIntent extends VaultIntentBase {
  action: "fund";
  vault: VaultClaim;
  /**
   * As read from the vault just now. They can only narrow what may be sent:
   * the terms bound it anyway, and the vault returns what it does not need.
   */
  buysDone: bigint;
  wethBalance: bigint;
}

export interface VaultCloseIntent extends VaultIntentBase {
  action: "close";
  vault: VaultClaim;
}

/**
 * "Buy now": the owner makes their own vault's due buy.
 *
 * For a vault whose `execute` takes `rewardTo` (v2 on) the call is
 * `execute(owner)`, which the community window never refuses and which pays
 * the buy fee back to the owner; only the owner may send it here, since anyone
 * else would pay the network fee for a fee that isn't theirs. For a v1 vault
 * it is `execute()`, which pays whoever calls, and may still be sent by
 * anyone, as a keeper would.
 */
export interface VaultTriggerIntent extends VaultIntentBase {
  action: "trigger";
  vault: VaultClaim;
  /** The least the owner may receive: the vault's `quote().floorOut`, read just before. */
  floorOut: bigint;
  /**
   * Who the buy fee is paid to, as the host states it: the vault's owner for
   * a vault that takes `rewardTo` (the `execute(owner)` it sends), the account
   * for a v1 vault (which pays whoever calls). Anything else is refused: it
   * would describe a payment the call does not make, or one the account
   * shouldn't.
   */
  rewardTo: Address;
}

export type VaultIntent = VaultCreateIntent | VaultFundIntent | VaultCloseIntent | VaultTriggerIntent;

/** One vault transaction: exactly one call, from `intent.account`. */
export interface VaultTxPlan {
  version: 1;
  intent: VaultIntent;
  calls: Call[];
}

export interface VaultGuardOptions {
  chainId: number;
  requireSimulation: boolean;
  /**
   * The latest release's factory's arguments, and so its markets and registry:
   * mainnet's by default, which the local fork shares. Every vault created is
   * created on it. Earlier releases are proved against their recorded
   * arguments, on the same chain.
   */
  deployment?: FactoryDeployment;
  /** The arguments releases without a registry (v1's) are proved against: mainnet's by default. */
  v1Deployment?: V1FactoryDeployment;
}

// ─── Small, careful readers ───────────────────────────────────────────────────

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO = /^0x0{40}$/i;

/** An address that could own, sign or receive: well-formed, and not the zero address. */
const isUsableAddress = (value: unknown): value is Address =>
  typeof value === "string" && ADDRESS.test(value) && !ZERO.test(value);

const lower = (value: string): Address => value.toLowerCase() as Address;

/**
 * Address equality that answers "no" instead of throwing on a missing field.
 * A Guard that throws has not refused.
 */
const sameAddress = (a: unknown, b: unknown): boolean =>
  typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

const UINT256_MAX = (1n << 256n) - 1n;

/** A whole number a contract could hold: a bigint from zero to 2^256 − 1, so no encoder throws on it. */
const isAmount = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n && value <= UINT256_MAX;

const TERM_AMOUNTS = ["amountPerBuy", "interval", "maxBuys", "startAt", "keeperReward", "maxSlippageBps"] as const;

/** A release `DEPLOYMENTS` lists; anything else is no release, and fails closed. */
const isListedRelease = (value: unknown): value is VaultRelease => typeof value === "string" && DEPLOYMENTS.some((d) => d.id === value);

/** What a listed release's vaults can do: its source's features. */
const featuresOfRelease = (release: VaultRelease): SourceFeatures => SOURCES[deploymentOf(release).source].features;

/**
 * Terms whose every field is the right kind of thing for `release`'s source,
 * so arithmetic on them cannot throw or coerce: a community window and turns
 * where the source's terms carry them, `null` where they don't. Terms of
 * another source's shape are no vault of this release's, whatever the claim
 * says.
 */
function termsAreWellFormed(terms: unknown, release: VaultRelease): terms is VaultTerms {
  if (typeof terms !== "object" || terms === null) return false;
  const t = terms as Record<string, unknown>;
  const features = featuresOfRelease(release);
  return (
    isUsableAddress(t["tokenOut"]) &&
    isUsableAddress(t["pair"]) &&
    isUsableAddress(t["oraclePool"]) &&
    TERM_AMOUNTS.every((field) => isAmount(t[field])) &&
    (features.communityWindow ? isAmount(t["communityWindow"]) : t["communityWindow"] === null) &&
    (features.turns ? isAmount(t["turnBuckets"]) : t["turnBuckets"] === null)
  );
}

/** A creation's plan: the latest release's, so with a community window and turns, every figure whole and non-negative. */
function planIsWellFormed(plan: unknown): plan is VaultPlan {
  if (typeof plan !== "object" || plan === null) return false;
  const p = plan as Record<string, unknown>;
  return (
    isAmount(p["marketIndex"]) && isAmount(p["communityWindow"]) && isAmount(p["turnBuckets"]) && TERM_AMOUNTS.every((field) => isAmount(p[field]))
  );
}

/**
 * Where each contract a vault transaction may go is, for one Guard: every
 * listed release's factory.
 * Computed from each release's source and arguments, never read, and each
 * only when first needed: each hashes a creation code.
 */
class ReleaseContracts {
  readonly #factories = new Map<VaultRelease, Address>();

  constructor(
    readonly deployment: FactoryDeployment,
    readonly v1Deployment: V1FactoryDeployment,
  ) {}

  /**
   * A listed release's factory: the latest's from `deployment`, the only one
   * vaults are created on; a release without a registry (v1's) from
   * `v1Deployment`; any other from its recorded markets and registry, on
   * `deployment`'s chain.
   */
  factoryOf(release: VaultRelease): Address {
    let address = this.#factories.get(release);
    if (address === undefined) {
      const recorded = deploymentOf(release);
      const { weth, uniswapV2Factory, uniswapV3Factory } = this.deployment;
      const args: FactoryDeployment | V1FactoryDeployment =
        release === LATEST_RELEASE
          ? this.deployment
          : recorded.registry === null
            ? this.v1Deployment
            : { weth, uniswapV2Factory, uniswapV3Factory, registry: recorded.registry, markets: recorded.markets };
      address = lower(factoryAddress(args, recorded.source));
      this.#factories.set(release, address);
    }
    return address;
  }

  /** The latest release's factory, which commits to its markets and its registry: the only one vaults are created on. */
  get factory(): Address {
    return this.factoryOf(LATEST_RELEASE);
  }

  /** v1's factory, from its frozen source: `DEPLOYMENTS`' first, which v1 claims are proved against. */
  get v1Factory(): Address {
    return this.factoryOf(DEPLOYMENTS[0]!.id);
  }

  /** The listed release whose factory `address` is, or null. */
  releaseOfFactory(address: Address): VaultRelease | null {
    return DEPLOYMENTS.find((d) => this.factoryOf(d.id) === lower(address))?.id ?? null;
  }
}

// ─── The plan against the vault ───────────────────────────────────────────────

/** One way a vault differs from the plan that points at it. */
export interface VaultTermsMismatch {
  field: "sell" | "buy" | "amountPerBuy" | "intervalSeconds" | "maxBuys" | "startAt";
  plan: string;
  vault: string;
}

/**
 * Where a vault's terms differ from the plan in the config, field by field;
 * empty when they agree on everything the plan says.
 *
 * The keeper's reward, the slippage allowance and a v2 vault's community
 * window are the vault's alone — a plan has no field for any of them — so they
 * cannot differ. A plan field that is
 * not a valid number differs from every vault, rather than being skipped.
 * The app shows a non-empty answer as "the vault's terms differ from this
 * plan"; the Guard refuses to fund a vault, or trigger its buy, on one.
 */
export function vaultTermsMismatches(plan: DcaPlan, terms: VaultTerms): VaultTermsMismatch[] {
  const out: VaultTermsMismatch[] = [];
  const whole = (value: unknown): bigint | null => (Number.isSafeInteger(value) ? BigInt(value as number) : null);
  const compare = (field: VaultTermsMismatch["field"], planValue: bigint | null, raw: unknown, vault: bigint) => {
    if (planValue !== vault) out.push({ field, plan: String(raw), vault: vault.toString() });
  };

  // A vault pays with ether, held as WETH; a plan that sells anything else is
  // not the plan this vault carries out.
  if (!sameAddress(plan.sell, NATIVE_TOKEN)) out.push({ field: "sell", plan: String(plan.sell), vault: NATIVE_TOKEN });
  if (!sameAddress(plan.buy, terms.tokenOut)) out.push({ field: "buy", plan: String(plan.buy), vault: terms.tokenOut });
  const perBuy = BaseUnitsSchema.safeParse(plan.amountPerBuy).success ? BigInt(plan.amountPerBuy) : null;
  compare("amountPerBuy", perBuy, plan.amountPerBuy, terms.amountPerBuy);
  compare("intervalSeconds", whole(plan.intervalSeconds), plan.intervalSeconds, terms.interval);
  compare("maxBuys", whole(plan.maxBuys), plan.maxBuys, terms.maxBuys);
  compare("startAt", whole(plan.startAt), plan.startAt, terms.startAt);
  return out;
}

/**
 * The factory nonce a vault was created with, found by predicting each one
 * below the owner's count (`findVaultNonce`), with the bound on that work. They
 * live in @spdex/vault beside `predictVault`, since an owner search proves a
 * vault by its nonce the way a claim does; they are exported from here too,
 * for everything that built a `VaultClaim` with them before.
 */
export { findVaultNonce, MAX_VAULT_NONCE_SEARCH } from "@spdex/vault";

// ─── The static layer ─────────────────────────────────────────────────────────

/**
 * Every check decidable without the chain, the chain check included.
 *
 * Pure and complete: nothing is left for the caller to remember, and nothing
 * here assumes the plan or the claim passed a schema — each figure is checked for shape before
 * any arithmetic, and one that fails refuses rather than throws.
 */
export function runVaultChecks(
  plan: VaultTxPlan,
  chainId: number,
  deployment: FactoryDeployment = MAINNET_DEPLOYMENT,
  v1Deployment: V1FactoryDeployment = V1_MAINNET_DEPLOYMENT,
): GuardViolation[] {
  return staticChecks(plan, chainId, new ReleaseContracts(deployment, v1Deployment));
}

function staticChecks(plan: VaultTxPlan, chainId: number, contracts: ReleaseContracts): GuardViolation[] {
  const { deployment } = contracts;
  const factory = contracts.factory;
  const { intent } = plan;
  const violations: GuardViolation[] = [];
  const malformed = (message: string, detail?: Record<string, string>) =>
    violations.push({ code: "VAULT_MALFORMED", message, ...(detail === undefined ? {} : { detail }) });

  if (typeof intent !== "object" || intent === null) {
    malformed("the transaction has no intent to hold it to");
    return violations;
  }
  const action = (intent as { action?: unknown }).action;
  if (!(VAULT_ACTIONS as readonly unknown[]).includes(action)) {
    malformed(`"${String(action)}" is not something spDEX does with a vault`);
    return violations;
  }
  if (typeof intent.plan !== "object" || intent.plan === null) {
    malformed("the transaction names no plan to hold it to");
    return violations;
  }

  if (intent.chainId !== chainId) {
    violations.push({
      code: "CHAIN_MISMATCH",
      message: `vault transaction targets chain ${intent.chainId}, host is on ${chainId}`,
      detail: { expected: String(chainId), actual: String(intent.chainId) },
    });
  }
  // The factory's address is the same on every chain it is deployed to, so
  // nothing on chain would notice a plan written for another one.
  if (intent.plan.chainId !== chainId) {
    violations.push({
      code: "CHAIN_MISMATCH",
      message: `the plan is for chain ${intent.plan.chainId}, the host is on ${chainId}`,
      detail: { expected: String(chainId), actual: String(intent.plan.chainId) },
    });
  }

  if (!isUsableAddress(intent.account)) {
    malformed("the transaction names no account to send it", { account: String(intent.account) });
    return violations;
  }
  const account = lower(intent.account);

  if (plan.calls.length !== 1) {
    malformed(`a vault transaction is one call, not ${plan.calls.length}`);
    return violations;
  }
  const call = plan.calls[0]!;
  const target = String(call.to).toLowerCase();
  const data = String(call.data).toLowerCase();
  if (typeof call.value !== "bigint" || call.value < 0n) {
    malformed(`the call sends ${String(call.value)} wei, which is not an amount`);
    return violations;
  }

  /** The call must be exactly `expected`, sent to `to`: the whole calldata, not just the selector. */
  const expectCall = (to: Address, expected: Hex, what: string) => {
    if (target !== to) {
      const older = intent.action === "create" ? contracts.releaseOfFactory(target as Address) : null;
      if (older !== null) {
        // An earlier release's factory still makes vaults for anyone who asks
        // it — v1's with no community window and a fee paid to whoever calls —
        // but spDEX creates vaults only on the latest.
        malformed(`the vault creation is sent to ${older}'s factory, ${target}: vaults are created only on ${LATEST_RELEASE}'s, ${to}`, {
          expected: to,
          actual: target,
          release: older,
        });
      } else {
        malformed(`the ${what} is sent to ${target}, not ${to}`, { expected: to, actual: target });
      }
    }
    if (data !== expected.toLowerCase()) {
      malformed(`the call is not the ${what} its intent describes`, { expected, actual: data });
    }
  };

  if (intent.action === "create") {
    const terms = intent.terms;
    if (intent.plan.vault !== undefined) {
      // A plan has one vault. A second would leave the config pointing at one
      // and the money in two, with nothing in this browser leading to the other.
      malformed(`the plan already has a vault, ${intent.plan.vault}`, { vault: String(intent.plan.vault) });
    }
    if (!planIsWellFormed(terms)) {
      malformed("the vault's terms are not all whole, non-negative numbers");
      return violations;
    }
    if (!isAmount(intent.nonce)) malformed(`${String(intent.nonce)} is not a factory nonce`);

    let expected: VaultTerms | null = null;
    try {
      expected = termsOfPlan(terms, deployment);
    } catch {
      // A market off the factory's list: `termsProblems` names it below.
    }
    if (expected !== null) {
      for (const mismatch of vaultTermsMismatches(intent.plan, expected)) {
        malformed(`the vault would ${mismatchWords(mismatch)}`, { ...mismatch });
      }
    }
    if (typeof intent.nowSeconds !== "bigint") {
      malformed("the creation has no chain time to judge its start by");
    } else {
      // The factory's own refusals, named before anyone pays gas to hear them.
      // Its limit on the buy fee is said once, below, with its figures.
      for (const problem of termsProblems(terms, intent.nowSeconds, deployment)) {
        if (problem === "RewardTooLarge" && terms.amountPerBuy > 0n) continue;
        malformed(`the factory would refuse these terms: ${problem}`, { error: problem });
      }
    }
    // The 0.69% ceiling on the buy fee (see the header): a draft sized under
    // an older rule, or terms from a link, can't ask for a vault that pays
    // more. A zero amount is the factory's refusal above, and has no ceiling
    // to be over.
    if (terms.amountPerBuy > 0n && !withinFeeCeiling(terms.keeperReward, terms.amountPerBuy)) {
      const ceiling = feeCeiling(terms.amountPerBuy);
      const percent = feeShareText(Number(BUY_FEE_CEILING_BPS));
      malformed(`the buy fee is ${terms.keeperReward} wei, above the ${percent}% ceiling (${ceiling} wei)`, {
        reward: terms.keeperReward.toString(),
        ceiling: ceiling.toString(),
      });
    }

    expectCall(factory, encodeCreateVault(terms), "vault creation");
    // Up to the whole budget may be sent along: it arrives in the vault as
    // WETH. More is refused by the factory as well, but only on chain.
    const budget = vaultBudget(terms);
    if (call.value > budget) {
      malformed(`the creation sends ${call.value} wei, more than the plan's whole budget of ${budget}`, {
        value: call.value.toString(),
        budget: budget.toString(),
      });
    }
    return violations;
  }

  // Fund, close and trigger all act on an existing vault, and only the
  // plan's own. The claim is checked against its address before anything
  // else about it is used.
  const claim = intent.vault;
  if (
    typeof claim !== "object" ||
    claim === null ||
    !isUsableAddress(claim.address) ||
    !isUsableAddress(claim.owner) ||
    !isAmount(claim.nonce) ||
    !isListedRelease(claim.release)
  ) {
    malformed("the transaction does not say which vault, whose, from which release and on what terms");
    return violations;
  }
  const release = claim.release;
  const features = featuresOfRelease(release);
  if (!termsAreWellFormed(claim.terms, release)) {
    // A v1 vault has no community window and a v2 vault always has one, and
    // its turns: terms of another shape are another source's, or none at all.
    malformed(`the vault's terms are not a ${release} vault's`, { release });
    return violations;
  }
  const vault = lower(claim.address);
  const owner = lower(claim.owner);

  let predicted: Address | null = null;
  try {
    predicted = lower(predictVault({ factory: contracts.factoryOf(release), owner, nonce: claim.nonce, terms: claim.terms }));
  } catch {
    // Terms too large to pack into a clone: no factory vault has them.
  }
  if (predicted !== vault) {
    malformed(`${vault} is not ${release}'s factory's vault for ${owner} on these terms`, {
      vault,
      owner,
      release,
      ...(predicted === null ? {} : { predicted }),
    });
    // Every check below reads the claim, which is now unproved.
    return violations;
  }

  if (!sameAddress(intent.plan.vault, vault)) {
    malformed(`the plan's vault is ${String(intent.plan.vault)}, not ${vault}`, {
      expected: String(intent.plan.vault),
      actual: vault,
    });
  }

  if (intent.action === "fund" || intent.action === "close") {
    // Only the owner can do either — the vault refuses anyone else — and
    // funding someone else's vault would be a gift, not a plan.
    if (owner !== account) {
      malformed(`the vault belongs to ${owner}, not the account sending this`, { owner, account });
    }
  }

  // Funding and a buy both spend by the plan's terms, so they must be the
  // plan's terms. Closing is not held to that: it only ever returns the
  // owner's money, and a config that disagrees with the vault is no reason to
  // keep someone from their own funds.
  if (intent.action !== "close") {
    for (const mismatch of vaultTermsMismatches(intent.plan, claim.terms)) {
      malformed(`the vault's terms differ from the plan: it would ${mismatchWords(mismatch)}`, { ...mismatch });
    }
  }

  if (intent.action === "fund") {
    expectCall(vault, encodeFund(), "funding");
    const { buysDone, wethBalance } = intent;
    if (!isAmount(buysDone) || buysDone > claim.terms.maxBuys || !isAmount(wethBalance)) {
      // More buys done than the vault has would make the room negative.
      malformed("the vault's progress or balance, as read, cannot be true", {
        buysDone: String(buysDone),
        wethBalance: String(wethBalance),
      });
      return violations;
    }
    // The vault's own arithmetic in `fund` (and `fundingRoom`'s): what the
    // remaining buys and their rewards need, less what it already holds.
    const need = (claim.terms.maxBuys - buysDone) * (claim.terms.amountPerBuy + claim.terms.keeperReward);
    const room = need > wethBalance ? need - wethBalance : 0n;
    if (call.value === 0n) {
      malformed("the funding sends nothing");
    } else if (room === 0n) {
      malformed("the vault already holds what its remaining buys and their buy fees need", {
        wethBalance: wethBalance.toString(),
      });
    } else if (call.value > room) {
      malformed(`the funding sends ${call.value} wei, more than the remaining buys need (${room})`, {
        value: call.value.toString(),
        room: room.toString(),
      });
    }
    return violations;
  }

  if (call.value !== 0n) {
    // Neither closing nor a buy takes ether. Attaching some is how a
    // plain-looking call smuggles value out.
    malformed(`the call attaches ${call.value} wei, and ${intent.action === "close" ? "closing" : "a buy"} takes none`, {
      value: call.value.toString(),
    });
  }

  if (intent.action === "close") {
    expectCall(vault, encodeClose(), "close");
    return violations;
  }

  // Who the buy fee goes to, which the release's source decides. A vault
  // whose `execute` takes `rewardTo` pays the address its call names, and
  // Buy now names the owner: the one `rewardTo` its community window
  // never refuses, and one that gains the sender nothing — so only the owner
  // sends it, as only the owner funds. A v1 vault pays whoever calls, so its
  // fee is the account's.
  const takesRewardTo = features.executeTakesRewardTo;
  const rewardTo = intent.rewardTo;
  if (!isUsableAddress(rewardTo)) {
    malformed("the buy names nobody to pay its fee to", { rewardTo: String(rewardTo) });
  } else if (takesRewardTo && lower(rewardTo) !== owner) {
    malformed(`the buy fee would go to ${lower(rewardTo)}, not the vault's owner`, { rewardTo: lower(rewardTo), owner });
  } else if (!takesRewardTo && lower(rewardTo) !== account) {
    malformed(`a ${release} vault pays its buy fee to whoever sends the buy, the account, not ${lower(rewardTo)}`, {
      rewardTo: lower(rewardTo),
      account,
    });
  }
  if (takesRewardTo && owner !== account) {
    malformed(`the vault belongs to ${owner}: only its owner triggers a buy whose fee goes back to the owner`, { owner, account });
  }
  expectCall(vault, takesRewardTo ? encodeExecute(owner) : encodeExecuteV1(), "buy");
  // With nobody's price in front of them, a buy with no floor would accept
  // any price. The vault keeps its own, and this is the host's reading of it.
  if (typeof intent.floorOut !== "bigint" || intent.floorOut <= 0n) {
    malformed("the buy has no price floor to hold the owner's receipt to", { floorOut: String(intent.floorOut) });
  }
  return violations;
}

function mismatchWords(mismatch: VaultTermsMismatch): string {
  switch (mismatch.field) {
    case "sell":
      return `sell ${mismatch.vault}, not the plan's ${mismatch.plan}`;
    case "buy":
      return `buy ${mismatch.vault}, not the plan's ${mismatch.plan}`;
    case "amountPerBuy":
      return `spend ${mismatch.vault} a buy, not the plan's ${mismatch.plan}`;
    case "intervalSeconds":
      return `buy every ${mismatch.vault}s, not the plan's ${mismatch.plan}s`;
    case "maxBuys":
      return `make ${mismatch.vault} buys, not the plan's ${mismatch.plan}`;
    case "startAt":
      return `start at ${mismatch.vault}, not the plan's ${mismatch.plan}`;
  }
}

/** WETH9's `Deposit(address indexed dst, uint256 wad)` and `Withdrawal(address indexed src, uint256 wad)`. */
const WETH_DEPOSIT = "0xe1fffcc4923d04b559f4d29a8bfc6cda04eb5b0d3c460751c2402c5c5cc9109c";
const WETH_WITHDRAWAL = "0x7fcf532c15f0a6db0bd6d0e038bea71d30d808c7d98cb3bf7268a95bf5081b65";

/**
 * What a simulation moved, with WETH counted in full.
 *
 * `observeEffects` reads `Transfer`s, and wrapping or unwrapping changes a
 * WETH balance with a `Deposit` or `Withdrawal` instead — which is how a
 * vault's budget arrives and leaves. WETH9 changes a balance in no other way,
 * so transfers plus these two are the whole of it. Ether moved by value
 * arrives as `Transfer`s from `NATIVE_TOKEN`, courtesy of `traceTransfers`.
 */
interface Movements {
  effects: ObservedEffects;
  /** Net WETH wrapped for (positive) or unwrapped by (negative) each account. */
  wrapped: Map<Address, bigint>;
  undecodable: number;
}

function readMovements(logs: SimLog[], weth: Address): Movements {
  const effects = observeEffects(logs);
  const wrapped = new Map<Address, bigint>();
  let undecodable = effects.undecodable;
  for (const log of logs) {
    if (!sameAddress(log.address, weth)) continue;
    const topic = log.topics[0]?.toLowerCase();
    const sign = topic === WETH_DEPOSIT ? 1n : topic === WETH_WITHDRAWAL ? -1n : 0n;
    if (sign === 0n) continue;
    const who = log.topics[1];
    // A wrap we cannot read is counted, not ignored, as a transfer is.
    if (!who || who.length !== 66 || !/^0x[0-9a-fA-F]{64}$/.test(log.data)) {
      undecodable += 1;
      continue;
    }
    const account = lower(`0x${who.slice(26)}`);
    wrapped.set(account, (wrapped.get(account) ?? 0n) + sign * BigInt(log.data));
  }
  return { effects, wrapped, undecodable };
}

const etherOf = (moved: Movements, account: Address): bigint => deltaFor(moved.effects, NATIVE_TOKEN, account);
const wethOf = (moved: Movements, weth: Address, account: Address): bigint =>
  deltaFor(moved.effects, weth, account) + (moved.wrapped.get(account) ?? 0n);

/**
 * Check a vault transaction: static, then simulated from the account.
 *
 * Its own class rather than an option on the Guard, for the reason every path
 * here has one: an option on a check is one edit away from an exemption in it.
 * The swap Guard does not run: a vault transaction is not a swap, and a buy
 * the vault makes is judged by the vault's own floor and by the effects below.
 */
export class VaultGuard {
  readonly #deployment: FactoryDeployment;
  readonly #contracts: ReleaseContracts;
  readonly #factory: Address;
  readonly #weth: Address;

  constructor(
    private readonly simulation: SimulationProvider,
    private readonly options: VaultGuardOptions,
  ) {
    this.#deployment = options.deployment ?? MAINNET_DEPLOYMENT;
    this.#contracts = new ReleaseContracts(this.#deployment, options.v1Deployment ?? V1_MAINNET_DEPLOYMENT);
    // Computed once: it hashes the factory's whole creation code.
    this.#factory = this.#contracts.factory;
    this.#weth = lower(this.#deployment.weth);
  }

  /** The factory this Guard holds creations to: the latest release's, the only one vaults are created on. */
  get factory(): Address {
    return this.#factory;
  }

  /** v1's factory, frozen: the one v1 claims are proved against. Computed, never read. */
  get v1Factory(): Address {
    return this.#contracts.v1Factory;
  }

  async check(plan: VaultTxPlan): Promise<GuardVerdict> {
    const staticViolations = staticChecks(plan, this.options.chainId, this.#contracts);
    if (staticViolations.length > 0) return rejected(staticViolations);

    // Non-null: the static layer refuses anything but exactly one call.
    const sendsEther = plan.calls[0]!.value > 0n;
    // Never signed on the static layer alone, and never on one service's
    // test-run when a second was set and didn't answer.
    const unchecked = (violation: GuardViolation): GuardVerdict => {
      if (sendsEther) {
        return rejected([
          {
            ...violation,
            // See the header: the code at a fixed address is the one thing the
            // static layer cannot establish, and ether sent where there is none
            // is gone.
            message: `${violation.message}; a vault transaction that sends ether is never signed unchecked`,
          },
        ]);
      }
      return this.options.requireSimulation ? rejected([violation]) : unverified([violation]);
    };

    if (!(await this.simulation.isAvailable())) {
      return unchecked({
        code: "SIMULATION_UNAVAILABLE",
        message: "this RPC cannot simulate transactions, so the vault transaction has not been verified",
        detail: { provider: this.simulation.kind },
      });
    }

    let outcome;
    try {
      outcome = await this.simulation.simulate({
        chainId: this.options.chainId,
        account: plan.intent.account,
        calls: plan.calls,
      });
    } catch (error) {
      return unchecked({
        code: "SIMULATION_UNAVAILABLE",
        message:
          error instanceof SimulationUnavailableError
            ? error.message
            : `simulation failed: ${error instanceof Error ? error.message : String(error)}`,
      });
    }

    return outcome.status === "reverted"
      ? rejected([{ code: "SIMULATION_REVERTED", message: outcome.revertReason ?? "the vault transaction reverts" }])
      : this.#checkEffects(plan, outcome.logs);
  }

  #checkEffects(plan: VaultTxPlan, logs: SimLog[]): GuardVerdict {
    const { intent } = plan;
    const account = lower(intent.account);
    const value = plan.calls[0]!.value;
    const weth = this.#weth;
    const moved = readMovements(logs, weth);
    const violations: GuardViolation[] = [];
    const push = (code: GuardViolation["code"], message: string, detail?: Record<string, string>) =>
      violations.push({ code, message, ...(detail === undefined ? {} : { detail }) });

    if (moved.undecodable > 0) {
      push("UNDECODABLE_EFFECTS", `${moved.undecodable} transfer, approval or wrap events could not be decoded`, {
        count: String(moved.undecodable),
      });
    }

    // ── Nothing leaves the account but the ether it sends ──

    const etherLost = -etherOf(moved, account);
    if (etherLost > value) {
      push("UNEXPECTED_ETH_TRANSFER", `${etherLost} wei leaves the account, and the transaction sends ${value}`, {
        amount: etherLost.toString(),
        declared: value.toString(),
      });
    }
    const wethLost = -wethOf(moved, weth, account);
    if (wethLost > 0n) {
      push("UNEXPECTED_TOKEN_TRANSFER", `${wethLost} of WETH leaves the account`, {
        token: weth,
        amount: wethLost.toString(),
      });
    }
    for (const delta of moved.effects.deltas.values()) {
      if (delta.account !== account || delta.delta >= 0n) continue;
      if (delta.token === NATIVE_TOKEN || delta.token === weth) continue;
      push("UNEXPECTED_TOKEN_TRANSFER", `${-delta.delta} of ${delta.token} leaves the account`, {
        token: delta.token,
        amount: (-delta.delta).toString(),
      });
    }
    // None of the four needs an allowance. One appearing means the call was
    // not what it claimed to be. Revocations only reduce authority.
    for (const granted of moved.effects.approvals) {
      if (granted.owner !== account || granted.amount === 0n) continue;
      push("UNEXPECTED_APPROVAL", `the transaction grants ${granted.spender} an allowance of ${granted.token}`, {
        token: granted.token,
        spender: granted.spender,
      });
    }

    switch (intent.action) {
      case "create":
        this.#checkCreation(intent, value, logs, moved, push);
        break;
      case "fund": {
        // What the vault kept is what left the account: it may send some
        // back, but none of what it keeps may land anywhere but its WETH.
        // Anything past the value is refused above, so it is not counted here.
        const vault = lower(intent.vault.address);
        const kept = wethOf(moved, weth, vault);
        const paid = etherLost <= 0n ? 0n : etherLost < value ? etherLost : value;
        if (paid === 0n || kept < paid) {
          push("VAULT_NOT_DELIVERED", `the vault's WETH rises by ${kept}, and ${paid} wei left the account for it`, {
            vault,
            received: kept.toString(),
            paid: paid.toString(),
          });
        }
        break;
      }
      case "close":
        this.#checkClose(lower(intent.vault.address), account, moved, push);
        break;
      case "trigger":
        this.#checkBuy(intent, account, logs, moved, push);
        break;
      default: {
        // An action the static layer admitted with no effects check of its own
        // here: never verified on the generic checks above alone. Adding one
        // to `VaultIntent` without a case here fails to compile.
        const unhandled: never = intent;
        push("VAULT_MALFORMED", `nothing here checks what "${String((unhandled as { action?: unknown }).action)}" does`);
      }
    }

    return violations.length > 0 ? rejected(violations) : verified();
  }

  /** The factory announces one vault — this account's, on these terms, where predicted — holding every wei sent. */
  #checkCreation(
    intent: VaultCreateIntent,
    value: bigint,
    logs: SimLog[],
    moved: Movements,
    push: (code: GuardViolation["code"], message: string, detail?: Record<string, string>) => void,
  ): void {
    // Only the factory's own logs say what the factory did: any contract can
    // emit an event with `VaultCreated`'s signature (see `vaultsCreatedBy`).
    const created = vaultsCreatedBy(this.#factory, logs);
    if (created.length !== 1) {
      push("VAULT_MALFORMED", `the factory announces ${created.length} vaults, not one`, { count: String(created.length) });
      return;
    }
    const event = created[0]!;
    const account = lower(intent.account);
    // Both computable: the static layer refused a market off the list and
    // terms the factory would refuse, which are the terms too large to pack.
    const expected = termsOfPlan(intent.terms, this.#deployment);
    let where: Address | null = null;
    try {
      where = lower(predictVault({ factory: this.#factory, owner: account, nonce: intent.nonce, terms: expected }));
    } catch {
      // Left null, which no vault's address equals.
    }

    if (event.owner !== account) {
      push("VAULT_MALFORMED", `the vault is created for ${event.owner}, not the account creating it`, {
        owner: event.owner,
        account,
      });
    }
    if (event.marketIndex !== intent.terms.marketIndex) {
      push("VAULT_MALFORMED", `the vault is created on market ${event.marketIndex}, not ${intent.terms.marketIndex}`);
    }
    const differing = (Object.keys(expected) as (keyof VaultTerms)[]).filter(
      (field) => String(event.terms[field]).toLowerCase() !== String(expected[field]).toLowerCase(),
    );
    if (differing.length > 0) {
      push("VAULT_MALFORMED", `the vault is created with other terms (${differing.join(", ")})`, {
        fields: differing.join(","),
      });
    }
    // The address the host will record in the plan, known before signing. A
    // vault anywhere else would leave the config pointing at nothing.
    if (event.vault !== where) {
      push("VAULT_MALFORMED", `the vault is created at ${event.vault}, not the predicted ${String(where)}`, {
        vault: event.vault,
        predicted: String(where),
      });
    }

    const held = wethOf(moved, this.#weth, event.vault);
    if (held < value) {
      push("VAULT_NOT_DELIVERED", `the new vault holds ${held} of WETH, and the creation sent ${value}`, {
        vault: event.vault,
        received: held.toString(),
        paid: value.toString(),
      });
    }
  }

  /**
   * The account only receives, and receives at least what the vault gave up.
   *
   * Counted per token, with ether and WETH as one: the vault holds WETH and
   * returns ether, or WETH when the owner cannot take ether.
   */
  #checkClose(
    vault: Address,
    account: Address,
    moved: Movements,
    push: (code: GuardViolation["code"], message: string, detail?: Record<string, string>) => void,
  ): void {
    const weth = this.#weth;
    const gaveUp = -(wethOf(moved, weth, vault) + etherOf(moved, vault));
    const received = wethOf(moved, weth, account) + etherOf(moved, account);
    if (received < gaveUp) {
      push("VAULT_NOT_DELIVERED", `the vault gives up ${gaveUp} wei of ether and WETH, and the owner receives ${received}`, {
        vault,
        gaveUp: gaveUp.toString(),
        received: received.toString(),
      });
    }
    for (const delta of moved.effects.deltas.values()) {
      if (delta.account !== vault || delta.delta >= 0n || delta.token === NATIVE_TOKEN || delta.token === weth) continue;
      const got = deltaFor(moved.effects, delta.token, account);
      if (got < -delta.delta) {
        push("VAULT_NOT_DELIVERED", `the vault gives up ${-delta.delta} of ${delta.token}, and the owner receives ${got}`, {
          vault,
          token: delta.token,
          gaveUp: (-delta.delta).toString(),
          received: got.toString(),
        });
      }
    }
  }

  /**
   * One buy, made by this account, delivering at least the floor to the owner
   * and the fee to whoever the release pays: the owner of a vault that takes
   * `rewardTo`, named by the call, or a v1 vault's caller.
   */
  #checkBuy(
    intent: VaultTriggerIntent,
    account: Address,
    logs: SimLog[],
    moved: Movements,
    push: (code: GuardViolation["code"], message: string, detail?: Record<string, string>) => void,
  ): void {
    const weth = this.#weth;
    const vault = lower(intent.vault.address);
    const owner = lower(intent.vault.owner);
    const { terms, release } = intent.vault;
    const source = deploymentOf(release).source;
    const takesRewardTo = SOURCES[source].features.executeTakesRewardTo;
    // Who the fee goes to: the owner, whom Buy now names on a vault that
    // takes `rewardTo` (the static layer held `rewardTo` to that), or v1's
    // caller.
    const paidTo = takesRewardTo ? owner : account;

    // The vault is proved genuine, so its own `Bought` is its word on what it
    // did; the balances below are the check on that word.
    const buys: Extract<VaultEvent, { name: "Bought" }>[] = [];
    for (const log of logs) {
      const event = decodeVaultEvent(log);
      if (event?.name === "Bought" && event.emitter === vault) buys.push(event);
    }
    if (buys.length === 0) {
      push("VAULT_NOT_DELIVERED", "the vault makes no buy", { vault });
    } else if (buys.length > 1) {
      push("VAULT_MALFORMED", `the vault makes ${buys.length} buys in one transaction`, { vault });
    } else {
      const bought = buys[0]!;
      if (bought.source !== source) {
        // A v1 vault cannot log v2's `Bought`, nor the reverse: the buy is
        // not the one this vault's code makes.
        push("VAULT_MALFORMED", `the vault's buy is laid out as a ${bought.source} vault's, and the vault is ${release}'s`, {
          vault,
          expected: source,
          actual: bought.source,
        });
      }
      if (bought.keeper !== account) {
        push("VAULT_MALFORMED", `the buy is made by ${bought.keeper}, not the account triggering it`, { keeper: bought.keeper, account });
      }
      if (bought.rewardTo !== paidTo) {
        push("VAULT_MALFORMED", `the buy's fee is paid to ${bought.rewardTo}, not ${takesRewardTo ? "the vault's owner" : "the account triggering it"}`, {
          rewardTo: bought.rewardTo,
          expected: paidTo,
        });
      }
    }

    const received = deltaFor(moved.effects, lower(terms.tokenOut), owner);
    if (received < intent.floorOut) {
      push("VAULT_NOT_DELIVERED", `the owner receives ${received} of ${terms.tokenOut}, below the floor of ${intent.floorOut}`, {
        owner,
        received: received.toString(),
        floorOut: intent.floorOut.toString(),
      });
    }
    // Measured where the fee goes. For Buy now on a v2 vault that is the
    // owner, who is the account; the balance is the check on the `Bought`.
    const rewarded = wethOf(moved, weth, paidTo);
    if (rewarded < terms.keeperReward) {
      push(
        "VAULT_NOT_DELIVERED",
        `${takesRewardTo ? "the vault's owner" : "the caller"} receives ${rewarded} of WETH, not the buy fee of ${terms.keeperReward}`,
        { account: paidTo, received: rewarded.toString(), reward: terms.keeperReward.toString() },
      );
    }

    // The vault parts with one buy and its reward, and nothing else.
    const spent = -wethOf(moved, weth, vault);
    const allowed = terms.amountPerBuy + terms.keeperReward;
    if (spent > allowed) {
      push("UNEXPECTED_TOKEN_TRANSFER", `${spent} of WETH leaves the vault, more than one buy and its buy fee (${allowed})`, {
        account: vault,
        token: weth,
        amount: spent.toString(),
        allowed: allowed.toString(),
      });
    }
    for (const delta of moved.effects.deltas.values()) {
      if (delta.delta >= 0n || delta.token === weth) continue;
      // A buy takes nothing from the vault but WETH, and nothing at all from
      // the owner, whoever triggers it.
      if (delta.account !== vault && (delta.account !== owner || owner === account)) continue;
      push("UNEXPECTED_TOKEN_TRANSFER", `${-delta.delta} of ${delta.token} leaves ${delta.account === vault ? "the vault" : "the owner"}`, {
        account: delta.account,
        token: delta.token,
        amount: (-delta.delta).toString(),
      });
    }
    if (owner !== account && wethOf(moved, weth, owner) < 0n) {
      push("UNEXPECTED_TOKEN_TRANSFER", "WETH leaves the owner", { account: owner, token: weth });
    }
  }
}
