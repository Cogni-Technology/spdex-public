/**
 * The form, at its barest: how much, how often, and a bar for how many buys,
 * which sets the total; then one button and the risk in a line. Dollars only;
 * the plan is made in ETH at the price when it is started. The fees, the ETH the
 * wallet will name and how it works are in one fold. The figures are the ones
 * the wallet is asked to sign (lib/form.ts).
 */

import { useId, useState, type CSSProperties } from "react";
import { Banner, Button, Disclosure, Panel, Row, Toggle } from "@spdex/ui";
import { AMOUNT_PRESETS, DEFAULT_FIELDS, INTERVALS, buysBar, feeShareText, quote, shortText, type Fields } from "../lib/form.js";
import { dateText, ethText, formatCount } from "../lib/format.js";
import type { Handoff } from "../lib/handoff.js";
import { onMobileBrowser } from "../lib/walletLinks.js";
import { usePref, type PrefStore } from "../lib/prefs.js";
import { moneyText, usdOf } from "../lib/prices.js";
import type { AutoBuy } from "../lib/useAutoBuy.js";
import { GetEth } from "./GetEth.js";
import { GetWallet } from "./GetWallet.js";

export function BuyForm({
  app,
  title,
  draft,
  onCancel,
}: {
  app: AutoBuy;
  title: string;
  /** Where the form is kept, so it outlives this component and a reload. */
  draft: PrefStore<Handoff | null>;
  onCancel?: (() => void) | undefined;
}) {
  const everyId = useId();
  const barId = useId();
  const kept = usePref(draft);
  const typed: Omit<Fields, "count"> = { amount: kept?.amount ?? DEFAULT_FIELDS.amount, intervalSeconds: kept?.intervalSeconds ?? DEFAULT_FIELDS.intervalSeconds };
  // Where the person dragged the bar; null until they do, and again when they
  // change how often, since twelve weeks and twelve days are different plans.
  const chosen = kept?.chosen ?? null;
  const [details, setDetails] = useState(false);
  const set = (next: Partial<Handoff>) => draft.set({ ...typed, chosen, ...next });
  const { prices, fees, support } = app.market;
  const bar = buysBar(typed, chosen, prices);
  const fields: Fields = { ...typed, count: bar.count };
  const result = quote(fields, { prices, fees, balance: app.account?.eth ?? null });
  const figures = result.ok ? result.figures : null;
  const loading = support === null && fees === null && prices.eth === null;
  const problem = result.ok || (loading && result.field === null) ? null : result;
  const money = (wei: bigint): string => moneyText(wei, prices.eth);
  const working = app.op !== null;
  const unavailable = support !== null && support.kind !== "available" ? support.reason : null;
  const noService = app.connection.service === null;
  const short = figures?.shortBy ?? 0n;
  const lastBuy = figures === null ? null : dateText(app.nowMs + (figures.maxBuys - 1) * figures.intervalSeconds * 1000);
  const every = INTERVALS.find(({ seconds }) => seconds === fields.intervalSeconds)?.label.toLowerCase() ?? "";
  const buys = bar.count === 1 ? "1 buy" : `${formatCount(bar.count)} ${every} buys`;
  const filled = { "--filled": bar.most === 1 ? 1 : (bar.count - 1) / (bar.most - 1) } as CSSProperties;

  const action = () => {
    if (app.wallet === null) {
      if (app.wallets.length === 0 && (typeof window === "undefined" || (window as { ethereum?: unknown }).ethereum === undefined)) return <GetWallet mobile={onMobileBrowser()} plan={{ ...typed, chosen }} nowMs={app.nowMs} />;
      return (
        <Button testId="connect" onClick={app.connectWallet} ariaDisabled={app.connecting}>
          {app.connecting ? "Check your wallet…" : "Connect wallet"}
        </Button>
      );
    }
    if (!app.ready) return null;
    if (working && app.op?.kind === "start") {
      return (
        <p className="spdex-status" role="status" data-testid="start-status">
          {app.op.label}
        </p>
      );
    }
    const blocked = figures === null || unavailable !== null || noService || working || short > 0n || figures.needed === null || figures.shortBy === null;
    return (
      <>
        {short > 0n && figures !== null ? (
          <GetEth address={app.wallet.address} need={shortText(short)} worth={usdOf(short, prices.eth) === null ? null : money(short)} />
        ) : null}
        <Button testId="start" onClick={() => figures !== null && app.start(figures)} disabled={blocked}>
          Start auto-buy
        </Button>
        {figures !== null && !working && short === 0n && blocked && unavailable === null ? (
          <p className="spdex-field__hint">Reading your balance and today's network fee…</p>
        ) : null}
      </>
    );
  };

  return (
    <div className="spdex-narrow">
    <Panel title={title} testId="buy-form">
      <label className="spdex-field spdex-amount">
        <span className="spdex-field__label">Each buy</span>
        <span className="spdex-amount__box">
          <span aria-hidden="true">$</span>
          <input
            className="spdex-input"
            data-testid="amount"
            inputMode="decimal"
            autoComplete="off"
            aria-label="Dollars for each buy"
            aria-invalid={problem?.field === "amount"}
            value={fields.amount}
            onChange={(event) => set({ amount: event.target.value })}
          />
        </span>
      </label>
        <div className="spdex-presets" role="group" aria-label="Common amounts">
          {AMOUNT_PRESETS.map((amount) => (
            <button key={amount} type="button" className="spdex-presets__pick" aria-pressed={fields.amount === amount} data-testid={`preset-${amount}`} onClick={() => set({ amount })}>
              ${amount}
            </button>
          ))}
        </div>
      <div className="spdex-field spdex-every">
        <span className="spdex-field__label" id={everyId}>
          How often
        </span>
        <Toggle
          labelledBy={everyId}
          testId="every"
          options={INTERVALS.map(({ seconds, label }) => ({ value: String(seconds), label }))}
          value={String(fields.intervalSeconds)}
          onChange={(seconds) => {
            set({ intervalSeconds: Number(seconds), chosen: null });
          }}
        />
      </div>
      <div className="spdex-field spdex-buys">
        <div className="spdex-buys__head">
          <label className="spdex-field__label" htmlFor={barId}>
            How many buys
          </label>
          {/* The bar's own aria-valuetext says this as it moves. */}
          <strong className="spdex-buys__count" aria-hidden="true" data-testid="buys">
            {formatCount(bar.count)}
          </strong>
        </div>
        <input
          id={barId}
          className="spdex-bar"
          style={filled}
          type="range"
          data-testid="count"
          min={1}
          max={bar.most}
          step={1}
          value={bar.count}
          disabled={bar.most === 1}
          aria-valuetext={figures === null ? buys : `${buys}, ${money(figures.fund)} in total`}
          onChange={(event) => set({ chosen: Number(event.target.value) })}
        />
        {problem !== null ? (
          <p className="spdex-problem" role="alert" data-testid="problem">
            {problem.problem}
          </p>
        ) : figures === null ? null : (
          <p className="spdex-total" data-testid="summary">
            <strong>{money(figures.fund)} total</strong>
            <span>Fees included.{figures.maxBuys > 1 ? ` Ends ${lastBuy}.` : ""}</span>
            {bar.full && bar.count === bar.most ? <span data-testid="vault-full">That's the most one vault holds.</span> : null}
          </p>
        )}
      </div>
      {unavailable !== null ? (
        <Banner tone="warn" title="Auto-buy isn't available right now" testId="unavailable">
          {unavailable}
        </Banner>
      ) : null}
      {noService ? (
        <Banner tone="danger" title="No connection" testId="no-service">
          This copy of spDEX was built without a connection to Ethereum.
        </Banner>
      ) : null}

      <div className="spdex-formactions">
        {action()}
        {onCancel !== undefined ? (
          <Button variant="ghost" testId="form-cancel" onClick={onCancel}>
            Not now
          </Button>
        ) : null}
      </div>

      <p className="spdex-risk" data-testid="risks">
        Unaudited: only put in what you can afford to lose.
      </p>

      <Disclosure summary="Details" testId="details" open={details} onToggle={setDetails}>
        {figures !== null ? (
          <>
            <Row label="Your wallet will say" value={`${ethText(figures.fund, 4, "up")} ETH`} />
            <Row label="Buy fees, included" value={`${money(figures.buyFees)} (${feeShareText(figures.feeBps)})`} testId="buy-fees" />
            <Row label="Network fee to start" value={figures.createFee === null ? "unknown" : `about ${money(figures.createFee)}`} testId="network-fee" />
            {fields.intervalSeconds === 2_592_000 ? <Row label="Monthly" value="Every 30 days" /> : null}
            <Row label="First buy" value="Due right away" />
            {figures.maxBuys > 1 ? <Row label="Last buy" value={`Around ${lastBuy}`} /> : null}
          </>
        ) : null}
        <ul className="spdex-how">
          <li>Your ETH goes into a vault on Ethereum that only you own. It buys SPX on Uniswap on your schedule and sends it to your wallet. This page doesn't need to stay open.</li>
          <li>Your dollars become ETH when you start. Each buy then spends the same ETH, so its dollar value moves with the price of ETH.</li>
          <li>A vault takes 0.5 ETH at most. It can't be changed or paused, only stopped for good, which costs a small network fee.</li>
          <li>Somebody has to send each buy to the network, and earns the buy fee for it. Nobody is obliged to. One that nobody sends in time is skipped, and its money stays in your vault.</li>
          <li>A buy waits if the price is more than 2% worse than the 10-minute average.</li>
        </ul>
      </Disclosure>
    </Panel>
    </div>
  );
}
