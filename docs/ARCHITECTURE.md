# Architecture

spDEX is one static page and a set of contracts nobody controls. The page makes,
shows, tops up, buys for and closes auto-buy vaults. The contracts hold the
money and enforce the plan. What each part defends against is
`docs/THREAT-MODEL.md`; this page is where things live and how they fit.

## The shape

```
   apps/web (static page)                 a keeper (software anyone may run)
        │                                        │
   packages/guard                         packages/vault/src/keeper*.ts
   checks every transaction               signs only what assertKeeperMaySign allows
        │                                        │
   the person's wallet                    the keeper's own key
        │                                        │
        └──────────────► Ethereum ◄──────────────┘
              factory → vaults → Uniswap
              batcher, SPX holder registry
```

- `packages/core`: the plan's shape, a call, the Guard's refusals.
- `packages/chain`: reading Ethereum (Multicall3, the test-run through
  `eth_simulateV1`, the 10-minute average price), and the keeper's signer.
- `packages/guard`: `VaultGuard`.
- `packages/vault`: the contracts, the TypeScript generated from them, the buy
  fee, and the keeper and its report, which the app never imports.
- `packages/ui`: the skin.

`AGENTS.md`, "Layout", goes file by file.

## The app

The chain is the record. The app saves no plans, settings or history: only the
disclaimer's version, how the page looks, which wallet was picked, and a vault
being created, so a reload never makes a second one (`lib/creation.ts`).

- **The connection** (`lib/connection.ts`). The built-in service at the origins
  its key is allowlisted to, a public one everywhere else, and no setting.
  Trouble with the built-in one moves the rest of the visit to the public one.
  A transaction is read, checked and handed to the wallet over one service
  (`pin`): if that service fails on the way, nothing is sent.
- **Finding vaults** (`lib/vaultList.ts`). Every listed factory's own list, at
  one block, through Multicall3, newest 5,000 at most. This works on services
  that refuse event logs. When something couldn't be read, the page says a
  vault may be missing.
- **Amounts.** Dollars or ETH in the form; ETH in what is saved and signed. The
  dollar price is the 10-minute average of a Uniswap pool. The form keeps back
  enough ETH to close the vault later (`CLOSE_RESERVE_WEI`).
- **Terms the app chooses.** 2% price tolerance, the default community window,
  no turns, and the buy fee from `fee.ts`. Vaults are created only on the
  latest release; those of every listed release are shown, funded, bought for
  and closed.
- **Time** is the chain's: a vault judges "due" by the block a buy lands in, so
  countdowns carry the chain's clock forward.
- **Past buys** come from the vault's event logs, 20 queries at most. Where they
  are refused or go back further, the page says so; the totals come from the
  vault itself and stay right.

### The four transactions

The page offers three: create (funded in the same transaction), fund and close.
The fourth, **Buy now**, is kept in the code with no button for now. Each goes
through `sendVaultTx` (`lib/vault.ts`): the Guard checks it, then
`lib/submit.ts` asks the wallet. There is no other way out of the app, and it
asks for no other signature.

- **Checks.** Each call is compared byte for byte with a fresh encoding aimed at
  the factory the app computed, or at a vault proved by recomputing its address;
  then test-run for its effects. Row by row: `docs/THREAT-MODEL.md`, "An
  auto-buy vault".
- **Without a test-run.** One that sends ether is never signed. A close or a
  **Buy now** may be, so a service that can't test-run never keeps an owner from
  their money.
- **At the signature.** The wallet's chain is read again as it is asked to send.
  **Buy now** carries a gas floor (`KEEPER_MIN_EXECUTE_GAS_LIMIT`, 396,000),
  because an estimate on a quiet pool runs short when a trade lands first.
- **Recording a creation.** The vault is taken from the factory's
  `VaultCreated` in the receipt, or from code at the predicted address
  (`settleCreation`), never from the prediction alone.

### UI rules

Every change to the page keeps these. Comments cite them by number.

- **R1 · Green at every change.** `pnpm verify --strict` passes after every
  commit.
- **R2 · Focus never lands on money.** Nothing moves focus onto, or presses, a
  control that asks the wallet. A prompt that replaces another control takes
  focus on itself or on its Cancel.
- **R3 · Checkable text.** Every factual claim on the page can be checked
  against the code. The disclaimer's sources are listed beside its text in
  `lib/disclaimer.ts`: check them again whenever a signing path changes.
- **R4 · One copy of the chrome.** The masthead and footer are rendered once;
  only the stylesheet moves them.
- **R5 · Short copy.** One short sentence, or one line of figures. Lead with the
  number or the fact. Reasons go in the **How it works** fold.
- **R6 · Honest limits stay visible,** never only behind a tap: unaudited, and
  the 0.5 ETH cap; that nobody is obliged to make a buy; that only stopping a
  vault stops it. Costs come before every choice. An estimate says "about", and
  a figure spDEX doesn't know says "unknown", never 0.
- **R7 · No "trade".** The SPX motto is "STOP TRADING AND BELIEVE IN SOMETHING".
  The motto itself, quoted, is the one exception.
- **R8 · Original, and no claim to standing.** No wording or artwork is copied
  from spx6900.com. spDEX never calls itself, the token or anyone "official" or
  "unofficial". The disclaimer's "On an official release" (`OFFICIAL_RELEASE`)
  is the one use of the word: a copy at the address its publisher released it
  for. The SPX6900 logo in the backdrop is the community's mark, used to say
  what the page is for, never as spDEX's own, and not under the repository's
  licence (README, License).

## No contract anyone controls

