# Trying spDEX with play money

On a local copy of Ethereum, with a real wallet. Nothing here is worth
anything or touches mainnet. You need the setup in `docs/DEVELOPMENT.md`.

## Start it

```bash
pnpm anvil:fork                 # terminal 1: the fork, which checks its own block hash
pnpm dev:fork                   # terminal 2: the app on it, http://localhost:5173
pnpm dev:fund 0xYourAddress     # terminal 3: play ETH for your wallet's address
```

Use an ordinary address of your own. anvil's well-known test accounts carry a
delegation on mainnet that forwards any ether sent to them.

## Point your wallet at the fork

Press **Connect wallet**. If the wallet is on another network, the page offers
to add the fork and switch to it. To add it by hand:

| | |
|---|---|
| RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `690069` |
| Currency | ETH |

The fork's ID is its own, so a transaction signed for it can't be replayed on
Ethereum. Some wallets refuse or warn about a plain HTTP address; on
`127.0.0.1` that is expected.

## Make an auto-buy

1. Keep the defaults, or type an amount in dollars, choose how often, and
   drag the bar for how many buys. The total is under it; the fees are in
   **Details**.
2. Press **Start auto-buy** and confirm. One transaction creates the vault and
   funds it.
3. The first buy is due at once. A keeper makes it, so none happens on your fork
   unless you run one there (`docs/KEEPER.md`).
4. Press **Stop and refund**, then confirm. Everything not spent comes back as
   ETH.

Reload the page at any point: your vaults are found again from the chain.

Time on the fork runs with the clock, so a weekly plan's second buy is a week
away. No test or walkthrough moves the shared fork's clock.

## Watch a keeper make the buy

With a vault due and the page closed:

```bash
SPDEX_KEEPER_RPC_URL=http://127.0.0.1:8545 \
SPDEX_KEEPER_VAULTS=0xYourVault \
SPDEX_KEEPER_REWARD_TO=0xYourAddress \
SPDEX_KEEPER_CONFIRMATIONS=1 SPDEX_KEEPER_MAX_HEAD_LAG_SECONDS=0 \
pnpm keeper --once
```

It needs a key with a little of the fork's ether: `docs/KEEPER.md`, "Trying it
on the local fork". Paying you, the owner, is what lets it buy inside the
community window; a fresh address has to wait the window out.

## Start again

Stop `pnpm anvil:fork` and start it again: the chain goes back to the pinned
block. Then clear the fork's activity in your wallet (in MetaMask: Settings →
Advanced → Clear activity tab data), or it goes on counting from the old
transactions and the next one never lands.

## What this can't show

Real fees, a busy mempool, the built-in connection, and other people's
keepers. `docs/MAINNET-SMOKE.md` covers some of that on Ethereum.
