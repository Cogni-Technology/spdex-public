/**
 * The agent wallets, and the one way anything they sign leaves.
 *
 * The page gets the repo's headless wallet (packages/testing/src/wallet.ts),
 * whose `eth_sendTransaction` is intercepted on its way to the endpoint,
 * priced, checked, signed here with the agent's key and sent raw. Any other
 * request to sign or send is refused. The app itself reads over its own
 * connection, as it does for anyone.
 *
 * Checked means three things, before the key is used:
 *
 * 1. **Where it goes.** The latest factory; a vault a factory of any release
 *    vouches for (`isVault`) and an agent owns, triggered only to pay an
 *    agent; and the SPX holder registry, with a proof of the holder agent that
 *    would move its `validUntil`. Anything else is refused, SPX included: no
 *    SPX leaves an agent (decision 33).
 * 2. **What it bids.** At most twice `SPDEX_SMOKE_MAX_BASE_FEE_GWEI` plus the
 *    tip per gas, so nothing is signed while gas is dear. A page's send is
 *    signed at the fees the page suggested, as a wallet's "site suggested"
 *    setting does: the app's own choice, and what is being tested. What the
 *    harness prices itself bids at least `SPDEX_SMOKE_TIP_GWEI`, because an
 *    endpoint's `eth_maxPriorityFeePerGas` may say 1 wei.
 * 3. **The budget** (budget.ts): its value and its gas limit at that price must
 *    fit the run's and the day's limits.
 */

import type { BrowserContext, Route } from "@playwright/test";
import {
  addressOfKey,
  parseHeaderRlp,
  prepareTransaction,
  signPrepared,
  type PreparedTransaction,
} from "../packages/chain/src/index.js";
import { headlessWalletScript } from "../packages/testing/src/wallet.js";
import {
  PROOF_TTL,
  encodeProve,
  readVault,
  readVaultCount,
  readVaultOwners,
  readVaultsPage,
} from "../packages/vault/src/index.js";
import { reserve, runRecord, settle } from "./budget.js";
import {
  FACTORIES,
  FACTORY,
  REGISTRY,
  feeOf,
  hasCode,
  headBlock,
  holderStatus,
  minedReceipt,
  receiptOf,
  rpc,
  settings,
  validUntilOf,
  vaultFactoryOf,
  type Receipt,
} from "./chain.js";
import { openKeystore } from "./keys.js";
import { AGENT_NAMES, HOLDER, currentRun, eth, feeRateCap, gwei, type AgentName } from "./settings.js";

type Hex = `0x${string}`;

export interface Agent {
  name: AgentName;
  address: Hex;
  key: Hex;
}

let cached: Record<AgentName, Agent> | null = null;

/** The run's three agents: a fork's throwaway keys, or the keystores' on mainnet. */
export function agents(): Record<AgentName, Agent> {
  if (cached) return cached;
  const run = currentRun();
  const found = {} as Record<AgentName, Agent>;
  for (const name of AGENT_NAMES) {
    const key = run.mode === "fork" ? run.agents[name].key! : openKeystore(settings.home, name);
    const address = addressOfKey(key).toLowerCase() as Hex;
    if (address !== run.agents[name].address) throw new Error(`the ${name} key does not belong to ${run.agents[name].address}`);
    found[name] = { name, address, key };
  }
  return (cached = found);
}

/** The agents' addresses, known without opening a keystore. */
const agentAddresses = () => new Set<string>(Object.values(currentRun().agents).map((a) => a.address));

/** The holder agent's address (settings.ts, `HOLDER`), known without opening a keystore. */
export const holderAddress = (): Hex => currentRun().agents[HOLDER].address.toLowerCase() as Hex;

/**
 * Throws, saying what to do, unless the registry finds the holder agent
 * eligible now, with a proof that lasts at least the next hour: a spec that
 * pays it inside a community window would otherwise wait the window out, or
 * be held back, for a reason that is no fault of the app.
 */
export async function requireHolderEligible(): Promise<void> {
  const status = await holderStatus(holderAddress());
  if (status.eligible === true && status.validUntil !== null && status.chainTime !== null && status.validUntil >= status.chainTime + 3_600n) return;
  throw new Error(
    `the holder agent (${HOLDER} ${status.holder}) isn't a community keeper for the next hour ` +
      `(eligible ${status.eligible}, validUntil ${status.validUntil}, SPX ${status.balance}): run 2-keeper first (docs/MAINNET-SMOKE.md)`,
  );
}

