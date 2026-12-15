/**
 * What the vault specs share: fresh accounts, a wallet that signs with one,
 * the Recurring form filled in for a vault, every release's contracts with the
 * SPX holder registry and a proven holder (packages/testing/src/vaultFork.ts),
 * vaults made outside the page on any release's factory, and the clean-up
 * that leaves no funded vault behind on the shared fork.
 *
 * ## Fresh keys, never anvil's accounts
 *
 * Every account a vault spec uses is a new random key, and only such a key is
 * ever given ether with `anvil_setBalance`. The fork is shared — with the rest
 * of the suite, with a developer's browser on :5173, with other runs going at
 * the same time — and anvil's ten accounts are what all of those use. A vault
 * spec asserts the owner's ether to the wei ("rose by what the vault held,
 * less the fee"), which a stray transaction from a shared account would break
 * for reasons that have nothing to do with spDEX. A key nobody else holds has
 * no such neighbours, and no EIP-7702 delegation inherited from mainnet to
 * forward its ether away (see `clearDelegation` in fixtures.ts).
 *
 * anvil cannot send for a key it does not hold, and impersonation proved
 * erratic (fixtures.ts, `clearDelegation`), so the page's wallet is the usual
 * headless one with one change: its `eth_sendTransaction`, which it relays to
 * the fork, is caught on the way out and signed here with the key, through
 * `@spdex/chain`'s `prepareTransaction`/`signPrepared`, then sent raw. Its
 * `eth_signTransaction` (private sending: the page posts the signed bytes to
 * its relay itself) is signed here too, exactly as asked, and handed back
 * unsent. Everything else the page asks the fork goes through untouched. The
 * wallet still records what the page asked for (`window.ethereum._sent`), so a
 * spec checks the page's requests and the chain's result separately, as the
 * auto-buy spec does.
 */

import { expect, type BrowserContext, type Route } from "@playwright/test";
import { addressOfKey, generateSpendingKey, prepareTransaction, signPrepared } from "../packages/chain/src/index.js";
import { headlessWalletScript } from "../packages/testing/src/wallet.js";
import {
  FORK_HOLDER,
  encodeV1CreateVault,
  ensureHolderProven,
  ensureReleasesOnFork,
  forkChainTime,
} from "../packages/testing/src/vaultFork.js";
import {
  DEPLOYMENTS,
  MAINNET_BATCHER,
  MAINNET_DEPLOYMENT,
  MAINNET_REGISTRY,
  V1_MAINNET_BATCHER,
  V1_MAINNET_FACTORY,
  encodeClose,
  encodeCreateVault,
  encodeTrigger,
  factoryAddress,
  readVault,
  vaultBudget,
  vaultsCreatedBy,
  type RawLog,
  type VaultPlan,
  type VaultState,
} from "../packages/vault/src/index.js";
import { FORK_CHAIN_ID, FORK_URL, forkRpc } from "./fixtures.js";

type Hex = `0x${string}`;

/**
 * The factory the app creates vaults on: v2's, whose address commits to its
 * code, its market list and the registry it asks.
 */
export const FACTORY = factoryAddress(MAINNET_DEPLOYMENT).toLowerCase() as Hex;

/**
 * The batcher a keeper makes many vaults' buys through in one transaction:
 * bound to no factory, it serves every release from v2 on (`BATCHERS`' newest).
 */
export const BATCHER = MAINNET_BATCHER.toLowerCase() as Hex;

/**
 * v1's factory and its own batcher, built from v1's frozen source: the app
 * still lists, funds, triggers and closes v1 vaults, and creates none.
 */
export const V1_FACTORY = V1_MAINNET_FACTORY.toLowerCase() as Hex;
export const V1_BATCHER = V1_MAINNET_BATCHER.toLowerCase() as Hex;

/** The SPX holder registry v2's vaults ask about whoever they pay inside a buy's community window. */
export const REGISTRY = MAINNET_REGISTRY.toLowerCase() as Hex;

/**
 * The eligible address a keeper or a batch pays inside a buy's community
 * window: a real mainnet SPX holder, proven on the fork from a proof recorded
 * from mainnet (packages/testing/src/vaultFork.ts). Nothing ever signs for it
 * and nothing sends it SPX, so its WETH is measured as a delta: every run
 * pays it.
 */
export const HOLDER = FORK_HOLDER;

export const ETHER = 10n ** 18n;

// ── Accounts ─────────────────────────────────────────────────────────────

export interface Account {
  key: Hex;
  address: Hex;
}

/** Owners made in this worker, with the block they were made at, until `closeLeftoverVaults` has looked at them. */
const owners: (Account & { fromBlock: bigint })[] = [];

/**
 * A new random key holding `wei` of ether and nothing else.
 *
 * Checked fresh before it is funded — no transactions, no code, no ether —
 * so `anvil_setBalance` never lands on an account anything else uses. With
 * `owner`, its vaults are closed after the test by `closeLeftoverVaults`.
 */
