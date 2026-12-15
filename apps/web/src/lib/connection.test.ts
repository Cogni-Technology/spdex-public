/** Which service the page uses, when it leaves one, and that a transaction never spans two. */

import { describe, expect, it } from "vitest";
import { Connection, ConnectionDown, buildChainId, isServiceTrouble, servicesFor, type Service } from "./connection.js";

/** What httpRpc throws for an HTTP status. */
class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

const BUILT: Service = { id: "built-in", url: "https://built.example/v2/key", host: "built.example" };
const PUBLIC: Service = { id: "public", url: "https://public.example/", host: "public.example" };
const build = { url: BUILT.url, canonical: "https://spdex.example", fallback: PUBLIC.url };

type Answer = (method: string) => unknown;

function connect(answers: Record<string, Answer>, services: Service[] = [BUILT, PUBLIC], timeoutMs?: number) {
  const asked: string[] = [];
  const connection = new Connection(services, 1, {
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    client: (url) => async (method) => {
      asked.push(`${new URL(url).host} ${method}`);
      return method === "eth_chainId" ? (answers[`${url} chain`]?.(method) ?? "0x1") : answers[url]!(method);
    },
  });
  return { connection, asked };
}

describe("the services a copy uses", () => {
  it("is the built-in one at the origin its key is for, then the public one", () => {
    expect(servicesFor(build, "https://spdex.example")).toEqual([BUILT, PUBLIC]);
  });
  it("is the public one alone anywhere else, and where the canonical setting can't be read", () => {
    expect(servicesFor(build, "https://gateway.example")).toEqual([PUBLIC]);
    expect(servicesFor(build, null)).toEqual([PUBLIC]);
    expect(servicesFor({ ...build, canonical: "spdex.example" }, "https://spdex.example")).toEqual([PUBLIC]);
  });
  it("is none for a build that names none, and never one that isn't http(s)", () => {
    expect(servicesFor({}, "https://spdex.example")).toEqual([]);
    expect(servicesFor({ fallback: "javascript:alert(1)" }, null)).toEqual([]);
  });
  it("shows a service's host, never the key in its path", () => {
    expect(servicesFor(build, "https://spdex.example")[0]!.host).not.toContain("key");
  });
  it("is for Ethereum unless the build says otherwise", () => {
    expect(buildChainId({})).toBe(1);
    expect(buildChainId({ chainId: "690069" })).toBe(690069);
    expect(buildChainId({ chainId: "0x1" })).toBe(1);
  });
});

describe("falling back", () => {
  it.each([
    ["turned away", new HttpError(403)],
    ["over its limit", new HttpError(429)],
    ["a gateway's error page", new HttpError(502)],
    ["no answer", new TypeError("Failed to fetch")],
  ])("%s: asks the public service the same thing, and stays there", async (_name, error) => {
    const { connection, asked } = connect({
      [BUILT.url]: () => {
        throw error;
      },
      [PUBLIC.url]: () => "public's",
    });
    const heard: unknown[] = [];
    connection.subscribe(() => heard.push(connection.state));
    expect(await connection.rpc("eth_blockNumber", [])).toBe("public's");
    expect(connection.state).toEqual({ service: PUBLIC, fellBack: true });
    expect(heard).toHaveLength(1);
    await connection.rpc("eth_gasPrice", []);
    expect(asked.filter((line) => line.startsWith("built.example") && line.endsWith("eth_gasPrice"))).toEqual([]);
  });

  it("leaves a service that doesn't answer in time", async () => {
    const { connection } = connect({ [BUILT.url]: () => new Promise(() => {}), [PUBLIC.url]: () => "public's" }, [BUILT, PUBLIC], 20);
    expect(await connection.rpc("eth_blockNumber", [])).toBe("public's");
  });

  it("stays when the service answered no: a revert, a missing method, a refused log range", async () => {
    const no = Object.assign(new Error("execution reverted"), { code: 3 });
    const { connection } = connect({
      [BUILT.url]: () => {
        throw no;
      },
      [PUBLIC.url]: () => "public's",
    });
    await expect(connection.rpc("eth_call", [])).rejects.toBe(no);
    expect(connection.state.service).toBe(BUILT);
    // A node's own error, however its HTTP status dresses it.
    expect(isServiceTrouble(Object.assign(new Error("no"), { status: 500, code: -32000 }))).toBe(false);
  });

  it("never reads from a service on another chain", async () => {
    const { connection, asked } = connect({ [`${BUILT.url} chain`]: () => "0xaa36a7", [BUILT.url]: () => "wrong chain's", [PUBLIC.url]: () => "public's" });
    expect(await connection.rpc("eth_blockNumber", [])).toBe("public's");
    expect(asked).not.toContain("built.example eth_blockNumber");
  });

  it("says so when nothing answers, and asks again next time", async () => {
    let up = false;
    const { connection } = connect(
      {
        [PUBLIC.url]: () => {
          if (!up) throw new TypeError("Failed to fetch");
          return "back";
        },
      },
      [PUBLIC],
    );
    await expect(connection.rpc("eth_blockNumber", [])).rejects.toBeInstanceOf(ConnectionDown);
    up = true;
    expect(await connection.rpc("eth_blockNumber", [])).toBe("back");
    await expect(new Connection([], 1).rpc("eth_blockNumber", [])).rejects.toBeInstanceOf(ConnectionDown);
  });
});

describe("a transaction's connection", () => {
  it("ends with the service it began on: the attempt stops, and the next one starts on the public service", async () => {
    let down = false;
    const { connection, asked } = connect({
      [BUILT.url]: () => {
        if (down) throw new HttpError(503);
        return "built's";
      },
      [PUBLIC.url]: () => "public's",
    });
    const first = connection.pin();
    expect(await first("eth_call", [])).toBe("built's");
    down = true;
    await expect(first("eth_estimateGas", [])).rejects.toBeInstanceOf(ConnectionDown);
    expect(asked).not.toContain("public.example eth_estimateGas");
    expect(await connection.pin()("eth_call", [])).toBe("public's");
  });

  it("stays on its service even when the page's reads have moved on", async () => {
    let down = true;
    const { connection } = connect({
      [BUILT.url]: () => {
        if (down) throw new HttpError(503);
        return "built's";
      },
      [PUBLIC.url]: () => "public's",
    });
    const pinned = connection.pin();
    await connection.rpc("eth_blockNumber", []);
    down = false;
    expect(await pinned("eth_call", [])).toBe("built's");
  });
});
