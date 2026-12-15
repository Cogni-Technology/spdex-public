# Threat model

What spDEX defends against, what it does not, and how to tell which is which.

## The assets

1. **The person's wallet.** Everything they hold, not only what they put in a
   plan.
2. **A vault's budget.** On chain, in neither spDEX nor the browser: at most
   0.5 ETH put in per vault, spent only by buys on the terms and buy fee fixed
   at creation, returned only to the owner.
3. **The person's intent.** The amount, schedule and token they were shown.
4. **A keeper operator's key and earnings.** A hot key with ether for gas, and
   buy fees paid to an address the operator chooses. A community keeper's paid
   address also holds the 690 SPX that makes it eligible, and its proof says so
   in public.

## The trust boundaries

```
  one of two connections            the page                    the person's wallet
  (may lie, lag or fail)   ──────►  builds one of four    ──►   shows it and signs,
                                    transactions, and           or doesn't
                                    VaultGuard checks it
                                                                       │
  anyone at all ─────────────────────────────────────────►  factory and vaults
  (a keeper, a bot, a stranger)                             (trust nobody who calls)
```

Two lines matter. The Guard stands between everything the page read and the
wallet. The contracts stand between a vault's money and everyone, the page
included.

## Adversaries, and what stops them

### A malicious RPC endpoint

One service's word is all the app has. Nobody is asked to choose it, and there is
no second service to compare with. It can lie about state, so it can lie about a
test-run.

- It **cannot** sign, cause a signature, change a vault's terms, or send a
  vault's money anywhere.
- It **cannot** choose where the money goes. The Guard computes the factory's
  address from its code, and a vault's from its owner, terms and nonce, and
  never takes one from a read.
- It **can** lose a new vault's ether: one that says the factory exists on a
  chain where it doesn't, and fakes the test-run, could have ether sent to an
  address with no code. On Ethereum the factory is there, so this needs a wallet
  on another chain, and the wallet is asked its chain before it signs.
- It **can** make a dollar amount come to the wrong ETH amount, since it answers
  the price. The ETH figures in the summary and in the wallet are the check.
