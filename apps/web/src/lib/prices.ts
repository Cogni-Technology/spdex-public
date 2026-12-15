/**
 * Dollar figures, from Uniswap's own 10-minute averages.
 *
 * For display, and for one thing more: an amount typed in dollars is turned
 * into ETH once, on screen, before anything is signed. The vault, the Guard
 * and the contract know ETH only. A price nobody can read is null, "unknown",
 * never zero.
 */

import { Multicall3Reader, TOKENS, UniswapV3TwapOracle, type JsonRpc } from "@spdex/chain";
import { ethText, usdText } from "./format.js";

const WAD = 10n ** 18n;

export interface Prices {
  /** Millionths of a dollar for one raw unit, times 1e18. */
  eth: bigint | null;
  spx: bigint | null;
}

export const NO_PRICES: Prices = { eth: null, spx: null };

export async function readPrices(rpc: JsonRpc): Promise<Prices> {
  const oracle = new UniswapV3TwapOracle(new Multicall3Reader(rpc));
  const [eth, spx] = await Promise.all([
    oracle.priceRatio(TOKENS.WETH.address, TOKENS.USDC.address),
    oracle.priceRatio(TOKENS.SPX.address, TOKENS.USDC.address),
  ]);
  return { eth, spx };
}

/** Raw units of a token in millionths of a dollar; null when its price is unknown. */
export function usdOf(amount: bigint, price: bigint | null): bigint | null {
  return price === null ? null : (amount * price) / WAD;
}

/** Millionths of a dollar in wei, cut to six decimals of ETH so the plan's figure is one a person can read. */
export function weiOf(usd6: bigint, ethPrice: bigint | null): bigint | null {
  if (ethPrice === null || ethPrice <= 0n) return null;
  const wei = (usd6 * WAD) / ethPrice;
  return wei - (wei % 10n ** 12n);
}

/** ETH as a person reads it here: dollars, or the ETH itself when its price can't be read. */
export function moneyText(wei: bigint, ethPrice: bigint | null): string {
  const usd = usdOf(wei, ethPrice);
  return usd === null ? `${ethText(wei, 4)} ETH` : usdText(usd);
}
