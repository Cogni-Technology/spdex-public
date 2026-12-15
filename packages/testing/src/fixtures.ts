/** The cast of addresses attacks are staged against. */

import { NATIVE_TOKEN, TOKENS } from "@spdex/chain";
import type { Address } from "@spdex/core";

export const USER: Address = "0x1111111111111111111111111111111111111111";
export const ATTACKER: Address = "0x6666666666666666666666666666666666666666";
/** A second address the user controls. */
export const COLD_WALLET: Address = "0x2222222222222222222222222222222222222222";

export const SPX = TOKENS.SPX.address;
/**
 * The native asset, as both an intent token and a simulation log emitter.
 *
 * Deliberately the same address in both roles: `eth_simulateV1` reports native
 * movement as a Transfer from this address, so one decoder and one delta map
 * cover ETH and ERC-20s alike.
 */
export const NATIVE = NATIVE_TOKEN;
export const WETH = TOKENS.WETH.address;
export const USDC = TOKENS.USDC.address;

export const NOW = 1_790_000_000n;