A plan run by an open page stops when the page does, and a server that ran plans
would be a backend (rule 5 in `AGENTS.md`) holding people's keys or money. So a
plan is a contract that holds the plan's budget and enforces the plan itself,
and it doesn't matter who sends each buy. The caller chooses *when*, inside a
due slot, and who receives the caller's own fee; never how much, what, to
whom, or at what price. A fixed buy fee from the vault pays for each buy, to
an SPX holder or the owner for the first minutes after it falls due and to
anyone after that.

The contracts are in `packages/vault/contracts`: `SpdexDcaVault`,
`SpdexVaultFactory`, `SpdexVaultBatcher` and `SpxHolderRegistry`. They are on
mainnet since block 26,134,915 (addresses below), unchanged for good.
`docs/DESIGN.md` is their design; its numbered decisions are cited here by
number. The earlier test deployment (release id `v1`) stays on mainnet too:
the app, the keeper and the report serve every factory in `DEPLOYMENTS`, and
its source is frozen in `packages/vault/releases/v1`.

**Nobody controls them.** No owner, admin, fee, upgrade path or pause switch
anyone else holds. Any keeper, one spDEX's developers may run included,
collects each vault's buy fee on the buys it makes. A vault's terms are part
of its code and its implementation part of its proxy, so there is nothing for
us, or anyone who takes this repository over, to switch. They are
**unaudited**: whoever chooses a vault trusts their code with what they put
in, which is why every vault's budget is capped at 0.5 ETH (`MAX_FUNDING`) and
the app says so beside the form and in the footer.

### What a vault can and cannot do

A vault is one plan: buy SPX with WETH, `amountPerBuy` at a time, one buy per
slot of `interval` seconds from `startAt`, at most `maxBuys` times. Every
refusal it makes, by error name: `docs/THREAT-MODEL.md`, "An auto-buy vault".

It can:

- make at most one buy per slot, and none sooner than half an interval after
  the last, so one push of the price can't cover two slots' edges. A slot
  nobody triggers is skipped, never made up later;
- swap on its market's Uniswap v2 pair, paying the output straight to its
  owner, and refuse (`DeliveredShort`) if the owner received less than the
  pair sent;
- refuse a buy priced more than `maxSlippageBps` below its price reference;
- pay the buy fee (`keeperReward`) in WETH, never as raw ether, to the
  `rewardTo` its caller names in `execute(rewardTo)`, which may not be zero or
  the vault (`BadRewardTo`);
- take more budget (`fund`, sending back what the remaining buys and fees
  don't need), return everything (`close`, as ether, or as WETH to an owner
  that refuses ether or when unwrapping fails; callable again to sweep what
  arrives later), and hand the owner any token sent by mistake (`rescue`;
  WETH only once closed).

It cannot:

- change a term, pause, or be upgraded: `close` is the only way to stop it;
- send its money anywhere but into a buy delivered to its owner, the fee to
  the named `rewardTo`, or back to its owner;
- buy a token, or use a pair or pool, its factory did not list;
- take more than 0.5 ETH from its owner: creation refuses a budget (every buy
  plus its fee) above `MAX_FUNDING`, and `fund` stops at what the remaining
  buys need. Anyone can still send it WETH, even before it exists, and
  `close` returns that too. The cap is per vault;
- wake itself up. A plan runs only while somebody triggers it.

**The price floor.** Each buy must deliver at least `amountPerBuy` worth of
SPX at a Uniswap v3 pool's price, less `maxSlippageBps` (up to 5%; the app
always uses 2%). The price is the better, for the owner, of the pool's
10-minute average, which a swap in the buy's own block can't move, and its
price now, since an average lags a market that just fell. The pool must have
at least 10 WETH of depth behind its price (`MIN_ORACLE_DEPTH`, a harmonic
mean over the same ten minutes), checked at every buy. This floor refuses
where the app's oracle only warns, which is what rule 2 in `AGENTS.md` warns
about: whoever moves the average can make buys wait. It is the right trade
here because nobody watches these buys to read a warning, the alternative is
no floor, and what it costs the owner is skipped slots, not money.

### The community window

Without it, a due buy's fee goes to whoever calls first, in practice the
fastest searcher's bot. The community window gives SPX holders first claim on
each buy's fee, without changing who may *make* the buy or anything about it.
Who may be paid, and when, as a table: `docs/DESIGN.md`, "How a buy works";
its threats and limits: `docs/THREAT-MODEL.md`, "The community window and the
SPX holder registry".

`execute(address rewardTo)` takes one argument, who receives this buy's fee:
any two `rewardTo` values the vault accepts give byte-identical buys, only the
fee's recipient and the count below differing
(`testFuzz_anyTwoAcceptedRewardTosMakeTheSameBuy`; decision 11). Naming the
recipient lets the vault check who is paid, not who sent the transaction, so a
keeper can sign with a hot key and be paid in a cold wallet, and a batcher in
the middle hides nothing.

**When a buy falls due.** The window runs from `dueSince`, the later of
`nextBuyAt` and the start of the current slot, never from `nextBuyAt` alone,
which is already past after a missed slot (decision 10). So every slot's buy
gets its own first claim, and a window always ends inside its slot
(`testFuzz_aWindowAlwaysEndsInsideItsSlot`).

**Inside the window.** While `block.timestamp < dueSince + communityWindow`,
`rewardTo` must be the owner or an address the SPX holder registry finds
eligible, or the vault reverts `NotEligible(rewardTo, windowEndsAt)`. After
it, any address will do, and the registry is not asked
(`test_afterItsWindowABatchAsksTheRegistryNothing`). Who may send the
transaction never changes; who may be paid does. `rewardTo == owner` is
always allowed, so **Buy now** works inside the window, and anyone may
make an in-window buy by paying the fee back to the owner at their own gas
cost (`test_theOwnerMayBePaidInsideTheWindow`); such a buy isn't counted as
the community's.

