/**
 * The page's state: the wallet, what is read for it, and the one transaction
 * under way. Reads go through the connection and may move to the public
 * service; each transaction is checked and sent over one (`Connection.pin`).
 *
 * Nothing is read, and no wallet is asked anything, until `on`: the
 * disclaimer has been accepted (AGENTS.md rule 4).
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { JsonRpc, PreparedFees } from "@spdex/chain";
import type { Address, DcaPlan, Hex } from "@spdex/core";
import type { VaultOwnerCache } from "@spdex/vault";
import { readAccount, type AccountView } from "./account.js";
import { Connection, buildChainId, servicesFor, type ConnectionState } from "./connection.js";
import { loadCreation, saveCreation, type PendingCreation } from "./creation.js";
import { createEngine } from "./engine.js";
import { mayHaveBeenSent, troubleOf } from "./errors.js";
import { readWalletFees } from "./fees.js";
import { buildPlan, newPlanId, type Figures } from "./form.js";
import { networkName } from "./networks.js";
import { pageStorage, tabVisible } from "./page.js";
import { NO_PRICES, moneyText, readPrices, type Prices } from "./prices.js";
import { silentAccount } from "./reconnect.js";
import { walletSender } from "./senders.js";
import {
  chainNow,
  closeVault,
  createVault,
  fundVault,
  readChainClock,
  readVaultSupport,
  settleCreation,
  vaultStartAt,
  type VaultOpDeps,
  type VaultSupport,
} from "./vault.js";
import { addAndSwitchChain, connect, switchChain, watchWallet } from "./wallet.js";
import { createChosenWalletStore, pageWallets, useWallets, type AnnouncedWallet } from "./wallets.js";

const REFRESH_MS = 30_000;

export interface Market {
  prices: Prices;
  fees: PreparedFees | null;
  support: VaultSupport | null;
}

export interface Op {
  kind: "start" | "fund" | "close";
  /** The vault it is about; null for a new one. */
  vault: string | null;
  label: string;
  hash: Hex | null;
}

export interface Notice {
  tone: "ok" | "danger" | "warn";
  title: string;
  /** Null: the title says it all. */
  text: string | null;
  hash: string | null;
}

export interface Wallet {
  address: Address;
  chainId: number;
}

export interface AutoBuy {
  chainId: number;
  connection: ConnectionState;
  rpc: JsonRpc;
  wallet: Wallet | null;
  /** The wallet is connected and on this build's network. */
  ready: boolean;
  wallets: readonly AnnouncedWallet[];
  /** More than one wallet, and none picked: the picker is open. */
  picking: boolean;
  connecting: boolean;
  market: Market;
  account: AccountView | null;
  /** The last refresh of the account's figures failed, at least in part. */
  stale: boolean;
  pending: PendingCreation | null;
  op: Op | null;
  notice: Notice | null;
  nowMs: number;
  connectWallet(): void;
  pickWallet(uuid: string): void;
  closePicker(): void;
  disconnect(): void;
  switchNetwork(): void;
  start(figures: Figures): void;
  fund(plan: DcaPlan): void;
  stop(plan: DcaPlan): void;
  forgetPending(): void;
  dismissNotice(): void;
}

let shared: Connection | undefined;
function pageConnection(): Connection {
  shared ??= new Connection(servicesFor(), buildChainId());
  return shared;
}

const NO_MARKET: Market = { prices: NO_PRICES, fees: null, support: null };

