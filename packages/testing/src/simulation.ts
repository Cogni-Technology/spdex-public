/**
 * Scripted simulation providers.
 *
 * The Guard's contract is "given these observed effects, reach this verdict".
 * Scripting the effects tests that contract directly, with no chain and no
 * flake. Fork-based tests then confirm the *provider* reports reality
 * faithfully — two separate claims, tested separately.
 */

import type {
  SimulationOutcome,
  SimulationProvider,
  SimulationRequest,
  SimLog,
} from "@spdex/chain";
import { SimulationUnavailableError } from "@spdex/chain";

export class ScriptedSimulationProvider implements SimulationProvider {
  readonly kind = "eth_simulateV1" as const;
  /** What the Guard actually asked to be simulated, so tests can assert on it. */
  lastRequest: SimulationRequest | null = null;
  /** Every request, in order: with its pinned `block` and `gas`, when a caller set them. */
  readonly requests: SimulationRequest[] = [];

  constructor(private readonly outcome: SimulationOutcome) {}

  static succeedingWith(logs: SimLog[], gasUsed = 150_000n): ScriptedSimulationProvider {
    return new ScriptedSimulationProvider({ status: "success", gasUsed, logs });
  }

  static reverting(reason = "execution reverted"): ScriptedSimulationProvider {
    return new ScriptedSimulationProvider({
      status: "reverted",
      revertReason: reason,
      gasUsed: 21_000n,
      logs: [],
    });
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }
  async simulate(request: SimulationRequest): Promise<SimulationOutcome> {
    this.lastRequest = request;
    this.requests.push(request);
    return this.outcome;
  }
}

/** Reports unavailable — drives the UNVERIFIED path. */
export class NoSimulationProvider implements SimulationProvider {
  readonly kind = "unavailable" as const;
  async isAvailable(): Promise<boolean> {
    return false;
  }
  async simulate(): Promise<SimulationOutcome> {
    throw new SimulationUnavailableError("scripted unavailable");
  }
}

/**
 * Claims to be available, then fails.
 *
 * Models a flaky or rate-limited endpoint — the case where a naive
 * implementation would fall through to a verdict of `verified`.
 */
export class FlakySimulationProvider implements SimulationProvider {
  readonly kind = "eth_simulateV1" as const;
  async isAvailable(): Promise<boolean> {
    return true;
  }
  async simulate(): Promise<SimulationOutcome> {
    throw new Error("rate limited");
  }
}
