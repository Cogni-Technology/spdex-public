#!/usr/bin/env node
/**
 * Give an address play ether on the local fork, by setting its balance.
 *
 * Fork-only by construction: anvil_setBalance exists solely on a development
 * node. Pointed at a real endpoint it fails rather than doing anything.
 *
 *   node scripts/dev-fund.mjs                      # anvil account 0
 *   node scripts/dev-fund.mjs 0xYourMetaMaskAddr   # your own wallet
 *   node scripts/dev-fund.mjs 0xYou --eth 50
 *
 * Amounts are *added* to whatever the address already holds.
 */

import process from "node:process";
import { resolvedEnv } from "./env.mjs";

const env = resolvedEnv();
const RPC = env["SPDEX_FORK_URL"] ?? "http://127.0.0.1:8545";

let id = 0;
async function rpc(method, params = []) {
  let response;
  try {
    response = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
  } catch {
    throw new Error(`No node reachable at ${RPC}. Start one with \`pnpm anvil:fork\`.`);
  }
  const json = await response.json();
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

const hex = (v) => `0x${v.toString(16)}`;
const ether = (n) => BigInt(Math.round(Number(n) * 1e6)) * 10n ** 12n;

function flag(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const target = (process.argv[2]?.startsWith("0x") ? process.argv[2] : null) ??
  (await rpc("eth_accounts"))[0];
/** Added to the current balance, not substituted for it. */
const ethAmount = ether(flag("eth", "100"));

if (!/^0x[0-9a-fA-F]{40}$/.test(target)) {
  console.error(`Not an address: ${target}`);
  process.exit(1);
}

const chainId = Number.parseInt(await rpc("eth_chainId"), 16);
const block = Number.parseInt(await rpc("eth_blockNumber"), 16);
console.log(`node      ${RPC}  (chain ${chainId}, block ${block})`);
console.log(`funding   ${target}`);

// Additive, never destructive.
//
// anvil_setBalance *sets* rather than adds, so passing the requested amount
// directly could silently reduce a balance.
const existing = BigInt(await rpc("eth_getBalance", [target, "latest"]));
await rpc("anvil_setBalance", [target, hex(existing + ethAmount)]);

const ethBalance = BigInt(await rpc("eth_getBalance", [target, "latest"]));
const show = (v) => (Number(v) / 1e18).toFixed(4);
console.log(`\n  ETH   ${show(ethBalance)}`);
console.log(`\nReady. Open the app, connect this address, and start an auto-buy.`);
