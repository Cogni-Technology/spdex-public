# Mainnet smoke tests

`pnpm verify` proves spDEX against a fork pinned to one block, where every
transaction is mined at once and nothing is real. That makes it a gate, and
leaves out the build people load, an endpoint's real rate limits and fee
quotes, a mempool that takes its time, and a keeper on the live chain.

`pnpm mainnet:smoke` covers those. It loads the published app in a real
browser and drives it with three **agent wallets**: keys made for this,
holding a little ether. One, the **holder agent**, also holds 690 SPX for
good, so it can be paid inside a vault's community window. The suite starts an
auto-buy, buys and stops it, then runs one keeper tick, checking every step
against the chain. It is never a `pnpm verify` stage: prices move and blocks come when
they come, so a red here is something to read, not proof of a regression. A
mainnet run spends real ether.

## What a run does, and costs

Two tests, in this order, each read back from the chain as well as the page
(`e2e-mainnet/`). Every vault is made on the current factory; the helper is the
holder agent.

| Spec | What happens | Transactions (gas measured on forks of blocks 26,110,744 and 26,110,886) |
|---|---|---|
| `1-vault` | **Start auto-buy**: a vault of two daily $5 buys, created and funded in one confirmation. Then **Stop and refund**, which returns what is left | create 233k; close 53k |
| `2-keeper` | The holder agent's SPX is proven first, from outside the page, if its proof has lapsed or has five days or less left. Then a vault of one buy, due now, made outside the page, with an hourly plan's default 15-minute window; and one tick of the keeper's own code (what `pnpm keeper` runs) makes its buy through the batcher, inside the window, and the vault pays the buy fee to the holder agent as `rewardTo` | prove 654–684k, about once a month; create 199k; batch 256–311k |

A run is about **0.75–0.8 million gas**: about 0.00016 ETH of network fees at 0.2
gwei, 0.0008 ETH at 1 gwei. One that proves adds 654,000–684,000 gas.

Besides gas, a run turns two buys' ether into SPX, which stays in the owner's
wallet. The keeper's buy is a small loss to the keeper
(`SPDEX_SMOKE_KEEPER_SUBSIDY_ETH` at most), because the app's default fee on a
small buy rarely covers a batch. The holder agent's 690 SPX is not spent: it
stays where it is, run after run.

## What it can't tell you

- **A real wallet extension.** The page's wallet is the repo's headless one
  (`packages/testing/src/wallet.ts`), signing with the agent's key in the
  test process. MetaMask's own pop-ups, fee choices and refusals still need a
  person.
- **The proof, on a fork.** A fork can't prove a fresh key's holding, so a
  rehearsal writes the record instead and `2-keeper` sends no proof. The keeper's
  own proving (`SPDEX_KEEPER_PROVE`) is not exercised.
- **Races between community keepers.** The holder agent is the only community
  keeper the suite runs. On mainnet another may win `2-keeper`'s buy inside its
  window, and the spec then fails: read it, and run it again.
- **Flash borrows.** What a borrowed balance can do at buy time is measured in
  forge (`docs/DESIGN.md`, decision 17), not here.
- **Add money, the switch to the public service, and a vault from the earlier
  test deployment.** The browser suite covers them on the pinned fork.

## Setting up

Once, on the machine that will run it.

**1. Make the wallets.**

```bash
pnpm mainnet:smoke:wallets
```

This makes three cast keystores (`spdex-smoke-owner`, `-helper`, `-keeper`) in
`~/.config/spdex-agents/keystores` (`SPDEX_SMOKE_HOME` moves it), and a random
password in `~/.config/spdex-agents/password`, readable by your user alone.
It prints the three addresses, and only those. Run again, it makes nothing
new and prints the same addresses. cast opens the keystores too:
`cast wallet address --keystore … --password-file …`.

**2. Fund them** from your own wallet: enough for a few runs at a quiet hour.

| Agent | Send | Spends |
|---|---|---|
| owner | 0.01 ETH | two vaults' funding, and their gas |
| helper | 0.002 ETH | the holder agent: its proof's gas, about once a month |
| keeper | 0.002 ETH | one batch's gas a run |

