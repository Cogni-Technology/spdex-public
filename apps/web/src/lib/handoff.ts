/**
 * Carrying the form from a phone's browser into a wallet app's.
 *
 * The two browsers share no storage, so the link that opens the wallet app
 * (walletLinks.ts) carries what the person has done so far in one query
 * parameter: the amount, how often, how many buys if they moved the bar, and
 * that they accepted this version of the disclaimer, and when. One parameter of
 * plain characters, because wallet links nest this address inside their own.
 *
 * It only fills in the form: the person still sees every figure, and the wallet
 * still asks. Accepting travels for `ACCEPTED_FOR_MS` and for the same version
 * only. The page takes the parameter out of its address at once and keeps the
 * form in the browser instead (`DRAFT_PREF`), so an address passed on later
 * shows its reader the disclaimer.
 *
 * The address reaches the wallet maker's link domain and whoever serves this
 * page. It names no account.
 */

import { DISCLAIMER_VERSION } from "./disclaimer.js";
import { INTERVALS, parseDecimal } from "./form.js";
import type { Pref } from "./prefs.js";

export const HANDOFF_PARAM = "plan";

/** Long enough to switch apps and unlock a wallet; too short for a link that gets passed around. */
export const ACCEPTED_FOR_MS = 10 * 60_000;

export interface Handoff {
  amount: string;
  intervalSeconds: number;
  /** Where the person dragged the bar; null when they hadn't. */
  chosen: number | null;
}

/** "5_86400_33", and "_<disclaimer version>_<when accepted, unix seconds>" while that travels. */
function format(plan: Handoff, acceptedAtMs: number | null): string {
  const parts = [plan.amount.trim(), String(plan.intervalSeconds), String(plan.chosen ?? 0)];
  if (acceptedAtMs !== null) parts.push(DISCLAIMER_VERSION, String(Math.floor(acceptedAtMs / 1000)));
  return parts.join("_");
}

/** `address` (no fragment) with the plan in it, in place of any it had. An amount that isn't one is left behind. */
export function withHandoff(address: string, plan: Handoff, acceptedAtMs: number | null): string {
  const url = new URL(address);
  const amount = parseDecimal(plan.amount, 6) === null ? "" : plan.amount;
  url.searchParams.set(HANDOFF_PARAM, format({ ...plan, amount }, acceptedAtMs));
  return url.href;
}

function parsePlan([amount = "", every = "", count = ""]: readonly string[]): Handoff | null {
  const interval = INTERVALS.find(({ seconds }) => String(seconds) === every);
  if (interval === undefined || parseDecimal(amount, 6) === null) return null;
  const buys = /^\d{1,3}$/.test(count) ? Number(count) : 0;
  return { amount, intervalSeconds: interval.seconds, chosen: buys >= 1 && buys <= interval.most ? buys : null };
}

/** What an address carries, with anything this code wouldn't have written ignored. */
export function readHandoff(search: string, nowMs: number): { plan: Handoff | null; accepted: boolean } {
  const raw = new URLSearchParams(search).get(HANDOFF_PARAM);
  const parts = raw === null || raw.length > 80 ? [] : raw.split("_");
  const [, , , version = "", at = ""] = parts;
  const age = /^\d{1,12}$/.test(at) ? nowMs - Number(at) * 1000 : Number.NaN;
  const accepted = version === DISCLAIMER_VERSION && age > -60_000 && age <= ACCEPTED_FOR_MS;
  return { plan: parsePlan(parts), accepted };
}

/** Reads this page's address once, and takes the parameter out of it. */
export function takeHandoff(nowMs: number = Date.now()): { plan: Handoff | null; accepted: boolean } {
  if (typeof window === "undefined") return { plan: null, accepted: false };
  const found = readHandoff(window.location.search, nowMs);
  const url = new URL(window.location.href);
  if (url.searchParams.has(HANDOFF_PARAM)) {
    url.searchParams.delete(HANDOFF_PARAM);
    try {
      window.history.replaceState(null, "", url);
    } catch {
      // A browser that refuses keeps the longer address; the acceptance in it expires by itself.
    }
  }
  return found;
}

/**
 * The form as the person left it, kept in this browser: connecting a wallet
 * takes the form away while their vaults are looked up, and some wallet apps
 * reload the page. Null for an untouched form, and again once its plan is sent.
 */
export const DRAFT_PREF: Pref<Handoff | null> = {
  key: "spdex.form.v1",
  parse: (raw) => (raw === null ? null : parsePlan(raw.split("_"))),
  format: (plan) => (plan === null ? null : format(plan, null)),
};