export function useAutoBuy(on: boolean): AutoBuy {
  const connection = pageConnection();
  const chainId = connection.chainId;
  const connectionState = useSyncExternalStore(connection.subscribe, connection.snapshot, connection.snapshot);
  const { wallets, chosen } = useWallets();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [picking, setPicking] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [market, setMarket] = useState<Market>(NO_MARKET);
  const [account, setAccount] = useState<AccountView | null>(null);
  const [stale, setStale] = useState(false);
  const [pending, setPending] = useState<PendingCreation | null>(null);
  const [op, setOp] = useState<Op | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const address = wallet?.address ?? null;

  // What the wallet's person disconnected here, so a reload's silent look is
  // the only thing that brings it back.
  const leftAlone = useRef(false);
  const busy = useRef(false);
  const current = useRef(address);
  current.current = address;

  // ── The wallet ───────────────────────────────────────────────────────

  useEffect(() => {
    if (!on || wallet !== null || leftAlone.current) return;
    let live = true;
    void silentAccount(pageWallets(), createChosenWalletStore(pageStorage()).get()).then((found) => {
      if (live && found !== null) setWallet(found);
    });
    return () => {
      live = false;
    };
  }, [on, wallet, wallets, chosen]);

  useEffect(() => {
    if (wallet === null) return;
    return watchWallet({
      onChainChanged: (next) => setWallet((was) => (was === null ? null : { ...was, chainId: next })),
      onAccountsChanged: (next) => setWallet((was) => (next === null || was === null ? null : { ...was, address: next })),
    });
  }, [wallet === null, chosen]);

  const ask = useCallback(() => {
    setConnecting(true);
    setNotice(null);
    connect()
      .then((found) => {
        leftAlone.current = false;
        setWallet(found);
      })
      .catch((error: unknown) => setNotice({ tone: "warn", ...troubleOf(error), title: "Wallet not connected" }))
      .finally(() => setConnecting(false));
  }, []);

  const connectWallet = useCallback(() => {
    if (pageWallets().needsChoice()) setPicking(true);
    else ask();
  }, [ask]);

  const switchNetwork = useCallback(() => {
    void (async () => {
      if (await switchChain(chainId)) return;
      const url = connection.state.service?.id === "public" ? connection.state.service.url : null;
      if (chainId !== 1 && url !== null) await addAndSwitchChain({ chainId, chainName: networkName(chainId), rpcUrl: url });
      else setNotice({ tone: "warn", title: "Switch in your wallet", text: `Your wallet didn't switch. Choose ${networkName(chainId)} in it.`, hash: null });
    })().catch((error: unknown) => setNotice({ tone: "warn", ...troubleOf(error) }));
  }, [chainId, connection]);

  // ── Reads ────────────────────────────────────────────────────────────

  const cache = useRef<VaultOwnerCache>(new Map());

  const refreshMarket = useCallback(async () => {
    const [prices, fees, support] = await Promise.allSettled([
      readPrices(connection.rpc),
      readWalletFees(connection.rpc),
      readVaultSupport(connection.rpc, chainId),
    ]);
    // A figure that can't be read is unknown, not the last one seen.
    setMarket({
      prices: prices.status === "fulfilled" ? prices.value : NO_PRICES,
      fees: fees.status === "fulfilled" ? fees.value : null,
      support: support.status === "fulfilled" ? support.value : null,
    });
  }, [connection, chainId]);

  const refreshAccount = useCallback(
    async (who: Address) => {
      const view = await readAccount(connection.rpc, chainId, who, cache.current);
      const waiting = loadCreation(chainId, who);
      let left = waiting;
      if (waiting !== null && !busy.current) {
        try {
          const outcome = await settleCreation(connection.rpc, { ...waiting, nowMs: Date.now() });
          if (outcome.kind !== "pending") {
            saveCreation(chainId, who, null);
            left = null;
            if (outcome.kind === "failed" && current.current === who) {
              setNotice({ tone: "warn", title: "Your auto-buy wasn't set up", text: outcome.note, hash: waiting.creation.hash });
            }
          }
        } catch {
          // Still unknown: asked again at the next refresh.
        }
      }
      if (current.current !== who) return;
      setPending(left);
      setStale(view.eth === null || view.spx === null || view.vaults === null);
      setAccount((was) =>
        was === null || was.account !== who
          ? view
          : { ...view, vaults: view.vaults ?? was.vaults, missing: view.vaults === null ? was.missing : view.missing },
      );
      setNowMs(Date.now());
    },
    [connection, chainId],
  );

  useEffect(() => {
    setAccount(null);
    setPending(null);
    setStale(false);
  }, [address]);

  useEffect(() => {
    if (!on) return;
    let running = false;
    const run = async () => {
      if (running || !tabVisible()) return;
      running = true;
      try {
        await Promise.allSettled([refreshMarket(), ...(address === null ? [] : [refreshAccount(address)])]);
      } finally {
        running = false;
      }
    };
    void run();
    const timer = setInterval(() => void run(), REFRESH_MS);
    const shown = () => void run();
    document.addEventListener("visibilitychange", shown);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [on, address, refreshMarket, refreshAccount]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  // ── Transactions ─────────────────────────────────────────────────────

  /** Runs one at a time, over one pinned service, and says how it ended. */
  const run = useCallback(
    async (
      first: Pick<Op, "kind" | "vault">,
      work: (deps: VaultOpDeps, note: { asked: boolean }) => Promise<Omit<Notice, "tone">>,
      failed?: (error: unknown, asked: boolean) => void,
    ) => {
      if (busy.current || address === null) return;
      busy.current = true;
      const who = address;
      const note = { asked: false };
      setNotice(null);
      setOp({ ...first, label: "Checking…", hash: null });
      const pinned = connection.pin();
      const deps: VaultOpDeps = {
        engine: createEngine(pinned, chainId),
        chainId,
        sender: walletSender({
          account: who,
          reads: pinned,
          // A receipt is waited for on whichever service answers; one that
          // can't be read yet is one not seen yet.
          receipts: async (method, params) => {
            try {
              return await connection.rpc(method, params);
            } catch (error) {
              if (method === "eth_getTransactionReceipt") return null;
              throw error;
            }
          },
        }),
        onStep: (step) => {
          if (step.phase === "send") note.asked = true;
          setOp((was) => (was === null ? null : { ...was, label: step.label }));
        },
        onSent: (hash) => setOp((was) => (was === null ? null : { ...was, hash })),
      };
      try {
        const done = await work(deps, note);
        setNotice({ tone: "ok", ...done });
      } catch (error) {
        failed?.(error, note.asked);
        setNotice({ tone: "danger", ...troubleOf(error) });
      } finally {
        busy.current = false;
        await Promise.allSettled([refreshAccount(who), refreshMarket()]);
        setOp(null);
      }
    },
    [address, chainId, connection, refreshAccount, refreshMarket],
  );

  const start = useCallback(
    (figures: Figures) => {
      if (address === null || loadCreation(chainId, address) !== null) return;
      const who = address;
      let record: PendingCreation | null = null;
      const keep = (next: PendingCreation | null) => {
        record = next;
        saveCreation(chainId, who, next);
        setPending(next);
      };
      void run(
        { kind: "start", vault: null },
        async (deps) => {
          const clock = await readChainClock(deps.engine.rpc);
          const now = chainNow(clock, Date.now());
          const startAt = vaultStartAt(now, now, now, figures.choices.communityWindow);
          const plan = buildPlan(figures, { id: newPlanId(), chainId, startAt });
          const made = await createVault(
            {
              ...deps,
              onPrepared: ({ vault, nonce }) =>
                keep({
                  plan,
                  creation: { owner: who, vault, factory: deps.engine.vaultFactory, nonce: nonce.toString(), hash: null, at: Date.now() },
                }),
              onSent: async (hash) => {
                if (record !== null) keep({ ...record, creation: { ...record.creation, hash } });
                await deps.onSent?.(hash);
              },
            },
            { plan, choices: figures.choices, fund: figures.fund },
          );
          if (made.vault !== null) keep(null);
          return { title: "Your auto-buy is on", text: null, hash: made.hash };
        },
        (error, asked) => {
          if (!mayHaveBeenSent(error, asked)) keep(null);
        },
      );
    },
    [address, chainId, run],
  );

  const fund = useCallback(
    (plan: DcaPlan) =>
      void run({ kind: "fund", vault: plan.vault ?? null }, async (deps) => {
        const done = await fundVault(deps, { plan });
        return { title: "Money added", text: `${moneyText(done.amount, market.prices.eth)} went into your vault.`, hash: done.hash };
      }),
    [run, market.prices.eth],
  );

  const stop = useCallback(
    (plan: DcaPlan) =>
      void run({ kind: "close", vault: plan.vault ?? null }, async (deps) => {
        const done = await closeVault(deps, { plan });
        return {
          title: "Auto-buy stopped",
          text: done.returned === null ? "What the vault held went back to your wallet." : `${moneyText(done.returned, market.prices.eth)} in ETH went back to your wallet.`,
          hash: done.hash,
        };
      }),
    [run, market.prices.eth],
  );

  return {
    chainId,
    connection: connectionState,
    rpc: connection.rpc,
    wallet,
    ready: wallet !== null && wallet.chainId === chainId,
    wallets,
    picking,
    connecting,
    market,
    account: account !== null && account.account === address ? account : null,
    stale,
    pending,
    op,
    notice,
    nowMs,
    connectWallet,
    pickWallet: (uuid) => {
      pageWallets().choose(uuid);
      setPicking(false);
      ask();
    },
    closePicker: () => setPicking(false),
    disconnect: () => {
      leftAlone.current = true;
      setWallet(null);
    },
    switchNetwork,
    start,
    fund,
    stop,
    forgetPending: () => {
      if (address === null) return;
      saveCreation(chainId, address, null);
      setPending(null);
    },
    dismissNotice: () => setNotice(null),
  };
}