- It **can** hide a vault, or show wrong progress, balances or dates ("Finding a
  vault again").
- It **can** refuse to work. Trouble with the built-in service moves the visit
  to the public one; if neither answers, the page says so. A close or a **Buy
  now** can be signed without a test-run.
- It **supplies the tip** suggested to the wallet, held between 0.05 and 0.5 gwei
  (`lib/fees.ts`). The wallet shows the fee, and its user can change it.
- It **sees** the person's IP address and wallet address, and can link them.

A transaction is read, checked and handed to the wallet over one service
(`Connection.pin`), so a switch can't mix one service's check with another's
figures. The footer names the service in use, and the disclaimer names both
before anything is read. The answer to "how do I not trust either" is to build
the app with your own node.

On a phone, the link into a wallet app carries the form and, for ten minutes,
that this version of the disclaimer was accepted (`lib/handoff.ts`). Someone
could craft such a link to fill in the form or skip the disclaimer. It can't
send anything: the Guard and the wallet still stand between the form and money.
The wallet maker's link domain sees the plan, and no account.

### The wallet, and which one answers

Any extension can announce itself as a wallet (EIP-6963), under any name. With
several, the page asks which to use and never picks one. A site can't tell a fake
one from a real one: install only wallets you trust. The page asks a wallet for
four kinds of transaction and for no signature of anything else, so any other
request that seems to come from spDEX isn't from this app.

### An auto-buy vault

A vault plan buys with no spDEX page open, triggered by whoever sends the
transaction and paid from a contract holding the plan's budget. So the
question is what anyone can make that contract do. The contracts are
`packages/vault/contracts/SpdexDcaVault.sol`, `SpdexVaultFactory.sol`,
`SpdexVaultBatcher.sol` ("The batcher") and `SpxHolderRegistry.sol` ("The
community window and the SPX holder registry"), on mainnet and unchangeable.
Their headers carry the full reasoning; this section summarises it with the
reviews' measured figures. **None of them has been audited.** The earlier
test deployment (release `v1` in `packages/vault/deployments.json`, every
vault of it finished or closed) is still served by the app, the keeper and the
report; its vaults' `execute()` takes no `rewardTo` and pays whoever calls,
with no community window.

The vault trusts nobody who calls it. Its terms (market, amount per buy,
interval, number of buys, start, buy fee, price tolerance, community window)
are written into its code at creation, beside its owner, and never change.
Whoever calls `execute(rewardTo)` chooses the moment, inside a due slot (one
`interval` of the plan, at most one buy), and who is paid the buy fee; nothing
about the buy. There is no admin, upgrade, pause switch anyone else holds, or
fee but the buy fee.

On chain, whoever calls:

| It tries to | It is stopped by |
|---|---|
| Buy before the plan starts | `NotStarted` |
| Buy twice in one slot, or twice in a row across a slot's edge | `TooSoon`: one buy per slot, and none sooner than half an interval after the last |
| Make up missed slots in a burst | `TooSoon`: the next buy is counted from the last one made, so a slot nobody triggered is gone |
| Buy after the plan's last buy | `NoBuysLeft` |
| Buy when the vault holds less than one buy and its buy fee | `InsufficientBalance` |
| Buy at a poor price, through a sandwich or a pair pushed off the market | `PriceBelowFloor`: the owner must receive at least `amountPerBuy` at the pool's price (the better of its 10-minute average and its price now) less `maxSlippageBps` |
| Buy while the price reference is cheap to move | `OracleTooThin`: the pool needs at least 10 WETH of harmonic-mean depth over the ten minutes, checked at every buy |
| Send the tokens bought anywhere but the owner | Impossible by construction: the swap pays the owner written into the vault's code. `execute`'s one argument, `rewardTo`, names only who receives the buy fee: for any two `rewardTo` the vault accepts, the buy is the same byte for byte, its amount out, floor, slot and `buyNumber` included (`testFuzz_anyTwoAcceptedRewardTosMakeTheSameBuy`) |
| Deliver less than the pair sent, as a fee-on-transfer or lying token would | `DeliveredShort` |
| Call back into the vault mid-buy, from a token, the pair, an owner contract or a keeper contract | `Reentrancy`: one lock covers every function that changes state |
| Fund, close or rescue someone else's vault | `Unauthorized` |
| Put more into a plan than it can spend | Creation refuses more than the budget (`FundingExceedsNeed`). `fund` keeps only what the remaining buys and their fees need, sends the rest back, and refuses once nothing more is needed (`FullyFunded`) |
| Put more than 0.5 ETH into a plan | `FundingCapExceeded`: the budget, every buy plus its buy fee, may not exceed `MAX_FUNDING` |
| Take the budget out as WETH while the plan runs | `WethLockedUntilClosed`: `close` is the way back |
| Fund a closed vault, or buy from one | `VaultClosed` |
| Use the implementation as if it were a vault | `NotAClone` |
| Name a token, pair or pool the factory did not list | There is no parameter for one. A plan names a market by index, and an index off the list is `UnknownMarket` |
| Create a plan out of bounds: no amount, an interval under five minutes, an allowance over 5%, a buy fee over 10% of a buy, a start more than a year away | `AmountOutOfRange`, `IntervalOutOfRange`, `BuysOutOfRange`, `SlippageOutOfRange`, `RewardTooLarge`, `StartOutOfRange` |
| Raise a vault's buy fee after it was created, or charge one it did not sign | Impossible by construction: the fee is written into the clone's code, and the only payment a buy makes besides the owner's tokens is that fee, to the `rewardTo` its caller names |
| Front-run a new vault's setup | There is no setup to front-run. The creating transaction writes the terms as it deploys the clone, and there is no initializer |
| Run code of the keeper's choosing when the buy fee is paid | The fee is a WETH transfer, never a raw ether call. The vault asks the registry with `STATICCALL`, which can change nothing, before anything moves |
| Be paid inside a buy's community window while being neither the owner nor an eligible SPX holder | `NotEligible(rewardTo, windowEndsAt)`, whoever sends the call (`test_aRealHolderProvenFromItsMainnetProofIsPaidInsideTheWindow`, `test_aHolderBelowTheMinimumCanNeitherProveNorBePaidInsideTheWindow`). A caller that names an eligible address it does not control pays that address, not itself (`test_aCallerNamingAnEligibleAddressItDoesNotControlPaysThatAddress`) |
| Pay the fee to the zero address, or to the vault itself | `BadRewardTo`, inside the community window and after it (`test_rewardToMayNeverBeZeroOrTheVault`) |
| Stall buys by making the registry revert, run out of gas or answer anything but `true` | The registry is asked with a fixed stipend, `ELIGIBILITY_GAS` (100,000), and any answer but exactly `true` counts as "not eligible". The buy waits at most until its community window ends, or for the owner's **Buy now**, which never asks the registry; a registry that burns its stipend costs a refused call at most that stipend more than a plain "no" (`test_aRegistryThatFailsCountsAsNotEligible`) |
| Open the first buy after a missed slot to anyone at once, when a bot is waiting | The community window starts at `dueSince`, the later of the earliest moment the clock allows the buy and the start of the slot it falls in, so every slot's buy gets a community window of its own (`test_afterAMissedSlotTheWindowStartsAtTheSlotsStart`, `test_afterTheSpacingRuleTheWindowStartsHalfAnIntervalAfterTheLastBuy`) |
| Create a plan whose community window is too short to mean anything, or swallows the rest of its slot | `CommunityWindowOutOfRange(communityWindow, minimum, maximum)`: at least 60 seconds (`MIN_COMMUNITY_WINDOW`), at most a quarter of the interval and never more than an hour (`MAX_COMMUNITY_WINDOW`), checked to the second (`test_theFactoryHoldsTheWindowToItsBoundsToTheSecond`). Since `dueSince` is at most half an interval into its slot, a community window always ends inside the slot it began in (`testFuzz_aWindowAlwaysEndsInsideItsSlot`) |

When the factory is deployed, listing a market:

| It tries to | It is stopped by |
|---|---|
| List an imitation pair | `PairNotFromUniswap`: it must be the pair Uniswap v2's factory lists for WETH and the token |
| List an imitation pool, or a genuine pool under a fee tier it does not have | `PoolNotFromUniswap`: it must be the pool Uniswap v3's factory lists for WETH, the token and the pool's own fee tier |
| List a pool whose history one trade can overwrite | `OracleHistoryTooShort`: it must keep at least 100 observations |
| List a pool that cannot answer a ten-minute average | `OracleUnavailable` |
| List an empty or thin pool, whose average anyone can set | `OracleTooThin`: at least 10 WETH of depth |
| List a pool that is not the same market as the pair | `MarketsDisagree`: its average must be within 2% of the pair's mid price |
| List WETH itself, the zero address, one token twice, or nothing at all, or pass an address with no code as Uniswap's factory or as the registry | `InvalidToken`, `DuplicateMarket`, `NoMarkets`, `NotAUniswapFactory`, `NotARegistry` (`test_aRegistryWithNoCodeIsRefused`) |

The owner's wallet signs four transactions around a vault, create, fund,
close and **Buy now**, all through `VaultGuard`, and nothing else. Vaults are created only on the latest release's factory; the other
three work on a vault of any listed release, each held to its release's
factory and calls. **Buy now** is `execute(owner)`, which the community
window never refuses, so its fee comes back to the owner. The page has no button
for it for now: if no keeper sends a buy it is skipped, and the money stays in the
vault for its owner to take back.

| It tries to | It is stopped by |
|---|---|
| Create at any address but the factory the app computed from its code and market list, or on an earlier release's factory | `VAULT_MALFORMED`, static |
| Create with terms other than the plan's, on a market the factory does not list, or with terms the factory would refuse | `VAULT_MALFORMED`, static, named before anyone pays gas to hear the factory say it |
| Create with a buy fee above the ceiling — a bug, say | `VAULT_MALFORMED`, static, by name and figure: the fee may be at most 0.69% of the buy, the network cost included (`withinFeeCeiling`). The factory would refuse it too (`MAX_REWARD_BPS`), so no vault it vouches for pays more. Creations only: funding, closing or triggering an existing vault is never refused for its fee, which would trap its owner |
| Send more than the plan's whole budget with a creation | `VAULT_MALFORMED`, static |
| Create a second vault for a plan that already has one, or build any vault transaction for another chain | `VAULT_MALFORMED` and `CHAIN_MISMATCH`, static |
| Pass off a creation that makes some other vault: for someone else, with other terms or on another market, at another address, or announced by a look-alike contract rather than the factory | `VAULT_MALFORMED`, simulated. There must be exactly one `VaultCreated`, emitted by the factory (`vaultsCreatedBy`), not just any log shaped like one |
| Have a creation's ether not arrive in the vault as WETH | `VAULT_NOT_DELIVERED`, simulated |
| Fund, close or trigger a vault that is not its release's factory's vault for this owner on these terms | `VAULT_MALFORMED`, static. The address is recomputed from the release, owner, nonce and terms, so a lie in any of them changes it, and nothing read over the network is believed |
| Have **Buy now** pay its buy fee to anyone but the vault's owner | `VAULT_MALFORMED`, static: the call must be exactly `execute(owner)`. Simulated, the vault's `Bought` must name the owner as `rewardTo`, and the owner must receive the fee |
| Fund or close someone else's vault | `VAULT_MALFORMED`, static |
| Fund or trigger a vault whose terms differ from the plan | `VAULT_MALFORMED`, static. Closing is allowed anyway, because it only ever returns the owner's money |
| Fund more than the remaining buys need | `VAULT_MALFORMED`, static |
| Attach ether to a close or a trigger | `VAULT_MALFORMED`, static |
| Have a close pay the account less than the vault gave up, or pay anyone else | `VAULT_NOT_DELIVERED`, simulated |
| Have a trigger deliver less than the floor read just before, pay the owner less than the buy fee, credit the fee to someone else, or make no buy or two | `VAULT_NOT_DELIVERED` or `VAULT_MALFORMED`, simulated |
| Move anything else out of the account, or grant an allowance | `UNEXPECTED_ETH_TRANSFER`, `UNEXPECTED_TOKEN_TRANSFER`, `UNEXPECTED_APPROVAL`, simulated |
| Send ether on a check that could not run | `SIMULATION_UNAVAILABLE`. A creation that funds, and a funding, are refused unless simulated, always, because ether sent to an address with no code yet is lost. A close or a trigger may be signed unchecked, so an endpoint that cannot simulate never keeps an owner from their own money |

**The floor** is everything a keeper can do to the owner's price. A hostile
keeper chooses the moment inside a due slot and can sandwich the buy: push the
pair's price to just inside the floor, let the buy land, sell back. The floor
is `maxSlippageBps` below the pool's price (the better, for the owner, of its
10-minute average and its price now), with no fee taken off, so the pair's
0.3% fee sits inside the allowance. The owner receives at least the pool's
price less the allowance. Against an honest buy, a sandwich can take the
allowance less what an honest buy pays anyway (the pair's fee, the buy's own
price impact), plus however far the pair was quoting better than the pool:
either the market moving the owner's way before the pool caught up, or
someone moving the pair.

Whether a sandwich pays is another matter: the front-run pays the pair's 0.3%
fee in and out. At the pinned block SPX's pair held about 2,500 WETH, and
sandwiching the largest buy the cap allows (0.45 ETH on a 5% allowance) left
the sandwicher about 0.29 ETH down, buy fee included, while still costing the
owner at least 3% of the buy
(`test_sandwichingTheLargestAllowedSpxBuyLosesMoney`). Break-even is a buy of
about 0.3% of the pair's WETH. So on SPX's pair the fee stops sandwiches run
for profit, not a keeper willing to lose money to cost the owner the
allowance. The app always uses 2%.

The other lever is the price reference. The oracle pool is much thinner: SPX's
0.3% pool held about 30 WETH and 254,000 SPX at the pinned block.

- **The push.** Holding the pool 16,000 ticks away across one block boundary
  (12 seconds) moves its 10-minute average about 3.25%, refusing every buy on
  a 3% allowance for ten minutes
  (`test_oneBlockOnTheOraclePoolRefusesEveryBuyForTenMinutes`). It costs about
  0.17 ETH to a searcher holding both block positions, about 18 ETH if an
  arbitrageur takes the reversal. Pushed the other way it lowers the floor,
  which pays only through a sandwich on the deep pair.
- **The price now, the cheapest lever.** Pushing the pool's price now the
  owner's way (SPX into the pool) raises the floor in the same block, with no
  boundary to hold: anyone who orders transactions around a public `execute`
  can push before it and swap back after. At the pinned block, refusing a buy
  on a 3% allowance takes about 275 ticks and 0.75 WETH through the pool, and
  about 0.0045 ETH for the round trip, the pool's fee both ways
  (`test_pushingThePoolsPriceNowRefusesABuyForItsFeesAlone`). It refuses one
  buy and moves none of the owner's money: the slot buys once the push is
  undone. The keeper simulates first, so the push must land between its
  simulation and its batch, which through a private relay only the block's
  builder can arrange. A refusal the keeper paid for rests that vault ten
  minutes, and after two in one slot it waits for the next, so a slot is lost
  only to someone paying about 0.0045 ETH a push. One push refuses every vault
  on the pool in that batch ("The batcher").

So on SPX the realistic harm from moving the price reference is skipped
slots, not lost funds. These figures are asserted, not only printed
(`Review1.t.sol`), so a change that moved them fails. Depth and history are
what make even that cost anything: a pool with fewer than 100 observations
could have its history overwritten by one trade, and one with no depth moved
for free. The factory refused both at listing, and every buy checks depth
again. `status().due` includes the depth check and every other check
`execute` makes except the price floor, so a thin pool reads "not due", never
as a trigger that can only revert; the floor is left to `quote()`, since it
changes with every trade.

Pool and pair were checked against each other once, at listing, never again:
a vault that refused to buy while they disagreed could be refused by anyone
moving the pair in the same block. While they disagree, the floor shifts by
the gap. If the pool quotes more SPX per WETH, the floor is stricter against
the pair, and a buy waits if the gap exceeds its allowance less the pair's
0.3% fee (the lever above uses this direction). If it quotes fewer, the floor
is looser and buys go ahead
(`test_r5b_buysContinueWhileThePoolAndPairDisagreeBeyondTheListingGap`).

The cap limits deposits, not holdings: anyone can send a vault WETH, and ether
or WETH sent to its address before it exists is there when it appears
(`test_r5b_aPredictedAddressCanBeFundedBeforeItExists`). `close` returns all
of it to the owner, and the Guard never assumes a vault holds 0.5 ETH or less.

**A hostile vault, to a keeper.** The vault is safe for its owner whoever
calls it; the reverse needs care, because a token's code runs inside every
buy, in a transaction the keeper pays for.
`test_aHostileVaultPassesSimulationThenBurnsTheKeepersGas` builds a vault
whose token spends a little gas in a simulation and all of it once mined. A
vault the factory made can't have such a token, since it buys only on a
listed market. So the keeper:

- triggers only vaults a listed factory's own list names, each proven that
  factory's clone before its first batch by recomputing its address from
  owner, terms and nonce: the batcher calls whatever it is given, so the
  keeper never takes an endpoint's word that an address is a vault;
- gives each vault exactly its configured gas (`SPDEX_KEEPER_GAS_PER_VAULT`,
  400,000 by default) through the batcher, whatever it asks for;
- simulates each batch at the fees it will pay, and drops vaults that refuse;
- reads what each vault did once a batch is mined. A buy that used at least
  half its cap and bought nothing traps its vault: left alone for a week of
  chain time, or until a new batcher or cap, on that evidence from chain
  only, never from a simulation. A buy refused early rests ten minutes (at
  most twice a slot), and one another transaction bought first is retried
  when next due.

**The one-time deployments.** Anyone moving the pair in the same block, so that
pool and pair disagree, can spoil a factory's deployment; each attempt costs
them the pair's fee both ways and the deployer one early revert's gas, and
resending succeeds. The app never deploys anything.

Not defended:

- **The code itself.** The contracts, the registry and its vendored proof
  verifier included, are unaudited, and a bug could lose what a vault holds.
  The 0.5 ETH cap makes that a loss a person can decide to accept. It is per
  vault, and nothing stops one account creating several. A vault cannot be
  patched: a fix is a new factory, and existing vaults keep their code until
  their owners close them.
- **Buys nobody triggers.** No keeper is promised; a slot nobody triggers is
  skipped, and the plan ends later. Held at the 0.69% ceiling, a small buy's
  fee may not cover a keeper's gas: below about 0.0027 ETH a buy it is under
  one batched buy's network cost, and below about 0.0015 ETH it doesn't cover
  a batched buy at a cheap block (`docs/ARCHITECTURE.md`, "The buy fee"). Such buys depend on keepers that batch many vaults at a
  cheap block, or choose to pay the difference, and none is promised to. A
  buy also waits through its community window for an eligible keeper, then
  goes to whoever is fastest.
- **A keeper's timing, and a sandwich within the allowance,** as above, on
  every buy, from a keeper willing to lose money doing it.
- **Skipped slots.** Anyone who moves the pool's average, drains its depth or
  pushes pool and pair apart can make buys wait, and anyone ordering
  transactions around a trigger can refuse that buy for about 0.0045 ETH
  (above). Nothing is lost. A block producer can nudge a timestamp by seconds,
  which moves a buy within its slot and never adds one.
- **An endpoint that lies.** The app reads a vault's figures, and simulates
  the owner's four transactions, through the owner's endpoint, which can lie
  about both ("A malicious RPC endpoint"). The vault's rules don't depend on it: no endpoint
  can change a vault's terms, redirect a buy or move its funds. But one that
  lies about whether the factory exists could have a creation's ether sent to
  an address with no code, and lost. It can also misreport a card's figures; those are displays, and the vault
  decides on chain.
- **The token.** The factory checks markets; tokens are vetted by hand, and
  mainnet's list is SPX alone. A malicious token is out of scope ("A
  malicious token contract").

**Finding a vault again.** The app saves no list of vaults. Each time a wallet
connects it reads every listed factory's own list and each vault's `owner()`,
at one block, and compares them in the page (`lib/vaultList.ts`).

- A vault it shows has to be one its factory vouches for (`isVault`), and any
  transaction to it is held to the address recomputed from its owner, terms and
  nonce. So an endpoint can't pass another contract off as yours.
- An endpoint can hide a vault. When a list or an owner couldn't be read, or
  there are more than 5,000 vaults, the page says one may be missing. An
  endpoint that lies consistently can hide one without that. The vault itself
  goes on as before, and its owner can close it without the app
  (`docs/WALKAWAY.md`).

### The batcher

`SpdexVaultBatcher` triggers many due buys in one transaction, each vault
paying `rewardTo` directly (how: `docs/ARCHITECTURE.md`, "The batcher"). It
has no owner, fee, setter or storage but a transient lock, and no rights a
direct caller lacks: every vault still enforces its own terms. The question is
what a caller, or a vault, can make it do. **It is unaudited, like the
vault.** (The
earlier test deployment's batcher, still listed for the keeper, is bound to
its factory, skips any address that factory's `isVault` denies, and forwards
the fees it is paid, and any WETH it holds, to `rewardTo`.) Tests named below
are in `packages/vault/test/forge`.

| It tries to | It is stopped by |
|---|---|
| Re-enter the batcher from inside a vault's buy, to run a nested batch for another `rewardTo` | `Reentrancy`: a transient lock held for the whole call, its reverts included (`test_reenteringTheBatcherIsRefusedAndStealsNothing`) |
| Have it call a vault no factory made | It calls whatever its caller lists (decision 34): an address that isn't a vault runs with the gas the caller gave it and earns the caller nothing it doesn't pay (`test_aVaultNoFactoryVouchesForIsTriggeredLikeAnyOther`). Keeping such an address out of a batch is the caller's: the keeper proves each vault's address from its factory before batching it, and the app sends no batches |
| Burn the batch's gas through one hostile vault | Each vault gets exactly the gas its caller named, `gasPerVault`, from `MIN_EXECUTE_GAS` (400,000, what the keeper sends) to `MAX_EXECUTE_GAS` (`test_theGasPerVaultIsBounded`, `test_eachAttemptGetsExactlyALargerCap`). A vault is attempted only while the cap after the EVM's 1/64 and what finishing the batch costs is left (460,000 at 400,000), even when the last attempt burns its cap and the fees go to a fresh address (`test_theBatchFinishesWhenTheLastAttemptBurnsTheCap`), and when an early attempt burns it with up to 149 vaults left to mark untried (`test_aLongListWhoseFirstAttemptBurnsTheCapStillRevertsWithEveryReason`, `test_aLongListWhoseSecondAttemptBurnsTheCapStillFinishesWithItsBuy`) |
| Return-bomb it with a huge revert | Only 4 bytes of a revert are copied, and of a success 32 bytes (what the owner received); a 256 KB revert costs the batch what a 4-byte one does (`test_aHugeRevertIsNotCopied`) |
| Pass off a success without a buy's answer as a buy | `EmptyReturn`: a success answering less than two words, nothing or a single word, is not counted as bought (`test_aSuccessWithoutReturnDataIsNotBought`). A vault whose `execute` takes no argument (the earlier test deployment's) reverts empty, `EmptyRevert`, and its buy never runs (`test_aV1VaultInABatchRefusesEmpty`) |
| Buy one vault twice by listing it twice | The vault's own `TooSoon` refuses the second |
| Claim fees it never paid, so a batch meets a `minRewards` it shouldn't | `earned` is the rise in `rewardTo`'s WETH during the call, not what any vault answers: a contract that answers like a buy and claims a huge fee adds nothing (`test_earnedIsWhatRewardToReceivedNotWhatTheVaultsClaim`), and WETH `rewardTo` already held is not counted (`test_earnedIgnoresWhatRewardToAlreadyHeld`) |
| Count WETH someone sent the batcher as earned | It counts for nothing and does not move (`test_strayWethIsNeitherEarnedNorPaidOn`) |
| Leave value in the batcher between calls | No fee passes through it at all (`test_buysEveryDueVaultAndEachPaysRewardToDirectly`, `test_holdsNothingAfterABatch`). It has no `receive`, so ether sent to it reverts, and it makes no raw ether call |
| Pay the fees to itself or to nobody | `BadRewardTo` (`test_rewardToMustBeSomeoneElse`) |
| Be named, or have any contract named, as the `rewardTo` of a buy inside its community window | `NotEligible`: only accounts can be eligible, so a contract is never paid inside a community window (`test_aFeeNamedToTheBatcherByADirectCallerStaysThere`) |
| Call more vaults than a transaction can hold | `TooManyVaults` above 150 |
| Report a vault it ran out of gas for as failed | `NotTried`: not attempted, no event, retried by the keeper on its next tick, and `Batch.listed − tried` says how many |

