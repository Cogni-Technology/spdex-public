/** No wallet answered in this browser: on a phone, the ways into a wallet app's own browser; elsewhere, what to install. */

import { OUTBOUND_LINK } from "../lib/onramp.js";
import { pageAddress, walletAppLinks } from "../lib/walletLinks.js";

export function GetWallet({ mobile }: { mobile: boolean }) {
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
  return (
    <div className="spdex-get" data-testid="get-wallet">
      <p>
        <strong>Open this page in your wallet app.</strong>
      </p>
      <ul className="spdex-get__links">
        {walletAppLinks(pageAddress(window.location)).map((link) => (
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
