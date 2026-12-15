/**
 * The vault Guard, wired to one service.
 *
 * Every transaction the app sends goes through `checkVault` before the wallet
 * is asked (AGENTS.md rule 2). An engine is made for one attempt, over a
 * connection pinned to one service (lib/connection.ts), so what was checked
 * and what is signed rest on the same figures.
 */

import { EthSimulateV1Provider, probeSimulateV1, type JsonRpc } from "@spdex/chain";
import type { Address, GuardVerdict } from "@spdex/core";
import { VaultGuard, type VaultTxPlan } from "@spdex/guard";

/**
 * `eth_simulateV1`, remembering only a definite answer: a probe refused for a
 * moment must not make the checks after it "not checked".
 */
export class DefiniteSimulationProvider extends EthSimulateV1Provider {
  readonly #probe: JsonRpc;
  #known: boolean | null = null;

  constructor(rpc: JsonRpc) {
    super(rpc);
    this.#probe = rpc;
  }

  override async isAvailable(): Promise<boolean> {
    if (this.#known !== null) return this.#known;
    const answer = await probeSimulateV1(this.#probe);
    if (answer !== "unknown") this.#known = answer;
    return answer === true;
  }
}

export interface Engine {
  readonly rpc: JsonRpc;
  /** The factory the Guard holds a creation to: computed from its code, never read. */
  readonly vaultFactory: Address;
  checkVault(plan: VaultTxPlan): Promise<GuardVerdict>;
}

export function createEngine(rpc: JsonRpc, chainId: number): Engine {
  // `requireSimulation` off lets a close or a buy, which send no ether, go out
  // when the service can't test-run one: a person must be able to leave. The
  // Guard refuses anything that sends ether unchecked whatever this says.
  const guard = new VaultGuard(new DefiniteSimulationProvider(rpc), { chainId, requireSimulation: false });
  return { rpc, vaultFactory: guard.factory, checkVault: (plan) => guard.check(plan) };
}
