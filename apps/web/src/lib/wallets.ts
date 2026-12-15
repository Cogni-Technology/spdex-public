/**
 * Which wallet spDEX talks to, when this browser has more than one.
 *
 * Every wallet extension used to fight over `window.ethereum`: whichever
 * loaded last won, and the person got that one whatever they had meant to
 * use. EIP-6963 ends the fight. Each wallet announces itself on the window
 * (`eip6963:announceProvider`) with a name, an icon and its own provider, and
 * answers when a page asks (`eip6963:requestProvider`). spDEX lists what
 * answered and lets the person pick one when there are several.
 *
 * The pick is remembered in this browser by the wallet's reverse-DNS name
 * (`rdns`, "io.metamask"), never in the config: it says which extension, not
 * which account, and an announcement's `uuid` changes on every page load.
 *
 * `provider()` is what every wallet call goes through (`detectProvider` in
 * lib/wallet.ts): the chosen wallet while it is announced; the only one when
 * just one answered; otherwise `window.ethereum`, exactly as before; and
 * failing that, the first to answer. So a browser with one wallet behaves as
 * it always has, and a page never asks a wallet it wasn't pointed at.
 *
 * An announcement is a page event, so anything running in the page can send
 * one. That is no new exposure: the same script could have replaced
 * `window.ethereum`. A name is shown as text, at most 60 characters, and an
 * icon only when it is an inline image (`data:image/…`), which the page's
 * Content-Security-Policy allows and which loads nothing (rule 4).
 */

import { useSyncExternalStore } from "react";
import { createPrefStore, type Pref, type PrefStorage, type PrefStore } from "./prefs.js";
import type { Eip1193Provider } from "./wallet.js";

export interface AnnouncedWallet {
  /** Unique to this page load. */
  readonly uuid: string;
  /** As the wallet names itself, trimmed to `MAX_NAME_LENGTH`. */
  readonly name: string;
  /** The wallet's reverse-DNS name ("io.metamask"); what a pick is remembered by. */
  readonly rdns: string;
  /** An inline image to show beside the name, or null. Never a URL that loads anything. */
  readonly icon: string | null;
  readonly provider: Eip1193Provider;
}

export const MAX_NAME_LENGTH = 60;
/** Larger icons are dropped: one wallet's announcement must not bloat every render. */
export const MAX_ICON_LENGTH = 200_000;

const INLINE_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml)[;,]/i;

/**
 * The wallet an announcement describes, or null for one that isn't well
 * formed: no `request` function, or a uuid, name or rdns that isn't a
 * non-empty string.
 */
export function readAnnouncement(detail: unknown): AnnouncedWallet | null {
  if (typeof detail !== "object" || detail === null) return null;
  const { info, provider } = detail as { info?: unknown; provider?: unknown };
  if (typeof info !== "object" || info === null) return null;
  if (typeof provider !== "object" || provider === null) return null;
  if (typeof (provider as { request?: unknown }).request !== "function") return null;
  const { uuid, name, rdns, icon } = info as Record<string, unknown>;
  if (typeof uuid !== "string" || uuid.length === 0 || uuid.length > 100) return null;
  if (typeof rdns !== "string" || rdns.trim().length === 0 || rdns.length > 255) return null;
  if (typeof name !== "string") return null;
  const shown = name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  if (shown.length === 0) return null;
  const image = typeof icon === "string" && icon.length <= MAX_ICON_LENGTH && INLINE_IMAGE.test(icon) ? icon : null;
  return { uuid, name: shown, rdns: rdns.trim().toLowerCase(), icon: image, provider: provider as Eip1193Provider };
}

/** The chosen wallet's rdns, kept in this browser; null for none chosen. */
export const WALLET_KEY = "spdex.wallet.v1";

const CHOSEN_WALLET: Pref<string | null> = {
  key: WALLET_KEY,
  parse: (raw) => (raw !== null && /^[a-z0-9.-]{1,255}$/.test(raw) ? raw : null),
  format: (rdns) => rdns,
};

/** What the page reads, in one value that changes only when something in it does. */
export interface WalletsSnapshot {
  /** Every wallet that answered, in the order they did. */
  readonly wallets: readonly AnnouncedWallet[];
  /** The one picked here and announced on this page, or null. */
  readonly chosen: AnnouncedWallet | null;
}

