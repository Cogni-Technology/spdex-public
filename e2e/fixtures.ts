/**
 * What every browser spec shares: the fork, a disclaimer already seen, and
 * the few reads a spec checks the page against. Read over RPC rather than
 * from the page, so the app is checked against the chain, not itself.
 */

import { test as base, type BrowserContext } from "@playwright/test";
import { DISCLAIMER_KEY, DISCLAIMER_VERSION } from "../apps/web/src/lib/disclaimer.js";

export const FORK_URL = process.env["SPDEX_FORK_URL"] ?? "http://127.0.0.1:8545";
/** The same fork under its other host name: the suite's "public service" (playwright.config.ts). */
export const PUBLIC_URL = FORK_URL.replace("127.0.0.1", "localhost");
export const FORK_CHAIN_ID = Number(process.env["SPDEX_FORK_CHAIN_ID"] ?? "690069");
export const SPX = "0xe0f63a424a4439cbe457d80e4f4b51ad25b2c56c";

/**
 * The fork failing to reach *its* upstream, as opposed to answering.
 *
 * Anvil fetches state it has not seen yet — any fresh address, any cold
 * storage slot — from the archive endpoint it forked, and reports a failed
 * fetch as an ordinary JSON-RPC error: "error sending request for url (…)",
 * sometimes a DNS failure. That is this machine's network, not spDEX and not
 * the chain, and it has failed a green suite on a single dropped lookup.
 *
 * Only that is retried, a few times with a short pause, and only in this
 * helper. A real answer — a revert, a bad parameter, a wrong balance — is
 * never retried, and nothing the app itself does is: the point is to keep the
 * suite measuring spDEX rather than the upstream, not to make failures quiet.
 */
function isUpstreamFetchFailure(message: string): boolean {
  return /error sending request for url|failed to get account for|dns error/i.test(message);
}

let rpcId = 0;
export async function rpc<T>(method: string, params: unknown[] = []): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(FORK_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
    });
    const json = (await response.json()) as { result?: T; error?: { message: string } };
    if (!json.error) return json.result as T;
    if (attempt < 4 && isUpstreamFetchFailure(json.error.message)) {
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      continue;
    }
    throw new Error(`${method}: ${json.error.message}`);
  }
}

/** The fork as a `JsonRpc`, for package code that takes one. */
export const forkRpc = (method: string, params: unknown[]): Promise<unknown> => rpc(method, params);

/**
 * Ether held by an address, from the fork.
 *
 * Read over RPC rather than from the page, so a spec checks what the app says
 * against the chain instead of against itself.
 */
export async function ethBalance(address: string): Promise<bigint> {
  return BigInt(await rpc<string>("eth_getBalance", [address, "latest"]));
}

/**
 * An ERC-20 balance, from the fork.
 *
 * A read that fails throws rather than returning zero. A spec asserting that
 * nothing arrived would otherwise pass on a balance nobody managed to read —
 * the same unknown-is-not-zero rule the app itself is held to.
 */
export async function tokenBalance(token: string, owner: string): Promise<bigint> {
  const data = `0x70a08231${owner.replace(/^0x/, "").toLowerCase().padStart(64, "0")}`;
  const raw = await rpc<string>("eth_call", [{ to: token, data }, "latest"]);
  if (!/^0x[0-9a-f]+$/i.test(raw)) throw new Error(`balanceOf(${owner}) on ${token} answered ${JSON.stringify(raw)}`);
  return BigInt(raw);
}

/**
 * What a mined transaction paid the network: gas used times the price paid
 * per unit. Lets a spec account for every wei that left an address.
 */
export async function feePaid(hash: string): Promise<bigint> {
  const receipt = await rpc<{ gasUsed: string; effectiveGasPrice: string } | null>("eth_getTransactionReceipt", [hash]);
  if (receipt === null) throw new Error(`no receipt for ${hash}`);
  return BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice);
}

/**
 * Marks the current disclaimer as seen in every page of `context`, before
 * each load, as the `disclaimerSeen` fixture does for the default context.
 * For a spec that opens a context of its own (`browser.newContext`).
 */
export async function seedDisclaimer(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    (seed: { key: string; version: string }) => {
      try {
        window.localStorage.setItem(seed.key, seed.version);
      } catch {
        // A page with no storage (about:blank) has no gate to skip either.
      }
    },
    { key: DISCLAIMER_KEY, version: DISCLAIMER_VERSION },
  );
}

/** Every spec starts with the disclaimer already seen; one about it opts in with `test.use({ showDisclaimer: true })`. */
export const test = base.extend<{ showDisclaimer: boolean; disclaimerSeen: void }>({
  showDisclaimer: [false, { option: true }],
  disclaimerSeen: [
    async ({ context, showDisclaimer }, use) => {
      if (!showDisclaimer) await seedDisclaimer(context);
      await use();
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