/**
 * Every vault an agent owns on each release's factory list. Not a log search: a free plan
 * refuses one over more than a few blocks (Alchemy's, ten), and a run spans
 * dozens. A factory with no code on this chain lists nothing. An owner that
 * can't be read throws, because a clean-up that skipped one could leave a
 * vault funded.
 */
export async function agentVaults(): Promise<Hex[]> {
  const listed: Hex[] = [];
  for (const factory of FACTORIES) {
    if (!(await hasCode(factory))) continue;
    const count = await readVaultCount(rpc, factory);
    for (let offset = 0n; offset < count; offset += 1_000n) {
      listed.push(...((await readVaultsPage(rpc, factory, offset, 1_000n)) as Hex[]).map((vault) => vault.toLowerCase() as Hex));
    }
  }
  // Read after the lists, so every vault on them exists at this block.
  const owners = await readVaultOwners(rpc, listed, { block: await headBlock() });
  const unread = listed.filter((vault) => !owners.has(vault));
  if (unread.length > 0) throw new Error(`couldn't read the owner of ${unread.join(", ")}`);
  const own = agentAddresses();
  return listed.filter((vault) => own.has(owners.get(vault)!.toLowerCase()));
}

// ── Where it goes ────────────────────────────────────────────────────────

const SELECTOR = {
  /** v2's `execute(address rewardTo)`; v1's `execute()` is 0x61461954. */
  execute: "0x4b64e492",
  /** The registry's `prove(address holder, bytes header, bytes[] accountProof, bytes[] storageProof)`. */
  prove: "0x0c4ce46d",
} as const;

/**
 * `prove(holder, header, accountProof, storageProof)`'s arguments, or null for
 * anything else. Read by hand (the harness has no ABI decoder of its own),
 * and kept only if `encodeProve` gives back exactly these bytes, so a
 * misreading can only refuse.
 */
export function readProve(data: string): { holder: Hex; header: Hex; accountProof: Hex[]; storageProof: Hex[] } | null {
  try {
    const hex = data.toLowerCase();
    if (!hex.startsWith(SELECTOR.prove)) return null;
    const body = hex.slice(10);
    const slice = (byte: number, length: number) => {
      const part = body.slice(byte * 2, (byte + length) * 2);
      if (part.length !== length * 2) throw new Error("past the end");
      return part;
    };
    const uint = (byte: number) => {
      const value = BigInt(`0x${slice(byte, 32)}`);
      if (value > 1_000_000n) throw new Error("too large");
      return Number(value);
    };
    const bytesAt = (byte: number): Hex => `0x${slice(byte + 32, uint(byte))}`;
    const listAt = (byte: number): Hex[] => {
      const count = uint(byte);
      if (count > 64) throw new Error("too many nodes");
      return Array.from({ length: count }, (_, i) => bytesAt(byte + 32 + uint(byte + 32 + 32 * i)));
    };
    const proof = {
      holder: `0x${slice(0, 32).slice(24)}` as Hex,
      header: bytesAt(uint(32)),
      accountProof: listAt(uint(64)),
      storageProof: listAt(uint(96)),
    };
    return encodeProve(proof).toLowerCase() === hex ? proof : null;
  } catch {
    return null;
  }
}

/**
 * Why a `prove` must not be sent, or null when it may: it must carry no
 * ether, prove the holder agent, and move its `validUntil`. The registry reverts `NotNewer` on a proof that would not, so
 * `validUntil` is read first and such a proof is never signed: it could only
 * spend its network fee to change nothing.
 */
async function proveRefusal(call: { data: string; value: bigint }): Promise<string | null> {
  if (call.value !== 0n) return "a call to the SPX holder registry that carries ether";
  const proof = readProve(call.data);
  if (proof === null) return "a call to the SPX holder registry that is not a prove";
  if (proof.holder !== holderAddress()) return `a proof of ${proof.holder}, not of the holder agent`;
  const header = parseHeaderRlp(proof.header);
  if (header === null) return "a proof whose block header can't be read";
  const proposed = header.timestamp + PROOF_TTL;
  const stored = await validUntilOf(proof.holder);
  if (proposed <= stored) {
    return `a proof that would revert NotNewer: ${proof.holder} is proven until ${stored}, and a proof of block ${header.number} makes it valid only until ${proposed}`;
  }
  return null;
}

