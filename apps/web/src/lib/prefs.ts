/**
 * Small facts about this browser, and how each is kept: `readPref`,
 * `writePref` and `createPrefStore`.
 *
 * Every read is defensive and falls back to the newcomer's default. Storage
 * can throw (private browsing, a blocked site), hold something an older build
 * wrote, or hold something a person typed into devtools; none of that may
 * stop the page from rendering.
 */

import { useSyncExternalStore } from "react";
import { pageStorage } from "./page.js";

export interface PrefStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  /** Used when a preference is cleared rather than set (`Pref.format` returns null). */
  removeItem?(key: string): void;
}

/** One preference: the versioned key it is kept under, and how it is read and written. */
export interface Pref<T> {
  /** "spdex.<name>.v<N>": a new shape gets a new key, so no build misreads another's value. */
  key: string;
  /**
   * What storage holds (null for nothing) as a value, falling back to the
   * default for anything this code didn't write. It may throw, on JSON that
   * doesn't parse say: that reads as `parse(null)`.
   */
  parse(raw: string | null): T;
  /** What to keep for `value`; null removes the key. */
  format(value: T): string | null;
}

/** `pref` as this browser holds it, or its default when storage is missing, throws or holds anything else. */
export function readPref<T>(pref: Pref<T>, storage: PrefStorage | null = pageStorage()): T {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(pref.key) ?? null;
  } catch {
    raw = null;
  }
  try {
    return pref.parse(raw);
  } catch {
    return pref.parse(null);
  }
}

/** Keeps `value`; a full quota or private mode leaves it for this visit only, and never throws. */
export function writePref<T>(pref: Pref<T>, value: T, storage: PrefStorage | null = pageStorage()): void {
  if (!storage) return;
  try {
    const text = pref.format(value);
    if (text === null) storage.removeItem?.(pref.key);
    else storage.setItem(pref.key, text);
  } catch {
    // A full quota or private mode: the preference lasts this visit only.
  }
}

/** The fields of a `StorageEvent` a store reads. */
export interface StorageChange {
  readonly key: string | null;
  readonly newValue: string | null;
  readonly storageArea: unknown;
}

/** Where another tab's writes are heard: the window, on the page. */
export interface StorageEvents {
  addEventListener(type: "storage", listener: (event: StorageChange) => void): void;
  removeEventListener(type: "storage", listener: (event: StorageChange) => void): void;
}

/** One preference, held once for the page and shared by everything that shows or changes it. */
export interface PrefStore<T> {
  get(): T;
  set(value: T): void;
  subscribe(listener: () => void): () => void;
  /** Stops following other tabs. */
  dispose(): void;
}

/**
 * `pref`, read once and held here: `get` returns the same value until it
 * changes, as `useSyncExternalStore` requires, and `set` writes it back
 * (`writePref`) and tells every subscriber. With `events`, another tab's
 * write to the same key is taken up too. Storage that is missing or throws
 * reads as the default and keeps a change for this visit only: a preference
 * never stops the page.
 */
export function createPrefStore<T>(
  pref: Pref<T>,
  storage: PrefStorage | null = pageStorage(),
  events: StorageEvents | null = null,
): PrefStore<T> {
  let value = readPref(pref, storage);
  const listeners = new Set<() => void>();
  const adopt = (next: T) => {
    value = next;
    for (const listener of [...listeners]) listener();
  };
  const onStorage = (event: StorageChange): void => {
    if (storage && event.storageArea !== storage) return;
    // A null key is another tab clearing storage: every preference is back to its default.
    if (event.key === null) adopt(readPref(pref, null));
    else if (event.key === pref.key) adopt(readPref(pref, { getItem: () => event.newValue, setItem: () => undefined }));
  };
  events?.addEventListener("storage", onStorage);
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return;
      writePref(pref, next, storage);
      adopt(next);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      events?.removeEventListener("storage", onStorage);
      listeners.clear();
    },
  };
}

/** A preference store's value, re-rendering whenever it changes. */
export function usePref<T>(store: PrefStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

// ─── The view and the One-time pair ───────────────────────────────────────────

