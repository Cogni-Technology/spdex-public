/**
 * "Which wallet?": shown when this browser has more than one wallet and
 * none has been picked here yet (lib/wallets.ts). One button a wallet, as it
 * names itself; the pick is remembered in this browser, and Connect goes on
 * with it at once.
 *
 * An icon is shown only when the wallet sent an inline image, which loads
 * nothing (`readAnnouncement`); otherwise the name stands alone.
 */

import { useId, useRef, type JSX } from "react";
import { createPortal } from "react-dom";
import type { AnnouncedWallet } from "../lib/wallets.js";
import { useModal } from "./useModal.js";

export function WalletPicker({
  wallets,
  onPick,
  onClose,
}: {
  wallets: readonly AnnouncedWallet[];
  onPick: (uuid: string) => void;
  onClose: () => void;
}): JSX.Element {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useModal(dialogRef, onClose);
  return createPortal(
    <div className="spdex-modal__backdrop" data-testid="wallet-picker" onClick={onClose}>
      <div
        className="spdex-modal spdex-wallets"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        ref={dialogRef}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="spdex-modal__head">
          <h2 className="spdex-modal__title" id={titleId}>
            Which wallet?
          </h2>
          <button type="button" className="spdex-modal__close" data-testid="wallet-picker-close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="spdex-modal__body">
          <WalletList wallets={wallets} onPick={onPick} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The dialog's inside, on its own so a static render can check it. */
export function WalletList({
  wallets,
  onPick,
}: {
  wallets: readonly AnnouncedWallet[];
  onPick: (uuid: string) => void;
}): JSX.Element {
  return (
    <>
      <p className="spdex-modal__lede">This browser has more than one. spDEX remembers your pick here.</p>
      <ul className="spdex-wallets__list">
        {wallets.map((wallet) => (
          <li key={wallet.uuid}>
            <button
              type="button"
              className="spdex-wallets__pick"
              data-testid={`wallet-pick-${wallet.rdns}`}
              onClick={() => onPick(wallet.uuid)}
            >
              {wallet.icon !== null ? <img className="spdex-wallets__icon" src={wallet.icon} alt="" width={28} height={28} /> : null}
              <span>{wallet.name}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
