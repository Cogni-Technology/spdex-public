/**
 * Card on-ramps: companies that sell ETH for a card payment and send it to an
 * address the person pastes in. The ETH step's "Add money by card" names one
 * and links to it (components/culture/Welcome.tsx); the person opens it, buys
 * there, and pastes their address when it asks where to send. spDEX watches
 * the address for the ETH to arrive, as it does for any deposit.
 *
 * Paste-first, chosen by the owner on 2026-11-12: the app sends the provider
 * nothing. Each link is the provider's own page with no parameters: no
 * address, no amount, no tracking or referral tag, so the provider learns
 * nothing from spDEX, and spDEX takes no share of anything. The app fetches
 * nothing from a provider either (no logo, no price, no frame): a link the
 * person clicks is the whole of it (AGENTS.md rule 4). Each opens in a new
 * tab with no opener and no referrer.
 *
 * A later, flag-gated helper may give an entry a pre-filled link (the address
 * and amount signed in, so nothing is pasted). If it is built, it goes
 * through `onRampLink`, which is the one place a link is made, and the table
 * stays as it is: a build without the flag keeps these plain links. No such
 * helper exists.
 */

export interface OnRamp {
  /** For test ids: `welcome-onramp-${id}`. */
  id: string;
  /** As the company names itself, on the link: "Open MoonPay ↗". */
  name: string;
  /** Its page for buying ETH: https, no query, no fragment. */
  url: string;
}

/** The card on-ramps the ETH step names, in order. One for now. */
export const ON_RAMPS: readonly OnRamp[] = [{ id: "moonpay", name: "MoonPay", url: "https://www.moonpay.com/buy/eth" }];

/** Where an on-ramp's link goes: its plain page (see the file comment for what may extend this). */
export function onRampLink(ramp: OnRamp): string {
  return ramp.url;
}

/** What every outbound link here carries: a new tab, no opener, no referrer. */
export const OUTBOUND_LINK = { target: "_blank", rel: "noopener noreferrer", referrerPolicy: "no-referrer" } as const;

