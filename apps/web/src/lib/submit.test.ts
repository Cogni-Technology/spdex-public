/** One call, through the person's wallet: its gas, its fee, and the chain it was checked for. */

import { describe, expect, it } from "vitest";
import { WalletChainChanged, gasWithFloor, gasWithHeadroom, submitViaWallet } from "./submit.js";
import type { Eip1193Provider, SendableCall } from "./wallet.js";

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const HASH = `0x${"ab".repeat(32)}`;
const CALL: SendableCall = { to: "0x2222222222222222222222222222222222222222", data: "0x12", value: 5n, chainId: 1 };

function wallet(chain: string): Eip1193Provider & { sent: Record<string, string>[] } {
  const sent: Record<string, string>[] = [];
  return {
    sent,
    async request({ method, params }) {
      if (method === "eth_chainId") return chain;
      if (method === "eth_sendTransaction") {
        sent.push((params as Record<string, string>[])[0]!);
        return HASH;
      }
      throw new Error(`unexpected ${method}`);
    },
  };
}

const reads = (answers: Record<string, unknown>) => async (method: string) => {
  if (!(method in answers)) throw new Error(`can't read ${method}`);
  return answers[method];
};
const GOOD = { eth_estimateGas: "0x186a0", eth_getBlockByNumber: { baseFeePerGas: "0x3b9aca00" }, eth_feeHistory: { reward: [["0x5f5e100"]] } };

describe("submitViaWallet", () => {
  it("sends the call as checked, with a fee that outlasts a rising base fee", async () => {
    const provider = wallet("0x1");
    expect(await submitViaWallet(provider, ACCOUNT, CALL, reads(GOOD))).toBe(HASH);
    const tx = provider.sent[0]!;
    expect(tx["to"]).toBe(CALL.to);
    expect(tx["data"]).toBe(CALL.data);
    expect(BigInt(tx["value"]!)).toBe(5n);
    // Its own limit is the wallet's to set; only a call with a floor carries one.
    expect(tx).not.toHaveProperty("gas");
    expect(BigInt(tx["maxFeePerGas"]!)).toBe(2_100_000_000n);
    expect(BigInt(tx["maxPriorityFeePerGas"]!)).toBe(100_000_000n);
  });

  it("is refused before the wallet is asked when the wallet is on another chain", async () => {
    const provider = wallet("0xaa36a7");
    await expect(submitViaWallet(provider, ACCOUNT, CALL, reads(GOOD))).rejects.toBeInstanceOf(WalletChainChanged);
    expect(provider.sent).toEqual([]);
  });

  it("leaves the fee to the wallet when it can't be read, rather than not sending", async () => {
    const provider = wallet("0x1");
    await submitViaWallet(provider, ACCOUNT, CALL, reads({ eth_estimateGas: "0x186a0" }));
    expect(provider.sent[0]).not.toHaveProperty("maxFeePerGas");
  });

  it("never sends a call with a floor under it", async () => {
    const provider = wallet("0x1");
    await submitViaWallet(provider, ACCOUNT, { ...CALL, gasFloor: 900_000n }, reads(GOOD));
    expect(BigInt(provider.sent[0]!["gas"]!)).toBe(900_000n);
    expect(gasWithFloor(1_000_000n, 900_000n)).toBe(gasWithHeadroom(1_000_000n));
    expect(gasWithFloor(null, 900_000n)).toBe(900_000n);
  });
});