What a public batch invites:

- **A copied batch.** Anyone watching the mempool can copy a batch and take
  its fees; the original then reverts `NothingBought`, or lands smaller.
  Private, revert-protected orderflow prevents it and costs nothing when a
  race is lost; without it the keeper warns at start. A copy must name its own
  `rewardTo` to be paid, so inside a community window only an eligible copier
  gains.
- **A race between community keepers.** Eligible keepers race for the same
  in-window buys. Sent privately, a lost race costs nothing, but competition
  can still become a tip auction that hands the margin to block builders. The
  stock keeper sends with the patient tip and never escalates against another
  holder, except in the window's last 2 minutes (the last quarter of one under
  8 minutes), when its end becomes a deadline after which anyone may take the
  buy (decision 19 of `docs/DESIGN.md`). A keeper that bids higher can still
  win.
- **A partial race.** Another keeper, or an owner's **Buy now**, takes the
  best vaults first, leaving the batch only the ones that cost more than they
  pay. Sent privately, `minRewards` reverts it (`TooLittle`) and the relay
  drops it; sent publicly a revert costs gas anyway, so the keeper sends
  `minRewards` of 0.
- **An aggregate sandwich.** A public batch's buys on one pair add up, and a
  sandwich's take grows with the total `amountIn`. Try/catch makes it worse: a
  vault with a loose floor buys at the worst price it allows while one with a
  tight floor refuses, where an all-or-nothing batch would revert. The keeper
  caps each pair's total in one public batch at 0.1% of the pair's WETH (about
  2.5 WETH on SPX's pair at the pinned block), and private orderflow keeps the
  batch out of sight.
- **One push refuses a whole batch.** The 0.0045 ETH push on the pool's price
  now ("An auto-buy vault") refuses every vault on that pool in the batch.
  Each is retried ten minutes later, at most twice a slot; nothing moves but
  the pusher's fees.
- **Order inside a batch.** The batch's caller chooses which vault buys
  first, and a later buy pays for an earlier one's price impact. The keeper
  puts the smallest first. The floor holds for every one.

Not defended:

- **The batcher's code.** It is unaudited, but has no rights over any vault
  and holds nothing between calls, so a bug can cost a batch's fees or a
  keeper's gas, not what a vault holds. A faulty batcher is replaced at a new
  address, appended to `deployments.json`'s `batchers`.
- **WETH sent to the batcher** stays there for good, a fee a direct caller of
  a vault names it to receive after a community window included: that
  caller's own fee, lost by its own choice. A batch never pays it, and no
  sweep will be added (`docs/ARCHITECTURE.md`, "The batcher").

### The community window and the SPX holder registry

A vault gives SPX holders first claim on each buy. For `communityWindow`
seconds after a buy falls due (30 minutes by default, a quarter of the
interval for short plans, never under 60 seconds or over an hour), its fee can
go only to the vault's owner or an address the SPX holder registry finds
eligible; after that, to anyone. Community keepers make other people's buys
and are paid for each one; holding 690 SPX is the entry bar.

The registry (`packages/vault/contracts/SpxHolderRegistry.sol`) answers that
one question. It has no owner, admin, setter, list or deposit, takes no
ether, and stores one timestamp per address that has proven; its code has one
storage write and no call but two read-only ones
(`test_theRegistryCanWriteOnlyValidUntilAndCallOnlyToRead`). It never touches
a vault's money, so every case below ends, at worst, in a fee paid to someone
the window was meant to keep out (as any fee after the window may be), or a
buy that waits out its window. **It is unaudited, like the vault.**

**What it proves.** An address is eligible while:

1. it held at least 690 SPX (`MIN_SPX`) at the end of a block at most 30 days
   old (`PROOF_TTL`), through the 30th day's last second
   (`test_aProofIsValidThroughItsLastSecondAndNotOneMore`), proven once with
   `prove`;
2. it holds at least 690 SPX at the moment of the buy;
3. it is an account, not a contract: no code, or only the 23-byte EIP-7702
   delegation designator, which only the account's own key can put there.
   This is checked at the buy too, since code can arrive after a proof.

`prove(holder, header, accountProof, storageProof)` hashes the header exactly
as given and requires the block's real hash, read from the chain itself, so
once it matches every header byte is the chain's; two Merkle-Patricia proofs
then lead from its state root to the holder's balance (step by step:
`docs/ARCHITECTURE.md`, "The SPX holder registry"). Anyone may send anyone's
proof, since it states a fact: `msg.sender` appears nowhere in `prove`.

