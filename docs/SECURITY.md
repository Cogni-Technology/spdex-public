# Security

## Reporting a vulnerability

Open a GitHub security advisory on this repository. Do not open a public issue
for anything that gets a transaction past the Guard that isn't what the person
asked for, that moves a vault's money, or buys with it, other than as its terms
allow, that gets the SPX holder registry to accept a proof that isn't true, or
that gets a keeper to sign what it should refuse.

There is no admin key, no treasury and no upgrade path. For the app, the
realistic impact of a finding is on people running it, and the fastest useful
outcome is a fix and a new pinned CID.

The auto-buy vault is different, and **unaudited**. Its contracts hold or move
real money, at most 0.5 ETH put in per vault, and they cannot be patched:
nobody can upgrade or pause them, us included. They have been on mainnet since
block 26,134,915 (the registry; the factory in 26,134,916, the batcher in
26,134,918), with their source verified on Sourcify and Etherscan, and they
stay there unchanged. A finding is fixed by a new contract release at new
addresses, listed beside the old in `packages/vault/deployments.json`: a new
factory, with a new registry if the finding is in the registry, or, for a
finding in the batcher alone, a new batcher, which is bound to no factory and
needs nothing else replaced. Vaults already created keep their code. Their
owners' way out is `close()`, which only the owner can call and which pays
only the owner. So for a contract finding, the useful outcome is disclosure
early enough for owners to close their vaults, then a fixed release that points
at the new addresses.

