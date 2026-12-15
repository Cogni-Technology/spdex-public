/**
 * The page: the disclaimer first, then one thing to do. Someone without an
 * auto-buy sees the form; someone with one sees how it is going.
 */

import { useEffect, useRef, useState } from "react";
import { Banner, Button, Disclosure, Panel, Stat } from "@spdex/ui";
import { TOKENS } from "@spdex/chain";
import { Backdrop } from "./components/Backdrop.js";
import { BuyForm } from "./components/BuyForm.js";
import { DisclaimerGate } from "./components/DisclaimerGate.js";
import { Footer } from "./components/Footer.js";
import { Masthead } from "./components/Masthead.js";
import { VaultCard } from "./components/VaultCard.js";
import { WalletPicker } from "./components/WalletPicker.js";
import { DISCLAIMER_PREF, DISCLAIMER_VERSION, disclaimerSeen } from "./lib/disclaimer.js";
import { dismissEarlierPlans, hasEarlierPlans } from "./lib/earlier.js";
import { explorerUrl, formatAmount, shortAddress, usdText } from "./lib/format.js";
import { DRAFT_PREF, takeHandoff } from "./lib/handoff.js";
import { networkName } from "./lib/networks.js";
import { OUTBOUND_LINK } from "./lib/onramp.js";
import { createPrefStore, usePref } from "./lib/prefs.js";
import { usdOf } from "./lib/prices.js";
import { useAutoBuy, type AutoBuy } from "./lib/useAutoBuy.js";
import { detectProvider } from "./lib/wallet.js";
import { showSpxInWallet } from "./lib/watchAsset.js";

const disclaimer = createPrefStore(DISCLAIMER_PREF);

const draft = createPrefStore(DRAFT_PREF);

// Opened from a phone's browser into a wallet app's: the form as it was, and the disclaimer accepted minutes ago.
const handoff = takeHandoff();
if (handoff.accepted) disclaimer.set(DISCLAIMER_VERSION);
if (handoff.plan !== null) draft.set(handoff.plan);

/** Uniswap's own page, SPX in and ETH out: selling is the person's, at a site the link names. */
const SELL_URL = `https://app.uniswap.org/swap?chain=mainnet&inputCurrency=${TOKENS.SPX.address}&outputCurrency=ETH`;

export function App() {
  const seen = disclaimerSeen(usePref(disclaimer));
  const [reviewing, setReviewing] = useState(false);
  const app = useAutoBuy(seen);
  const gate = !seen || reviewing;
  return (
    <>
      <Backdrop />
      <div className="spdex-app" inert={gate}>
        <div className="spdex-shell">
          <div className="spdex-shell__left">
            <div className="spdex-shell__head">
              <Masthead />
            </div>
          </div>
          <div className="spdex-shell__centre">
            <main id="main">{seen ? <Home app={app} /> : null}</main>
            <Footer connection={seen ? app.connection : null} onDisclaimer={() => setReviewing(true)} />
          </div>
        </div>
      </div>
      {gate ? (
        <DisclaimerGate
          review={seen}
          onDone={() => {
            if (!seen) disclaimer.set(DISCLAIMER_VERSION);
            setReviewing(false);
          }}
        />
      ) : null}
      {app.picking ? <WalletPicker wallets={app.wallets} onPick={app.pickWallet} onClose={app.closePicker} /> : null}
    </>
  );
}

function Home({ app }: { app: AutoBuy }) {
  const [another, setAnother] = useState(false);
  const { account, wallet } = app;
  const vaults = account?.vaults ?? [];
  const running = vaults.filter((vault) => !vault.figures.closed && (vault.figures.buysLeft > 0 || vault.figures.balance > 0n));
  const over = vaults.filter((vault) => !running.includes(vault));
  const starting = app.op?.kind === "start";
  const looking = wallet !== null && account === null;
  const unread = account !== null && account.vaults === null;
  // Not until the account's vaults are known: a second plan made because the first couldn't be read costs real money.
  const form = !looking && !unread && (app.pending === null || starting) && (running.length === 0 || another);

  // Once a plan is sent, and no longer on screen as it goes, the next form starts afresh.
  const sent = useRef(false);
  const hash = app.pending?.creation.hash ?? null;
  useEffect(() => {
    if (hash !== null) sent.current = true;
    if (!sent.current || starting) return;
    sent.current = false;
    draft.set(null);
  }, [hash, starting]);

  return (
    <>
      <Notices app={app} />
      {looking ? (
        <p className="spdex-status" role="status" data-testid="looking">
          Looking for your auto-buys…
        </p>
      ) : null}
      {app.pending !== null && !starting ? <Pending app={app} /> : null}
      {running.map((vault) => (
        <VaultCard key={vault.figures.vault} app={app} vault={vault} />
      ))}
      {form ? (
        <BuyForm
          app={app}
          title={running.length === 0 ? "Auto-buy SPX" : "Start another"}
          draft={draft}
          onCancel={running.length > 0 && !starting ? () => setAnother(false) : undefined}
        />
      ) : null}
      {account !== null && ((account.spx ?? 0n) > 0n || vaults.length > 0) ? <YourSpx app={app} spx={account.spx} /> : null}
      {running.length > 0 && !another && app.pending === null ? (
        <p>
          <Button variant="ghost" testId="start-another" onClick={() => setAnother(true)}>
            Start another
          </Button>
        </p>
      ) : null}
      {over.length > 0 ? (
        <Disclosure summary={`Earlier auto-buys (${over.length})`} testId="earlier">
          {over.map((vault) => (
            <VaultCard key={vault.figures.vault} app={app} vault={vault} />
          ))}
        </Disclosure>
      ) : null}
      {wallet !== null ? (
        <p className="spdex-walletline" data-testid="wallet-line">
          Connected: <code>{shortAddress(wallet.address)}</code>
          <button type="button" className="spdex-footer__link" data-testid="disconnect" onClick={app.disconnect}>
            Disconnect
          </button>
        </p>
      ) : null}
    </>
  );
}

