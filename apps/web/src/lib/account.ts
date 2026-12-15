/** What the page shows for one account, read in one go: its ETH, its SPX and its vaults. */

import { TOKENS, type JsonRpc } from "@spdex/chain";
import type { Address, DcaPlan } from "@spdex/core";
import { readVault, type VaultOwnerCache } from "@spdex/vault";
import { searchVaultsFromFactoryList } from "./vaultList.js";
import { planFromVault, vaultFactories, vaultPlanState, type VaultFigures } from "./vault.js";

export interface MyVault {
  plan: DcaPlan;
  figures: VaultFigures;
}

export interface AccountView {
  account: Address;
  /** Wei, and raw SPX; null when the read failed. */
  eth: bigint | null;
  spx: bigint | null;
  /** The account's vaults, newest first; null when the factories' lists couldn't be read. */
  vaults: MyVault[] | null;
  /** Set when some of the account's vaults may be missing from `vaults`. */
  missing: boolean;
}

async function erc20Balance(rpc: JsonRpc, token: Address, owner: Address): Promise<bigint> {
  const answer = await rpc("eth_call", [{ to: token, data: `0x70a08231${owner.slice(2).toLowerCase().padStart(64, "0")}` }, "latest"]);
  if (typeof answer !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(answer)) throw new Error("the balance couldn't be read");
  return BigInt(answer);
}

async function readVaults(rpc: JsonRpc, chainId: number, account: Address, cache: VaultOwnerCache): Promise<{ vaults: MyVault[]; missing: boolean }> {
  const factories = vaultFactories(chainId);
  if (factories === null) return { vaults: [], missing: false };
  const found = await searchVaultsFromFactoryList(rpc, account, { factories, cache });
  if (found === null) return { vaults: [], missing: false };
  const reads = await Promise.allSettled(
    found.vaults.map(async (vault): Promise<MyVault | null> => {
      const read = await readVault(rpc, vault, { factories });
      if (read === null) return null;
      const plan = planFromVault({ vault, terms: read.terms, chainId });
      const state = vaultPlanState({ plan, account, read, readAtMs: Date.now() });
      return state.kind === "active" && state.mine === true ? { plan, figures: state } : null;
    }),
  );
  const vaults = reads.flatMap((read) => (read.status === "fulfilled" && read.value !== null ? [read.value] : []));
  return { vaults, missing: !found.complete || vaults.length < found.vaults.length };
}

export async function readAccount(rpc: JsonRpc, chainId: number, account: Address, cache: VaultOwnerCache): Promise<AccountView> {
  const [eth, spx, vaults] = await Promise.allSettled([
    rpc("eth_getBalance", [account, "latest"]).then((answer) => BigInt(answer as string)),
    erc20Balance(rpc, TOKENS.SPX.address, account),
    readVaults(rpc, chainId, account, cache),
  ]);
  return {
    account,
    eth: eth.status === "fulfilled" ? eth.value : null,
    spx: spx.status === "fulfilled" ? spx.value : null,
    vaults: vaults.status === "fulfilled" ? vaults.value.vaults : null,
    missing: vaults.status === "fulfilled" && vaults.value.missing,
  };
}