export async function freshAccount(wei: bigint, options: { owner?: boolean } = {}): Promise<Account> {
  const key = generateSpendingKey() as Hex;
  const address = addressOfKey(key) as Hex;
  const [nonce, code, balance, head] = (await Promise.all([
    forkRpc("eth_getTransactionCount", [address, "latest"]),
    forkRpc("eth_getCode", [address, "latest"]),
    forkRpc("eth_getBalance", [address, "latest"]),
    forkRpc("eth_blockNumber", []),
  ])) as string[];
  if (BigInt(nonce!) !== 0n || code !== "0x" || BigInt(balance!) !== 0n) {
    throw new Error(`${address} is not a fresh address; refusing to set its balance`);
  }
  await forkRpc("anvil_setBalance", [address, `0x${wei.toString(16)}`]);
  if (options.owner) owners.push({ key, address, fromBlock: BigInt(head!) });
  return { key, address };
}

// ── A wallet that signs with a key ───────────────────────────────────────

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "POST, GET, OPTIONS",
};

/** A single JSON-RPC request, or null for anything else (a batch, a GET, a body that isn't JSON). */
function jsonRpcRequest(text: string | null): { id?: unknown; method?: unknown; params?: unknown[] } | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { method?: unknown }) : null;
  } catch {
    return null;
  }
}

export interface KeyWallet {
  address: Hex;
  /** Every transaction signed and sent for the page, in order. */
  hashes: Hex[];
}

/**
 * Give every page in `context` a headless wallet for `account`, whose
 * transactions are signed here with its key (see the file comment).
 *
 * Context-wide rather than per page, so a page opened later — the same person
 * coming back after closing spDEX — has the same wallet without being set up
 * again, and finds whatever the earlier page saved.
 */
export async function keyWallet(
  context: BrowserContext,
  account: Account,
  options: { trusted?: boolean } = {},
): Promise<KeyWallet> {
  const wallet: KeyWallet = { address: account.address, hashes: [] };
  await context.addInitScript(
    headlessWalletScript({
      rpcUrl: FORK_URL,
      address: account.address,
      chainId: FORK_CHAIN_ID,
      ...(options.trusted === undefined ? {} : { trusted: options.trusted }),
    }),
  );
  await context.route(
    (url) => url.href.startsWith(FORK_URL),
    async (route: Route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      const body = jsonRpcRequest(request.postData());
      if (body === null || body.method !== "eth_sendTransaction") return route.continue();

      const reply = (payload: object) =>
        route.fulfill({
          status: 200,
          headers: CORS,
          contentType: "application/json",
          body: JSON.stringify({ jsonrpc: "2.0", id: body.id, ...payload }),
        });
      const tx = (body.params?.[0] ?? {}) as { from?: string; to?: string; data?: string; value?: string; gas?: string };
      if ((tx.from ?? "").toLowerCase() !== account.address || !tx.to) {
        return reply({ error: { code: 4100, message: `this test wallet sends only from ${account.address}, to an address` } });
      }
      try {
        const prepared = await prepareTransaction(forkRpc, {
          from: account.address,
          to: tx.to.toLowerCase() as Hex,
          data: (tx.data ?? "0x") as Hex,
          value: BigInt(tx.value ?? "0x0"),
          chainId: FORK_CHAIN_ID,
        });
        // The headless wallet has already set a limit with a real wallet's
        // headroom (packages/testing/src/wallet.ts says why); it is kept.
        const signed = await signPrepared(account.key, tx.gas ? { ...prepared, gas: BigInt(tx.gas) } : prepared);
        await forkRpc("eth_sendRawTransaction", [signed.raw]);
        wallet.hashes.push(signed.hash.toLowerCase() as Hex);
        return reply({ result: signed.hash });
      } catch (error) {
        return reply({ error: { code: -32000, message: error instanceof Error ? error.message : String(error) } });
      }
    },
  );
  return wallet;
}

// ── Reading what happened ────────────────────────────────────────────────

interface Receipt {
  transactionHash: string;
  status: string;
  blockNumber: string;
  gasUsed: string;
  effectiveGasPrice: string;
  logs: (RawLog & { blockNumber?: string })[];
}

/** A mined transaction's receipt; throws for one that is not mined or reverted. */
export async function receiptOf(hash: string): Promise<Receipt> {
  const receipt = (await forkRpc("eth_getTransactionReceipt", [hash])) as Receipt | null;
  if (receipt === null) throw new Error(`no receipt for ${hash}`);
  if (BigInt(receipt.status) !== 1n) throw new Error(`${hash} reverted`);
  return receipt;
}

/**
 * The vault, read from the chain as the app and the keeper read it, vouched
 * for by whichever release's factory made it. Throws when nothing there
 * answers like one.
 */
export async function vaultOnChain(vault: string): Promise<VaultState> {
  const state = await readVault(forkRpc, vault.toLowerCase() as Hex);
  if (state === null) throw new Error(`${vault} does not answer like a vault`);
  return state;
}

