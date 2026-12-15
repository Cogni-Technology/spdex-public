import type { Address, Hex } from "./primitives.js";

/** One call a transaction makes, as the host composes it and the Guard checks it. */
export interface Call {
  to: Address;
  data: Hex;
  value: bigint;
}
