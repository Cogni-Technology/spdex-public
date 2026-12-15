# Spec: spDEX is an auto-buy app

Status: approved by the owner, 2026-12-15, and being built. It replaces the earlier
draft, which kept one-time swaps and is in the archive branch.

## 1. The decision

spDEX does one thing: it buys SPX on a schedule, straight to your own wallet,
with no account.

Everything else goes until people use that. Decided by the owner on 2026-12-15:

- The first audience is SPX holders who already have a wallet.
- One-time swaps are removed.
- Privy stays declined. The passkey wallet waits for an outside review.
- The app uses a built-in connection. At first nobody is asked to choose one,
  and there is no setting for it.

**Why.** The current factory has one vault, made on 2026-10-07. It made its
last buy on 2026-10-16. Features did not bring users.

**Why not just use an exchange?** Kraken sells recurring SPX buys, at 1% plus a
spread. So "automatic" is not the pitch. The pitch is: the SPX lands in your own
wallet, nobody holds it for you, there is no account, and the buy fee is at most
0.69%.

**What it costs people**, said in the app and not hidden:

- The contract is unaudited. The 0.5 ETH cap bounds the loss; it doesn't remove it.
- The money goes in up front. No card is charged each week.
- A vault pays with ETH only, and can't be paused. Closing it is the only stop.
- Nobody is guaranteed to make a buy. In practice our keeper does.

## 2. What people see

One page, in the existing skin, built for a phone first.

**Set up**

1. Choose an amount in dollars ($5 at the least, about where a buy's fee
   pays for sending it on an ordinary day) and how often (daily, weekly, or
   monthly, which is every 30 days). Then drag the bar for how many buys, which
   sets the total. It starts at 14 daily, 12 weekly or 6 monthly buys, runs to
   60, 24 or 12, and ends sooner where the vault is full. The default is $25
   every week.
2. Connect wallet. The disclaimer comes before any of this on a first visit, and
   nothing is read until it is continued past.
3. Over the bar: how many buys. Under it: the total in dollars, that fees are
   included, and the date of the last buy. The ETH figure the wallet will name, the
   fees and the other risks are in one fold. (Changed 2026-12-15 on the owner's review:
   the first form was too cluttered.)
4. Press **Start auto-buy**. The wallet asks once: one transaction creates and
   funds the vault.

The first buy is due at once. A keeper makes it.

**Home**, once a vault exists

- SPX in the wallet, and its value.
- Next buy, buys done and left, ETH left.
- Past buys. The public connection refuses old event logs; there, show the
  vault's own totals and say the list isn't available.
- No **Buy now** to start with: keepers make every buy (the owner's review,
  2026-12-15). A buy an hour late says so on the card.
- **Add money**, when a vault holds less than its plan needs.
- **Stop and refund**, which closes the vault.
- A link to sell SPX on Uniswap. spDEX doesn't sell.

**Details that matter**

- Amounts are typed and shown in dollars. The plan signed is in ETH, set at the
  price when it is started, and the fold says so: each buy spends the same ETH, not the same dollars.
- The form says how many buys fit under the cap. At $1,394 an ETH (2026-12-15)
  0.5 ETH is about $697, or 27 buys of $25.
- The form leaves ETH in the wallet to close the vault later: 53,000 gas at
  10 gwei, about 0.0005 ETH. No reserve was found in today's form.
- Someone short of ETH sees their address, a QR code and the plain MoonPay link.
- Vaults from both listed factories still show, and can be closed.

## 3. The connection

There is no chooser, no setting, and no field for an address.

| Where the app is opened | What it uses |
|---|---|
| An origin the built-in key allows | The built-in connection |
| Anywhere else: an IPFS gateway, a copy | The public service the build names |
| The built-in connection refuses or is down | The public service, for the rest of the visit |

- The footer names the one in use, and says it can see your IP address.
- The disclaimer names both. Nothing is read until it is accepted. Its
  third-party section changes, so it gets a new version and is shown again.
- A switch never happens in the middle of a transaction. After one, the plan is
  read and checked again before anything can be signed.
- If neither answers, the app says so, and that vaults keep their rules and
  their money. `WALKAWAY.md` gets the steps to close a vault without the app.
- A connection saved by an older release is ignored.
- Developers set `VITE_SPDEX_DEFAULT_RPC_URL`. The browser tests point it at the fork.

**What we give up.** A person can't use their own node without building the app,
and can't compare two services. One service's word is all the app has. The
Guard still computes the factory and vault addresses itself, so a service that
lies can't choose where the money goes. The threat model must say all this.

**Checked 2026-12-15:** the public service (`ethereum-rpc.publicnode.com`)
answered `eth_simulateV1`, which creating a vault needs. `.env.defaults` says it
doesn't; correct that. It refused event logs from the factory's first block.

## 4. Rule changes

`AGENTS.md` changes in the same commits as the code, not before. Approved text:

**Rule 4**, replacing "the connection the person chose" and its first bullet:

> Every request goes to the release's built-in connection or the public service
> it falls back to, both named in the disclaimer and in the footer, or to a
> wallet or on-ramp the person opened with a button that names it. Nothing is
> read before the disclaimer is accepted. The app adds no third service without
> a change to this rule.

