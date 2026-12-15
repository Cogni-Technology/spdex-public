/**
 * A wallet address as a QR code, for an exchange's app to scan.
 *
 * Always dark modules on white with the standard four-module margin,
 * whatever the theme: a scanner needs the contrast, and a dark-mode QR
 * (light on dark) is one many apps won't read. The full address is printed
 * under it, so the person can compare what their exchange shows with what
 * they meant to send to.
 */

import { useMemo, type JSX } from "react";
import { encodeQr, qrPath } from "../lib/qr.js";

export function AddressQr({ address, label }: { address: string; label: string }): JSX.Element {
  const code = useMemo(() => encodeQr(address), [address]);
  const side = code.size + 8;
  return (
    <figure className="spdex-qr" data-testid="address-qr">
      <svg
        className="spdex-qr__code"
        viewBox={`0 0 ${side} ${side}`}
        role="img"
        aria-label={label}
        shapeRendering="crispEdges"
      >
        <rect width={side} height={side} fill="#ffffff" />
        <path d={qrPath(code)} fill="#000000" />
      </svg>
      <figcaption className="spdex-qr__address">
        <code>{address}</code>
      </figcaption>
    </figure>
  );
}
