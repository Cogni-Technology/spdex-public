/**
 * Getting from a phone's browser into a wallet's.
 *
 * Safari and Chrome on a phone have no wallet extensions, so on a phone
 * Connect wallet has nothing to talk to. Every mobile wallet carries a browser
 * of its own with the wallet built in, and the big ones publish a link that
 * opens a page in it: one tap, and the person is on this same page with
 * a wallet to connect.
 *
 * These are links the person presses (rule 4), to the wallet makers' own
 * link domains, which hand the page's address to the app. Nothing is fetched
 * from here. The address is this page's, without its `#`: a fragment can
 * carry a shared config or a receipt, which is the person's to pass on, not
 * the link's. spDEX's storage stays in this browser, so the wallet's browser
 * starts fresh (the disclaimer and the Welcome steps again).
 *
 * Only wallets whose link format is published and stable are listed; any
 * other wallet's browser reaches the page by its address (`pageAddress`).
 */

export interface WalletAppLink {
  /** Test id suffix and React key. */
  readonly id: "metamask" | "coinbase" | "trust";
  readonly name: string;
  readonly href: string;
}

/** The page's address as a wallet's browser should open it: origin, path and query, never the fragment. */
export function pageAddress(location: Pick<Location, "origin" | "pathname" | "search">): string {
  return `${location.origin}${location.pathname}${location.search}`;
}

/**
 * The links that open `url` in each wallet's browser. MetaMask takes the
 * address without its scheme in the path; Coinbase Wallet and Trust Wallet
 * take it whole, encoded, in a query parameter (Trust's `coin_id=60` is
 * Ethereum).
 */
export function walletAppLinks(url: string): WalletAppLink[] {
  const withoutScheme = url.replace(/^https?:\/\//i, "");
  const encoded = encodeURIComponent(url);
  return [
    { id: "metamask", name: "MetaMask", href: `https://metamask.app.link/dapp/${withoutScheme}` },
    { id: "coinbase", name: "Coinbase Wallet", href: `https://go.cb-w.com/dapp?cb_url=${encoded}` },
    { id: "trust", name: "Trust Wallet", href: `https://link.trustwallet.com/open_url?coin_id=60&url=${encoded}` },
  ];
}

/**
 * Whether this looks like a phone or tablet: what decides that the no-wallet
 * line offers wallet apps rather than an extension. iPadOS reports itself as
 * a Mac, so a Mac with a touch screen counts too (no Mac has one).
 */
export function isMobileBrowser(nav: { userAgent: string; maxTouchPoints?: number } | null): boolean {
  if (nav === null) return false;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent)) return true;
  return /Macintosh/i.test(nav.userAgent) && (nav.maxTouchPoints ?? 0) > 1;
}

/** The page's own answer, false outside a browser. */
export function onMobileBrowser(): boolean {
  return isMobileBrowser(typeof navigator === "undefined" ? null : navigator);
}
