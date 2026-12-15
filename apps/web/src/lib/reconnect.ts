/**
 * Knowing a returning person without a prompt.
 *
 * On load the page asks the wallet it would talk to (lib/wallets.ts) which
 * accounts already trust this site: `eth_accounts`, which a wallet answers
 * without showing anything. Never `eth_requestAccounts`, the prompt: only a
 * press of Connect asks that. Where several wallets answered and none is
 * picked, or the picked one hasn't announced itself yet, nobody is asked.
 */

import type { WalletRegistry } from "./wallets.js";

export interface SilentAccount {
  address: `0x${string}`;
  chainId: number;
}

/** The account the wallet already trusts this site with, or null. A failure is never a reason to prompt. */
export async function silentAccount(
  wallets: Pick<WalletRegistry, "snapshot" | "provider" | "needsChoice">,
  picked: string | null,
): Promise<SilentAccount | null> {
  if (picked !== null ? wallets.snapshot().chosen === null : wallets.needsChoice()) return null;
  const provider = wallets.provider();
  if (provider === null) return null;
  try {
    const accounts = (await provider.request({ method: "eth_accounts" })) as unknown;
    const address = Array.isArray(accounts) ? accounts[0] : undefined;
    if (typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) return null;
    const chain = await provider.request({ method: "eth_chainId" });
    const chainId = typeof chain === "string" ? Number.parseInt(chain, 16) : Number.NaN;
    return Number.isFinite(chainId) ? { address: address.toLowerCase() as `0x${string}`, chainId } : null;
  } catch {
    return null;
  }
}