/**
 * The fork's time as its next block will carry it. The idle head's time lags
 * it by however long nothing was sent, so a vault started at the head's time
 * may find its first community window already over when its creation lands.
 */
export function chainNow(): Promise<bigint> {
  return forkChainTime(forkRpc);
}

// ── Sending outside the page ─────────────────────────────────────────────

/**
 * Make sure every release is on the fork — v2's registry, factory and the
 * batcher bound to no factory (built for WETH, shared by every release from v2
 * on), and v1's factory and its own batcher from its frozen source — and that
 * `HOLDER` is proven there, deploying and proving from fresh keys whatever
 * isn't yet (packages/testing/src/vaultFork.ts). The keeper never deploys a
 * batcher itself, and the app deploys no release on its own; on the pinned
 * block none exists, since v1 reached mainnet after it. Anyone may
 * deploy them, and each lands at the address its code fixes: a deployment
 * that loses a race to another run reverts, and the code is there all the
 * same.
 */
export async function ensureContracts(): Promise<void> {
  await ensureReleasesOnFork(forkRpc, FORK_CHAIN_ID);
  await ensureHolderProven(forkRpc, FORK_CHAIN_ID);
}

/**
 * Sign and send one transaction from `account`'s key, outside any page, and
 * wait for it to be mined: what another browser, another app or a script of
 * the owner's own would do. Throws for one that reverts.
 */
export async function sendAs(account: Account, call: { to: Hex; data: Hex; value?: bigint }): Promise<Receipt> {
  const prepared = await prepareTransaction(forkRpc, {
    from: account.address,
    to: call.to,
    data: call.data,
    value: call.value ?? 0n,
    chainId: FORK_CHAIN_ID,
  });
  const signed = await signPrepared(account.key, prepared);
  await forkRpc("eth_sendRawTransaction", [signed.raw]);
  await expect.poll(() => forkRpc("eth_getTransactionReceipt", [signed.hash]), { timeout: 60_000 }).not.toBeNull();
  return receiptOf(signed.hash);
}

/**
 * Create and fund a v2 vault from `owner`'s key, outside any page, on v2's
 * factory: what another app or a script of the owner's own would do. Returns
 * its address, from the factory's own `VaultCreated`.
 */
export async function createVaultAs(owner: Account, plan: VaultPlan): Promise<Hex> {
  const receipt = await sendAs(owner, { to: FACTORY, data: encodeCreateVault(plan), value: vaultBudget(plan) });
  const created = vaultsCreatedBy(FACTORY, receipt.logs).filter((event) => event.owner === owner.address);
  expect(created, "the vault the factory created").toHaveLength(1);
  return created[0]!.vault.toLowerCase() as Hex;
}

/**
 * Create and fund a v1 vault from `owner`'s key, on v1's factory, with v1's
 * seven-argument `createVault`: a vault made before v2 shipped, which the app
 * still shows, funds, triggers and closes.
 */
export async function createV1VaultAs(owner: Account, plan: Omit<VaultPlan, "communityWindow" | "turnBuckets">): Promise<Hex> {
  const receipt = await sendAs(owner, { to: V1_FACTORY, data: encodeV1CreateVault(plan), value: vaultBudget(plan) });
  const created = vaultsCreatedBy(V1_FACTORY, receipt.logs).filter((event) => event.owner === owner.address);
  expect(created, "the vault v1's factory created").toHaveLength(1);
  return created[0]!.vault.toLowerCase() as Hex;
}

/**
 * Make a vault's due buy from outside the page, as a keeper would. Sent by the
 * owner's key because a fresh key is no proven holder, and the owner is who a
 * community window never refuses.
 */
export async function buyOutsideThePage(owner: Account, vault: string): Promise<Receipt> {
  const { release } = await vaultOnChain(vault);
  return sendAs(owner, { to: vault as Hex, data: encodeTrigger({ release, owner: owner.address }) });
}

// ── Leaving nothing behind ───────────────────────────────────────────────

/**
 * Close every vault a fresh owner of this test still has open, from its own
 * key, so that nothing funded is left on the shared fork for a keeper — a
 * developer's `pnpm keeper`, or the next run's — to trigger. It covers a test
 * that had no reason to close its vault and one that stopped half way, and it
 * looks from the owner's creation block with every release's factory's own
 * `VaultCreated` logs, so a vault the page never got to show is found too,
 * v1's included.
 */
export async function closeLeftoverVaults(): Promise<void> {
  const waiting = owners.splice(0);
  for (const owner of waiting) {
    for (const factory of DEPLOYMENTS.map((d) => d.factory.toLowerCase() as Hex)) {
      const logs = (await forkRpc("eth_getLogs", [
        { address: factory, fromBlock: `0x${owner.fromBlock.toString(16)}`, toBlock: "latest" },
      ])) as RawLog[];
      for (const created of vaultsCreatedBy(factory, logs).filter((event) => event.owner === owner.address)) {
        const state = await vaultOnChain(created.vault);
        if (state.closed) continue;
        await sendAs(owner, { to: created.vault, data: encodeClose() });
      }
    }
  }
}
