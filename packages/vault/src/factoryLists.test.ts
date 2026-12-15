import { describe, expect, it } from "vitest";
import { decodeFunctionData, encodeFunctionData, encodeFunctionResult, parseAbi } from "viem";
import type { Address, Hex } from "@spdex/core";
import { CONTRACTS, type JsonRpc } from "@spdex/chain";
import { FACTORY_ABI, VAULT_ABI } from "./artifacts.js";
import { FACTORY_LIST_PAGE, factoryCounts, latestBlock, readFactoryPages, readVaultOwners } from "./factoryLists.js";

const AGGREGATE3 = parseAbi([
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)",
]);
const BLOCK = 26_001_248n;
const address = (n: number): Address => `0x${n.toString(16).padStart(40, "0")}` as Address;
const FACTORY = address(0xfac);

/** Factories and vaults as plain objects behind a real Multicall3 encoding. Anything else has no code. */
function fakeChain(list: Address[], owners: Record<string, Address>, short = 0) {
  const sent: { block: unknown; calls: { to: string; data: Hex }[] }[] = [];
  const answer = (to: string, data: Hex): { success: boolean; returnData: Hex } => {
    if (to === FACTORY) {
      const call = decodeFunctionData({ abi: FACTORY_ABI, data });
      if (call.functionName === "vaultCount") {
        return { success: true, returnData: encodeFunctionResult({ abi: FACTORY_ABI, functionName: "vaultCount", result: BigInt(list.length) }) };
      }
      const [offset, limit] = call.args as [bigint, bigint];
      const page = list.slice(Number(offset), Number(offset + limit) - short);
      return { success: true, returnData: encodeFunctionResult({ abi: FACTORY_ABI, functionName: "vaultsPage", result: page }) };
    }
    const owner = owners[to];
    if (owner === undefined) return { success: true, returnData: "0x" };
    return { success: true, returnData: encodeFunctionResult({ abi: VAULT_ABI, functionName: "owner", result: owner }) };
  };
  const rpc: JsonRpc = async (method, params) => {
    expect(method).toBe("eth_call");
    const [tx, block] = params as [{ to: string; data: Hex }, unknown];
    expect(tx.to).toBe(CONTRACTS.multicall3);
    const { args } = decodeFunctionData({ abi: AGGREGATE3, data: tx.data });
    const calls = (args[0] as readonly { target: string; callData: Hex }[]).map((c) => ({ to: c.target.toLowerCase(), data: c.callData }));
    sent.push({ block, calls });
    return encodeFunctionResult({ abi: AGGREGATE3, functionName: "aggregate3", result: calls.map((c) => answer(c.to, c.data)) });
  };
  return { rpc, sent };
}

describe("a factory's list", () => {
  it("tells a factory with no vaults from one with no code", async () => {
    const { rpc } = fakeChain([], {});
    expect(await factoryCounts(rpc, [FACTORY, address(0xdead)], BLOCK)).toEqual([0n, null]);
  });

  it("is read a page at a time, every page at the block asked for", async () => {
    const list = Array.from({ length: FACTORY_LIST_PAGE + 5 }, (_, i) => address(0x1000 + i));
    const { rpc, sent } = fakeChain(list, {});
    expect(await readFactoryPages(rpc, FACTORY, { block: BLOCK, from: 2, count: FACTORY_LIST_PAGE + 3 })).toEqual(list.slice(2));
    expect(sent.map((s) => s.block)).toEqual([`0x${BLOCK.toString(16)}`, `0x${BLOCK.toString(16)}`]);
  });

  it("throws on a short page, rather than lose a vault without saying so", async () => {
    const { rpc } = fakeChain([address(1), address(2)], {}, 1);
    await expect(readFactoryPages(rpc, FACTORY, { block: BLOCK, from: 0, count: 2 })).rejects.toThrow(/didn't answer for vaults 1 to 2/);
  });
});

describe("readVaultOwners", () => {
  it("asks each vault only for its owner, never naming anyone, and asks once", async () => {
    const list = [address(1), address(2), address(3)];
    const { rpc, sent } = fakeChain([], { [list[0]!]: address(0xa), [list[1]!]: address(0xb), [list[2]!]: address(0xa) });
    const cache = new Map([[list[0]!, address(0xa)]]);
    const owners = await readVaultOwners(rpc, list, { block: BLOCK, cache });
    expect([...owners.values()]).toEqual([address(0xa), address(0xb), address(0xa)]);
    const calls = sent.flatMap((s) => s.calls);
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call.data).toBe(encodeFunctionData({ abi: VAULT_ABI, functionName: "owner" }));
    sent.length = 0;
    await readVaultOwners(rpc, list, { block: BLOCK, cache });
    expect(sent.flatMap((s) => s.calls)).toHaveLength(0);
  });

  it("leaves out a vault whose owner can't be read", async () => {
    const { rpc } = fakeChain([], { [address(1)]: address(0xa) });
    expect([...(await readVaultOwners(rpc, [address(1), address(2)], { block: BLOCK })).keys()]).toEqual([address(1)]);
  });
});

describe("latestBlock", () => {
  it("throws on an answer that isn't a block", async () => {
    expect(await latestBlock(async () => "0x10")).toBe(16n);
    await expect(latestBlock(async () => null)).rejects.toThrow(/which block is newest/);
  });
});