function Notices({ app }: { app: AutoBuy }) {
  const [earlier, setEarlier] = useState(() => hasEarlierPlans());
  const { notice, wallet } = app;
  const link = notice?.hash == null ? null : explorerUrl(app.chainId, "tx", notice.hash);
  return (
    <div className="spdex-notices">
      {wallet !== null && !app.ready ? (
        <Banner tone="warn" title={`Your wallet is on ${networkName(wallet.chainId)}`} testId="wrong-network">
          <p>Auto-buy runs on {networkName(app.chainId)}.</p>
          <Button testId="switch-network" onClick={app.switchNetwork}>
            Switch to {networkName(app.chainId)}
          </Button>
        </Banner>
      ) : null}
      {notice !== null ? (
        <Banner tone={notice.tone} title={notice.title} testId="notice" onClose={app.dismissNotice}>
          {notice.text === null ? null : (
            <p>
              {notice.text}{" "}
              {link !== null ? (
                <a href={link} target="_blank" rel="noreferrer noopener">
                  See it on Etherscan ↗
                </a>
              ) : null}
            </p>
          )}
        </Banner>
      ) : null}
      {app.stale ? (
        <Banner tone="warn" title="Some figures can't be read right now" testId="stale">
          Your auto-buys keep running without this page. spDEX tries again every 30 seconds.
        </Banner>
      ) : null}
      {app.account?.missing === true ? (
        <Banner tone="warn" title="Some of your auto-buys may not be shown" testId="missing">
          spDEX couldn't read every vault. They keep running.
        </Banner>
      ) : null}
      {earlier ? (
        <Banner tone="warn" title="Your earlier auto-buy doesn't run here" testId="earlier-plans">
          <p>
            This browser has one that waited for you to confirm each buy. This version of spDEX doesn't do that: an auto-buy now
            runs from its own vault. Your old one holds no money, and nothing was taken from your wallet.
          </p>
          <button
            type="button"
            className="spdex-footer__link"
            onClick={() => {
              dismissEarlierPlans();
              setEarlier(false);
            }}
          >
            OK
          </button>
        </Banner>
      ) : null}
    </div>
  );
}

/** A creation this browser started and hasn't seen on chain yet. */
function Pending({ app }: { app: AutoBuy }) {
  const [asking, setAsking] = useState(false);
  const hash = app.pending?.creation.hash ?? null;
  const link = hash === null ? null : explorerUrl(app.chainId, "tx", hash);
  return (
    <Panel title="Setting up your auto-buy" testId="pending">
      <p role="status">
        {hash === null ? "spDEX asked your wallet to send it and hasn't heard back. Check your wallet." : "Sent. Waiting for Ethereum to confirm it."}{" "}
        {link !== null ? (
          <a href={link} target="_blank" rel="noreferrer noopener">
            See it on Etherscan ↗
          </a>
        ) : null}
      </p>
      {asking ? (
        <div className="spdex-confirm">
          <p>
            <strong>Sure it wasn't sent?</strong> If it was, it can still go through, and starting again would put your money in twice.
          </p>
          <div className="spdex-formactions">
            <Button variant="ghost" testId="forget-yes" onClick={app.forgetPending}>
              It wasn't sent
            </Button>
            <Button testId="forget-no" onClick={() => setAsking(false)}>
              Keep waiting
            </Button>
          </div>
        </div>
      ) : (
        <button type="button" className="spdex-footer__link" data-testid="forget" onClick={() => setAsking(true)}>
          I didn't send it
        </button>
      )}
    </Panel>
  );
}

const WATCH_TEXT = {
  added: "Done.",
  declined: "Not added.",
  unsupported: "Your wallet can't add it from here.",
  "wrong-chain": "Switch your wallet's network first.",
  "no-wallet": "No wallet found.",
  failed: "That didn't work.",
} as const;

function YourSpx({ app, spx }: { app: AutoBuy; spx: bigint | null }) {
  const [watch, setWatch] = useState<string | null>(null);
  const usd = spx === null ? null : usdOf(spx, app.market.prices.spx);
  return (
    <Panel title="Your SPX" testId="your-spx">
      <div className="spdex-statgrid">
        <Stat label="In your wallet" value={spx === null ? "unknown" : `${formatAmount(spx, 8, { maxFraction: 2 })} SPX`} hint={usd === null ? undefined : usdText(usd)} testId="spx-balance" />
      </div>
      <div className="spdex-formactions">
        <Button variant="ghost" testId="watch-spx" onClick={() => void showSpxInWallet(detectProvider(), app.chainId).then((outcome) => setWatch(WATCH_TEXT[outcome]))}>
          Show SPX in my wallet
        </Button>
        <a className="spdex-button spdex-button--ghost" href={SELL_URL} {...OUTBOUND_LINK} data-testid="sell">
          Sell on Uniswap ↗
        </a>
      </div>
      {watch !== null ? (
        <p className="spdex-field__hint" role="status">
          {watch}
        </p>
      ) : null}
    </Panel>
  );
}