/** The page's surface: an `EventTarget` (the window), and its legacy provider. */
export interface WalletHost {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  dispatchEvent(event: Event): boolean;
  ethereum?: Eip1193Provider;
}

export interface WalletRegistry {
  snapshot(): WalletsSnapshot;
  subscribe(listener: () => void): () => void;
  /** The provider every wallet call goes through; see the module comment. */
  provider(): Eip1193Provider | null;
  /** Several wallets answered and none of them is the one picked here: ask before connecting. */
  needsChoice(): boolean;
  /** Pick a wallet by its `uuid`, and remember it by its `rdns`. Unknown uuids are ignored. */
  choose(uuid: string): void;
  /** Ask the wallets to announce themselves (again): on start, and before a picker opens. */
  request(): void;
  /** Stop listening; for tests. */
  dispose(): void;
}

const EMPTY: WalletsSnapshot = { wallets: [], chosen: null };

export function createWalletRegistry(host: WalletHost | null, store: PrefStore<string | null>): WalletRegistry {
  let wallets: AnnouncedWallet[] = [];
  /** spDEX's own, by identity. */
  let snapshot = EMPTY;
  const listeners = new Set<() => void>();

  const recompute = () => {
    const rdns = store.get();
    const chosen =
      rdns === null
        ? null
        : (wallets.find((wallet) => wallet.rdns === rdns) ?? null);
    if (snapshot.wallets === wallets && snapshot.chosen === chosen) return;
    snapshot = { wallets, chosen };
    for (const listener of [...listeners]) listener();
  };

  const onAnnounce = (event: Event) => {
    const wallet = readAnnouncement((event as CustomEvent<unknown>).detail);
    if (wallet === null) return;
    const at = wallets.findIndex((known) => known.uuid === wallet.uuid);
    // A wallet answers every request, so most announcements repeat one already
    // listed: the same provider changes nothing.
    if (at >= 0 && wallets[at]!.provider === wallet.provider && wallets[at]!.name === wallet.name) return;
    wallets = at >= 0 ? wallets.map((known, i) => (i === at ? wallet : known)) : [...wallets, wallet];
    recompute();
  };

  const unsubscribeStore = store.subscribe(recompute);
  host?.addEventListener("eip6963:announceProvider", onAnnounce);

  const request = () => {
    try {
      host?.dispatchEvent(new Event("eip6963:requestProvider"));
    } catch {
      // A host that can't dispatch has no wallets to ask.
    }
  };
  request();

  return {
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    provider() {
      if (snapshot.chosen !== null) return snapshot.chosen.provider;
      if (wallets.length === 1) return wallets[0]!.provider;
      return host?.ethereum ?? wallets[0]?.provider ?? null;
    },
    needsChoice: () => wallets.length > 1 && snapshot.chosen === null,
    choose(uuid) {
      const wallet = wallets.find((known) => known.uuid === uuid);
      if (wallet !== undefined) store.set(wallet.rdns);
      recompute();
    },
    request,
    dispose() {
      host?.removeEventListener("eip6963:announceProvider", onAnnounce);
      unsubscribeStore();
      listeners.clear();
    },
  };
}

/** A chosen-wallet store over `storage`; the page's is inside `pageWallets()`. */
export function createChosenWalletStore(storage: PrefStorage | null): PrefStore<string | null> {
  return createPrefStore(CHOSEN_WALLET, storage);
}

let page: WalletRegistry | undefined;

/** The page's registry, listening from its first use. Outside a browser, an empty one. */
export function pageWallets(): WalletRegistry {
  if (page === undefined) {
    const host = typeof window === "undefined" ? null : (window as unknown as WalletHost);
    page = createWalletRegistry(host, createPrefStore(CHOSEN_WALLET));
  }
  return page;
}

/** The page's wallets, re-rendering whenever one answers or the pick changes. */
export function useWallets(registry: WalletRegistry = pageWallets()): WalletsSnapshot {
  return useSyncExternalStore(registry.subscribe, registry.snapshot, () => EMPTY);
}
