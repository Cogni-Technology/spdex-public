/**
 * Getting one checked call signed and sent by the person's wallet, behind the
 * interface the vault code sends through. The wallet is the only sender.
 */

import { submitViaWallet } from "./submit.js";
import { PUBLIC_CONFIRM_TIMEOUT_MS, detectProvider, type ConfirmOptions, type Eip1193Provider, type ReadRpc, type SendableCall } from "./wallet.js";

const HASH_RE = /^0x[0-9a-fA-F]{64}$/;

export interface TxSender {
  readonly account: `0x${string}`;
  send(call: SendableCall): Promise<{ hash: `0x${string}` }>;
  /** Always carries `rpc`: receipts are read from the app's connection, never the wallet's. */
  readonly confirm: ConfirmOptions;
}

export interface WalletSenderOptions {
  account: `0x${string}`;
  /** Gas estimates and fees, from the service the transaction was checked on. */
  reads: ReadRpc;
  /** Receipts; `reads` when unset. */
  receipts?: ReadRpc;
  /** For tests; the page's wallet otherwise. */
  provider?: Eip1193Provider;
}

export function walletSender(options: WalletSenderOptions): TxSender {
  const account = options.account.toLowerCase() as `0x${string}`;
  return {
    account,
    confirm: { rpc: options.receipts ?? options.reads, timeoutMs: PUBLIC_CONFIRM_TIMEOUT_MS, pollMs: 1_500 },
    async send(call) {
      const provider = options.provider ?? detectProvider();
      if (provider === null) throw new Error("No wallet was found in this browser. Nothing was sent.");
      const hash = await submitViaWallet(provider, account, call, options.reads);
      if (typeof hash !== "string" || !HASH_RE.test(hash)) {
        throw new Error("the wallet reported the transaction as sent but returned no transaction hash");
      }
      return { hash: hash.toLowerCase() as `0x${string}` };
    },
  };
}
