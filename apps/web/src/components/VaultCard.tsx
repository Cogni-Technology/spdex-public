/** One auto-buy: what it has done, what is next, and the two things its owner can do: add what it lacks, and stop it. */

import { useEffect, useState } from "react";
import { Button, Disclosure, Panel, Pill, Progress, Row, Stat } from "@spdex/ui";
import type { MyVault } from "../lib/account.js";
import { dateText, dateTime, ethText, everyLabel, explorerUrl, formatAmount, formatCount, shortAddress, usdText } from "../lib/format.js";
import { moneyText, usdOf } from "../lib/prices.js";
import { cardStatus, nextBuy } from "../lib/status.js";
import type { AutoBuy } from "../lib/useAutoBuy.js";
import { readVaultHistory, type VaultHistory } from "../lib/vault.js";

const spxText = (raw: bigint): string => `${formatAmount(raw, 8, { maxFraction: 2 })} SPX`;

export function VaultCard({ app, vault }: { app: AutoBuy; vault: MyVault }) {
  const { plan, figures: v } = vault;
  const [confirming, setConfirming] = useState(false);
  const status = cardStatus(v, app.nowMs);
  const next = nextBuy(v, app.nowMs);
  const op = app.op !== null && app.op.vault === plan.vault ? app.op : null;
  const busy = app.op !== null;
  const { prices } = app.market;
  const money = (wei: bigint) => moneyText(wei, prices.eth);
  const worth = (value: bigint | null) => (value === null ? undefined : usdText(value));
  const over = status.kind === "closed" || status.kind === "finished";

  return (
    <Panel title={`About ${money(v.terms.amountPerBuy)} ${everyLabel(Number(v.terms.interval))}`} testId="vault" attributes={{ "data-vault": v.vault, "data-status": status.kind }}>
      <p className="spdex-cardhead">
        <Pill status={status.pill} testId="vault-status">
          {status.label}
        </Pill>
        {status.line !== null ? <span data-testid="vault-line">{status.line}</span> : null}
      </p>
      <div className="spdex-statgrid">
        {over ? null : <Stat label="Next buy" value={next.value ?? "unknown"} hint={next.when ?? undefined} testId="next-buy" />}
        <Stat label="Bought so far" value={spxText(v.received)} hint={worth(usdOf(v.received, prices.spx))} testId="received" />
        <Stat label="Left to spend" value={money(v.balance)} testId="vault-eth" />
      </div>
      <Progress
        value={v.buysDone}
        max={v.maxBuys}
        label="Buys done"
        valueText={`${formatCount(v.buysDone)} of ${formatCount(v.maxBuys)} ${v.maxBuys === 1 ? "buy" : "buys"} done`}
        testId="buys-done"
      />

      {op !== null ? (
        <p className="spdex-status" role="status" data-testid="vault-op">
          {op.label}
        </p>
      ) : confirming ? (
        <div className="spdex-confirm" data-testid="stop-confirm">
          <p>
            <strong>Stop this auto-buy?</strong> About {money(v.balance)} in ETH goes back to your wallet, and no more buys happen. It can't be restarted, but you can start a new one.
          </p>
          <div className="spdex-formactions">
            <Button
              testId="stop-yes"
              disabled={busy || !app.ready}
              onClick={() => {
                setConfirming(false);
                app.stop(plan);
              }}
            >
              Stop and refund
            </Button>
            <Button variant="ghost" testId="stop-no" onClick={() => setConfirming(false)}>
              Keep it going
            </Button>
          </div>
        </div>
      ) : (
        <div className="spdex-formactions">
          {!v.closed && v.fundingRoom > 0n ? (
            <Button testId="add-eth" variant={v.funded ? "ghost" : "solid"} disabled={busy || !app.ready} onClick={() => app.fund(plan)}>
              Add {money(v.fundingRoom)}
            </Button>
          ) : null}
          {!v.closed && (v.balance > 0n || v.buysLeft > 0) ? (
            <Button testId="stop" variant="ghost" disabled={busy || !app.ready} onClick={() => setConfirming(true)}>
              {v.buysLeft === 0 ? "Take back what's left" : "Stop and refund"}
            </Button>
          ) : null}
        </div>
      )}

      <PastBuys app={app} vault={vault} />
    </Panel>
  );
}

function PastBuys({ app, vault }: { app: AutoBuy; vault: MyVault }) {
  const v = vault.figures;
  const money = (wei: bigint) => moneyText(wei, app.market.prices.eth);
  const [open, setOpen] = useState(false);
  const [history, setHistory] = useState<VaultHistory | "failed" | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    readVaultHistory(app.rpc, { vault: v.vault, buysDone: v.buysDone, startAt: Number(v.terms.startAt), chainId: app.chainId }).then(
      (read) => live && setHistory(read),
      () => live && setHistory("failed"),
    );
    return () => {
      live = false;
    };
  }, [open, app.rpc, app.chainId, v.vault, v.buysDone, v.closed, v.terms.startAt]);

  const address = explorerUrl(app.chainId, "address", v.vault);
  return (
    <Disclosure summary="Past buys and details" testId="past" open={open} onToggle={setOpen}>
      {history === null ? <p>Reading past buys…</p> : null}
      {history === "failed" ? <p>Past buys can't be read right now. The totals above count every buy.</p> : null}
      {history !== null && history !== "failed" ? (
        <>
          <ul className="spdex-past">
            {history.entries.map((entry) => {
              const link = explorerUrl(app.chainId, "tx", entry.hash);
              const when = entry.at === null ? "Date unknown" : dateTime(entry.at * 1000);
              return (
                <li key={`${entry.hash}-${entry.logIndex}`} data-testid="past-entry" data-kind={entry.kind}>
                  <span>{link === null ? when : <a href={link} target="_blank" rel="noreferrer noopener">{when} ↗</a>}</span>
                  <span>
                    {entry.kind === "bought"
                      ? `Bought ${spxText(entry.amountOut ?? 0n)}`
                      : entry.kind === "funded"
                        ? `Put in ${money(entry.amount ?? 0n)}, at today's price`
                        : `Returned ${money(entry.amount ?? 0n)}, at today's price`}
                  </span>
                </li>
              );
            })}
          </ul>
          {history.note !== null ? <p className="spdex-field__hint">{history.note}</p> : null}
        </>
      ) : null}
      <Row label="Each buy" value={`${ethText(v.terms.amountPerBuy, 4)} ETH`} />
      <Row label="Buy fee" value={money(v.terms.keeperReward)} />
      <Row label="Started" value={dateText(Number(v.terms.startAt) * 1000)} />
      <Row label="Vault" value={address === null ? <code>{shortAddress(v.vault)}</code> : <a href={address} target="_blank" rel="noreferrer noopener">{shortAddress(v.vault)} ↗</a>} />
    </Disclosure>
  );
}
