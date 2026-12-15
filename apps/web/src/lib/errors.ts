/** What went wrong with a transaction, as sentences. Each says whether anything was sent. */

import { ConnectionDown } from "./connection.js";
import { WalletChainChanged } from "./submit.js";
import { VaultTxFailed, VaultTxRefused } from "./vault.js";
import { isUserRejection } from "./wallet.js";

export interface Trouble {
  title: string;
  text: string;
  hash: string | null;
}

const sentence = (text: string): string => {
  const trimmed = text.trim();
  const capital = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
};

export function troubleOf(error: unknown): Trouble {
  if (error instanceof VaultTxFailed) {
    return { title: "Sent, but not confirmed", text: `${sentence(error.message)} Look it up before you try again.`, hash: error.hash };
  }
  if (isUserRejection(error)) return { title: "You said no in your wallet", text: "Nothing was sent.", hash: null };
  if (error instanceof ConnectionDown) return { title: "Couldn't reach Ethereum", text: "Nothing was sent. Try again in a moment.", hash: null };
  if (error instanceof WalletChainChanged) return { title: "Your wallet changed network", text: `${sentence(error.message)}`, hash: null };
  if (error instanceof VaultTxRefused) {
    if (error.vaultReason !== null) return { title: "It wouldn't go through", text: `${sentence(error.vaultReason)} Nothing was sent.`, hash: null };
    if (error.codes.includes("SIMULATION_UNAVAILABLE")) {
      return { title: "Couldn't check it first", text: "spDEX test-runs anything that sends ETH, and the test didn't run. Nothing was sent. Try again in a moment.", hash: null };
    }
    return { title: "spDEX stopped this", text: sentence(error.message), hash: null };
  }
  const text = error instanceof Error ? error.message : String(error);
  return { title: "That didn't work", text: sentence(text.length > 300 ? `${text.slice(0, 300)}…` : text), hash: null };
}

/**
 * Whether a creation that ended in `error` may still land: one the wallet was
 * asked for, and whose answer was neither "no" nor a refusal made before it
 * was asked.
 */
export function mayHaveBeenSent(error: unknown, askedWallet: boolean): boolean {
  if (error instanceof VaultTxFailed) return true;
  if (!askedWallet) return false;
  return !(isUserRejection(error) || error instanceof ConnectionDown || error instanceof WalletChainChanged || error instanceof VaultTxRefused);
}
