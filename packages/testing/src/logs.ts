/**
 * Builders for simulation logs.
 *
 * Red-team tests need to express "the transaction moves SPX from the user to
 * an attacker" precisely and without a chain. Constructing the log stream
 * directly is both exact and fast — and it lets an attack that would be
 * awkward to stage on a fork be written in one line.
 */

import { TOPICS } from "@spdex/chain";
import type { SimLog } from "@spdex/chain";
import type { Address, Hex } from "@spdex/core";

/** Left-pad an address into a 32-byte topic. */
export function addressTopic(address: Address): Hex {
  return `0x${"0".repeat(24)}${address.slice(2).toLowerCase()}` as Hex;
}

/** Encode a uint256 into 32 bytes of log data. */
export function uint256Data(value: bigint): Hex {
  return `0x${value.toString(16).padStart(64, "0")}` as Hex;
}

export function transferLog(
  token: Address,
  from: Address,
  to: Address,
  amount: bigint,
): SimLog {
  return {
    address: token.toLowerCase() as Address,
    topics: [TOPICS.transfer, addressTopic(from), addressTopic(to)],
    data: uint256Data(amount),
  };
}

export function approvalLog(
  token: Address,
  owner: Address,
  spender: Address,
  amount: bigint,
): SimLog {
  return {
    address: token.toLowerCase() as Address,
    topics: [TOPICS.approval, addressTopic(owner), addressTopic(spender)],
    data: uint256Data(amount),
  };
}

/** A Transfer log the Guard cannot decode — used to prove it fails closed. */
export function malformedTransferLog(token: Address): SimLog {
  return {
    address: token.toLowerCase() as Address,
    topics: [TOPICS.transfer],
    data: "0x",
  };
}
