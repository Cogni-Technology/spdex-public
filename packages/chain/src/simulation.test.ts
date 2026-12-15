/** What `EthSimulateV1Provider` asks the endpoint, and how it reads the answer. */

import { describe, expect, it } from "vitest";
import type { Address } from "@spdex/core";
import {
  EthSimulateV1Provider,
  isMethodMissing,
  probeSimulateV1,
  type SimulationRequest,
} from "./simulation.js";

const ACCOUNT = "0x1111111111111111111111111111111111111111" as Address;
const TARGET = "0x2222222222222222222222222222222222222222" as Address;

const REQUEST: SimulationRequest = {
  chainId: 1,
  account: ACCOUNT,
  calls: [
    { to: TARGET, data: "0x", value: 1n },
    { to: TARGET, data: "0xdeadbeef", value: 0n },
  ],
};

/** A provider over a scripted endpoint that records every request. */
function scripted(answer: unknown = [{ calls: [] }]) {
  const sent: { method: string; params: unknown[] }[] = [];
  const provider = new EthSimulateV1Provider(async (method, params) => {
    sent.push({ method, params });
    // The probe's answer is ignored; only its not throwing matters.
    return answer;
  });
  return { provider, sent };
}

describe("EthSimulateV1Provider", () => {
  it("asks for the calls on the latest block, with native transfers traced", async () => {
    const { provider, sent } = scripted();
    await provider.simulate(REQUEST);

    const simulate = sent.at(-1)!;
    expect(simulate.method).toBe("eth_simulateV1");
    expect(simulate.params).toEqual([
      {
        blockStateCalls: [
          {
            calls: [
              { from: ACCOUNT, to: TARGET, data: "0x", value: "0x1" },
              { from: ACCOUNT, to: TARGET, data: "0xdeadbeef", value: "0x0" },
            ],
          },
        ],
        traceTransfers: true,
        validation: false,
      },
      "latest",
    ]);
  });

  it("a reverting call reverts the plan", async () => {
    const { provider } = scripted([
      {
        calls: [
          { status: "0x1", gasUsed: "0x5208", logs: [] },
          { status: "0x0", gasUsed: "0x100", error: { message: "execution reverted: TooSoon" }, logs: [] },
        ],
      },
    ]);
    const outcome = await provider.simulate(REQUEST);
    expect(outcome).toEqual({
      status: "reverted",
      revertReason: "execution reverted: TooSoon",
      gasUsed: 0x5308n,
      logs: [],
    });
  });
});

describe("isMethodMissing and probeSimulateV1", () => {
  const answered = (message: string, code?: number) => Object.assign(new Error(`eth_simulateV1: ${message}`), code === undefined ? {} : { code });

  it("reads 'no such method' from the code or the wording endpoints use, and nothing else", () => {
    expect(isMethodMissing(answered("whatever", -32601))).toBe(true);
    expect(isMethodMissing(answered("the method eth_simulateV1 does not exist/is not available"))).toBe(true);
    expect(isMethodMissing(answered("Method not found"))).toBe(true);
    expect(isMethodMissing(answered("Unsupported method: eth_simulateV1"))).toBe(true);
    // A rate limit or a dropped connection says nothing about the method.
    expect(isMethodMissing(answered("rate limited", 429))).toBe(false);
    expect(isMethodMissing(new Error("fetch failed"))).toBe(false);
    expect(isMethodMissing(new Error("eth_blockNumber: Method not found"))).toBe(false);
  });

  it("answers true, false or unknown", async () => {
    expect(await probeSimulateV1(async () => [])).toBe(true);
    expect(
      await probeSimulateV1(async () => {
        throw answered("Method not found");
      }),
    ).toBe(false);
    expect(
      await probeSimulateV1(async () => {
        throw new Error("fetch failed");
      }),
    ).toBe("unknown");
  });
});