| It tries to | It is stopped by |
|---|---|
| Prove an address that never held 690 SPX, or holds none | The verifier returns a value only for a key that is in the trie, and refuses a proof of absence (`test_aHolderWithNoSpxCannotProve`). A true proof of less is `BelowMinimum(balance, minimum)` (`test_aTrueProofBelowTheMinimumIsBelowMinimumWithTheFigures`) |
| Prove with a made-up header, one carrying another block's state root, or one that lies about its number | `WrongBlockHash(given, actual)`: the real hash is read from the chain, never taken from the caller (`test_aTamperedHeaderIsWrongBlockHash`, `test_aHeaderCarryingAnotherStateRootIsWrongBlockHash`, `test_aHeaderThatLiesAboutItsNumberIsWrongBlockHash`) |
| Prove the current block, a future one, or one more than 8,191 back | `UnknownBlock(number)` (`test_theCurrentBlockIsUnknown`, `test_aFutureBlockIsUnknown`, `test_aBlockMoreThan8191BackIsUnknown`) |
| Send a header that is not an RLP list of at least 12 fields, or has a field of the wrong width | `BadHeader` (`test_aHeaderThatIsNotAnRlpListIsBadHeader`, `test_aHeaderWithTooFewFieldsIsBadHeader`, `test_aHeaderFieldOfTheWrongWidthIsBadHeader`) |
| Change any byte of any node of either proof, cut a proof short or extend it, splice in another holder's storage proof, take the account proof from another block, or submit one holder's proof for another | Reverts inside the verifier, with its own messages (`"MerkleTrie: …"`, or an RLP error), since every node is checked against the hash its parent names (`test_aChangedByteInAnyAccountProofNodeReverts`, `test_aChangedByteInAnyStorageProofNodeReverts`, `test_aStorageProofSplicedFromAnotherHolderReverts`, `test_anAccountProofFromAnotherBlockReverts`, `test_aProofOfOneHolderSubmittedForAnotherReverts`), and fuzzed (`testFuzz_aChangedByteInAnyProofNodeNeverProves`, `testFuzz_aTruncatedOrExtendedProofNeverProves`, `testFuzz_aChangedHeaderByteNeverProves`, `testFuzz_randomHeaderBytesNeverProve`) |
| Stretch a proof's life with an older block, or pay gas to change nothing | `NotNewer(validUntil)`: a proof must move `validUntil` later (`test_theSameProofAgainIsNotNewer`, `test_anOlderBlockIsNotNewerAndANewerOneExtends`), so a private relay drops one that wouldn't |
| Stay eligible after selling, or after moving the SPX to another wallet | The balance check at the moment of the buy (`test_aProvenHolderThatMovesItsSpxAwayIsNotPaidUntilItHoldsAgain`), unless the SPX is borrowed for the buy ("Flash borrows", below) |
| Prove one bag of SPX for many addresses, moving it from one to the next | Each address gets a proof, but only the one holding the bag at the moment of a buy passes |
| Name a proven contract (a pool, v4's `PoolManager`, a contract wallet) as `rewardTo`, then take its fee back out of it | Only accounts are eligible ("Why only accounts", below; `test_aProvenContractThatHandsOutWhatItIsPaidIsNeverEligible`, `test_onlyAnAccountWithoutCodeOrWithOnlyADelegationIsEligible`, `test_eligibilityIsJudgedOnTheCodeAtTheMomentOfTheBuy`) |
| Send it ether, or have it hold anything | Nothing in it is payable (`test_theRegistryTakesNoEther`) |

**Why only accounts.** If any proven address were eligible, a bot with no SPX,
proof or loan could take every fee. Uniswap v2's SPX/WETH pair held about 13
million SPX at the pinned block, and a true proof of it is as easy to send as
anyone's; a fee paid to the pair sits above its reserves, and `skim` hands
that surplus to any caller in the same transaction. v4's `PoolManager`
(through `sync` and `settle`), or any contract that pays out what it is sent,
serves as well. A test reproduces this with the pair's real mainnet proof
(`test/fixtures/proofs/holder-52c77b0c-25999900.json`), so `isEligible`
requires an account. Nothing deployable can begin with `0xef` (EIP-3541), so
the designator test lets no other code through. The cost: SPX in a contract
wallet (a Safe, a smart account) can't make that wallet a `rewardTo`; such a
holder names an ordinary account with 690 SPX of its own. An account
delegated through EIP-7702 is still an account, since only its key can
delegate it. Its owner could share its fees with whoever asks, but that takes
690 SPX of their own: the case of a bot that holds SPX ("Not defended",
below).

**Flash borrows at the moment of the buy.** A proof reads a block's final
state, where a flash loan never appears, so to prove, an address must really
have held 690 SPX when a block closed. The balance check at the buy is
different: SPX borrowed within the transaction meets it, one borrow can wrap a
whole batch, and Uniswap v4's `PoolManager` lends within a transaction for no
fee. Measured at the pinned block (`FlashBorrow.t.sol`), the borrow adds
under 10,000 gas a buy.

So an address can buy 690 SPX, hold it past one block's end, prove it, sell
it back for about a round trip's cost (about $2 at 2026-10-02's pools), and
meet the balance check with borrowed SPX for 30 days, paying only gas. The
registry really filters for an account that "held 690 SPX at the end of a
block in the last 30 days", and spDEX says exactly that. The balance check
still stops a holder who sold, or a bag moved from address to address, from
earning, unless the account is delegated to a contract written for it, as the
test's is. Nothing on chain can tell borrowed SPX from held SPX inside a
transaction, and the contracts don't pretend to (why the check stays:
decision 17 of `docs/DESIGN.md`).

