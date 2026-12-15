/**
 * The one place the wallet is asked to send. The call has been checked by the
 * Guard (`sendVaultTx`, lib/vault.ts); here the wallet's chain is checked once
 * more, and the gas and the fee are worked out.
 */

import { DEFAULT_GAS_HEADROOM_BPS } from "@spdex/chain";
import { readWalletFees } from "./fees.js";
import { type Eip1193Provider, type ReadRpc, type SendableCall } from "./wallet.js";

/**
 * An estimate plus `DEFAULT_GAS_HEADROOM_BPS`, rounded up. An estimate measures
 * the state at the moment it was taken, and a buy landing a block later can
 * have more to do: the first trade through a pair in a new block also writes
 * its price record. Unused gas is refunded.
 */
export function gasWithHeadroom(estimate: bigint): bigint {
  return (estimate * BigInt(10_000 + DEFAULT_GAS_HEADROOM_BPS) + 9_999n) / 10_000n;
}

/**
 * The wallet is on another chain than the one the transaction was checked
 * for. Nothing was signed or sent.
 */
export class WalletChainChanged extends Error {
  constructor(
    readonly expected: number,
    readonly actual: number | null,
  ) {
    super(
      `your wallet is on ${actual === null ? "an unknown network" : `chain ${actual}`}, not chain ${expected}, which this was checked for. Nothing was sent`,
    );
    this.name = "WalletChainChanged";
  }
}

/** The wallet's chain right now, from the wallet itself; null when it won't say. */
async function walletChain(provider: Eip1193Provider): Promise<number | null> {
  try {
    const answered = await provider.request({ method: "eth_chainId" });
    return typeof answered === "string" && /^0x[0-9a-fA-F]+$/.test(answered) ? Number(BigInt(answered)) : null;
  } catch {
    return null;
  }
}

/** Refuses, before anything is signed, a wallet not on `call.chainId` (when the call names one). */
async function requireCallChain(provider: Eip1193Provider, call: SendableCall): Promise<void> {
  if (call.chainId === undefined) return;
  const actual = await walletChain(provider);
  if (actual !== call.chainId) throw new WalletChainChanged(call.chainId, actual);
}

const hexQuantity = (value: bigint): `0x${string}` => `0x${value.toString(16)}`;

/** The gas limit for a call with a floor: the estimate with headroom, never under the floor. */
export function gasWithFloor(estimate: bigint | null, floor: bigint): bigint {
  const padded = estimate === null ? 0n : gasWithHeadroom(estimate);
  return padded > floor ? padded : floor;
}

/** A JSON-RPC quantity as a bigint, or an error naming what it was meant to be. */
function quantity(value: unknown, what: string): bigint {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) {
    throw new Error(`could not read ${what}: the endpoint returned ${JSON.stringify(value)}`);
  }
  return BigInt(value);
}

export async function submitViaWallet(
  provider: Eip1193Provider,
  from: `0x${string}`,
  call: SendableCall,
  /** Gas estimates and fees, from the service the call was checked on. */
  read: ReadRpc,
): Promise<string> {
  await requireCallChain(provider, call);
  const value = `0x${call.value.toString(16)}`;
  let gas: bigint | undefined;
  if (call.gasFloor !== undefined) {
    // A wallet sets its own limit from its own estimate, which runs as short
    // as any other; a call with a floor carries its limit instead. An
    // estimate that fails leaves the floor.
    const estimate = await Promise.resolve()
      .then(() => read("eth_estimateGas", [{ from, to: call.to, data: call.data, value }]))
      .then((answer) => quantity(answer, "a gas estimate"))
      .catch(() => null);
    gas = gasWithFloor(estimate, call.gasFloor);
  }
  // The wallet is told what to bid
  // (`readWalletFees`, lib/fees.ts): the tip blocks are taking, rather than
  // its own fee service's guess, so the fee the page quoted is the fee the
  // wallet asks. A wallet shows it as the site's suggestion, and its user can
  // still change it. A read that fails leaves the choice to the wallet.
  const fees = await readWalletFees(read).catch(() => null);
  return (await provider.request({
    method: "eth_sendTransaction",
    params: [
      {
        from,
        to: call.to,
        data: call.data,
        value,
        ...(call.chainId === undefined ? {} : { chainId: `0x${call.chainId.toString(16)}` }),
        ...(gas === undefined ? {} : { gas: `0x${gas.toString(16)}` }),
        ...(fees?.type === "eip1559"
          ? { maxFeePerGas: hexQuantity(fees.maxFeePerGas), maxPriorityFeePerGas: hexQuantity(fees.maxPriorityFeePerGas) }
          : {}),
      },
    ],
  })) as string;
}

