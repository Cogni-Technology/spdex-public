/**
 * A headless EIP-1193 wallet for end-to-end tests.
 *
 * Deliberately not MetaMask-via-Synpress. A browser extension brings its own
 * update cycle, its own onboarding screens and its own flakiness, and every one
 * of those becomes a reason your test suite fails for something that is not
 * your bug. This is about a hundred lines, has no UI to click through, and can
 * be made to *refuse* a request — which is how you test that the Guard's
 * rejection path actually reaches the user, rather than blindly approving
 * everything the way a scripted extension does.
 *
 * Signing is delegated to the node: anvil unlocks its default accounts, so
 * `eth_sendTransaction` can be relayed as-is. That keeps private keys out of the
 * test harness entirely.
 */

export interface HeadlessWalletOptions {
  /** Node the wallet relays to — normally the pinned fork. */
  rpcUrl: string;
  /**
   * The account: what `eth_requestAccounts` connects, and what `eth_accounts`
   * reports once it has (see `trusted`).
   */
  address: string;
  /**
   * The wallet already trusts the page's site, as a real one does after an
   * earlier visit's Connect: `eth_accounts` names the account from the start,
   * with no prompt. Unset, `eth_accounts` answers with no account until the
   * page asks `eth_requestAccounts` (Connect), as a real wallet does for a site
   * it hasn't been connected to; that trust lasts for the page, not across
   * loads.
   */
  trusted?: boolean;
  chainId?: number;
  /**
   * Reject transactions instead of sending them, modelling a user who declines.
   * Lets a test assert the app handles refusal rather than hanging.
   */
  rejectTransactions?: boolean;
  /**
   * Answer EIP-747's `wallet_watchAsset` as a wallet whose person adds the
   * token ("accept", true), declines it ("decline", 4001), or a wallet that
   * has no such method ("unsupported", 4200). Each request's params are
   * recorded in `_watched`; it is not a transaction or a signature, so not in
   * `_prompts`. Unset, the request goes to the node like any other.
   */
  watchAsset?: "accept" | "decline" | "unsupported";
  /**
   * How this wallet announces itself (EIP-6963). Two wallets on one page need
   * different ones, or the page sees one wallet twice.
   */
  info?: { uuid: string; name: string; rdns: string };
}

/**
 * Build the script to inject before page load.
 *
 * Returned as source rather than a function because Playwright's
 * `addInitScript` runs it in the page, where nothing from this module exists.
 */
