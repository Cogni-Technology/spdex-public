import { describe, expect, it } from "vitest";
import { TOKENS } from "@spdex/chain";
import type { Eip1193Provider } from "./wallet.js";
import { SPX_CHECKSUMMED, SPX_WATCH_ASSET, showSpxInWallet } from "./watchAsset.js";

/** A wallet on `chain` that answers `wallet_watchAsset` with `watch`, and records what it was asked. */
function wallet(chain: unknown, watch: () => unknown): Eip1193Provider & { asked: { method: string; params?: unknown }[] } {
  const asked: { method: string; params?: unknown }[] = [];
  return {
    asked,
    async request(args) {
      asked.push(args);
      if (args.method === "eth_chainId") {
        if (chain instanceof Error) throw chain;
        return chain;
      }
      if (args.method === "wallet_watchAsset") return watch();
      throw Object.assign(new Error(`unexpected ${args.method}`), { code: -32601 });
    },
  };
}

const coded = (code: number, message = "no") => () => {
  throw Object.assign(new Error(message), { code });
};

describe("SPX_WATCH_ASSET", () => {
  it("is SPX as the token list has it, checksummed, with no image for a wallet to fetch", () => {
    expect(SPX_WATCH_ASSET).toEqual({
      type: "ERC20",
      options: { address: SPX_CHECKSUMMED, symbol: "SPX", decimals: 8 },
    });
    expect(SPX_CHECKSUMMED.toLowerCase()).toBe(TOKENS.SPX.address.toLowerCase());
    expect(Object.keys(SPX_WATCH_ASSET.options)).toEqual(["address", "symbol", "decimals"]);
  });
});

describe("showSpxInWallet", () => {
  it("asks the wallet on the right network, with exactly SPX's details", async () => {
    const w = wallet("0x1", () => true);
    expect(await showSpxInWallet(w, 1)).toBe("added");
    expect(w.asked).toEqual([{ method: "eth_chainId" }, { method: "wallet_watchAsset", params: SPX_WATCH_ASSET }]);
  });

  it("takes a wallet's numeric chain id too", async () => {
    expect(await showSpxInWallet(wallet(690069, () => true), 690069)).toBe("added");
  });

  it("is a calm no when the person declines, by 4001 or by answering false", async () => {
    expect(await showSpxInWallet(wallet("0x1", coded(4001)), 1)).toBe("declined");
    expect(await showSpxInWallet(wallet("0x1", () => false), 1)).toBe("declined");
  });

  it("says a wallet without the method can't, so the address is offered by hand", async () => {
    expect(await showSpxInWallet(wallet("0x1", coded(4200)), 1)).toBe("unsupported");
    expect(await showSpxInWallet(wallet("0x1", coded(-32601)), 1)).toBe("unsupported");
  });

  it("asks nothing of a wallet on another network", async () => {
    const w = wallet("0x2105", () => true);
    expect(await showSpxInWallet(w, 1)).toBe("wrong-chain");
    expect(w.asked.map((a) => a.method)).toEqual(["eth_chainId"]);
  });

  it("asks nothing when the wallet can't say its network", async () => {
    for (const chain of [new Error("busy"), null, "mainnet"]) {
      const w = wallet(chain, () => true);
      expect(await showSpxInWallet(w, 1)).toBe("failed");
      expect(w.asked.map((a) => a.method)).toEqual(["eth_chainId"]);
    }
  });

  it("is no-wallet without one, and failed for any other answer, never a throw", async () => {
    expect(await showSpxInWallet(null, 1)).toBe("no-wallet");
    expect(await showSpxInWallet(wallet("0x1", coded(-32603, "internal")), 1)).toBe("failed");
    expect(
      await showSpxInWallet(
        wallet("0x1", () => {
          throw new Error("no code at all");
        }),
        1,
      ),
    ).toBe("failed");
  });
});
