# Checking spDEX, and doing without it

Nobody vouches for spDEX, and it asks you to trust nobody. This page says how
to check a copy of it, and how to use your vaults without it. You need only
your wallet, a block explorer, or the source.

## Verify a build

A page can't vouch for itself: whatever served it could have changed what it
says. Open a release's CID through your own IPFS node or a gateway you trust,
or rebuild it and compare:

```bash
git clone <where the source is published> spdex && cd spdex
git checkout <release tag>
pnpm install --frozen-lockfile
pnpm build:release    # with the VITE_SPDEX_* values the release published
pnpm ipfs:cid
```

Those values are part of what is built, so without them the CID won't match. A
match shows the CID holds exactly what this source builds. It doesn't make the
source safe, and it can't show that a tab is running those files: only opening
the CID yourself does. `docs/IPFS-RELEASE.md` has the details.

## If spDEX disappeared

Your vaults are contracts you own. They keep their rules and their money, and
anyone's keeper can go on making their buys.

**The app** is a folder of static files. Save or pin a release, and serve it
from any web server or IPFS gateway. The built-in connection works only at the
addresses its publisher allows; everywhere else the app uses the public one. If
that is gone too, build the app with another
(`VITE_SPDEX_PUBLIC_FALLBACK_RPC_URL`).

### Close a vault and take everything back

Call `close()` from the owner's wallet:

- on a block explorer that shows the vault's contract: Contract → Write (as
  Proxy) → `close`; or
- in any wallet that lets you add data: send 0 ETH to the vault with data
  `0x43d726d6` (that is `close()`).

It sends everything the vault holds to its owner as ETH (as WETH to an owner
that can't take ether), and only the owner can call it. Do it only for a vault
whose `owner()` is your address.

The contracts' source is verified on Sourcify and Etherscan. A vault is an
EIP-1167 clone with its terms appended to its code. An explorer that doesn't
recognise it as a proxy of the verified implementation won't offer Write as
Proxy; the raw call always works.

### Make a due buy

`execute(owner)` makes a due buy and pays its fee back to the owner. It works
from the moment a buy falls due, whoever sends it. Send 0 ETH to the vault with
data `0x4b64e492` (that is `execute(address)`) followed by the owner's address
padded to 32 bytes:

```
0x4b64e492000000000000000000000000<the owner's address, 40 hex digits, no 0x>
```

It buys only when a buy is due, which the vault's `status()` says (its first
answer, `due`); otherwise it reverts, and costs only the gas of a revert. What
it buys, how much and at what floor are the vault's terms, whoever calls it.

### Find your vaults

The factory lists every vault it has made (`vaultCount()`, then
`vaultsPage(offset, limit)`, at most 1,000 at a time), and each vault's
`owner()` says whose it is. The factory, on Ethereum since block 26,134,916:

```
0xBF40f0Fb41E5EE1194173545749D80C4651bAc32
```

Your wallet's history has the creation too: a transaction to that address.

### Keep your vaults buying

Once a buy's community window has passed, anyone can make it and be paid.
Inside the window, a proven SPX holder can, or anyone who pays the fee back to
you. Run a keeper (`docs/KEEPER.md`) with your own address as its `rewardTo` to
keep yours buying, or make each buy yourself, as above.