The ban on telemetry, analytics and error reporting stays as it is.

**Rule 2**, reduced to:

> Every transaction reaches the signer through `VaultGuard`: create, fund,
> close, and Buy now. One that sends ether is never signed `unverified`.

The keeper's paragraph (`assertKeeperMaySign`) stays. The swap, tip, OTC,
scheduled-buy, Auto-Heal, passkey, batch, `prove` and second-opinion parts go.

**Rules 1 and 3** go with the modules they govern.

**Rules 5 and 6** don't change.

## 5. What goes and what stays

The full app is saved outside this repository. Earlier releases are in its history.

**Goes**

- One-time swaps, and with them `packages/router`, `packages/host`,
  `packages/module-sdk`, all of `modules/`, Permit2, private sending, and the
  swap, tip, OTC and scheduled-buy Guards.
- Auto-buy confirmed in a tab, Auto-Heal, OTC, tips, the passkey wallet.
- Simple and Expert views, the tiles, the tour, Markets, Collective DCA, Help
  run the network, Community keeping, the second opinion.
- Records and CSV, "I bought" cards, calendar files, notifications, settings
  links and import, the 16 other currencies.

**Stays**

- `packages/vault`: contracts, addresses, `deployments.json`, keeper, report.
- `VaultGuard` and its red-team tests. It imports nothing from the other Guards.
- Wallet picker, phone wallet links, QR code, MoonPay link, "Show SPX in my wallet".
- The skin (`packages/ui`), the disclaimer, reproducible builds.

**Contracts don't change.** Community windows, the holder registry and the
shared batcher are on chain and the keeper uses them. The app just stops
showing them, apart from saying who is paid the buy fee.

## 6. How to build it

Build a new, small `apps/web` from the vault code, rather than unpicking the old
one. `apps/web` has about 64,000 lines outside its tests, and 107 files
mention the features being removed.

- Start from `lib/dca/vault.ts` (reads and the four transactions), the vault
  half of `form.ts` and `vaultCopy.ts`, and the wallet, fee, submit and
  simulation files.
- Cut their ties to the tile, currency, tab-runner and ledger files. Importing
  `VaultCard.tsx` today pulls in 56 files.
- Write the page, the form and the home fresh, with the existing components.
- Keep no settings file. The chain is the record: find vaults by owner, from
  the factories' own lists (as built: every service answers those, and not logs).
- Keep the saved record of a vault being created, so a reload during creation
  doesn't lead to a second one.
- Old browser storage is left alone and unread. Someone with a tab-confirmed
  plan gets one notice: it will not buy again, and here is how to start a vault.

**The gate** loses `conformance` and `parity`, which only test modules. The
other stages stay. `--strict` must be green before a release.

**Tests to have:** create, fund and close at phone size (390 × 844) on
the fork; a vault from each factory shown and closed; the fall-back to the
public service; no request before the disclaimer; the ETH left for closing; a
reload during creation.

**Docs:** most of `docs/` describes removed features. Delete
`WRITING-MODULES.md` and `UNISWAP-V4.md`; cut the rest to what is left.

## 7. The keeper

Reliability matters more than cost.

- **Holder proof, read on chain 2026-12-15:** valid to 2026-12-25 23:57 UTC, and
  `isEligible` is true. With `SPDEX_KEEPER_PROVE=1` the keeper renews in the
  last five days, so from 2026-12-20. Check again on the 21st.
- **Not known:** whether the keeper is running. The chain can't show that while
  no vault has a buy due.
- **Cost:** the ten buys so far lost about 0.000027 ETH each, $0.04 at today's
  price, or $2 a year for a weekly plan. Network fees spike: in 168 base-fee
  samples over two weeks the median was 0.17 gwei, one in ten was above 1.2, and
  the highest was 142.
- **Set** `SPDEX_KEEPER_MAX_LOSS_PER_BUY_ETH`: at its default of 0 the keeper
  skips buys that don't pay. Set daily caps, and alerts on `windows_missed_24h`,
  `low_balance` and `subsidy_exhausted`.

## 8. Is there demand?

Vaults are public, so this needs no telemetry.

- **Before release:** three SPX holders who haven't used spDEX set up, read and
  close a vault on their own phones, unhelped. Each can say that the contract is
  unaudited and that only closing stops it.
- **Goal, proposed:** within 30 days of release, 10 funded vaults from people we
  don't know, with at least 5 still open after four buys.
- **If met:** commission the outside reviews, contracts and passkey wallet, then
  look at card payments and letting people choose a connection again.
- **If missed:** build nothing more. Ask holders why.

## 9. Order of work

1. ~~Archive the full app and check it.~~ Done 2026-12-15.
2. ~~The new app: connection, wallet, form, home. With it, rule 4.~~ Done.
3. ~~Delete the old app code, then the packages and modules nothing uses. With
   them, rules 1, 2 and 3.~~ Done.
4. ~~Cut the docs and the gate.~~ Done.
5. Strict gate, keeper check, phone test, release.

## 10. Still open

Approved 2026-12-15: the rule text in section 4, and removing the second opinion
along with the connection setting.

1. The goal in section 8.
2. The keeper's loss per buy and daily cap, and who pays. Needed before release.
