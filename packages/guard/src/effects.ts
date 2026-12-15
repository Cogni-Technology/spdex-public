/**
 * Turning simulation logs into "what actually moved".
 *
 * The Guard's assertions are all about observable effects on real accounts, so
 * this module reduces a log stream to balance deltas and granted approvals.
 *
 * ## Fail-closed by construction
 *
 * Deltas are derived from ERC-20 `Transfer` events. A token that moves balances
 * without emitting them produces a delta of zero here — which fails every check
 * that something arrived. Unknown therefore reads as unsafe, never as safe.
 *
 * The converse is a known limit: a token contract that drained a balance
 * without logging it would go unseen. SPX and WETH, the only two a vault
 * touches, log every transfer.
 */

import { TOPICS } from "@spdex/chain";
import type { SimLog } from "@spdex/chain";
import type { Address, Hex } from "@spdex/core";

export interface TokenDelta {
  token: Address;
  account: Address;
  /** Negative means the account lost tokens. */
  delta: bigint;
}

export interface GrantedApproval {
  token: Address;
  owner: Address;
  spender: Address;
  amount: bigint;
}

export interface ObservedEffects {
  /** Keyed `${token}:${account}`. */
  deltas: Map<string, TokenDelta>;
  approvals: GrantedApproval[];
  /** Logs with a Transfer/Approval topic we could not decode. */
  undecodable: number;
}

const deltaKey = (token: Address, account: Address) => `${token}:${account}`;

/** A 32-byte topic holds a left-padded address in its low 20 bytes. */
function topicToAddress(topic: Hex): Address | null {
  if (topic.length !== 66) return null;
  return `0x${topic.slice(26)}`.toLowerCase() as Address;
}

function dataToBigInt(data: Hex): bigint | null {
  if (data === "0x" || data.length < 3) return null;
  try {
    return BigInt(data.length > 66 ? `0x${data.slice(2, 66)}` : data);
  } catch {
    return null;
  }
}

export function observeEffects(logs: SimLog[]): ObservedEffects {
  const deltas = new Map<string, TokenDelta>();
  const approvals: GrantedApproval[] = [];
  let undecodable = 0;

  const credit = (token: Address, account: Address, amount: bigint) => {
    const key = deltaKey(token, account);
    const existing = deltas.get(key);
    if (existing) existing.delta += amount;
    else deltas.set(key, { token, account, delta: amount });
  };

  for (const log of logs) {
    const topic0 = log.topics[0];
    if (!topic0) continue;

    if (topic0 === TOPICS.transfer) {
      const from = log.topics[1] ? topicToAddress(log.topics[1]) : null;
      const to = log.topics[2] ? topicToAddress(log.topics[2]) : null;
      const amount = dataToBigInt(log.data);
      // A Transfer we cannot decode is counted, not ignored: the Guard treats a
      // nonzero count as a reason to refuse rather than to shrug.
      if (from === null || to === null || amount === null) {
        undecodable += 1;
        continue;
      }
      credit(log.address, from, -amount);
      credit(log.address, to, amount);
      continue;
    }

    if (topic0 === TOPICS.approval) {
      const owner = log.topics[1] ? topicToAddress(log.topics[1]) : null;
      const spender = log.topics[2] ? topicToAddress(log.topics[2]) : null;
      const amount = dataToBigInt(log.data);
      if (owner === null || spender === null || amount === null) {
        undecodable += 1;
        continue;
      }
      approvals.push({ token: log.address, owner, spender, amount });
      continue;
    }
  }

  return { deltas, approvals, undecodable };
}

export function deltaFor(
  effects: ObservedEffects,
  token: Address,
  account: Address,
): bigint {
  return effects.deltas.get(deltaKey(token, account))?.delta ?? 0n;
}
