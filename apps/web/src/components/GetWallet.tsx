/** No wallet answered in this browser: on a phone, the ways into a wallet app's own browser; elsewhere, what to install. */

import { withHandoff, type Handoff } from "../lib/handoff.js";
import { OUTBOUND_LINK } from "../lib/onramp.js";
import { pageAddress, walletAppLinks } from "../lib/walletLinks.js";

export function GetWallet({ mobile, plan, nowMs }: { mobile: boolean; plan: Handoff; nowMs: number }) {
  if (!mobile) {
    return (
      <div className="spdex-get" data-testid="get-wallet">
        <p>
          <strong>No wallet found in this browser.</strong> Open this page where your wallet is, or install one, such as{" "}
          <a href="https://metamask.io/download/" {...OUTBOUND_LINK}>
            MetaMask ↗
          </a>{" "}
          or{" "}
          <a href="https://rabby.io/" {...OUTBOUND_LINK}>
            Rabby ↗
          </a>
          , and reload.
        </p>
      </div>
    );
  }
  // This shows only once the disclaimer is accepted, so the link may say so.
  return (
    <div className="spdex-get" data-testid="get-wallet">
      <p>
        <strong>Open this page in your wallet app.</strong>
      </p>
      <ul className="spdex-get__links">
        {walletAppLinks(withHandoff(pageAddress(window.location), plan, nowMs)).map((link) => (
          <li key={link.id}>
            <a className="spdex-button" href={link.href} rel="noreferrer noopener" data-testid={`wallet-link-${link.id}`}>
              {link.name}
            </a>
          </li>
        ))}
      </ul>
      <p className="spdex-field__hint">Another wallet? Open its built-in browser and go to this page's address.</p>
    </div>
  );
}
