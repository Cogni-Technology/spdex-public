/**
 * Auto-buys saved by the earlier app that each waited for a confirmation in
 * an open tab. This app runs none of them, so whoever has one is told so,
 * once. The old settings are read, never changed.
 */

import { pageStorage } from "./page.js";
import type { PrefStorage } from "./prefs.js";

const OLD_CONFIG = "spdex.config.v1";
const DISMISSED = "spdex.earlier-plans.v1";

export function hasEarlierPlans(storage: PrefStorage | null = pageStorage()): boolean {
  try {
    if (storage === null || storage.getItem(DISMISSED) !== null) return false;
    const config = JSON.parse(storage.getItem(OLD_CONFIG) ?? "null") as { dca?: { plans?: unknown } } | null;
    const plans = config?.dca?.plans;
    return Array.isArray(plans) && plans.some((plan: { signer?: unknown } | null) => plan?.signer === "wallet");
  } catch {
    return false;
  }
}

export function dismissEarlierPlans(storage: PrefStorage | null = pageStorage()): void {
  try {
    storage?.setItem(DISMISSED, "seen");
  } catch {
    // Shown again next visit.
  }
}
