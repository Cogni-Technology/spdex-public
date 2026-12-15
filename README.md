# spDEX

spDEX buys SPX6900 (SPX) on a schedule and sends it straight to your own
wallet. No account, and nobody holds it for you.

You choose an amount, how often, and how many buys. One transaction creates a
**vault**, a small contract that belongs to you, and puts the ETH for the plan
in it. The vault buys SPX on Uniswap on schedule, with the page closed. You
can stop it at any time and get back whatever hasn't been spent.

## What to know first

- **The contracts are unaudited.** One vault takes at most 0.5 ETH, which
  bounds a loss; it doesn't rule one out.
- **The money goes in up front.** No card is charged each week.
- **A vault pays with ETH and can't be paused.** Stopping it is the only stop.
- **Nobody is guaranteed to make a buy.** Keepers make them for the buy fee,
  and we run one. A buy nobody makes in its slot is skipped, not made up, and its
  money stays in your vault.
- **Each buy spends the same ETH,** so its worth in dollars changes.
- SPX is a meme token and can lose all of its value.

## Fees

Each buy pays a fee from the vault to whoever makes it, or a wallet they name:
an estimate of the network cost plus 0.25% of the buy, never more than 0.69%.
The contract enforces that limit. For a short time after a buy is due, only you
or a proven holder of 690 SPX can be paid (`docs/KEEPER.md`, "Becoming a
community keeper").

You also pay Uniswap's fee inside each buy, and Ethereum's network fee for the
transactions you send yourself: starting, adding money and stopping.

## Use it

1. Open **<https://www.spdex.io>** and read the disclaimer.
2. Connect a wallet on Ethereum. On a phone, spDEX opens in your wallet app's
   own browser.
3. Set the amount in dollars or ETH, how often, and how many buys. The summary
   gives the total and the fees.
4. Press **Start auto-buy** and confirm once in your wallet.

After that the page shows your SPX, the next buy and what is left, and lets
you **Add money** or **Stop and refund**. To sell, it links to
Uniswap.

## How it keeps you safe

- **Every transaction is checked before your wallet sees it:** that it goes to
  the right contract, on the terms you chose, and that nothing else leaves your
  wallet. One that sends ETH is never signed without a test-run.
- **Nobody controls the contracts.** No owner, admin key or upgrade path.
  Nobody, spDEX's developers included, can change a vault or take what is in it.
- **No servers and no tracking.** spDEX is a static page. It reads Ethereum
  through a built-in connection, or a public one where that doesn't work. The
  footer names the one in use, which can see your IP address.
- **You don't need us.** Anyone can make a vault's buys, and you can close your
  vault without spDEX (`docs/WALKAWAY.md`).
- **You can check the build.** Anyone can rebuild it from source and compare.

What spDEX does not protect against is in `docs/THREAT-MODEL.md`. The
disclaimer has not been reviewed by a lawyer.

## Quick start

For developers. You need Node, pnpm, Foundry and an archive RPC URL
(`docs/DEVELOPMENT.md`).

```bash
pnpm install
pnpm verify                 # all checks; some skip until the fork is set up (AGENTS.md)

echo 'SPDEX_FORK_RPC_URL=https://<an archive endpoint>' >> .env.local
pnpm anvil:fork             # terminal 1: a local copy of mainnet
pnpm dev:fork               # terminal 2: the app on that copy, http://localhost:5173
pnpm dev:fund 0xYourAddress # play money on the fork
```

## Docs

| Doc | What it covers |
|---|---|
| `docs/TRY-IT.md` | A walkthrough on a local fork |
| `docs/WALKAWAY.md` | Checking your copy of spDEX, and using your vaults without it |
| `docs/KEEPER.md` | Running a keeper, and becoming a community keeper |
| `docs/ARCHITECTURE.md` | How spDEX is built |
| `docs/THREAT-MODEL.md` | What spDEX protects against, and what it doesn't |
| `docs/DESIGN.md` | How the vault contracts work, decision by decision |
| `docs/SPEC-VAULT-ONLY.md` | Why spDEX does one thing, and what was cut |
| `docs/DEVELOPMENT.md` | Setup, the fork and the tests |
| `docs/RPC-RUNBOOK.md` | The built-in connection |
| `docs/RELEASE.md` | Releasing, and deploying the contracts |
| `AGENTS.md` | Rules for changing the code, and what each check proves |

## Feedback and security

- Bugs and ideas: open an issue on GitHub. spDEX records nothing about its
  users, so issues are the only way we hear what works.
- Security problems: report them privately, as `docs/SECURITY.md` explains.
- Changing the code: start with `CONTRIBUTING.md`.

## License

AGPL-3.0-or-later.

The fonts (Orbitron, Space Mono, Bebas Neue) are under the SIL Open Font
License 1.1, each with its `OFL.txt` in `apps/web/src/assets/fonts/`. The
SPX6900 logo in the backdrop is SPX6900's mark and is not covered by the
AGPL; `apps/web/src/assets/backdrop/README.md` says how the picture was made.
