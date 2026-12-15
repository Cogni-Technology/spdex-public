/**
 * How the app reaches Ethereum.
 *
 * Nobody is asked to choose (AGENTS.md rule 4). A build names two services:
 * the publisher's built-in one, whose key answers only at the origins it is
 * allowlisted to, and a free public one. The app uses the first where it
 * works and the second everywhere else, and names the one in use in the
 * footer. There is no third.
 *
 * ## Falling back
 *
 * When the built-in service refuses, is over its limit or doesn't answer, the
 * rest of the visit uses the public one: it never goes back and forth. An
 * answer the service *did* give (a reverted call, a method it doesn't have, a
 * log range it won't serve) is an answer, not trouble, and changes nothing.
 *
 * ## Never in the middle of a transaction
 *
 * A transaction is read, checked and handed to the wallet over one service
 * (`pin`). If that service fails on the way, the attempt stops with nothing
 * sent, the visit moves to the other one, and the next press reads and checks
 * everything again. A verdict reached on one service is never signed on the
 * strength of another's figures.
 *
 * ## The right chain
 *
 * A service is asked which chain it serves before anything else is read from
 * it. One on any other chain is not used.
 */

import { httpRpc, type JsonRpc } from "@spdex/chain";

export type ServiceId = "built-in" | "public";

export interface Service {
  readonly id: ServiceId;
  readonly url: string;
  /** Its host, for the footer: never the path, where a key sits. */
  readonly host: string;
}

/** This build's settings (`.env.defaults`, docs/RPC-RUNBOOK.md). */
export interface ConnectionBuild {
  /** The built-in service's URL, key included. */
  url?: string | undefined;
  /** The origins its key is allowlisted to, separated by commas or spaces. */
  canonical?: string | undefined;
  /** The free public service. */
  fallback?: string | undefined;
  /** The chain the build is for: 1, or the local fork's id in development. */
  chainId?: string | undefined;
}

// Read by name, one property each, so the build puts in each value on its own.
const BUILD: ConnectionBuild = {
  url: import.meta.env.VITE_SPDEX_DEFAULT_RPC_URL as string | undefined,
  canonical: import.meta.env.VITE_SPDEX_CANONICAL_ORIGIN as string | undefined,
  fallback: import.meta.env.VITE_SPDEX_PUBLIC_FALLBACK_RPC_URL as string | undefined,
  chainId: import.meta.env.VITE_SPDEX_CHAIN_ID as string | undefined,
};

/** The chain this build is for. Anything but a whole number means Ethereum. */
export function buildChainId(build: ConnectionBuild = BUILD): number {
  return /^[1-9]\d{0,9}$/.test(build.chainId ?? "") ? Number(build.chainId) : 1;
}

/**
 * The canonical origins as the browser writes them, or null when the setting
 * names something that isn't an http(s) origin. Null fails closed: the
 * built-in service is then used nowhere. (The build refuses such a setting.)
 */
export function canonicalOrigins(build: ConnectionBuild = BUILD): string[] | null {
  const origins: string[] = [];
  for (const part of (build.canonical ?? "").split(/[\s,]+/)) {
    if (part === "") continue;
    let url: URL;
    try {
      url = new URL(part);
    } catch {
      return null;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return origins;
}

function service(id: ServiceId, url: string | undefined): Service[] {
  if (!url) return [];
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? [{ id, url, host: parsed.host }] : [];
  } catch {
    return [];
  }
}

function pageOrigin(): string | null {
  return typeof window === "undefined" ? null : window.location.origin;
}

/** The services this copy of the app uses, first choice first. A build with a key and no canonical origin uses it anywhere (local development). */
export function servicesFor(build: ConnectionBuild = BUILD, origin: string | null = pageOrigin()): Service[] {
  const canonical = canonicalOrigins(build);
  const allowed = canonical !== null && (canonical.length === 0 || (origin !== null && canonical.includes(origin)));
  return [...(allowed ? service("built-in", build.url) : []), ...service("public", build.fallback)];
}

/** How long one request may take before the service counts as not answering. */
export const REQUEST_TIMEOUT_MS = 20_000;

/** Nothing the app may use answers. */
export class ConnectionDown extends Error {
  constructor(cause?: unknown) {
    super("Couldn't reach Ethereum. Nothing was sent.", { cause });
    this.name = "ConnectionDown";
  }
}

class ServiceTimeout extends Error {}
class WrongChain extends Error {}

/**
 * Whether an error means the *service* is in trouble, rather than that it
 * answered no: turned away, over a limit, a gateway's error page, or no
 * answer at all.
 */
export function isServiceTrouble(error: unknown): boolean {
  if (error instanceof ServiceTimeout || error instanceof WrongChain || error instanceof ConnectionDown) return true;
  if (error instanceof TypeError || error instanceof SyntaxError) return true;
  const { status, code } = (typeof error === "object" && error !== null ? error : {}) as { status?: unknown; code?: unknown };
  if (status === 401 || status === 403 || status === 408 || status === 429 || code === 429) return true;
  // A gateway's error; with a JSON-RPC code as well, the node itself answered.
  return typeof status === "number" && status >= 500 && typeof code !== "number";
}

function timed(rpc: JsonRpc, ms: number): JsonRpc {
  return (method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new ServiceTimeout(`${method}: no answer within ${Math.round(ms / 1000)} s`)), ms);
      rpc(method, params).then(resolve, reject).finally(() => clearTimeout(timer));
    });
}