A finding in the registry alone can cost community-window fees, paid to the
wrong address or waiting out their windows, never a vault's funds. The
response is fixed in advance: the app keeps creating vaults, and the fix ships as a new contract
release (`docs/THREAT-MODEL.md`, "The community window and the SPX holder
registry"; `docs/DESIGN.md`, decision 31).

## Bug bounty: paid in credit

Findings are rewarded with credit, not money. The first private report of a
finding that this page counts as a vulnerability is credited in this file once
it is confirmed, with a failing test or a reproduction ("Before you report,
try to prove it", below), and in the release notes of the release that fixes
it: under the name, pseudonym or handle the reporter chooses, or not at all if
they prefer. It is not paid in money because there is nothing to pay it from:
spDEX has no treasury and takes no fee, and its contracts hold nothing but
their users' own money.

In scope, most important first:

1. **The SPX holder registry**, `0x2c7f732a453fe0a4a65f36ac564ff16007b5610d`
   (`packages/vault/contracts/SpxHolderRegistry.sol`), and the Merkle-Patricia
   verifier it vendors (`packages/vault/contracts/vendor/optimism`): any way to
   have it record a proof that isn't true, or find an address eligible that
   shouldn't be. It is the most complex piece of the contracts, and where
   review starts.
2. **The vault factory**, `0xbf40f0fb41e5ee1194173545749d80c4651bac32`; **the
   vault implementation** it created, which every vault is a clone of,
   `0xeba51b96621f0fce83e017c0a46330c8cde323db`; and **the shared batcher**,
   `0xd1f8327aa8398997bd88165f420412c703ebfed0` (all in
   `packages/vault/contracts`). Above all the community window and `rewardTo`,
   which decide what a buy pays and to whom.
3. **The Guard, the keeper's signing rules and the app**, as listed under
   "What counts as a vulnerability".

The contracts' review before release was self-review, the strict gate
(`pnpm verify --strict`) and fuzzing; an outside review or audit is welcome,
not required. That is why the app says "unaudited" on the form, in the disclaimer
and in the footer, and why the 0.5 ETH cap stays.

Credited so far: none.

## What counts as a vulnerability

Nothing the app asks a wallet to send gets there until the Guard has checked that
it does what the person asked. So a vulnerability is anything that **breaks that
check**:

- A transaction that reaches the wallet without a Guard verdict, or that is none
  of the four the app makes: create, fund, close, Buy now.
- Any other signature the app asks for: a message, typed data, an approval.
- A transaction the Guard marks `verified` whose simulated effects do not match
  its intent: wrong recipient, more spent than agreed, an undeclared approval.
- A path that treats `unverified` as `verified`, or that signs one that sends
  ether without a simulation.
- One transaction read, checked and handed to the wallet over two different
  services.
- Any request before the disclaimer is accepted, or to anyone but the two
  services the build names and what the person opened by name.
- A reload while a vault is being created leading the app to make a second one.
- A release build that is not reproducible from its source.

Vaults add contracts that hold money on chain, so these count too, and they
matter most, because a deployed vault cannot be fixed:

- A vault's WETH or ether leaving it other than in a buy delivered to its
  owner, the fixed buy fee to the `rewardTo` its caller named, or a `close` or
  `rescue` paying its owner. That includes anyone but the owner funding,
  closing or rescuing.
- A buy that breaks the vault's terms: before `startAt`, twice in one window
  or sooner than half an interval after the last, past `maxBuys`, more than
  `amountPerBuy`, delivered to anyone but the owner, delivering less than the
  floor, or made while the oracle pool's depth is under `MIN_ORACLE_DEPTH`.
- More than `MAX_FUNDING` taken from an owner into one plan, through
  `createVault` or `fund`.
- A vault the factory vouches for (`isVault`) on a market it did not list, or
  on terms other than the ones its `VaultCreated` event and its address commit
  to; a clone that can exist without its terms, or be initialised by someone
  else; or a call to the implementation that changes any clone.
- A vault its owner cannot close, whose `close` strands what it holds, or
  whose `close` fails, for any reason but its caller not being the owner,
  while it holds anything.
- A buy inside its community window that pays a `rewardTo` that is neither
  the vault's owner nor eligible in the registry; two `rewardTo` values the
  vault accepts that make different buys (any difference but who is paid the
  fee and whether `windowBuys` counts it); a registry that fails, by
  reverting, running out of gas or answering anything but `true`, making a buy
  wait past its community window or refusing the owner's `execute(owner)`; or
  a vault the factory vouches for whose community window is outside the
  factory's bounds.
- A vault paying a `rewardTo` inside the first half of a window of a plan with
  turns when it is not in that slot's bucket, or refusing one that is.
- The SPX holder registry recording a proof that isn't true: an address that
  did not hold 690 SPX at the end of the proven block; a block that is not the
  chain's, or more than 8,191 back; a header whose hash is not that block's;
  a value read from another contract or slot than SPX's balance of that
  holder.
- The registry setting `validUntil` to anything but the proven block's time
  plus 30 days, or moving it earlier; answering `isEligible` true for an
  address whose proof has lapsed, that holds under 690 SPX at that moment, or
  that has code other than an EIP-7702 delegation designator; or holding or
  moving any value, or writing anything but `validUntil`.
- The batcher having any vault pay anyone but the `rewardTo` its caller named,
  reporting as `earned` anything but the rise in `rewardTo`'s WETH during the
  call, giving an attempt more or less than the `gasPerVault` its caller
  named, or ever moving WETH. (It calls whatever its caller lists by design;
  that the keeper lets something that isn't a listed factory's vault into a batch
  is a finding against it.)
- The keeper signing anything `assertKeeperMaySign` should refuse (anything
  but `executeBatch` to a listed batcher paying the configured `rewardTo`, a
  listed batcher's deployment, a 0-value cancel to itself, a WETH unwrap when
  it is its own `rewardTo`, or, with `SPDEX_KEEPER_PROVE=1` only, a 0-value
  `prove` to a listed registry for the configured `rewardTo`), burning its gas
  on one vault again and again, or exposing its key.
- A keeper log, heartbeat or report output containing the keeper's key, a
  configured endpoint URL, or a secret segment of one.
- A vault transaction the Guard marks `verified` whose simulated effects do not
  match its intent: another factory, owner, market or terms; funding someone
  else's vault or more than it needs; a close that pays anyone else; a
  **Buy now** that pays its fee to anyone but the vault's owner; or a creation or
  funding that sends ether without a simulation.
- A vault creation the app composes with a buy fee above the 0.69% ceiling
  that the Guard does not refuse, or a vault the factory creates that pays
  more than 0.69% of a buy.
- A registry, factory or batcher address in `packages/vault/src/artifacts.ts`
  that a build from source does not reproduce; a frozen source no longer
  building to the addresses deployed from it; or a released entry in
  `packages/vault/deployments.json` changed or removed.
- The app listing a vault as the connected wallet's when it is not, or one no
  listed factory made.

Things that are **not** vulnerabilities, because they are stated limits rather
than failures (`docs/THREAT-MODEL.md` has the reasoning):

- A malicious token contract that moves balances without logging them.
- An RPC endpoint that lies about simulation results.
- Price risk on a buy made within its terms, at a poor price included.
- Code already running on spDEX's page, a malicious extension for instance.
  A way for an attacker to get code running there (an XSS in spDEX, say) *is*
  a vulnerability; what such code can then do is not a second one.
- The same auto-buy started in two browsers making two vaults. Each is its own
  transaction, confirmed in the wallet.
- Vault buys nobody triggered. No keeper is promised, and a buy's fee, never
  above 0.69%, may not cover its network cost unless a keeper batches it at a
  cheap block.
- A keeper, spDEX's developers' included, collecting the buy fee on the buys
  it triggers, inside community windows too once its `rewardTo` is proven,
  like any community keeper's. That is the fee's purpose, and it was fixed
  when the vault was created.
- SPX borrowed within a transaction, from Uniswap v4 for no fee, meeting the
  registry's balance check at the moment of a buy. A proof still needs SPX
  really held when a block closed (`docs/THREAT-MODEL.md`, "The community
  window and the SPX holder registry").
- A bot that buys 690 SPX, proves it and wins community-window buys. The
  registry filters for accounts that held SPX recently, not for people;
  `pnpm keeper:report` publishes how concentrated those wins are.
- Community keepers racing, or outbidding one another, for the same buys.
- A `Proven` event saying, for good, that an address held 690 SPX, and a
  keeper's buys linking its `rewardTo` to the key that sends them. Both are
  public by design (`docs/KEEPER.md`, "Becoming a community keeper").
- SPX held in a contract (a Safe, a smart account) not making that contract
  eligible. Only accounts can be: a contract can hand what it is paid to
  whoever asks.
- Anyone making a buy inside its community window by paying the fee back to
  the vault's owner, or to a proven address it does not control. The sender
  gains nothing; the buy is the one the terms allow.
- Buys waiting out their community windows when no eligible keeper is online.
  A plan's first buy whose community window ended before the vault was mined,
  and a buy that becomes possible only after its community window (an overdue
  vault topped up), being open to anyone at once.
- WETH sent to the batcher, or a fee a direct caller names it to receive,
  staying there. It has no way to send WETH, and a batch never pays it.
- A public batch copied from the mempool, raced, or sandwiched within each
  vault's allowance, and a keeper losing gas to it. Private orderflow is the
  remedy, and the keeper warns without it.
- A keeper choosing when a due buy happens, or sandwiching it, as long as the
  owner still receives at least the floor: the pool's price less the plan's
  allowance.
- Vault buys refused for a while by someone moving the oracle pool's average,
  or one buy refused by someone pushing the pool's price now around it (about
  0.0045 ETH each at the pinned block), by liquidity leaving the pool, or by
  the pool and pair drifting apart. The buys wait and no money moves.
- The factory's one-time deployment made to revert by someone moving SPX's
  pair in the same block. It costs them the pair's fee both ways, and sending
  it again succeeds.
- A vault holding more than 0.5 ETH because someone sent it WETH. The cap
  limits what the owner can put in; `close` returns the rest too.
- The app missing a vault, or past buys, because its service hides or refuses
  them. One service's word is all the app has; `docs/WALKAWAY.md` finds and closes
  a vault without it. (Missing one with an honest service would be a finding.)

## Before you report, try to prove it

The threat model's claims are tests: the Guard's in `redteam`; the keeper's (what
it will sign, what its logs may contain) in `unit`; and the contracts' in
`contracts`. If you think you have found a hole, the fastest way to show it is
a failing one:

```bash
pnpm verify --strict
```

`packages/guard/test/redteam` holds what a lying service or a bug in the app would
put in front of the Guard, which must refuse every one; `apps/web/test/redteam`
holds the app to one way of sending. A new case that survives the Guard is a
complete bug report on its own, and the most useful form one can take.

For the keeper, a failing unit test beside `packages/vault/src/keeper-send.ts`
(what it signs) or `keeper-log.ts` (what it writes) is the equivalent.

For the contracts, the same goes for a forge test in
`packages/vault/test/forge`. Those tests fork mainnet at the pinned block from
the archive endpoint in `SPDEX_FORK_RPC_URL`, and can move time with
`vm.warp`, so any sequence of blocks can be replayed. `Review1.t.sol` and
`Review5b0.t.sol` hold the reviews' attacks, and `Batcher.t.sol` the
batcher's; they are the models to copy. For the registry, `Registry.t.sol`
proves real holders from proofs recorded from mainnet
(`packages/vault/test/fixtures/proofs`; `scripts/record-proofs.mjs` records
more, for any holder and block, from the same archive endpoint), and holds the
false and fuzzed ones; `Holder.t.sol` runs the real registry inside vaults and
batches, `Window.t.sol` the community window's edges to the second, and
`FlashBorrow.t.sol` the borrow from Uniswap v4:

```bash
pnpm verify --only=contracts                 # the artifacts check, then every forge test
node packages/vault/scripts/forge.mjs test -vv   # the forge tests alone, with their logs
```

## Supply chain

The app is a static bundle with a reproducible build: two builds from the same
source produce the same IPFS address, which the `reproducible` stage checks. If
you are running a pinned CID you verified yourself, no future release, ours or
anyone's, can reach you without you choosing it.

Verify a published release against its source with:

```bash
pnpm build:release && pnpm ipfs:cid
```

See `docs/IPFS-RELEASE.md`.

## Scope

Ethereum mainnet, the app in `apps/web`, and the packages in this repository: the
vault contracts in `packages/vault/contracts` (the batcher and
the SPX holder registry included), the keeper and its report, and the Docker
image in `docker/keeper`. So is the proof verifier vendored in
`packages/vault/contracts/vendor/optimism`, as the registry uses it. A flaw in
that library itself is Optimism's as well, whose portal proves every
withdrawal from its chain with it: report it to them too. A vault made by hand
outside the factory is not in scope, because nothing vouches for its terms and
neither the app, the keeper nor the batcher trusts one.
