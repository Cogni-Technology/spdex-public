/**
 * `pnpm dev:fork`: the app's dev server on the local fork (`pnpm anvil:fork`
 * in another terminal), for trying it with a wallet pointed at the fork.
 * `pnpm dev:web` is the app on Ethereum.
 *
 * The pinned block is older than the vault contracts, so they are deployed on
 * the fork first where they are missing, at the addresses their code fixes.
 */
import { spawn } from "node:child_process";
import { httpRpc } from "../packages/chain/src/reader.ts";
import { ensureReleasesOnFork } from "../packages/testing/src/vaultFork.ts";
import { resolvedEnv } from "./env.mjs";

const env = resolvedEnv();
const fork = `http://127.0.0.1:${env["SPDEX_FORK_PORT"] ?? "8545"}`;
try {
  await ensureReleasesOnFork(httpRpc(fork), Number(env["SPDEX_FORK_CHAIN_ID"] ?? "690069"));
} catch (error) {
  console.error(`Couldn't set up the vault contracts on ${fork}. Is "pnpm anvil:fork" running?\n${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
const child = spawn("pnpm", ["--filter", "@spdex/web", "exec", "vite", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: {
    ...process.env,
    VITE_SPDEX_CHAIN_ID: env["SPDEX_FORK_CHAIN_ID"] ?? "690069",
    VITE_SPDEX_DEFAULT_RPC_URL: "",
    VITE_SPDEX_CANONICAL_ORIGIN: "",
    VITE_SPDEX_PUBLIC_FALLBACK_RPC_URL: fork,
  },
});
child.on("exit", (code) => process.exit(code ?? 1));
