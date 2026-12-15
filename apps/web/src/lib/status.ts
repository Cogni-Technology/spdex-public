/**
 * A vault's state in the words a person buying SPX would use: a pill, and a
 * line when there is something to know or do.
 */

import type { PillStatus } from "@spdex/ui";
import { compactDuration, weekdayClock } from "./format.js";
import { chainNow, deviceTimeOf, type VaultFigures } from "./vault.js";

export interface CardStatus {
  kind: "closed" | "finished" | "needs-eth" | "due" | "waiting" | "running";
  pill: PillStatus;
  label: string;
  line: string | null;
}

/** How long a buy may wait for a keeper before the card says so: an hour, the longest a keeper's head start lasts. */
const LATE_SECONDS = 3_600;

export function cardStatus(v: VaultFigures, nowMs: number): CardStatus {
  if (v.closed) return { kind: "closed", pill: "done", label: "Stopped", line: null };
  if (v.buysLeft === 0) {
    return {
      kind: "finished",
      pill: "done",
      label: "Finished",
      line: v.balance > 0n ? "Every buy is done. A little money is left: take it back when you like." : "Every buy is done.",
    };
  }
  if (!v.funded) return { kind: "needs-eth", pill: "action", label: "Needs money", line: "The vault doesn't hold enough for its next buy. Add money to go on, or stop it and take back what's left." };
  if (v.canTrigger) {
    const late = v.nextBuyAt !== null && v.clock !== null && chainNow(v.clock, nowMs) - v.nextBuyAt >= LATE_SECONDS;
    return { kind: "due", pill: "running", label: "On", line: late ? "This buy is late: nobody has sent it yet. Your money is still in your vault, and you can stop at any time." : null };
  }
  const byTheClock = v.nextBuyAt !== null && v.clock !== null && chainNow(v.clock, nowMs) >= v.nextBuyAt;
  if (v.due || byTheClock) return { kind: "waiting", pill: "running", label: "Waiting", line: v.waitingFor };
  return { kind: "running", pill: "running", label: "On", line: null };
}

/** The next buy: "in 6d 4h" and when that is on this device's clock. Null value: unknown. "None": there isn't one. */
export function nextBuy(v: VaultFigures, nowMs: number): { value: string | null; when: string | null } {
  if (v.closed || v.buysLeft === 0) return { value: "None", when: null };
  if (v.nextBuyAt === null || v.clock === null) return { value: null, when: null };
  const now = chainNow(v.clock, nowMs);
  if (v.nextBuyAt <= now) return { value: v.funded ? "Due now" : "Waiting for money", when: null };
  return { value: `in ${compactDuration((v.nextBuyAt - now) * 1000)}`, when: weekdayClock(deviceTimeOf(v.nextBuyAt, now, nowMs)) };
}