What a flash borrow costs, measured at the pinned block with nothing dealt to v4
(`packages/vault/test/forge/FlashBorrow.t.sol`; the release notes publish it):

| | |
|---|---|
| SPX Uniswap v4's `PoolManager` held | 119,766 (the registry asks for 690) |
| Its fee for lending 690 SPX within a transaction | 0 |
| A batch of five in-window buys, sent by a proven holder with its own SPX | 831,336 gas |
| The same batch from the same holder holding none, borrowing 690 SPX around it | 873,984 gas, every fee paid to the holder |
| What the borrow adds | 42,648 gas a batch, about 8,500 a buy |

**What proving makes public.** A `Proven` event says forever that an address
held at least 690 SPX at a block. Anyone may prove any address, so it says
nothing about running a keeper. A keeper's buys do: each puts its `rewardTo`
in the calldata beside the sending key, and the batcher's `Batch` event
carries both as indexed topics (a direct call's `Bought` does too), linking a
cold wallet's SPX to a keeper's hot key in public. `docs/KEEPER.md`
suggests a wallet kept for the SPX, not a main one (decision
24).

**Anyone may name the owner.** The owner's exception is for whoever is paid,
not whoever sends. Inside a community window `rewardTo` may always be the
vault's owner, so that **Buy now** works there, and so anyone may make an
in-window buy by paying its fee back to the owner
(`test_theOwnerMayBePaidInsideTheWindow`,
`test_aBatchPayingAVaultsOwnerBuysItInsideItsWindow`). The sender gains
nothing and pays the gas; it keeps every caller's lever, choosing the moment
within the slot, without the fee, and can take a buy from the community
keepers at its own cost. A sandwicher doing it gives up the fee too, so loses
more than the 0.29 ETH measured with it
(`test_sandwichingTheLargestAllowedSpxBuyLosesMoney`). Such a buy is not
counted in the vault's `windowBuys`, and Your activity tells it from one the
owner made. Naming an address nobody controls, such as a proven burn address
holding 690 SPX, is the same griefing: the fee is lost, the owner pays what a
keeper would have got, and the caller gains nothing.

**A registry that fails.** The vault asks `isEligible` with a fixed stipend of
100,000 gas (`ELIGIBILITY_GAS`), over eight times an honest answer from cold
(11,191 gas, 11,659 for a delegated account:
`test_isEligibleFitsTheVaultsStipendColdAndWarm`), because no vault can be
given more once it exists, and a fork that repriced cold reads past a tighter
stipend would shut holders out of every window for good (decision 38).
Anything but exactly `true` counts as "not eligible": a revert, a burnt
stipend, no answer, a short one, any other word. So a registry that fails,
from a bug or a hard fork that reprices its reads, delays each in-window buy
only until its window ends or the owner's **Buy now**, which never asks
it; after the window it isn't asked at all. A refused call that burned the
stipend measured 35,947 gas against 6,607 for a plain "no", and its caller
kept the rest (`test_aRegistryThatFailsCountsAsNotEligible`; decision 14).

The chain can change under it too:

- **EIP-2935 moved or retired.** `BLOCKHASH` still reaches 256 blocks back,
  about 51 minutes. The `finalized` block is inside that, so a proof landing
  within about half an hour of being built still works, and existing proofs
  keep their 30 days.
- **A header that grows.** It is hashed as given, and its fields 3, 8 and 11
  haven't moved since Frontier; the vendored reader takes at most 32 fields
  to a list and today's header has 21, so eleven more fit before proving needs
  a new registry. But the keeper rebuilds the header from
  `eth_getBlockByNumber`, and a field they don't know makes it hash wrong. So
  when the known fields don't hash to the block, they append the answer's
  other hex fields (at most four, in each order, as bytes and as a quantity,
  `checkedHeaderOf`), and take a header only if it hashes to the block's hash.
  A fork that adds a field every node names keeps proving working; any other
  header change, or a field nodes don't name, stops it (the keeper logs
  `prove_skipped header-mismatch`) until the keeper ships an
  update, which the release after such a fork must do (`docs/RELEASE.md`'s
  registry check). Proofs already made keep their 30 days.