export interface ConnectionState {
  /** The service in use, or null when the build names none. */
  readonly service: Service | null;
  /** The visit moved off the built-in service. */
  readonly fellBack: boolean;
}

export class Connection {
  readonly #clients: { service: Service; rpc: JsonRpc }[];
  readonly #listeners = new Set<() => void>();
  #at = 0;
  #state: ConnectionState;

  constructor(
    services: readonly Service[],
    readonly chainId: number,
    options: { client?: (url: string) => JsonRpc; timeoutMs?: number } = {},
  ) {
    const client = options.client ?? ((url: string) => httpRpc(url));
    this.#clients = services.map((entry) => ({ service: entry, rpc: this.#checked(timed(client(entry.url), options.timeoutMs ?? REQUEST_TIMEOUT_MS)) }));
    this.#state = { service: this.#clients[0]?.service ?? null, fellBack: false };
  }

  get state(): ConnectionState {
    return this.#state;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  snapshot = (): ConnectionState => this.#state;

  /** For reads: a service in trouble is left for the next one, and the read asked again there. */
  readonly rpc: JsonRpc = async (method, params) => {
    for (;;) {
      const at = this.#at;
      const client = this.#clients[at];
      if (client === undefined) throw new ConnectionDown();
      try {
        return await client.rpc(method, params);
      } catch (error) {
        if (!isServiceTrouble(error)) throw error;
        if (!this.#leave(at)) throw new ConnectionDown(error);
      }
    }
  };

  /** For a transaction: one service from the first read to the wallet. Its trouble ends the attempt, and moves the visit on for the next. */
  pin(): JsonRpc {
    const at = this.#at;
    const client = this.#clients[at];
    return async (method, params) => {
      if (client === undefined) throw new ConnectionDown();
      try {
        return await client.rpc(method, params);
      } catch (error) {
        if (!isServiceTrouble(error)) throw error;
        this.#leave(at);
        throw new ConnectionDown(error);
      }
    };
  }

  /** Move past client `at`, unless something already has. False when there is nowhere to go. */
  #leave(at: number): boolean {
    if (this.#at !== at) return true;
    const next = this.#clients[at + 1];
    if (next === undefined) return false;
    this.#at = at + 1;
    this.#state = { service: next.service, fellBack: true };
    for (const listener of [...this.#listeners]) listener();
    return true;
  }

  /** `rpc`, asked its chain first. Only the right answer is remembered. */
  #checked(rpc: JsonRpc): JsonRpc {
    let asked: Promise<void> | null = null;
    const ask = async () => {
      const answer = await rpc("eth_chainId", []);
      if (typeof answer !== "string" || !/^0x[0-9a-fA-F]+$/.test(answer) || BigInt(answer) !== BigInt(this.chainId)) {
        throw new WrongChain(`the service is on another network than chain ${this.chainId}`);
      }
    };
    return async (method, params) => {
      asked ??= ask().catch((error: unknown) => {
        asked = null;
        throw error;
      });
      await asked;
      return rpc(method, params);
    };
  }
}
