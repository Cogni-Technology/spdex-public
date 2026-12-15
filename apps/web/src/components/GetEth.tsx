/** The wallet holds too little ETH for this plan: how much more, and how to get it there. */

import { useState } from "react";
import { Button } from "@spdex/ui";
import { copyText } from "../lib/clipboard.js";
import { ON_RAMPS, OUTBOUND_LINK, onRampLink } from "../lib/onramp.js";
import { AddressQr } from "./AddressQr.js";

export function GetEth({ address, need, worth }: { address: string; need: string; worth: string | null }) {
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  return (
    <div className="spdex-get" data-testid="get-eth">
      <p>
        <strong>
          You need about {worth === null ? `${need} more` : `${worth} more in ETH (${need})`}.
        </strong>{" "}
        That includes a little kept back so you can always stop.
      </p>
      <p>Send ETH from your exchange to this address, on the Ethereum network:</p>
      <AddressQr address={address} label="QR code of your wallet address" />
      <div className="spdex-formactions">
        <Button variant="ghost" testId="copy-address" onClick={() => void copyText(address).then((done) => setCopied(done ? "yes" : "failed"))}>
          {copied === "yes" ? "Copied" : copied === "failed" ? "Couldn't copy" : "Copy address"}
        </Button>
        {ON_RAMPS.map((ramp) => (
          <a key={ramp.id} className="spdex-button spdex-button--ghost" href={onRampLink(ramp)} {...OUTBOUND_LINK} data-testid={`onramp-${ramp.id}`}>
            Buy ETH on {ramp.name} ↗
          </a>
        ))}
      </div>
      <p className="spdex-field__hint">{ON_RAMPS.map((ramp) => ramp.name).join(" and ")} is a separate company, with its own fees and ID checks.</p>
    </div>
  );
}
