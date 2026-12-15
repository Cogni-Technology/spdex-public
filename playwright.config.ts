import { defineConfig, devices } from "@playwright/test";
import { resolvedEnv } from "./scripts/env.mjs";

const env = resolvedEnv();
const PORT = 5179;
const FORK = process.env["SPDEX_FORK_URL"] ?? `http://127.0.0.1:${env["SPDEX_FORK_PORT"] ?? "8545"}`;

/**
 * Where to find a Chromium that actually runs.
 *
 * Playwright's own download is a generic Linux build and does not start on
 * NixOS — it cannot find libxcb, because nothing has patched its interpreter.
 * nixpkgs ships a patched build, but at a different revision than Playwright
 * expects, so pointing PLAYWRIGHT_BROWSERS_PATH at it fails a version check.
 * An explicit executablePath sidesteps both problems, and leaving it unset
 * falls back to Playwright's normal behaviour on machines where that works.
 */
const executablePath = env["SPDEX_CHROMIUM_PATH"];
const launchOptions = executablePath ? { executablePath } : {};

/**
 * E2E runs the app against a pinned mainnet fork with a headless wallet.
 *
 * Playwright starts Vite, but *not* anvil. The split is deliberate: a dev
 * server either binds its port or does not, and a failure is unambiguous,
 * whereas a fork can come up, answer, and still be seeded from the wrong chain
 * — and diagnosing that from inside a browser test is miserable. So the fork is
 * a precondition `pnpm verify` checks explicitly (and `scripts/anvil-fork.mjs`
 * verifies its block hash before serving), while the web server is just
 * plumbing Playwright can own.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // One shared fork; parallel workers would race on its state.
  workers: 1,
  timeout: 90_000,
  reporter: process.env.CI ? "list" : "html",
  // The fork's settings live in .env.defaults / .env.local; specs read them to
  // stay agnostic about which chain id the fork is running under.
  ...(() => {
    for (const [key, value] of Object.entries(env)) {
      if (key.startsWith("SPDEX_") && process.env[key] === undefined) process.env[key] = value;
    }
    return {};
  })(),

  use: {
    baseURL: process.env.SPDEX_E2E_BASE_URL ?? `http://localhost:${PORT}`,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    navigationTimeout: 60_000,
    actionTimeout: 20_000,
  },
  // Real transactions on the shared fork: no retries, since a transaction
  // that works only on a second try is one to investigate.
  projects: [{ name: "auto-buy", testMatch: /auto-buy\.spec\.ts/, timeout: 240_000, use: { ...devices["Desktop Chrome"], launchOptions } }],

  webServer: {
    // The suite's own server, never a developer's `pnpm dev`: its build names
    // the fork as both services, under its two host names, so falling back
    // from one to the other can be watched.
    command: `pnpm --filter @spdex/web exec vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
    env: {
      VITE_SPDEX_SOURCE_URL: "",
      VITE_SPDEX_FEEDBACK_URL: "",
      VITE_SPDEX_CHAIN_ID: env["SPDEX_FORK_CHAIN_ID"] ?? "690069",
      VITE_SPDEX_DEFAULT_RPC_URL: FORK,
      VITE_SPDEX_PUBLIC_FALLBACK_RPC_URL: FORK.replace("127.0.0.1", "localhost"),
      VITE_SPDEX_CANONICAL_ORIGIN: `http://localhost:${PORT}`,
    },
  },
});