/** Why the agents must not send `call`, or null when it is one this suite makes. */
export async function refusal(call: { from: string; to: string; data: string; value: bigint }): Promise<string | null> {
  const to = call.to.toLowerCase();
  const data = call.data.toLowerCase();
  const own = agentAddresses();
  if (to === FACTORY) return null;
  if (to === REGISTRY) return proveRefusal(call);
  const factory = await vaultFactoryOf(to);
  if (factory !== null) {
    // Funding, triggering or closing: only a vault an agent owns.
    const state = await readVault(rpc, to as Hex, { factory });
    if (state === null || !own.has(state.owner.toLowerCase())) return `${to} is a vault no agent owns`;
    // A v2 trigger names who is paid its fee: only an agent (Buy now names the owner).
    if (data.startsWith(SELECTOR.execute)) {
      const rewardTo = `0x${data.slice(34, 74)}`;
      if (data.length !== 74 || !own.has(rewardTo)) return `a trigger that pays its fee to ${rewardTo}, not an agent`;
    }
    return null;
  }
  return `${to} is not a contract this suite uses`;
}

// ── What it bids ─────────────────────────────────────────────────────────

/** At least the settings' tip, the doubled base fee kept as the room above it; and never above the rate cap. */
function priced(prepared: PreparedTransaction, what: string): PreparedTransaction {
  let tx = prepared;
  if (tx.fees.type === "eip1559" && tx.fees.maxPriorityFeePerGas < settings.tipWei) {
    const doubledBase = tx.fees.maxFeePerGas - tx.fees.maxPriorityFeePerGas;
    tx = { ...tx, fees: { type: "eip1559", maxFeePerGas: doubledBase + settings.tipWei, maxPriorityFeePerGas: settings.tipWei } };
  }
  const rate = tx.fees.type === "eip1559" ? tx.fees.maxFeePerGas : tx.fees.gasPrice;
  if (rate > feeRateCap(settings)) {
    throw new Error(`${what}: bids ${gwei(rate)} gwei a gas, above the ${gwei(feeRateCap(settings))} SPDEX_SMOKE_MAX_BASE_FEE_GWEI allows`);
  }
  return tx;
}

const maxFeePerGasOf = (tx: PreparedTransaction) => (tx.fees.type === "eip1559" ? tx.fees.maxFeePerGas : tx.fees.gasPrice);

/**
 * Check, price, sign, reserve and send one transaction from `agent`.
 * Returns its hash once the endpoint has it; nothing waits for the block.
 */
export async function sendFrom(
  agent: Agent,
  call: { to: Hex; data: Hex; value: bigint; gas?: bigint; fees?: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } },
  what: string,
): Promise<Hex> {
  const reason = await refusal({ from: agent.address, ...call });
  if (reason !== null) throw new Error(`${what}: refused, ${reason}`);
  let tx = await prepareTransaction(rpc, {
    from: agent.address,
    to: call.to,
    data: call.data,
    value: call.value,
    chainId: 1,
    feeRateCeiling: feeRateCap(settings),
  });
  if (call.gas !== undefined) tx = { ...tx, gas: call.gas };
  if (call.fees !== undefined) tx = { ...tx, fees: { type: "eip1559", ...call.fees } };
  tx = priced(tx, what);
  const signed = await signPrepared(agent.key, tx);
  const hash = signed.hash.toLowerCase() as Hex;
  reserve(settings, {
    what,
    wallet: agent.name,
    hash,
    to: call.to.toLowerCase(),
    value: call.value.toString(),
    maxCost: (call.value + tx.gas * maxFeePerGasOf(tx)).toString(),
  });
  await rpc("eth_sendRawTransaction", [signed.raw]);
  return hash;
}

/** How long to wait for a block: a fork mines at once; mainnet may take a few. */
export const MINED_WITHIN_MS = () => (currentRun().mode === "fork" ? 60_000 : 600_000);

/** `sendFrom`, then wait for it to be mined, record what it cost, and return its receipt. Throws if it reverts. */
export async function sendAs(agent: Agent, call: { to: Hex; data: Hex; value?: bigint }, what: string): Promise<Receipt> {
  const value = call.value ?? 0n;
  const hash = await sendFrom(agent, { ...call, value }, what);
  return settled(hash, value);
}

async function settled(hash: Hex, value: bigint): Promise<Receipt> {
  let receipt: Receipt;
  try {
    receipt = await minedReceipt(hash, MINED_WITHIN_MS());
  } catch (error) {
    const mined = await receiptOf(hash);
    // A reverted transaction's value stays with the sender; its gas doesn't.
    if (mined !== null) settle(settings, { hash, status: "reverted", gasUsed: BigInt(mined.gasUsed).toString(), cost: feeOf(mined).toString() });
    throw error;
  }
  settle(settings, { hash, status: "success", gasUsed: BigInt(receipt.gasUsed).toString(), cost: (value + feeOf(receipt)).toString() });
  return receipt;
}

