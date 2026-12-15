/**
 * The footer: the disclaimer in one line, the way to the rest of it, and
 * how the page reaches Ethereum. Every claim is the
 * disclaimer's (lib/disclaimer.ts lists the sources). The source and feedback
 * links show only when the publisher set them (lib/links.ts).
 */

import type { ConnectionState } from "../lib/connection.js";
import { FOOTER_LINE } from "../lib/disclaimer.js";
import { feedbackUrl, sourceUrl } from "../lib/links.js";

export function Footer({ connection, onDisclaimer }: { connection: ConnectionState | null; onDisclaimer: () => void }) {
  const source = sourceUrl();
  const feedback = feedbackUrl();
  return (
    <footer className="spdex-footer" data-testid="footer">
      <p className="spdex-footer__line">{FOOTER_LINE}</p>
      {connection !== null ? (
        <p className="spdex-footer__line" data-testid="footer-connection">
          {connection.service === null
            ? "This copy has no connection to Ethereum set up."
            : `Reads Ethereum through ${connection.service.host}${connection.service.id === "public" ? ", a public service" : ""}, which can see your IP address.`}
        </p>
      ) : null}
      <ul className="spdex-footer__links">
        <li>
          <button type="button" className="spdex-footer__link" data-testid="footer-disclaimer" onClick={onDisclaimer}>
            Disclaimer
          </button>
        </li>
        {source !== null ? (
          <li>
            <a href={source} target="_blank" rel="noreferrer noopener" data-testid="footer-source">
              Source ↗
            </a>
          </li>
        ) : null}
        {feedback !== null ? (
          <li>
            <a href={feedback} target="_blank" rel="noreferrer noopener" data-testid="footer-feedback">
              Feedback ↗
            </a>
          </li>
        ) : null}
      </ul>
    </footer>
  );
}
