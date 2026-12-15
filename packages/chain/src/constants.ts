/**
 * Ethereum mainnet constants.
 *
 * Every address here was verified on-chain (code present, ERC-20 identity read
 * via symbol/name/decimals) rather than transcribed from memory or docs.
 * `packages/chain/test/integration/constants.test.ts` re-verifies them against
 * the pinned fork, so a typo cannot survive CI.
 */

import { toEventSelector } from "viem";
import type { Address } from "@spdex/core";

export const CONTRACTS = {
  /** Same address on every chain. Batches reads. */
  multicall3: "0xca11bde05977b3631167028862be2a173976ca11",
  /**
   * Uniswap v2's factory. The TWAP oracle checks each v3 pool's average
   * against the v2 pair this lists for the same two tokens.
   */
  uniV2Factory: "0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f",
  uniV3Factory: "0x1f98431c8ad98523631ae4a59f267346ea31f984",
  uniV3SwapRouter02: "0x68b3465833fb72a70ecdf485e0e4c7bd8665fc45",
} as const satisfies Record<string, Address>;

export interface TokenInfo {
  address: Address;
  symbol: string;
  decimals: number;
}

export const TOKENS = {
  /**
   * SPX6900. Note decimals: 8, not 18.
   *
   * Verified on-chain — assuming 18 here would misprice every quote in the app
   * by ten orders of magnitude, and it is exactly the kind of thing that looks
   * right in review.
   */
  SPX: {
    address: "0xe0f63a424a4439cbe457d80e4f4b51ad25b2c56c",
    symbol: "SPX",
    decimals: 8,
  },
  WETH: {
    address: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
    symbol: "WETH",
    decimals: 18,
  },
  USDC: {
    address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    symbol: "USDC",
    decimals: 6,
  },
} as const satisfies Record<string, TokenInfo>;

/** Fee tiers Uniswap v3 pools can be deployed at, in hundredths of a bip. */
export const UNI_V3_FEE_TIERS = [100, 500, 3000, 10_000] as const;
export type UniV3FeeTier = (typeof UNI_V3_FEE_TIERS)[number];

/**
 * Event topics, derived at load rather than pasted.
 *
 * A mistyped topic would silently match nothing, so the Guard would observe no
 * transfers and conclude a draining transaction was clean. Deriving them from
 * the signature makes that failure mode impossible.
 */
export const TOPICS = {
  transfer: toEventSelector("Transfer(address,address,uint256)"),
  approval: toEventSelector("Approval(address,address,uint256)"),
} as const;

/**
 * Native ETH's pseudo-address.
 *
 * Not merely a convention here: `eth_simulateV1` with `traceTransfers` reports
 * native value movement as an ordinary ERC-20 `Transfer` log emitted by *this*
 * address. That was verified against a live node rather than assumed — the
 * shape is what the Guard would need to account for native balances, and
 * `packages/chain/test/integration/constants.test.ts` pins it so a provider
 * that reported it differently would fail CI rather than silently produce
 * unchecked swaps.
 */
export const NATIVE_TOKEN: Address = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

/** True for spDEX's canonical native-asset marker. */
export function isNativeToken(address: string): boolean {
  return address.toLowerCase() === NATIVE_TOKEN;
}