export function headlessWalletScript(options: HeadlessWalletOptions): string {
  const config = {
    rpcUrl: options.rpcUrl,
    address: options.address.toLowerCase(),
    chainId: options.chainId ?? 1,
    rejectTransactions: options.rejectTransactions ?? false,
    watchAsset: options.watchAsset ?? null,
    trusted: options.trusted ?? false,
    info: options.info ?? { uuid: "00000000-0000-4000-8000-00000000d3c5", name: "spDEX Test Wallet", rdns: "io.spdex.testwallet" },
  };

  return `
(() => {
  const CONFIG = ${JSON.stringify(config)};
  const chainIdHex = "0x" + CONFIG.chainId.toString(16);
  let nextId = 0;

  /** Everything the wallet does not handle itself is relayed to the node. */
  async function relay(method, params) {
    const response = await fetch(CONFIG.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params: params || [] }),
    });
    const json = await response.json();
    if (json.error) {
      const error = new Error(json.error.message);
      error.code = json.error.code;
      throw error;
    }
    return json.result;
  }

  const listeners = new Map();
  // Whether eth_accounts names the account: from the start for a wallet that
  // trusts the site, else once the page has asked eth_requestAccounts.
  let trusted = CONFIG.trusted;

  const provider = {
    isSpdexTestWallet: true,
    // Records every transaction the app asked for, so a test can assert on what
    // was actually proposed rather than only on what came back.
    _sent: [],
    // Every request to sign or send anything, in order, refused ones included:
    // the method, and for a transaction its target and calldata.
    _prompts: [],
    // What the app asked the wallet to list (wallet_watchAsset), as its params.
    _watched: [],

    async request({ method, params }) {
      switch (method) {
        case "eth_requestAccounts":
          trusted = true;
          return [CONFIG.address];
        case "eth_accounts":
          return trusted ? [CONFIG.address] : [];
        case "eth_chainId":
          return chainIdHex;
        case "net_version":
          return String(CONFIG.chainId);
        case "wallet_switchEthereumChain":
        case "wallet_addEthereumChain":
          return null;
        // spDEX asks for transactions and nothing else. Any other signature is
        // recorded, then refused.
        case "eth_signTransaction":
        case "eth_signTypedData_v4":
        case "personal_sign":
        case "wallet_sendCalls": {
          provider._prompts.push({ method });
          const error = new Error(method + " is not supported by this wallet");
          error.code = 4200;
          throw error;
        }
        case "eth_sendRawTransaction":
          return relay("eth_sendRawTransaction", params);
        case "wallet_watchAsset": {
          if (CONFIG.watchAsset === null) return relay(method, params);
          provider._watched.push(params);
          if (CONFIG.watchAsset === "accept") return true;
          const error = new Error(CONFIG.watchAsset === "decline" ? "user rejected the request" : "wallet_watchAsset is not supported by this wallet");
          error.code = CONFIG.watchAsset === "decline" ? 4001 : 4200;
          throw error;
        }
        case "eth_sendTransaction": {
          const tx = (params && params[0]) || {};
          provider._prompts.push({ method, to: tx.to, data: tx.data });
          provider._sent.push(tx);
          if (CONFIG.rejectTransactions) {
            // 4001 is the EIP-1193 code for "user rejected"; apps are expected
            // to handle it gracefully rather than treat it as a failure.
            const error = new Error("user rejected the request");
            error.code = 4001;
            throw error;
          }
          const from = tx.from || CONFIG.address;
          if (tx.gas || tx.gasLimit) return relay("eth_sendTransaction", [{ ...tx, from }]);
          // A gas limit with headroom, as a real wallet sets one (MetaMask pads
          // its estimate by half). Relayed without one, anvil sizes the limit
          // itself, exactly, against the latest block's timestamp; when the
          // transaction then lands in a later second, a Uniswap v2 pair last
          // touched in that latest block writes its price accumulators too,
          // costing ~25k gas more than was estimated, and the swap reverts out
          // of gas.
          const estimate = BigInt(await relay("eth_estimateGas", [{ ...tx, from }]));
          return relay("eth_sendTransaction", [{ ...tx, from, gas: "0x" + ((estimate * 3n) / 2n).toString(16) }]);
        }
        default:
          return relay(method, params);
      }
    },

    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(handler);
      return provider;
    },
    removeListener(event, handler) {
      listeners.get(event)?.delete(handler);
      return provider;
    },

    /*
     * Fire a provider event, as a real wallet does when the user switches.
     *
     * A test hook, hence the underscore, and the counterpart to the listener
     * registry above -- which nothing could otherwise ring. Without it there
     * is no way to cover the case where the wallet moves to another chain
     * AFTER the app has connected, which is the common one: MetaMask returns
     * to Ethereum Mainnet on reload, and an app that only checked at connect
     * time never notices.
     *
     * No backticks anywhere in this string: the whole wallet body is a
     * template literal, so one would end it and take the rest of the file
     * with it.
     */
    _emit(event, ...args) {
      for (const handler of listeners.get(event) ?? []) handler(...args);
    },
  };

  Object.defineProperty(window, "ethereum", { value: provider, writable: false, configurable: true });

  // EIP-6963, so an app that discovers wallets by announcement rather than by
  // reading window.ethereum finds this one too.
  const detail = Object.freeze({
    info: {
      uuid: CONFIG.info.uuid,
      name: CONFIG.info.name,
      icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
      rdns: CONFIG.info.rdns,
    },
    provider,
  });
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  window.addEventListener("eip6963:requestProvider", announce);
  announce();
})();
`;
}