**3. Send the holder agent 690 SPX, once**, from your own wallet: 690 SPX
(`69000000000` base units; SPX has 8 decimals; the token is
`0xE0f63A424a4439cBE457D80E4f4b51aD25b2c56C`) to the helper's address. Not
from the owner agent, and not bought by the suite, which never buys SPX for
it and refuses anything that could move it ([No SPX out of an
agent](#what-keeps-it-safe)). Before anything is signed, a mainnet run checks
that the helper is an ordinary account holding at least 690 SPX, and stops
otherwise, saying so. The first run's `2-keeper` then proves it. Proving
publishes, for good, that this address held 690 SPX, and links it to these
agents in public, which is why it is an agent's address and not yours.

**4. Settings**, in `.env.local` (never committed) or the environment:

```bash
SPDEX_SMOKE_RPC_URL=https://…        # your Ethereum endpoint, for the harness; the page uses the services its build names
SPDEX_SMOKE_BASE_URL=https://…       # the published app: a gateway address of the release's CID
SPDEX_SMOKE_MAINNET=yes              # without it, a run that isn't on a fork is refused
```

And the limits, each with a default:

| Setting | Default | What it holds |
|---|---|---|
| `SPDEX_SMOKE_MAX_RUN_ETH` | 0.03 | The most one run may send out of the agent wallets, network fees included |
| `SPDEX_SMOKE_MAX_DAY_ETH` | 0.1 | The same over any 24 hours, from the ledger |
| `SPDEX_SMOKE_MAX_BASE_FEE_GWEI` | 2 | No run starts, and nothing is signed, above this base fee |
| `SPDEX_SMOKE_TIP_GWEI` | 0.05 | The priority fee the harness bids at least |
| `SPDEX_SMOKE_BUY_ETH` | 0.001 | Each vault buy's size |
| `SPDEX_SMOKE_KEEPER_SUBSIDY_ETH` | 0.001 | What the keeper's tick may lose on its buy |

Set `SPDEX_CHROMIUM_PATH` on NixOS, as for the e2e stage (`docs/DEVELOPMENT.md`).

## Running it

```bash
pnpm mainnet:smoke
```

It starts by saying what kind of run this is, the base fee, the budget left,
each agent's balance, and the holder agent's SPX and proof. It ends with
every transaction it sent (which step, which wallet, its gas and cost) and
each agent's balance before and after; the same goes to
`.mainnet-smoke/runs/<run>.summary.json`. A failed test leaves a screenshot
and a trace in `.mainnet-smoke/results/`. Traces hold the endpoint's address
and every request, which is why `.mainnet-smoke/` is gitignored.

Each transaction is appended to `~/.config/spdex-agents/ledger.jsonl` as it is
signed, and settled with its real cost once mined: that is what the daily
limit reads. One test runs at a time, and nothing is retried: a retry would
send real transactions again.

A vault a failed test left funded is closed by the spec's own clean-up, from
its owner's key. If the run stopped too hard for that, the summary lists it
under STILL OPEN, and the next run's clean-up closes it: it closes any vault
an agent owns that still holds something, on any listed factory, not only
that run's. The sweep closes it too.

## Rehearsing on a fork

Do this first, and after any change to the suite. Nothing real is at stake:

```bash
pnpm mainnet:smoke:fork                               # terminal 1: a fork of today's chain on :8547
VITE_SPDEX_DEFAULT_RPC_URL= VITE_SPDEX_CANONICAL_ORIGIN= VITE_SPDEX_CHAIN_ID=1 \
  VITE_SPDEX_PUBLIC_FALLBACK_RPC_URL=http://127.0.0.1:8547 \
  pnpm --filter @spdex/web exec vite --port 5198 --strictPort               # terminal 2: the app on it
SPDEX_SMOKE_RPC_URL=http://127.0.0.1:8547 SPDEX_SMOKE_BASE_URL=http://localhost:5198 pnpm mainnet:smoke
```

The app reads the services its build names and has no setting for them, so a
rehearsal needs a copy that names the fork, as above. (Vite listens on
`localhost`, which Node may resolve to `::1` only, so the base URL says
`localhost`, not `127.0.0.1`.)

The global setup knows a fork by `web3_clientVersion` (anvil), and then:

- makes three fresh keys and funds them on the fork;
- deploys any contract in `deployments.json` the fork lacks, in order,
  through the deterministic deployer (`deployReleaseCalls`); a fork of
  today's chain lacks none;
- gives the holder agent its 690 SPX and a registry record, and nothing else,
  with `anvil_setStorageAt`: its SPX balance (SPX's balances are its mapping
  at slot 1) and its `validUntil` (the registry's mapping at slot 0) as if it
  had just proven, then checks that the registry finds it eligible. A fresh
  key never held SPX at a block anyone can prove, and anvil can't prove the
  blocks it mines (their state root is zero), so neither the transfer nor the
  proof can happen for real on a fork.

It never opens the keystores on a fork.

This fork is today's chain, not the pinned one the gate uses (`pnpm
anvil:fork`, :8545), and it is yours: to rehearse a quiet hour, lower its
base fee before a run with `cast rpc anvil_setNextBlockBaseFeePerGas
100000000 --rpc-url http://127.0.0.1:8547` and `cast rpc evm_mine …`.

## Giving the ether back

```bash
pnpm mainnet:smoke:sweep 0xYourAddress          # says what it would do
pnpm mainnet:smoke:sweep 0xYourAddress --send   # does it
```

It closes any vault an agent owns that still holds something, on every
release's factory, sends each agent's SPX and WETH to the address, then its
ether, all of it but the last transfer's exact network fee. It refuses a fork
(`--fork` rehearses it with a `SPDEX_SMOKE_HOME` of throwaway keystores), and
refuses an agent's own address.

It leaves the holder agent's SPX where it is, and says so: the 690 SPX you
sent it is not the suite's to move (decision 33). If you are retiring the
agents, send it back yourself before the sweep, while the helper still has
gas: `cast send 0xE0f63A424a4439cBE457D80E4f4b51aD25b2c56C
"transfer(address,uint256)" 0xYourAddress <amount> --keystore
~/.config/spdex-agents/keystores/spdex-smoke-helper --password-file
~/.config/spdex-agents/password --rpc-url …` (about 35,000 gas).

## What keeps it safe

**Before anything runs**, the global setup refuses a run whose endpoint is not
chain 1. It also refuses:

- a run that is not on a fork, unless `SPDEX_SMOKE_MAINNET=yes`;
- a base fee above its limit;
- a mainnet run without the current registry, factory and batcher deployed;
- a holder agent that isn't an ordinary account, or holds less than 690 SPX;
- agents with no ether;
- a day whose budget is spent.

**Every transaction the harness signs** (`e2e-mainnet/wallet.ts`), for the
page or for a spec, is checked before the key is used:

- **Where it goes.** The current factory. A vault any listed factory vouches for
  (`isVault`), and only one an agent owns; a buy only when it pays an agent. The
  SPX holder registry, for `prove` alone, with no ether, for the holder agent, and
  only when the proof moves its `validUntil`: one that would revert `NotNewer` is
  never signed. Anything else is refused, so a build that tried to send elsewhere
  fails the run instead.
- **No SPX out of an agent** (decision 33 of `docs/DESIGN.md`). SPX is not on the
  list above, so no transfer, approval or permit of it is ever signed. Only the
  sweep, run by hand, moves the owner's and the keeper's.
- **What it bids.** Never above twice `SPDEX_SMOKE_MAX_BASE_FEE_GWEI` plus
  the tip per gas. A send from the page is signed at the fees the page
  suggested, as a wallet's "site suggested" setting would, so a run tests
  spDEX's own fee choice. Where the harness prices a transaction itself, the
  tip is at least `SPDEX_SMOKE_TIP_GWEI`, because an endpoint may quote 1 wei
  (Alchemy's `eth_maxPriorityFeePerGas` does).
- **What it may cost.** Its value, plus its gas limit at that price, must fit
  the run's and the day's limits. Ether that comes back later is not
  credited, so the figure is never below what really left.

**On the page's side:**

- `eth_sendTransaction` is the only request the page's wallet signs, and only
  after the checks above. Any other request to sign or send is refused.
- It is signed at the price the page asked for. That price is the app's own
  choice, and part of what is being tested.

**The keeper signs for itself**, so `2-keeper` bounds its tick from
outside (`e2e-mainnet/keeper.ts`):

- room in the budget for one batch at the highest price its policy allows;
- a send hook that lets one transaction out, and refuses any other. It reads what
  the transaction may cost from its signed bytes and records it in the budget
  before it leaves;
- the keeper's own rule (`assertKeeperMaySign`).

A connection lost for longer than the harness's retries (about 30 seconds)
costs the keeper a tick, not the run: the next tick picks up what the last
one sent, as `pnpm keeper` does. Anywhere else it fails the test.

**The keys** are cast keystores. Their password reaches cast through its
environment, never a command line, and a key only ever passes over a pipe into
the test process's memory. Nothing prints, logs or stores one. Whatever can
read the password file can spend from these wallets. That is the whole of
their protection, so they hold small amounts.

**Agents running it.** A mainnet run spends real ether, so an agent runs one
only within limits the wallets' owner has written down: these settings, set
by them, and a record of what they allowed. The ledger is what anyone can
check afterwards.
