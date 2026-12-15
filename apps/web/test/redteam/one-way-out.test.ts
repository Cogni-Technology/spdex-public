/**
 * The only way anything leaves the app is through `VaultGuard` (AGENTS.md
 * rule 2). Read from the source, so a second way out added later fails here
 * whatever it is for: one place asks the wallet to send, one place calls that,
 * and nothing anywhere asks it to sign anything else.
 */

import { describe, expect, it } from "vitest";
import type { GuardVerdict } from "@spdex/core";
import { encodeClose } from "@spdex/vault";
import { sendVaultTx, VaultTxRefused } from "../../src/lib/vault.js";

const files = import.meta.glob(["../../src/**/*.ts", "../../src/**/*.tsx", "!../../src/**/*.test.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const code = Object.entries(files).map(([path, source]) => [path.replace("../../src/", ""), source.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, "")] as const);
const holding = (pattern: RegExp) => code.filter(([, source]) => pattern.test(source)).map(([path]) => path).sort();

describe("the one way out", () => {
  it("reads the app it claims to", () => {
    expect(code.length).toBeGreaterThan(30);
  });

  it("is one request to the wallet, reached through one sender, called in one place", () => {
    expect(holding(/eth_send(?:Raw)?Transaction|wallet_sendCalls/)).toEqual(["lib/submit.ts"]);
    expect(holding(/\bsubmitViaWallet\s*\(/)).toEqual(["lib/senders.ts", "lib/submit.ts"]);
    expect(holding(/\bsender\.send\s*\(/)).toEqual(["lib/vault.ts"]);
    expect(code.find(([path]) => path === "lib/vault.ts")![1].match(/\bsender\.send\s*\(/g)).toHaveLength(1);
  });

  it("never asks for a signature of anything else", () => {
    expect(holding(/personal_sign|eth_sign\b|eth_signTypedData|eth_signTransaction|wallet_grantPermissions/)).toEqual([]);
  });

  it("builds one Guard, the vault's", () => {
    expect(holding(/new \w*Guard\s*\(/)).toEqual(["lib/engine.ts"]);
    expect(code.find(([path]) => path === "lib/engine.ts")![1].match(/new \w*Guard\s*\(/g)).toEqual(["new VaultGuard("]);
  });
});

describe("what a verdict allows", () => {
  const ACCOUNT = `0x${"a1".repeat(20)}` as const;
  const VAULT = `0x${"b2".repeat(20)}` as const;
  const tx = (value: bigint) =>
    ({ intent: { account: ACCOUNT, chainId: 1, action: "close" }, calls: [{ to: VAULT, data: encodeClose(), value }] }) as never;
  async function send(value: bigint, verdict: Partial<GuardVerdict>) {
    let asked = 0;
    const work = sendVaultTx(tx(value), {
      engine: { checkVault: async () => ({ level: "verified", signable: true, violations: [], warnings: [], ...verdict }) },
      rpc: async () => ({ status: "0x1", logs: [] }),
      sender: {
        account: ACCOUNT,
        confirm: { rpc: async () => ({ status: "0x1" }), timeoutMs: 1_000 },
        send: async () => {
          asked += 1;
          return { hash: `0x${"ab".repeat(32)}` };
        },
      },
      sendLabel: "",
    });
    const refused = await work.then(
      () => false,
      (error: unknown) => error instanceof VaultTxRefused,
    );
    return { asked, refused };
  }

  it("never lets the wallet be asked for a refused transaction", async () => {
    expect(await send(0n, { level: "rejected", signable: false })).toEqual({ asked: 0, refused: true });
  });

  it("never lets ether go out unchecked, even where the Guard called it signable", async () => {
    expect(await send(1n, { level: "unverified" })).toEqual({ asked: 0, refused: true });
    expect(await send(1n, {})).toEqual({ asked: 1, refused: false });
  });

  it("lets an owner leave when the check can't run, since a close sends no ether", async () => {
    expect(await send(0n, { level: "unverified" })).toEqual({ asked: 1, refused: false });
  });
});
