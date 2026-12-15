/**
 * Find an owner's vaults from the factories' own lists: every listed vault's
 * `owner()`, compared here. Every release's factory (`DEPLOYMENTS`), newest
 * first: a v1 vault holds and buys for good, and is found as a v2 one is.
 *
 * Many services cap `eth_getLogs` so hard that a log search stops after the
 * last hour or so of blocks. This works on any service that answers `eth_call`.
 *
 * It costs 2 + Σ⌈Nᵢ/1000⌉ + ⌈N/200⌉ requests for N listed vaults, Nᵢ on each
 * factory's list: 5 at N = 301 on one list, fewer once owners are cached:
 * `owner()` never changes, so it is read once per connection for the
 * session. Every
 * read is at one block, through Multicall3; the factories are counted in one.
 *
 * It reads the newest `MAX_LISTED_VAULTS` at most across the lists, newest
 * list first, and says how many it searched:
 * the count is the service's answer, and a wrong or hostile one mustn't send
 * this tab into an endless stream of requests.
 *
 * No request names the owner: it never calls `nonces(owner)` or filters logs
 * by owner. That is not a privacy claim. The connection still sees the
 * address in every balance read, and who owns a vault is public on chain.
 */

import type { Address } from "@spdex/core";
import type { JsonRpc } from "@spdex/chain";
import {
  DEPLOYMENTS,
  MAX_LISTED_VAULTS,
  factoryCounts,
  latestBlock,
  readFactoryPages,
  readVaultOwners,
  type VaultOwnerCache,
} from "@spdex/vault";

/** What a search found, and what it read. */
export interface FactoryListSearch {
  /** The owner's vaults, lowercase, newest first. */
  vaults: Address[];
  /** Whether every listed vault was searched and its owner read. */
  complete: boolean;
  /** The block every read was made at. */
  block: bigint;
  /** Vaults on the factories' lists at that block, every list that has a factory. */
  listed: number;
  /** The newest of them that were searched: all of them, up to `MAX_LISTED_VAULTS`. */
  searched: number;
  /** Listed vaults whose owner couldn't be read: any of them might be the owner's. */
  unreadable: number;
}

/** Every release's factory, newest first: the order a search reads their lists in. */
export function listedFactories(): Address[] {
  return [...DEPLOYMENTS].reverse().map((d) => d.factory.toLowerCase() as Address);
}

/**
 * Every vault on the factories' lists whose `owner()` is `owner`, newest
 * first — the newest release's list first, then each older one's — or null
 * when no factory is deployed on this chain: nothing to search. A factory not deployed is skipped; the others
 * are searched.
 *
 * `factories` are every release's by default (`listedFactories`), or the one
 * `factory`.
 *
 * Throws when the block, a count or a list can't be read.
 */
export async function searchVaultsFromFactoryList(
  rpc: JsonRpc,
  owner: Address,
  options: { block?: bigint; factories?: readonly Address[]; factory?: Address; cache?: VaultOwnerCache } = {},
): Promise<FactoryListSearch | null> {
  const factories = (options.factories ?? (options.factory ? [options.factory] : listedFactories())).map(
    (factory) => factory.toLowerCase() as Address,
  );
  const block = options.block ?? (await latestBlock(rpc));
  const counts = await factoryCounts(rpc, factories, block);
  const lists = factories.flatMap((factory, index) => {
    const count = counts[index];
    return count === null || count === undefined ? [] : [{ factory, count }];
  });
  if (lists.length === 0) return null;
  for (const { count } of lists) {
    if (count > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error(`the factory's count, ${count}, can't be right`);
  }
  let budget = MAX_LISTED_VAULTS;
  let listed = 0;
  let taken = 0;
  const searched: Address[][] = [];
  for (const { factory, count } of lists) {
    const total = Number(count);
    const take = Math.min(total, budget);
    listed += total;
    taken += take;
    budget -= take;
    searched.push(take === 0 ? [] : await readFactoryPages(rpc, factory, { block, from: total - take, count: take }));
  }
  const all = searched.flat();
  const owners = await readVaultOwners(rpc, all, { block, ...(options.cache ? { cache: options.cache } : {}) });
  const who = owner.toLowerCase();
  // Each list is oldest first; the newest list's newest vault leads.
  const vaults = searched.flatMap((list) => list.filter((vault) => owners.get(vault) === who).reverse());
  const unreadable = all.filter((vault) => !owners.has(vault)).length;
  return {
    vaults,
    complete: unreadable === 0 && taken === listed,
    block,
    listed,
    searched: taken,
    unreadable,
  };
}