**A registry that fails.** The vault asks with a low-level `STATICCALL` and a
fixed stipend (`ELIGIBILITY_GAS`, 100,000), copying back one word; only a
success answering a whole word equal to `true` counts (decision 14,
`test_aRegistryThatFailsCountsAsNotEligible`). A broken registry delays a buy
until its window ends or the owner makes it, and never touches the money. The
stipend is about nine times an honest answer from cold (decision 38), and a
buy is charged only what the answer uses.

**The window's length** is a term, `communityWindow` seconds. The factory
refuses one outside `MIN_COMMUNITY_WINDOW ≤ communityWindow ≤ min(interval /
4, MAX_COMMUNITY_WINDOW)`, 60 seconds to an hour
(`CommunityWindowOutOfRange(communityWindow, minimum, maximum)`,
`test_theFactoryHoldsTheWindowToItsBoundsToTheSecond`), and every vault has
one (decision 4). The minute keeps first claim from being nominal (five
blocks), the quarter keeps a window inside its slot, and the hour bounds the
wait for the open fallback. `MIN_INTERVAL` is 300, so every plan allows at
least 75 seconds. The app proposes 30 minutes, or a quarter of the interval
when that is shorter (decision 3).

**Turns, shipped unused.** A plan may share its window's first half out in
turns (`turnBuckets`, a term: 0, or 2 to `MAX_TURN_BUCKETS`, 64). Every
address falls in one bucket (`bucketOf`: `keccak256(address) mod k`) and each
slot draws one (`turnOf`: `keccak256(vault, slot) mod k`). Until `dueSince +
communityWindow / 2`, a `rewardTo` other than the owner must be eligible and
in that bucket, or the vault refuses `NotYourTurn(rewardTo, turn,
turnEndsAt)`. One 690 SPX moved into each bucket's address inside each buy's
own transaction can serve them all, so turns share first claims among
addresses, not necessarily holders (`docs/DESIGN.md`, "Risks and failure
modes"). The app creates every plan with none (`DEFAULT_TURN_BUCKETS`) until
decision 29 trips; then an app release, with nothing deployed, starts using
them (decision 35). A buy inside its turn costs about 1,000 gas more
(`test_whatTurnsCostABuy`). The keeper skips a vault whose turn or window its
`rewardTo` can't be paid in.

**What it records.** `windowBuys()` counts buys made inside their window and
paid to someone other than the owner, in the storage slot that already holds
`_buysDone`, `_lastBuyAt` and `_closed`, so it adds no storage write
(decision 13). `status()` returns `dueSince`, `windowEndsAt`, `turnEndsAt` and
`turn` beside the plan's progress, worked out exactly as `execute` works them
(`test_statusAgreesWithExecuteAtEveryEdge`).

**Two edges, by design.** A first buy whose window ended before its vault
existed, and a buy possible only after its window ended, are open to anyone
at once (`docs/THREAT-MODEL.md`, "The community window and the SPX holder
registry"): the contract records no creation time, which would tie a vault's
address to its block. So for a window under three minutes the app starts a
"first buy now" vault `vaultStartLead` (`120 + 60 − communityWindow` seconds,
105 for a five-minute plan) after the chain's time, leaving at least a minute
of first claim to a creation that takes two minutes to land.

**What it does not stop.** A flash borrow can meet the balance check at the
buy (decision 17), and a bot that buys 690 SPX and proves it is a community
keeper like anyone. None of this reaches the owner's money: at worst a fee
goes to someone the window was meant to keep out, as any fee after the window
may.

### Clones

Each vault is an EIP-1167 minimal proxy: 45 bytes that delegate every call to
one implementation, which the factory deploys, with the plan's terms appended
to the clone's own code (117 bytes; `libraries/VaultArgs.sol`). The registry's
address is an immutable of the implementation, the same for every clone. A
clone costs about 177,000 gas to create (`test_gas` in `Vault.t.sol`), about
29,000 of it the factory's list (below), and each call about 5,000 more.

The terms live in code because nothing can write code after deployment. There
is no initializer: the creating transaction writes the terms as it deploys the
clone, so there is nothing to call first or front-run. Each call reads them
with `EXTCODECOPY` of its own address, which under `delegatecall` is the
clone; `CODECOPY` would read the implementation, which carries no terms
(`test_codecopyReadsTheImplementationNotTheClone`). The implementation itself
refuses every call about a plan (`NotAClone`).

A clone's address comes from CREATE2, salt `keccak256(owner, nonce)`, over
code that carries the terms, so it commits to the owner and every term.
`predictVault` gives it before mining, and the Guard proves a vault is the
account's, on the plan's terms, by recomputing it. A clone made by hand runs
the same code with whatever terms its maker wrote; the app, the keeper and the
report trust only vaults a listed factory vouches for (`isVault`, or the
address recomputed from it).

### What the contracts tell the chain

The events carry what the report would otherwise need archive reads for:

- `Bought(slot, amountIn, amountOut, keeper, reward, floorOut, buyNumber,
  oracleDepth, rewardTo, dueSince)`: the floor the buy was held to (the fair
  amount is `floorOut × 10,000 / (10,000 − maxSlippageBps)`); the vault's buy
  count, so a missing log shows as a gap, which slot numbers can't; and the
  oracle pool's depth at that buy, the data that says whether
  `MIN_ORACLE_DEPTH` (10 ETH) is right (together about 900 gas a buy).
  `keeper` is the caller, an account or a batcher; `rewardTo` (indexed) and
  `dueSince` say who was paid and whether inside the window (decision 13).
- `VaultCreated(owner, vault, marketIndex, terms, funded)`, `funded` being the
  ether sent with the creation, so deposits are exact from the contracts' own
  events.
- `Proven(holder, blockNumber, balance, validUntil)`, from the registry, the
  public record of who has proven what, since it keeps no list.
- **The factory's list**: every vault it creates, append-only, read with
  `vaultCount()` and `vaultsPage(offset, limit)` (at most 1,000 a call), so a
  keeper finds vaults with no `eth_getLogs` range limits and no start block.
  It is written in the same call as `isVault`, so it is the same fact and
  gives nobody control; about 29,000 gas per creation, once.

Nothing records which frontend or keeper was used: a marker in calldata or an
event would fingerprint the people using it. `rewardTo` is no such marker; it
is who was paid.

### The market list

A plan does not name a token, a pair or a pool. The factory's constructor
takes a fixed list of markets, each a `(tokenOut, v2 pair, v3 oracle pool)`,
and a plan names an entry by index. On Ethereum, and so on the fork, the list
has one entry: SPX, traded on its Uniswap v2 pair
`0x52c77b0cb827afbad022e6d6caf2c44452edbc39`, its floor read from its 0.3%
Uniswap v3 pool `0x7c706586679af2ba6d1a9fc2da9c6af59883fdd3`.

An open choice of market caused the worst findings of the security reviews: an
empty or thin genuine v3 pool makes the floor meaningless, a pool can be made
"deepest" for the minutes in which the choice is made, and a hostile token can
trap whoever pays for a buy's gas. A fixed list closes all three. The
constructor refuses an entry unless:

- the pair is the one Uniswap v2's factory lists for WETH and the token;
- the pool is the one Uniswap v3's factory lists for WETH, the token and the
  pool's own fee tier (an imitation answers `token0` and `fee` like the real
  thing; only the factory's mapping tells them apart);
- the pool keeps at least 100 observations and has at least 10 WETH of depth;
- the pool's 10-minute average is within 2% of the pair's mid price
  (`MAX_MARKET_GAP_BPS`);
- no token appears twice.

Depth is checked again at every buy; the pool–pair agreement is not, or anyone
moving the pair in the same block could stop a vault. These checks vet
markets, not tokens: a keeper-trap token with a genuine, deep market passes
them all (`test_r5b_aKeeperTrapTokenWithGenuineMarketsPassesEveryListingCheck`),
so tokens are vetted by hand. **Another list means another factory, at
another address.** No function adds or removes a market.

### The SPX holder registry

`SpxHolderRegistry` decides one thing, asked inside a buy's community window:
may this `rewardTo` be paid? It never touches a vault's funds, holds no tokens
or ether, and has no owner, admin, setter, upgrade, list or deposit. Its only
storage is one time per address that has proven, `validUntil` (mapping slot 0,
`test_validUntilIsMappingSlotZero`).

```solidity
interface ISpxHolderRegistry {
    function prove(address holder, bytes calldata header, bytes[] calldata accountProof,
        bytes[] calldata storageProof) external returns (uint64 validUntil);
    function isEligible(address holder) external view returns (bool);
    function validUntil(address holder) external view returns (uint64);
    event Proven(address indexed holder, uint256 indexed blockNumber, uint256 balance, uint64 validUntil);
    error NotNewer(uint64 validUntil);
}
```

**Eligible** (`isEligible`) means a proof still valid through `validUntil`
(checked first, so an address that never proved costs one storage read), an
account (no code, or only an EIP-7702 delegation designator, which only its
own key can put there), and at least `MIN_SPX` held now, by SPX's `balanceOf`.

**Accounts only,** because a contract can hand what it is paid to whoever
asks, so with contracts eligible a bot with no SPX could take every window's
fee (`test_aProvenContractThatHandsOutWhatItIsPaidIsNeverEligible`; the case,
and what it costs a contract wallet: `docs/THREAT-MODEL.md`, "The community
window and the SPX holder registry"). Code is judged at the moment of the buy
(`test_eligibilityIsJudgedOnTheCodeAtTheMomentOfTheBuy`).

**`prove`** records that `holder` held at least `MIN_SPX` when a recent block
closed. Anyone may send anyone's proof; `msg.sender` appears nowhere in it
(`testFuzz_anyoneMayProveAnyHolder`), so a hot wallet can prove a cold
`rewardTo`. In order:

1. It reads the block header (RLP) for its state root, number and timestamp
   (fields 3, 8 and 11) and requires its hash to equal the block's real hash,
   read from the chain, never the caller: `BLOCKHASH` for the last 256 blocks,
   EIP-2935's history contract (`HISTORY`) for the last 8,191. Any other block
   is `UnknownBlock`; a mismatch is `WrongBlockHash`.
2. It follows `accountProof` from the state root to SPX's storage root.
3. It follows `storageProof` to the holder's balance, at
   `keccak256(abi.encode(holder, 1))`.
4. It requires at least `MIN_SPX` (`BelowMinimum`) and sets `validUntil` to the
   block's time plus `PROOF_TTL`; a proof that wouldn't move it later reverts
   `NotNewer` (decision 16), so a private relay drops it.

**The verifier is not written here.** Steps 2 and 3 use Optimism's
MIT-licensed `SecureMerkleTrie` and RLP reader, vendored under
`contracts/vendor/optimism` at tag `op-contracts/v8.0.0` (commit `f45a5ccf…`)
with only their import paths changed; its README gives each file's hash and a
command to check them, and review starts there. The registry adds only the two
value shapes it expects (`BadProofValue`).

**Which block.** The app and the keeper prove the `finalized` block, about 13
minutes old, with `BLOCKHASH` as the fallback if a hard fork moves EIP-2935
(why: decision 15).

| Constant | Value | Basis |
|---|---|---|
| `SPX` | `0xE0f63A424a4439cBE457D80E4f4b51aD25b2c56C` | A plain contract, not a proxy; 8 decimals; 1,000,000,000 supply (checked 2026-10-02) |
| `BALANCE_SLOT` | 1 | Checked against `balanceOf` for three holders (`test_theConstantsAreTheAgreedOnesAndTheSlotIsSpxsBalance`) and for every recorded proof |
| `HISTORY` | `0x0000F90827F1C53a10cb7A02335B175320002935` | EIP-2935, live on mainnet |
| `HISTORY_BLOCKS` | 8,191 | EIP-2935's reach, about 27 hours |
| `MIN_SPX` | 690 SPX (`69_000_000_000`) | Decision 1: within reach of ordinary holders (about $293 at $0.4243 on 2026-10-02); a bot can carry it too |
| `PROOF_TTL` | 30 days, from the proven block's time | Decision 2 |

All are constants. Changing one is a new registry, and with it a new factory,
which names the registry in its constructor: a new contract release.

**What it costs** (fork, pinned block, `Registry.t.sol`). `prove` about
655,000 to 685,000 gas as a transaction, once every 30 days: 520,000 to
550,000 the call, nearly all of it the vendored reader decoding nodes, and
the rest its 8 KB of calldata and the 21,000 every transaction pays; about
0.00007 ETH at 0.1 gwei. `isEligible` about 11,200 gas cold and 2,200 warm.
Inside a buy, 9,463 gas when the holder sends it; in a batch paying one
`rewardTo`, 9,006 once and 3,001 for each later buy (`WhatV2AddsGasTest`,
`BatchGas.t.sol`).

What it can't stop and what proving makes public: `docs/THREAT-MODEL.md`, "The
community window and the SPX holder registry"; why proofs and not a deposit:
decision 8.

### One address, checkable from source

Every contract is deployed through the standard deterministic deployer
(`0x4e59b44847b379578588920ca78fbf26c0b4956c`) with a fixed salt, so each
address depends only on the bytecode and the constructor's arguments. The
factory's bytecode includes the implementation's, and its arguments are WETH,
Uniswap's two factories, the market list and the registry; the batcher's one
argument is WETH. So the registry's address pins its code, the factory's pins
the implementation, the markets and the registry, and the batcher's pins its
code on any chain's WETH. For Ethereum:

| Contract | Salt preimage | Address |
|---|---|---|
| SPX holder registry | `spdex.vault.registry.v2` | `0x2c7f732a453fe0a4a65f36ac564ff16007b5610d` (block 26,134,915) |
| Factory | `spdex.vault.factory.v2` | `0xbf40f0fb41e5ee1194173545749d80c4651bac32` (block 26,134,916) |
| Vault implementation | (deployed by the factory) | `0xeba51b96621f0fce83e017c0a46330c8cde323db` (block 26,134,916) |
| Batcher | `spdex.vault.batcher.v2` | `0xd1f8327aa8398997bd88165f420412c703ebfed0` (block 26,134,918) |

Each salt is the keccak256 of its preimage. The registry goes first: the
factory refuses one with no code (`NotARegistry`). The earlier test
deployment (release id `v1`: factory
`0xe4a1410a9ee0833d41e7514306e65ad729b7199e`, block 26,100,366;
implementation `0xb32b5e1092de9596877be9b6c783c7e98b55b1c6`; batcher
`0xc5ce65451dd5fc99d08eb18440b06f2bcca3c5a0`, block 26,100,368) has vaults
whose `execute()` takes no `rewardTo` and has no window, and a batcher bound
to its factory that is paid each fee and forwards it.

Any byte changed in the registry or the vendored verifier moves the registry
and the factory; in the batcher, the batcher alone. The compiler is pinned
(solc 0.8.33), metadata hashes are off, and `via_ir` is never used (it would
move every address and gas figure), so two honest builds produce the same
bytes. `packages/vault/src/artifacts.ts` is generated from the build, and the
`contracts` stage of `pnpm verify` fails on a stale copy. Anyone can recompute
the addresses the app and the keeper trust, as anyone can check the bundle's
CID.

**Sources and releases.** A *source* is one version of the contracts' code; a
*release* is one deployment of a source, with its own constructor arguments.
`artifacts.ts` exports every source under its own prefix (`V1_*`, `V2_*`) and
as data, `SOURCES`, with `features` read from its ABIs
(`executeTakesRewardTo`, `communityWindow`, `turns`, `registry`,
`sharedBatcher`); the current source also has unprefixed names (`VAULT_ABI`,
…) for creating vaults. The app, the Guard and the keeper ask a release's
source what it can do (`featuresOf`, `packages/vault/src/releases.ts`), never
which release it is, so a release built from an existing source is one entry
in `deployments.json` and no code anywhere (decision 36).

**Frozen sources.** Before `contracts/` changes after a release built from it
reaches mainnet, that source is frozen: a verbatim copy under
`packages/vault/releases/`, a forge profile that builds it with the same
settings, and its `SOURCES` row in the build marked frozen.
`build:artifacts` refuses to write, and `--check` fails, unless every frozen
source still builds to its deployed addresses, so the app and the keeper go
on shipping its ABIs and anyone can check them. Today that is the earlier test
deployment's, `packages/vault/releases/v1`, built by forge's `v1` profile.

**Every release is listed, for good.** `packages/vault/deployments.json` is
append-only (its format and rules: `AGENTS.md`, rule 6). `artifacts.ts`
carries it as `DEPLOYMENTS`, each release with the batcher its vaults go
through, and `BATCHERS`. `build:artifacts` recomputes every entry and refuses
one that differs, so the hand-filled blocks are the only edit an entry gets.
No release is removed: the keeper and the report serve every one, so a new
release never orphans an old one's vaults. The app lists, funds, closes and
triggers vaults from every listed factory, and creates only on the latest.

**The one-time deployment.** On a chain with no code at a release's addresses,
the registry and then the factory are deployed through the deterministic
deployer (`deployRegistryCall`, `deployFactoryCall`; `deployReleaseCalls(release)`
lists a release's calls). Anyone may send them, and they land at the same
addresses whoever does. The app never does: where the latest factory is
missing it says auto-buy isn't available. `docs/RELEASE.md` has the runbook.

### The batcher

`SpdexVaultBatcher` makes many due buys in one transaction, so a keeper pays a
transaction's fixed cost once: a later buy on a busy oracle pool costs about
106,000 gas in a batch (its warm registry check included), and the batch about
152,000 once (`BatchGas.t.sol`).

- **One more caller, with no more rights.**
  `executeBatch(vaults, rewardTo, minRewards, gasPerVault)` calls each listed
  address's `execute(rewardTo)` as anyone may, and each vault checks its own
  terms and pays `rewardTo` directly, so the window check sees the real
  recipient. No owner, fee, setter, `receive`, or storage but a transient
  lock, and no WETH passes through it.
- **Bound to no factory** (decision 34). `earned` is how much `rewardTo`'s
  WETH rose during the call, which no contract in the list can inflate
  without paying it (`test_earnedIsWhatRewardToReceivedNotWhatTheVaultsClaim`).
  With no answer to trust, it needs no factory: built for WETH alone, it
  serves every release whose vaults take `rewardTo`, mixed in one batch if
  need be (`test_vaultsOfTwoFactoriesBuyInOneBatch`). It calls whatever it is
  given, at the caller's expense, so choosing vaults is the caller's job: the
  keeper lists only proven clones of listed factories, and the report counts buys only from
  `Bought` logs of vaults a listed factory vouches for.
- **WETH sent to it stays there.** It refuses itself as `rewardTo` and can't
  send WETH, so WETH sent to it, or a fee a direct caller of a vault names it
  to receive after a window, is stranded for good
  (`test_aFeeNamedToTheBatcherByADirectCallerStaysThere`). A sweep would put
  WETH back through it, so there is none.
- **Each vault gets exactly the gas the caller names**, `gasPerVault`, from
  `MIN_EXECUTE_GAS` (400,000, what the keeper sends:
  `MAX_EXECUTE_GAS_LIMIT`) to `MAX_EXECUTE_GAS` (10,000,000), so a fork that
  repriced a buy needs a new figure off chain, never a new batcher. A vault is
  attempted only while its cap after the EVM's 1/64, plus `ATTEMPT_OVERHEAD`
  (53,650), is left (460,000 at the least cap); the rest are `NotTried`, never
  failed. It copies 4 bytes of a revert and 32 of a success, so no vault can
  return-bomb it.
- **One refusal does not sink the rest.** A vault that refuses (beaten to it,
  the price moved, `rewardTo` not eligible inside its window or turn) is
  recorded (`NotTriggered(vault, reason, gasUsed)`) and the others buy. If
  none bought, the call reverts `NothingBought(reasons)`; if what it earned is
  under `minRewards`, `TooLittle`. A revert-protected relay then drops it, so a
  lost race costs nothing, and an `eth_call` of a hopeless batch says why each
  vault failed.
- **Why it is not a fee.** Rule 6 allows a payment only to the `rewardTo` the
  caller of `execute` names. The batcher passes its caller's `rewardTo` on;
  it keeps and charges nothing, and `minRewards` is a condition the caller
  puts on its own transaction.

The app never calls it. It reads the batchers' addresses only to say who made a
buy.

### The buy fee

A vault pays one thing to anyone but its owner: its `keeperReward`, which the
app calls the **buy fee**. It is fixed at creation, written into the clone's
code, and nothing can change it afterwards, spDEX included. The app proposes
it for a new vault from `packages/vault/src/fee.ts` (decision 9):

```
network part = 126,000 gas × 0.15 gwei = 0.0000189 ETH, the same for every plan
share        = 0.25% of the buy, rounded up
ceiling      = 0.69% of the buy, rounded down: the contract's own limit
buy fee      = the network part and the share, or the ceiling if that is less
```

The earlier test deployment's vaults keep the fee they were made with (the
network part at 122,000 gas and a tenth more, under the same ceiling;
`v1BuyFee`), and the keeper prices their buys by that rule.

- **0.69%** is the most a buy can pay anyone for being made, the network cost
  included: a contract constant (`MAX_REWARD_BPS` in `VaultLimits.sol`), so
  the factory refuses a higher fee whoever writes the terms, and nobody who
  makes buys or is named to be paid for them, spDEX's developers among them,
  makes more. The app's `BUY_FEE_CEILING_BPS` is read from the build, so it
  can't drift.
- **The share** (`BUY_FEE_SHARE_BPS`, 25 basis points) is what a keeper is
  paid, beyond its gas, for making someone else's buy; it grows with the buy.
  A buy pays the same inside its window as after it (decision 5). A larger
  fee is a larger prize for a bot holding 690 SPX, which the report's
  concentration figure watches. A release may change the default under the
  ceiling for plans created after it; none can pass the ceiling without a new
  factory.
- **The network part** is one batched buy's gas: 110,000 for a later buy on a
  busy oracle pool, inside its window, paid to a community keeper
  (`BATCH_PER_BUY_GAS`; measured 105,969), plus a tenth of the 160,000 a batch
  pays once (`BATCH_FIXED_GAS`, measured 151,686; `FEE_BATCH_SIZE` 10):
  `BATCHED_BUY_GAS`, 126,000. It is priced at a release constant, 0.15 gwei
  (`FEE_NETWORK_REFERENCE`, a week of mainnet fees for cheap-block and
  deadline sends, re-derived by a release when fees change regime), never the
  fee of the moment: a plan fixes its fee for life, so pricing it live would
  make two identical plans pay up to 2.2 times apart for life.
- **Where the ceiling binds.** Below about 0.0043 ETH a buy
  (`CEILING_BINDS_BELOW`) the fee is 0.69% of the buy, less than the network
  part and the share, and a keeper either pays the rest of its gas or skips
  the buy. Under about 0.00152 ETH (`CHEAP_BATCHED_BUY_THRESHOLD`) it doesn't
  cover even a batched buy at a cheap block (126,000 gas at 0.083 gwei), so
  such buys may be skipped. Under 0.000001 ETH the form refuses the plan.
- **What the fee does not cover.** Gas above 0.15 gwei comes out of the
  share. On a $69 buy a batch of ten covers its gas up to about 0.67 gwei,
  and a buy sent alone (246,552 gas, `WhatV2AddsGasTest`) up to about 0.34;
  beyond that a keeper waits, skips or pays the difference. spDEX's developers
  may run one that does; nothing obliges them, or anyone.

At ETH at $2,643.94, the network part is $0.050. A $1 buy pays $0.0069, a $5
buy $0.0345 and a $10 buy $0.069 (0.69%, the ceiling), as does every buy up to
about $11.36; above that the fee is $0.050 and 0.25% of the buy: $0.1125 on
$25 (0.45%), $0.2225 on $69 (0.33%), $0.30 on $100 (0.3%) and $1.775 on $690
(0.26%). Shares are rounded up to a whole basis point, as the app shows them.
`docs/DESIGN.md`, "The fee", compares this with what other products charged
on 2026-10-02.

**Why the fee is not mutable on chain.** Changing it would need a setter, an
admin or a proxy, which rule 6 forbids: a fee switch is something someone must
be trusted with. What an owner signed is what they pay, so "Nobody can change
it afterwards, spDEX included" is true. The flexibility lives off chain: the
default for new plans changes with a release, an IPFS CID anyone can check;
each keeper operator sets its own policy; an owner who wants a newer rate can
close and recreate, for about 270,000 gas (a close, 52,484 on the fork, and a
funded creation, 216,263), and the app offers no move of its own
(decision 27). The ceiling is the one part on chain, a constant like every
limit in `VaultLimits.sol`, because a promise about the most anyone is paid is
worth only what can't be changed.

`VaultGuard` refuses a creation whose fee is above `feeCeiling`
(`VAULT_MALFORMED`), by name and figure, before anything is sent; the factory
would too (`RewardTooLarge`). Only creations: funding, closing or triggering
an existing vault is never refused for its fee, so a later, lower ceiling
can't trap anyone.

### The keeper

A due buy happens when someone sends it: the owner's **Buy now** (their
wallet calling `execute(owner)`, the fee paid back to them), or a keeper anyone can run, `pnpm keeper` or
its Docker image (`docs/KEEPER.md`). None is promised to run, and none needs
the owner's trust: a keeper can make a buy happen or not, never happen
differently.

`packages/vault/src/keeper.ts` is one tick and `scripts/keeper.ts` the loop
around it, which holds everything a tick must not touch (files, the lease,
signals, the wall clock), so every decision is unit-tested against a scripted
endpoint. A tick:

1. reads the head, and sends nothing on one that is stale or went backwards;
2. follows the one transaction in flight: its receipt, a resend with higher
   fees, a cancel, or giving it up once its nonce is used;
3. finds new vaults in each listed factory's list, a few pages a tick, never
   through `eth_getLogs` (or reads an allowlist);
4. works out from cached terms which are due, with each one's deadline and
   community window, by the vault's own arithmetic (`dueSinceAt`,
   `communityWindowEndsAt` in `keeper-plan.ts`; in the keeper's code "window"
   alone is a buy's slot);
5. decides whether to send now: with an eligible `rewardTo`, an in-window buy
   at once at the patient tip, urgent only in the window's last 2 minutes
   (`urgentFrom`, decision 19); with an ineligible one, not before the window
   ends; otherwise at a cheap block or a deadline;
6. proves each vault it would send for the first time to be its factory's
   clone, from owner, terms and nonce (`proveClones`, `keeper-read.ts`), never
   on an endpoint's word, since the batcher calls whatever it is given;
7. reads those vaults and their prices in one Multicall3, chooses a batch
   their fees pay for, per batcher, simulates it with `eth_call` at the fee it
   will pay, drops any vault that refuses, and signs and sends it.

Eligibility is read every tick from each release with a registry
(`readHolderStatus`) and counts only while the proof is
still valid a block later; unreadable is not eligible, and a vault's owner is
eligible for that vault. A `NotEligible` refusal rests that vault until its
window ends.

- **What it signs.** One nonce manager (`keeper-send.ts`) signs only what
  `assertKeeperMaySign` allows (the list is `AGENTS.md` rule 2's), persists
  each signed transaction before broadcasting it, and holds a lease so two
  processes never sign with one key. It never prints the key.
- **Gas.** An explicit limit, never `eth_estimateGas`: 60,000, plus 127,000 a
  vault (178,000 for a first buy), plus what the batcher must have left
  before its last attempt (`minGasPerAttempt`, 460,000 at 400,000 a vault).
  An estimate finds the least gas at which the transaction doesn't revert,
  and inside a try/catch that is where later vaults quietly fail.
- **Proving, if asked to** (`SPDEX_KEEPER_PROVE=1`, decision 20): its
  `rewardTo`, with `buildHolderProof` (`registry.ts`), when it has no proof or
  five days or less left, at the patient tip with nothing else in flight. Its
  endpoint answers every figure a proof depends on, so the spending bounds run
  on the machine's clock (`PROVE_SPACING_SECONDS`): one try per five minutes,
  one proof a day, none for a day after one reverts.
- **Distrust.** A vault whose buy burned at least half its gas cap on chain
  and bought nothing is left alone for a week, or until a new batcher; an
  honest refusal it paid for rests a vault ten minutes, at most twice a slot.
- **Records.** Every decision is a JSONL record: typed fields validated and
  never redacted, free text redacted of the key and every configured URL. A
  heartbeat file feeds Docker's healthcheck, and a watchdog exits a keeper
  whose ticks stop completing.

What it earns and spends (fees against gas at the next base fee plus 12.5%,
an optional capped subsidy, a cold `rewardTo`'s runway, private orderflow and
`minRewards`) is `docs/KEEPER.md`'s, from "How it earns, and what it costs"
on.

### What the report answers

How vaults are used is answered from the chain and a keeper operator's own
logs, never from the app, which records nothing about its users (rule 4).
`pnpm keeper:report` (`src/report.ts`, run by `scripts/keeper-report.ts` or
Compose's `report` service) reads the contracts' events and the keeper's
JSONL and state through an endpoint the operator chooses, and writes CSV
tables and a `summary.json` answering twenty-one questions; its options,
files, provenance and completeness checks are `docs/KEEPER.md`'s, "The
report". It reads to `finalized` by default, gives the same files for the same
range, and leaves a figure it couldn't know empty, never zero.

Its last question, `q21`, is decision 29's concentration figure, which can
formally reopen turns among holders (decision 6). Abandoned forms, errors people saw, which frontend made a vault and who uses
the app are deliberately unknowable.

## What there is deliberately none of

- **No backend.** A vault needs no server, because a contract enforces the plan
  and whoever wants the fee sends the transaction. A keeper is software anyone
  may run, not a service the app depends on or contacts.
- **No telemetry, analytics, or error reporting** (`AGENTS.md`, rule 4). The
  built page's CSP allows connections to the two named services only, and
  `apps/web/src/no-requests.test.ts` checks the source.
- **No wallet-connection library.** The app needs a few EIP-1193 methods; a
  connector framework would add a large dependency and a relay that watches
  sessions.
- **No setting for the connection, the price tolerance or the fee.** Fewer
  choices, each explained, until people use the one thing this does.
- **No price chart.** THERE IS NO CHART.
- **No remote font, image or script.** The display faces ship with the app.

## Upgradeability

**The contracts cannot be upgraded at all,** and that is the point of them. A
vault keeps its code for good, keepers go on serving it, and closing it needs
only its owner's wallet calling `close()`; this app is not in that path. So
every change of behaviour on chain means new contracts at new addresses,
beside the old ones, never in their place, and the design keeps such changes
small and rare (decisions 34–38). What a change takes (`docs/RELEASE.md` has
the procedure):

- **Nothing deployed.** A different default fee or window, turns among holders
  once decision 29 trips (in the vault already, unused: `turnBuckets`), or a
  new gas figure for batched buys, which the batcher takes from its caller:
  an app release.
- **A batcher alone.** Bound to no factory, a fixed batcher is one more
  `batchers` entry in `deployments.json`, deployed by itself, and every
  release whose vaults take `rewardTo` goes through it.
- **A factory from the same code.** Another market list or registry is a
  release built from an existing source: a `releases` entry the build fills
  in, one deployment, and no code anywhere, since everything off chain goes by
  a source's features, not a release's name.
- **New code.** A fix to the vault, factory or registry, a new limit
  (`MAX_FUNDING`, after an audit) or a new venue is a new source: the deployed
  one frozen first ("Frozen sources", above), the new one built from
  `contracts/`, and a new contract release from it.

`deployments.json` only grows, so every earlier release's vaults run on and
are served. Nothing a fork can reprice may strand anyone's money: `close` pays
the budget as WETH if unwrapping fails (decision 37), and the registry's
stipend has about nine times the room an honest answer needs (decision 38).

A bug in the registry found after deployment cannot reach a vault's money. The
response is decision 31: `docs/THREAT-MODEL.md`, "The community window and the
SPX holder registry".

## Determinism

The rules are `AGENTS.md`'s ("Determinism rules"). Integration tests fork
mainnet at a pinned block, and `scripts/anvil-fork.mjs` asserts the fork
produced the expected block *hash* there; never move the pin to make a test
pass. The forge tests pin the same block and move time only inside their own
EVM. A fork can't prove a block it mined, so the registry's tests send real
mainnet proofs, recorded for blocks up to the pinned one.
