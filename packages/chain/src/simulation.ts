/**
 * Simulation — running a plan before the user signs it.
 *
 * This is the layer that makes untrusted modules safe. Static checks bound what
 * a plan may *reference*; simulation establishes what it will actually *do*.
 * A module that lies about its intentions still produces observable transfers,
 * and those are what the Guard judges.
 *
 * Deliberately an interface with a detectable capability. `eth_simulateV1` is
 * not universal, and a user on a limited endpoint must get an honest
 * "unverified" rather than a silent downgrade to trusting the module's word.
 */

import type { Address, Call, Hex } from "@spdex/core";

export interface SimLog {
  address: Address;
  topics: Hex[];
  data: Hex;
}

export interface SimulationOutcome {
  status: "success" | "reverted";
  revertReason?: string;
  gasUsed: bigint;
  /**
   * Logs across every call in the plan, in order.
   *
   * With `traceTransfers` enabled, native ETH movements appear here as
   * synthetic Transfer logs too — so the Guard has one uniform thing to
   * analyse rather than two parallel mechanisms.
   */
  logs: SimLog[];
}

export interface SimulationRequest {
  chainId: number;
  /** The account the calls execute as, and whose balances the Guard asserts. */
  account: Address;
  calls: Call[];
  /**
   * Optional state overrides — used by tests to fund an account without
   * touching the chain. Never set from module-supplied data.
   */
  stateOverrides?: Record<Address, { balance?: bigint }>;
}

export interface SimulationProvider {
  readonly kind: "eth_simulateV1" | "unavailable";
  /** Cheap, cached probe. Drives the UNVERIFIED banner. */
  isAvailable(): Promise<boolean>;
  simulate(request: SimulationRequest): Promise<SimulationOutcome>;
}

export class SimulationUnavailableError extends Error {
  constructor(reason: string) {
    super(`simulation unavailable: ${reason}`);
    this.name = "SimulationUnavailableError";
  }
}

type JsonRpc = (method: string, params: unknown[]) => Promise<unknown>;

const toQuantity = (v: bigint): Hex => `0x${v.toString(16)}`;

interface RawSimCall {
  status?: Hex;
  gasUsed?: Hex;
  error?: { message?: string };
  logs?: { address?: string; topics?: string[]; data?: string }[];
}

/** The no-op simulation every probe sends: cheap, and any endpoint with the method answers it. */
const PROBE_PARAMS = [{ blockStateCalls: [{ calls: [] }], validation: false, traceTransfers: false }, "latest"] as const;

/**
 * Did the endpoint answer "there is no such method"?
 *
 * By the JSON-RPC code when the transport attached one (-32601), else by the
 * wording endpoints use for it — geth and Infura's "the method … does not
 * exist/is not available", anvil's and QuickNode's "Method not found",
 * Nethermind's "… is not supported", Alchemy's "Unsupported method". Only an
 * answer counts (`httpRpc` prefixes those with the method name): a request
 * that never got one says nothing about the method. A rate limit, an
 * internal error or anything else the endpoint answers is not this either.
 */
export function isMethodMissing(error: unknown, method = "eth_simulateV1"): boolean {
  if ((error as { code?: unknown } | null)?.code === -32601) return true;
  const message = error instanceof Error ? error.message : String(error);
  if (!message.startsWith(`${method}:`)) return false;
  return /method\b.*\b(not found|does not exist|not available|not supported|unsupported)|(unknown|unsupported|invalid) method|not implemented/i.test(
    message,
  );
}

/**
 * Whether the endpoint can test-run a transaction: `true` when it simulated,
 * `false` when it answered that it has no `eth_simulateV1`, `"unknown"`
 * otherwise — no answer, a rate limit, an internal error — because none of
 * those says what the endpoint can do.
 */
export async function probeSimulateV1(rpc: JsonRpc): Promise<boolean | "unknown"> {
  try {
    await rpc("eth_simulateV1", [...PROBE_PARAMS]);
    return true;
  } catch (error) {
    return isMethodMissing(error) ? false : "unknown";
  }
}

/**
 * `eth_simulateV1` — the good path.
 *
 * Runs the plan's calls as one atomic sequence against current state and
 * reports logs and gas per call, so the Guard sees precisely what the user
 * would be signing.
 */
export class EthSimulateV1Provider implements SimulationProvider {
  readonly kind = "eth_simulateV1" as const;
  #available: boolean | null = null;

  constructor(private readonly rpc: JsonRpc) {}

  async isAvailable(): Promise<boolean> {
    if (this.#available !== null) return this.#available;
    try {
      // A no-op simulation: cheap, and any endpoint supporting the method
      // answers it. A "method not found" tells us to degrade honestly.
      await this.rpc("eth_simulateV1", [...PROBE_PARAMS]);
      this.#available = true;
    } catch {
      this.#available = false;
    }
    return this.#available;
  }

  async simulate(request: SimulationRequest): Promise<SimulationOutcome> {
    if (!(await this.isAvailable())) {
      throw new SimulationUnavailableError("endpoint does not support eth_simulateV1");
    }

    const stateOverrides: Record<string, { balance: Hex }> = {};
    for (const [addr, override] of Object.entries(request.stateOverrides ?? {})) {
      if (override.balance !== undefined) {
        stateOverrides[addr] = { balance: toQuantity(override.balance) };
      }
    }

    const result = (await this.rpc("eth_simulateV1", [
      {
        blockStateCalls: [
          {
            calls: request.calls.map((c) => ({
              from: request.account,
              to: c.to,
              data: c.data,
              value: toQuantity(c.value),
            })),
            ...(Object.keys(stateOverrides).length > 0 ? { stateOverrides } : {}),
          },
        ],
        // Surfaces native ETH movement as logs, so the Guard analyses one
        // uniform stream rather than reconciling two mechanisms.
        traceTransfers: true,
        // Skip nonce/balance validation: we are asking "what would this do",
        // not "is this submittable right now".
        validation: false,
      },
      "latest",
    ])) as { calls?: RawSimCall[] }[];

    const calls = result?.[0]?.calls ?? [];
    const logs: SimLog[] = [];
    let gasUsed = 0n;

    for (const call of calls) {
      gasUsed += call.gasUsed ? BigInt(call.gasUsed) : 0n;

      // Any reverting call fails the whole plan. Plans are atomic — a partial
      // success would leave the user having paid for nothing.
      if (call.status !== undefined && BigInt(call.status) === 0n) {
        return {
          status: "reverted",
          revertReason: call.error?.message ?? "call reverted",
          gasUsed,
          logs,
        };
      }

      for (const log of call.logs ?? []) {
        logs.push({
          address: (log.address ?? "0x").toLowerCase() as Address,
          topics: (log.topics ?? []).map((t) => t.toLowerCase() as Hex),
          data: (log.data ?? "0x") as Hex,
        });
      }
    }

    return { status: "success", gasUsed, logs };
  }
}