/**
 * Record what every transaction of this run that has been mined cost, waiting
 * up to `waitMs` for those that haven't. Called after each test, and once more
 * at the end of the run.
 */
export async function settleMined(waitMs = 0): Promise<{ unmined: string[] }> {
  const unmined: string[] = [];
  for (const entry of runRecord(currentRun())) {
    if (entry.settled) continue;
    const until = Date.now() + waitMs;
    let receipt = await receiptOf(entry.hash);
    while (receipt === null && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      receipt = await receiptOf(entry.hash);
    }
    if (receipt === null) {
      unmined.push(entry.hash);
      continue;
    }
    const ok = BigInt(receipt.status) === 1n;
    settle(settings, {
      hash: entry.hash,
      status: ok ? "success" : "reverted",
      gasUsed: BigInt(receipt.gasUsed).toString(),
      // A reverted transaction's value stays with the sender.
      cost: ((ok ? BigInt(entry.value) : 0n) + feeOf(receipt)).toString(),
    });
  }
  return { unmined };
}

// ── The page's wallet ────────────────────────────────────────────────────

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
};

const SENDS = new Set(["eth_sendTransaction", "eth_signTransaction", "eth_sendRawTransaction"]);

interface JsonRpcRequest {
  id?: unknown;
  method?: unknown;
  params?: unknown[];
}

export interface PageWallet {
  agent: Agent;
  /** What the page is doing, for the budget's record ("vault: close and withdraw"). Set it before each step. */
  doing: string;
  /** Every transaction sent for the page, in order. */
  hashes: Hex[];
}

/**
 * Give every page in `context` a headless wallet for `agent`, whose requests
 * are checked and signed as the file comment says.
 */
export async function pageWallet(context: BrowserContext, agent: Agent, doing: string): Promise<PageWallet> {
  const wallet: PageWallet = { agent, doing, hashes: [] };
  await context.addInitScript(
    headlessWalletScript({ rpcUrl: settings.rpcUrl, address: agent.address, chainId: 1 }),
  );

  const handle = async (route: Route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    let body: JsonRpcRequest | JsonRpcRequest[] | null = null;
    try {
      body = JSON.parse(request.postData() ?? "null") as JsonRpcRequest | JsonRpcRequest[] | null;
    } catch {
      // Not JSON: not a request this wallet answers.
    }
    const reply = (id: unknown, payload: object) =>
      route.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ jsonrpc: "2.0", id, ...payload }) });
    if (Array.isArray(body)) {
      // The headless wallet and the app's sender post one request at a time;
      // a batch that carries a send is something else, and goes nowhere.
      if (body.some((item) => SENDS.has(String(item?.method)))) return route.abort("blockedbyclient");
      return route.continue();
    }
    if (body === null || typeof body !== "object" || !SENDS.has(String(body.method))) return route.continue();
    const fail = (message: string) => reply(body.id, { error: { code: -32000, message } });

    if (body.method !== "eth_sendTransaction") return fail("this test wallet signs only what the page asks it to send");

    const tx = (body.params?.[0] ?? {}) as Record<string, string | undefined>;
    if ((tx["from"] ?? "").toLowerCase() !== agent.address || !tx["to"]) {
      return reply(body.id, { error: { code: 4100, message: `this test wallet signs only for ${agent.address}, to an address` } });
    }
    const call = {
      to: tx["to"].toLowerCase() as Hex,
      data: (tx["data"] ?? "0x").toLowerCase() as Hex,
      value: BigInt(tx["value"] ?? "0x0"),
    };
    try {
      // The headless wallet has already set a gas limit with a real wallet's
      // headroom; it is kept, and so are the fees the page suggested.
      const suggested =
        tx["maxFeePerGas"] && tx["maxPriorityFeePerGas"]
          ? { fees: { maxFeePerGas: BigInt(tx["maxFeePerGas"]), maxPriorityFeePerGas: BigInt(tx["maxPriorityFeePerGas"]) } }
          : {};
      const hash = await sendFrom(agent, { ...call, ...(tx["gas"] ? { gas: BigInt(tx["gas"]) } : {}), ...suggested }, wallet.doing);
      wallet.hashes.push(hash);
      return reply(body.id, { result: hash });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  };

  await context.route((url) => url.href.startsWith(settings.rpcUrl), handle);
  return wallet;
}

/** A one-line account of what an agent holds, for messages. */
export async function describeBalance(agent: Agent): Promise<string> {
  const wei = BigInt((await rpc("eth_getBalance", [agent.address, "latest"])) as string);
  return `${agent.name} ${agent.address} holds ${eth(wei)} ETH`;
}