- **SPX migrated, or its balances moved slot.** New proofs would fail, and as
  old ones lapsed every community window would become a wait before the buy
  opens to anyone. Slot 1 is checked against SPX's own `balanceOf` for every
  recorded proof (`scripts/record-proofs.mjs`,
  `test_theConstantsAreTheAgreedOnesAndTheSlotIsSpxsBalance`).

**A bug in the registry after it is deployed.** It cannot be patched, and
every vault names it for life in its implementation's code. The worst case is
a verifier bug accepting a false proof: addresses that never held SPX could be
paid inside community windows, as anyone may be after them. No vault's funds
are at risk. The response is decided (decision 31): the app keeps creating
vaults, a new build carries a notice, and a fixed registry, vault, factory and
batcher ship as a new contract release.
The opposite bug, a registry refusing everyone, is "A registry that fails".

**Where review starts.** Following a Merkle-Patricia proof is the one complex
piece of the contracts, so it is not written fresh. `SecureMerkleTrie`,
`MerkleTrie`, `RLPReader` and `Bytes` are Optimism's (MIT, tag
`op-contracts/v8.0.0`, commit `f45a5ccfebcdf6da3f5b09cbc512667c063730b7`),
vendored in `packages/vault/contracts/vendor/optimism` byte for byte but for
import paths; Optimism's portal proves every withdrawal from its chain with
them. The README there gives each file's hash, a command comparing them with
upstream, and the properties the registry relies on, each pinned against real
mainnet proofs in `test/forge/Registry.t.sol`. One worth knowing: a proof
whose path ends in a node under 32 bytes, which geth leaves out of
`eth_getProof`, is refused ("MerkleTrie: ran out of proof elements"), never
accepted. It can't arise for the registry's two proofs: an account leaf is at
least 70 bytes, and a balance leaf that short would need two hashed keys
sharing their first 26 nibbles, about one chance in 2^104.

