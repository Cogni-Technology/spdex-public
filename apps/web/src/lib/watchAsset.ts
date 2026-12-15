/**
 * "Show SPX in my wallet": EIP-747's `wallet_watchAsset`, which asks the
 * wallet to list SPX among its tokens.
 *
 * After a first buy a wallet often shows no SPX, and nothing on its screen
 * says why. Nothing is missing: a wallet lists only the tokens it was told
 * about, and the SPX is at the person's own address either way. This asks the
 * wallet to list it, through the wallet the page already talks to
 * (`detectProvider`, lib/wallet.ts). It moves nothing and signs nothing; the
 * wallet asks the person, and its list is all that changes.
 *
 * The token is `TOKENS.SPX`, the address checksummed as the contract badge
 * shows it (lib/culture/contract.ts). There is no `image`: a wallet fetches an
 * image address itself, a request made on spDEX's behalf (AGENTS.md rule 4),
 * and spDEX bundles no SPX logo to hand over as a `data:` URI instead.
 *
 * A wallet without the method gets the address to add by hand
 * (`unsupported`); one on another network is asked to switch first, so SPX's
 * address is never listed on a chain where it is some other contract.
 */

import { TOKENS } from "@spdex/chain";
import type { Eip1193Provider } from "./wallet.js";

/** What `wallet_watchAsset` is asked, exactly: no `image`, so the wallet fetches nothing for spDEX. */
/** TOKENS.SPX's address, mixed-case as EIP-55 writes it: some wallets turn any other spelling away. */
export const SPX_CHECKSUMMED = "0xE0f63A424a4439cBE457D80E4f4b51aD25b2c56C";

export const SPX_WATCH_ASSET = {
  type: "ERC20",
  options: { address: SPX_CHECKSUMMED, symbol: TOKENS.SPX.symbol, decimals: TOKENS.SPX.decimals },
} as const;

/**
 * How it went: listed; the person said no; the wallet can't do it from a page
 * (add it by hand); the wallet is on another network; no wallet; or anything
 * else the wallet answered, which is also met with the address to add by hand.
 */
export type WatchOutcome = "added" | "declined" | "unsupported" | "wrong-chain" | "no-wallet" | "failed";

/** EIP-1193's "unsupported method" and JSON-RPC's "method not found". */
const UNSUPPORTED_CODES = new Set([4200, -32601]);

/** Ask `provider` to list SPX, once it says it is on `chainId`. Never throws. */
export async function showSpxInWallet(provider: Eip1193Provider | null, chainId: number): Promise<WatchOutcome> {
  if (provider === null) return "no-wallet";
  let on: number | null;
  try {
    const answer = await provider.request({ method: "eth_chainId" });
    on =
      typeof answer === "string" && /^0x[0-9a-fA-F]+$/.test(answer)
        ? Number(BigInt(answer))
        : typeof answer === "number" && Number.isInteger(answer)
          ? answer
          : null;
  } catch {
    on = null;
  }
  // A network it can't name is not taken for the right one.
  if (on === null) return "failed";
  if (on !== chainId) return "wrong-chain";
  try {
    // EIP-747 takes an object, not the array most methods take.
    const answer = await provider.request({ method: "wallet_watchAsset", params: SPX_WATCH_ASSET as unknown as unknown[] });
    return answer === false ? "declined" : "added";
  } catch (error) {
    const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
    if (code === 4001) return "declined";
    if (typeof code === "number" && UNSUPPORTED_CODES.has(code)) return "unsupported";
    return "failed";
  }
}
