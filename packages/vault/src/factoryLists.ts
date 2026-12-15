/**
 * Every vault a factory has made, read from the factory's own list, and whose
 * each one is: how the app finds an owner's vaults without a log search, which
 * public services cut short.
 *
 * Every call names one block and goes through Multicall3. A factory with no
 * code answers a Multicall3 call with nothing, which is how "not deployed on
 * this network" is told from "no vaults yet". No request names the owner being
 * looked for: every listed vault's owner is read and compared here.
 */

import { decodeFunctionResult, encodeFunctionData } from "viem";
import type { Address, Hex } from "@spdex/core";
import { Multicall3Reader, type JsonRpc } from "@spdex/chain";
import { FACTORY_ABI, VAULT_ABI } from "./artifacts.js";
import { decodeOr } from "./index.js";

/** Calls per `eth_call`: cheap views, about 10,000 gas each, so far under the ceiling below. */
const CALLS_PER_REQUEST = 200;
const REQUEST_GAS = 30_000_000n;

/** Vaults per `vaultsPage` call: the most the factory answers at once. */
export const FACTORY_LIST_PAGE = 1_000;

/** The most vaults one search covers, so a wrong or hostile count can't start an endless stream of requests. */
export const MAX_LISTED_VAULTS = 5_000;

/** Vaults' owners by lowercase address, kept by the caller, one map per chain. A vault's owner never changes. */
export type VaultOwnerCache = Map<Address, Address>;

/**
 * Each factory's `vaultCount()` at `block`, or null for one with no code
 * there. Through Multicall3, a call to an address with no code succeeds and
 * returns nothing, which is what "not deployed" looks like; a deployed factory
 * always answers this view. The request failing throws: then nothing is known.
 */
export async function factoryCounts(rpc: JsonRpc, factories: readonly Address[], block: bigint): Promise<(bigint | null)[]> {
  if (factories.length === 0) return [];
  const results = await pinned(rpc).multicall(
    factories.map((factory) => ({ to: factory, data: encodeFunctionData({ abi: FACTORY_ABI, functionName: "vaultCount" }) })),
    pinnedOptions(block),
  );
  return results.map((data) => decodeOr(data, (d) => decodeFunctionResult({ abi: FACTORY_ABI, functionName: "vaultCount", data: d })));
}

/**
 * `count` vaults from `factory`'s list starting at index `from`, oldest first
 * and lowercase, one request per `FACTORY_LIST_PAGE`. Every one is a vault the
 * factory vouches for: the call that set `isVault` also appended it.
 *
 * Throws when a page can't be read or comes back short: a list with a hole in
 * it would lose vaults without saying so.
 */
export async function readFactoryPages(
  rpc: JsonRpc,
  factory: Address,
  options: { block: bigint; from: number; count: number },
): Promise<Address[]> {
  const reader = pinned(rpc);
  const vaults: Address[] = [];
  for (let offset = options.from; offset < options.from + options.count; offset += FACTORY_LIST_PAGE) {
    const want = Math.min(FACTORY_LIST_PAGE, options.from + options.count - offset);
    const [data] = await reader.multicall(
      [{ to: factory, data: encodeFunctionData({ abi: FACTORY_ABI, functionName: "vaultsPage", args: [BigInt(offset), BigInt(want)] }) }],
      pinnedOptions(options.block),
    );
    const page = decodeOr(data, (d) => decodeFunctionResult({ abi: FACTORY_ABI, functionName: "vaultsPage", data: d }));
    if (page === null || page.length !== want) {
      throw new Error(`the factory's list didn't answer for vaults ${offset + 1} to ${offset + want} at block ${options.block}`);
    }
    vaults.push(...page.map(lower));
  }
  return vaults;
}

/**
 * Each vault's owner, from `cache` where it's there: the only call the owner
 * search makes per vault, and never one that names whose vaults it wants. A
 * vault whose owner can't be read is missing from the result.
 */
export async function readVaultOwners(
  rpc: JsonRpc,
  vaults: readonly Address[],
  options: { block: bigint; cache?: VaultOwnerCache },
): Promise<Map<Address, Address>> {
  const owners = new Map<Address, Address>();
  const unknown: Address[] = [];
  for (const vault of vaults) {
    const cached = options.cache?.get(vault);
    if (cached) owners.set(vault, cached);
    else unknown.push(vault);
  }
  const results = await pinned(rpc).multicall(
    unknown.map((vault) => ({ to: vault, data: encodeFunctionData({ abi: VAULT_ABI, functionName: "owner" }) })),
    pinnedOptions(options.block),
  );
  unknown.forEach((vault, index) => {
    const owner = decodeOr(results[index], (d) => decodeFunctionResult({ abi: VAULT_ABI, functionName: "owner", data: d }));
    if (owner === null) return;
    owners.set(vault, lower(owner));
    options.cache?.set(vault, lower(owner));
  });
  return owners;
}

const lower = (a: string): Address => a.toLowerCase() as Address;

const hexBlock = (block: bigint): Hex => `0x${block.toString(16)}`;

function pinned(rpc: JsonRpc): Multicall3Reader {
  return new Multicall3Reader(rpc);
}

function pinnedOptions(block: bigint) {
  return { blockTag: hexBlock(block), batchSize: CALLS_PER_REQUEST, gas: REQUEST_GAS };
}

/** The newest block number, for pinning every read after it. */
export async function latestBlock(rpc: JsonRpc): Promise<bigint> {
  const answer = await rpc("eth_blockNumber", []);
  if (typeof answer !== "string" || !/^0x[0-9a-fA-F]+$/.test(answer)) throw new Error("the network service didn't say which block is newest");
  return BigInt(answer);
}