**Timing at the edges.**

- **The first buy** falls due at `startAt`, whenever the vault was made: the
  vault can't know when without its address depending on the block. So a plan
  whose first community window ended before its creation was mined gets none
  for that buy, which is open to anyone in the vault's first block
  (`test_aFirstBuyWhoseWindowEndedBeforeTheVaultExistedIsOpenAtOnce`). A
  start far enough ahead gives it one, as the test's second plan shows, and
  a "first buy now" vault with a window under three minutes is started that far
  ahead (`vaultStartLead`). The app's shortest schedule is daily, whose window is
  longer, so its first buy is due at once.
- **A buy that becomes possible late.** Each slot has one community window,
  from when its buy fell due, so a buy the vault couldn't make during it
  (short of WETH until a top-up, a floor that refused throughout) is open to
  anyone once possible, in the same block as the owner's top-up if a bot is
  watching (`test_aBuyThatBecomesPossibleOnlyAfterItsWindowIsOpenAtOnce`). The
  owner can make it at once with **Buy now**.
- **Timestamps.** A block producer can nudge a timestamp by seconds, which can
  move a buy across its window's end and never adds one.

**Proving.** The app doesn't prove. A keeper does, when its operator asks it to
(`SPDEX_KEEPER_PROVE=1`), for its own `rewardTo` alone, and only with a proof
whose rebuilt header hashes to the block's real hash; anyone may also call
`prove` with any tool. It moves no money, and a false proof only reverts.

Not defended:

- **A bot that holds 690 SPX.** It is a community keeper like any holder and,
  being fastest, may win most in-window races; a larger fee makes that worth
  more. The registry filters for accounts that held SPX recently, not for
  people or long-term holders. `pnpm keeper:report` publishes how
  concentrated community-window buys are: the share won by the top 1 and top
  5 `rewardTo` addresses over a rolling 30 days, the developers' keeper
  counted like anyone. One address above 50% for 30 days reopens the decision
  not to have turns among holders (decision 29).
- **Flash borrows,** as above: measured and published, not prevented.
- **No eligible keeper online.** A buy waits out its community window, then
  goes to whoever is fastest; the owner can always trigger it. The
  developers' keeper proves and runs as a community keeper like any holder
  (decision 28); no keeper is promised.
- **`MIN_SPX` wrong for SPX's price.** Too high shuts ordinary holders out,
  too low lets bots in cheaply. It was about $293 at 2026-10-02's price. It is
  a registry constant, so changing it means a new registry and factory: a new
  contract release.
- **What proving makes public,** as above. The link is permanent.

### A keeper and its hot key

A keeper is software anyone may run, not part of the app, and nobody promises
to run one. It guards its operator's own: a hot key with ether for gas, and
the fees it earns. spDEX's developers may run one during the beta, as anyone
may. `docs/KEEPER.md` is the operator's guide; this is what the keeper
distrusts, and why.

