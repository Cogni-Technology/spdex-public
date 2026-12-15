/**
 * A vault being created, remembered in this browser.
 *
 * Written before the wallet is asked, so a page reloaded or closed on the way
 * comes back to "creating" instead of offering to make a second, equally
 * funded vault. `settleCreation` (lib/vault.ts) says what became of it. Not a
 * record anything relies on: the chain is the truth, and the account's vaults
 * are found there.
 */

import { DcaPlanSchema, type DcaPlan } from "@spdex/core";
import { pageStorage } from "./page.js";
import type { PrefStorage } from "./prefs.js";
import type { VaultCreation } from "./vault.js";

export const CREATION_KEY = "spdex.creation.v1";

export interface PendingCreation {
  plan: DcaPlan;
  creation: VaultCreation;
}

const ADDRESS = /^0x[0-9a-f]{40}$/;
const HASH = /^0x[0-9a-f]{64}$/;

function parse(raw: string | null | undefined): PendingCreation | null {
  if (!raw) return null;
  const value = JSON.parse(raw) as { plan?: unknown; creation?: Partial<Record<keyof VaultCreation, unknown>> } | null;
  const plan = DcaPlanSchema.safeParse(value?.plan);
  const c = value?.creation;
  if (!plan.success || typeof c !== "object" || c === null) return null;
  const { owner, vault, factory, nonce, hash, at } = c;
  if (typeof owner !== "string" || !ADDRESS.test(owner) || typeof vault !== "string" || !ADDRESS.test(vault)) return null;
  if (typeof factory !== "string" || !ADDRESS.test(factory)) return null;
  if (typeof nonce !== "string" || typeof at !== "number" || !(hash === null || (typeof hash === "string" && HASH.test(hash)))) return null;
  return { plan: plan.data, creation: { owner, vault, factory, nonce, hash, at } as VaultCreation };
}

/** The creation under way for `account` on `chainId`, or null. Another account's is left where it is. */
export function loadCreation(chainId: number, account: string, storage: PrefStorage | null = pageStorage()): PendingCreation | null {
  try {
    const pending = parse(storage?.getItem(`${CREATION_KEY}:${chainId}:${account.toLowerCase()}`));
    return pending !== null && pending.creation.owner === account.toLowerCase() && pending.plan.chainId === chainId ? pending : null;
  } catch {
    return null;
  }
}

/** Keep `pending`, or forget it with null. False when this browser keeps nothing. */
export function saveCreation(chainId: number, account: string, pending: PendingCreation | null, storage: PrefStorage | null = pageStorage()): boolean {
  if (storage === null) return false;
  const key = `${CREATION_KEY}:${chainId}:${account.toLowerCase()}`;
  try {
    if (pending === null) storage.removeItem?.(key);
    else storage.setItem(key, JSON.stringify(pending));
    return true;
  } catch {
    return false;
  }
}