| Threat | What bounds it |
|---|---|
| The hot key is stolen | It holds only gas money: the operator sets a cold `SPDEX_KEEPER_REWARD_TO`, and every batch pays its fees there in the same transaction. For a community keeper the 690 SPX stays in that cold wallet too; the hot key never holds it. The key file is read once, at start, and a warning names group- or world-readable permissions |
| A cold `rewardTo` leaves the hot key paying gas it never earns back | The keeper logs and reports its runway, the days of sending its balance covers at its recent spend, and warns below `SPDEX_KEEPER_MIN_RUNWAY_DAYS` (7 by default); the operator tops it up by hand (decision 18). Run dry, it stops sending, and its buys fall to other keepers, or to anyone once their community windows close |
| A bug, or a lying endpoint, gets the key to sign something else | `assertKeeperMaySign`, right before every signature, allows only the shapes `docs/KEEPER.md` lists ("Keeping the key and the fees safe"; `AGENTS.md`, rule 2), none carrying ether, and a `prove` only with `SPDEX_KEEPER_PROVE=1`. Anything else throws, and each near-miss has a unit test |
| A lying endpoint says the `rewardTo` is eligible when it isn't, or isn't when it is | The vault decides on chain. A wrong "yes" costs a simulation the vault refuses with `NotEligible`: the keeper rests that vault until its community window ends and reads eligibility again, and a private relay drops what it would have sent. A wrong "no" makes it wait out community windows it could have taken. Neither moves money |
| A lying endpoint feeds it a false proof, or a proof of another block | A false proof only reverts: the registry checks the header against the block's real hash, read on chain. The keeper proves only the `finalized` block, only for its configured `rewardTo`, and only to a listed registry; it checks the header's hash and the proof against its state root before signing. The endpoint also answers everything that says whether a proof is needed and how the last one went (the record, the receipt, the chain's time), so the keeper sends at most one proof a day and none for a day after one reverts (`attention: prove_reverted`), both by its own machine's clock, which no endpoint can move: an endpoint that lies costs at most one proof's worst price a day. A proof in flight that another proof overtakes is withdrawn, never bid up |
| A lying endpoint makes it overpay | A batch's gas limit is the keeper's own figure, never `eth_estimateGas`, and a proof's is never above 750,000; `maxFeePerGas` is capped (3 gwei by default); the worst a lying endpoint can cost is `gasLimit × maxFeePerGas` a transaction, about 0.0054 ETH for a batch of ten vaults at the cap, and 0.00225 ETH for a proof |
| A lying endpoint makes it trigger something hostile | It triggers only vaults a listed factory's own list names, each proven before its first batch: its address recomputed from the factory, its owner, its terms and a nonce, which an endpoint can make fail (the vault is skipped, `unproven`) but cannot forge, since only the factory can have put code at that address. Each attempt is capped at the gas the keeper gives it, 400,000 by default |
| A stale, future or rewound head | A head older than `SPDEX_KEEPER_MAX_HEAD_LAG_SECONDS`, dated that much ahead of the machine's clock, or behind one already seen, sends nothing that tick and says so |
| Two processes signing with one key | A lease file taken for every mode that can sign; a second signer exits naming the holder. Two machines on one key are unsupported: a standby keeper uses its own key |
| A crash between signing and broadcasting | The signed transaction is written to the state file first, so a restart finishes or replaces it at the same nonce |
| A tampered, foreign or newer state file | Refused at start, naming the field (chain, key, releases); `--reset-state` moves it aside, never deletes it |
| Secrets in its logs | Typed fields are validated and never redacted; free text is redacted of the key, in every form, of every configured URL and its long segments, and of anything shaped like a URL or a 64-digit hex string. The endpoint's URL is never printed |
| Griefing its subsidy with dust vaults | No subsidy by default. An operator who offers one pays it only for vaults that pay the fee spDEX proposes for their size, by default only for buys of at least 0.0003 ETH on plans at least an hour apart, oldest vaults first, so a flood of new vaults cannot crowd out older ones. Each vault is booked at most its own shortfall and only within its own caps per buy, per vault and per owner each day, never on another vault's allowance; a breaker stops all subsidy once a day's realised losses reach its cap. A per-owner cap alone would not stop a sybil, and is not relied on |
| A mempool copier, a partial race, a sandwich | "The batcher", above |

Not defended: a keeper's timing. Inside a due slot any keeper chooses the
moment and could sandwich within the allowance ("An auto-buy vault"); inside a
community window that is any eligible keeper, or anyone paying the fee back to
the owner. Nor a keeper's losses from its own model, such as a block dearer
than planned: the breaker bounds them; nothing removes them.

**What the report can and cannot know.** `pnpm keeper:report` is read-only: it
signs nothing and contacts only the endpoint its operator configures. Its
figures are public chain data and the operator's own logs, as honest as that
endpoint and those logs. It reads to `finalized` by default, so a reorganised
block can't add a buy that didn't happen; it checks itself (every vault's
`buyNumber` without gaps, every batch's `earned` against its buys' fees) and
lists what it couldn't read as unknown, never zero. For a buy with a community
window it says who made it, from the caller, `rewardTo` and `dueSince` in the
vault's own `Bought`: this keeper, another community keeper, the owner,
someone paying the fee back to the owner, or anyone after the window. It
publishes community-window concentration ("The community window and the SPX
holder registry") and only what was earned, never a projection. By design it
cannot know anything the app does not put on chain (who uses the app, what
they tried and abandoned, which frontend made a vault): that is recorded
nowhere, which is the point (AGENTS.md, rule 4).

### Us

spDEX has no admin key, protocol fee, governance token or contract anyone
controls. The vault, its factory, the batcher and the SPX holder registry have no
owner, upgrade or pause, so nobody, us included, can change a vault's terms, fee
or funds, or who may be paid in its community window. Unaudited code is a
different risk ("An auto-buy vault").

We run a keeper, and like any keeper collect the fees on the buys it makes. Like
any keeper, ours could choose a due buy's moment and sandwich it within the
allowance. It holds 690 SPX in its `rewardTo`, proves it, and is a community
keeper like any other, with no special treatment (decisions 28 and 29).

What we *could* do is ship a malicious page. It could ask your wallet to sign
anything, including a vault on a factory of its own. It could not take what an
existing vault holds without the owner signing it away: only the owner's `close`
returns that, and only to the owner. The defences: a static bundle with a
reproducible build (two builds from the same source give the same IPFS address,
which `pnpm verify` checks), and source anyone can read. Pin a CID you have
verified and no future release can reach you.

## What is explicitly *not* defended

- **A compromised browser or wallet,** or an extension that can run script on the
  page.
- **SPX itself.** Vaults buy one token, whose code was read by hand. The Guard
  derives what moved from `Transfer` events, so it can't measure a token that
  lies about them. SPX is a plain contract, not a proxy.
- **An endpoint that lies** ("A malicious RPC endpoint").
- **Price risk.** A buy delivers at least the floor, which isn't a promise that
  it was a good price. A keeper who sandwiches a buy can take up to the
  allowance.
- **Buys nobody makes.** They are skipped, not made up. Nobody promises to make
  one.
- **Unaudited contracts.** A bug in the vault, its factory, the batcher or the
  registry could lose what a vault holds: at most 0.5 ETH put in per vault, with
  no limit on how many vaults one account creates. A bug in the registry alone
  cannot reach a vault's funds.
- **SPX borrowed for a buy,** for no fee from Uniswap v4: measured and
  published, not prevented ("The community window and the SPX holder registry").
- **Anonymity.** Vaults, their owners and every buy are public on chain. The
  service in use sees your IP address and your wallet address. Proving SPX held
  publishes for good that an address held it.

## Verifying the claims rather than believing them

The defences above are tests, and they run in the gate:

```bash
pnpm verify --strict
```

- **`redteam`** puts malicious versions of the four transactions in front of the
  Guard, each one change away from an honest one, and anything that is none of
  the four; the Guard must refuse every one. It also reads the app's source for
  a second way to send, any other signature, or another Guard.
- **`integration`** sends real vault transactions on the fork and runs the
  keeper; one case, the only one, waits out a 60-second community window in real
  time.
- **`contracts`** runs the forge tests on a mainnet fork at the pinned block:
  every refusal in "An auto-buy vault", "The batcher" and "The community window
  and the SPX holder registry"; the reviews' attacks; the registry against real,
  false and fuzzed proofs; every edge of the community window to the second; the
  `rewardTo` fuzz invariant; the flash-borrowed batch; and the gas the fee is
  priced from. It rebuilds the contracts and fails if an address the app and
  keeper ship is not what the source builds to.
- **`unit`** holds the rest: the connection's rules, the amounts, the reload
  during a creation, what `assertKeeperMaySign` allows, redaction, the keeper
  never reaching the app (`boundaries.test.ts`), and every request going to the
  two named services (`no-requests.test.ts`).
- **`e2e`** does all four transactions in a real browser at phone size, with a
  service that fails, refuses or goes quiet.

**Never ship `redteam` or `unit` red.** A *skip* is not a pass: stages needing
Foundry or a browser skip without them, which is why `--strict` exists.
