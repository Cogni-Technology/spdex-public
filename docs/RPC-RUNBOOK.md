# RPC runbook

How the built-in connection is set up, and what to do when its key leaks
or runs out.

## The premise: the key is public

A key built into a static bundle ships to every visitor and can be read out of
the JavaScript in seconds; obfuscation doesn't change that. A proxy would, but
a proxy is a backend that sees every user's IP and queries (`AGENTS.md`, rule
5). So the design assumes the key will be extracted and caps what it can
cost. The settings below can bound the bill, keep other websites from using
the key in their visitors' browsers, and keep it off other chains and costly
services. They can't stop a script that sends its own `Origin`, limit any one
visitor (everyone, abuser included, shares one account's throughput and
month), or keep the site working once someone has drained the month.

## How the app uses it

Nobody chooses a connection, and there is no setting (`AGENTS.md`, rule 4;
`apps/web/src/lib/connection.ts`).

| Where the app is opened | What it uses |
|---|---|
| One of `VITE_SPDEX_CANONICAL_ORIGIN`'s origins | The built-in service, `VITE_SPDEX_DEFAULT_RPC_URL` |
| Anywhere else: an IPFS gateway, a copy | The public service, `VITE_SPDEX_PUBLIC_FALLBACK_RPC_URL` |
| Any origin, when the built-in service refuses, is over its limit or doesn't answer | The public service, for the rest of the visit |

- **A build that names no origin** uses the built-in service everywhere: only for
  development.
- **Nothing is sent to either** until the disclaimer is accepted. It names both
  providers, and the footer names the one in use and says it can see the
  visitor's IP address. Change a provider here and change the disclaimer with it.
- **Never in the middle of a transaction.** One is read, checked and handed to
  the wallet over one service. If that service fails on the way, nothing is sent,
  and the next press reads and checks everything again on the other.
- **The public service must answer `eth_simulateV1`.** Without it the Guard can't
  check a transaction that sends ether, so nobody could start an auto-buy through
  it. `ethereum-rpc.publicnode.com` answered it on 2026-12-15. It refuses old
  event logs, so past buys may be missing there; the card says so.
- **A rotation needs a new build.** The key is never saved in a browser, so a
  visitor has the new one from their next load.

## Alchemy setup

Checked against Alchemy's documentation on 2026-09-28; dashboard labels are
the documentation's (the dashboard itself wasn't opened). Points marked
*unverified* weren't confirmed either way.

### 1. A separate account

An Alchemy account used only for the shipped key: its own email, 2FA on.
Throughput, the monthly cap, alerts and request logs are per account, so
sharing one with `SPDEX_FORK_RPC_URL` (the archive endpoint that seeds the
local fork and the forge tests, kept in `.env.local`, never shipped) would let
a public abuser throttle the tests and put fork replays on the public budget.
(Whether one login can hold two teams is *unverified*; a second email always
works.)

### 2. Create the app

1. [dashboard.alchemy.com](https://dashboard.alchemy.com/) → team menu →
   **Team Overview** → **Apps** tab → **Create new app**.
2. **Name**: `spdex-release-<YYYY-MM>`. **Description**: "Shipped in the public
   bundle; public by construction; see docs/RPC-RUNBOOK.md".
3. **Chains**: **Ethereum Mainnet** only.
4. **Services**: **Node API** only. Leave NFT, Token, Transfers, Prices,
   Portfolio, Webhooks, Smart WebSockets, Wallet, Bundler, Gas Manager and
   Transaction Simulation off. `alchemy_simulateAssetChanges` costs 2,500
   compute units (CU) a call; spDEX never sends it, and an abuser shouldn't be
   able to. The app's test-run is `eth_simulateV1`, a 40-CU Node API method
   (step 5 checks that it answers).
5. **Create App**. The API key is at the top right of the app's page; the
   HTTPS URL, `https://eth-mainnet.g.alchemy.com/v2/<key>`, is on its
   **Endpoints** tab.

Where the chain and service toggles live after creation is *unverified*. The
Admin API (see Rotation) sets both exactly.

### 3. Security tab

Apps → the app → **Security**. Changes "may take a few minutes to propagate".

**Allowlist Domains: the canonical origins' hosts, exactly.**

- One entry per origin in `VITE_SPDEX_CANONICAL_ORIGIN` (e.g. `spdex.example`,
  and `spdex.eth.limo` if that origin is listed too). The two lists must
  match: an origin only the app lists is refused, and one only Alchemy lists
  is never used.
- Matching is exact: `spdex.example` does not cover `www.spdex.example`, and
  `*.spdex.example` covers every subdomain but not `spdex.example`. Serve one
  host and redirect the other. A Cloudflare IPFS gateway can only be a
  subdomain, so there it is `www`, with the bare domain redirecting.
- Once the list has an entry, a request with no `Origin` is refused. Browsers
  always send one on these requests (checked in Chromium).
- Never list `ipfs.io`, `dweb.link`, `*.ipfs.dweb.link`, `*.eth.limo`,
  `localhost` or a staging host: a gateway's origin lends the key to every
  site the gateway serves. Give staging its own app.
- Whether an entry's scheme or port is enforced is *unverified*.

This is abuse mitigation, not access control: a browser sets `Origin`
honestly, `curl` sets it to anything.

**Allowlist Addresses: leave it empty.** It is not a real control:

- It covers four methods only: `eth_call`, `eth_getCode`, `eth_getLogs`,
  `eth_getStorageAt`. Not `eth_simulateV1`, which runs any call against any
  contract, and not `eth_estimateGas`, `eth_getBalance` or
  `eth_sendRawTransaction`.
- Multicall3 has to be on it, and Multicall3 calls any contract for anyone.
- It breaks things the app reads directly: a new vault's code and event logs,
  at addresses no list can name.

**Allowlist IPs: leave it empty.** Visitors come from everywhere; any entry
refuses all of them.

**JWT: don't set it up.** A JWT has to be signed, short-lived, by a server
holding the private key, and spDEX has no server. A long-lived JWT baked into
the bundle is the key again, with an expiry.

### 4. Plan, cap and alerts

The monthly limit and the throughput are the account's, shared by every
visitor and anyone who extracts the key. No plan limits a visitor, and none
below Enterprise limits an app.

**While it's a community prototype: Free.**

- A hard stop at 30M CU a month, and a $0 bill whatever happens.
- 300 CU/s for everyone together, over a 10-second window: about four or five
  fresh page loads every ten seconds before Alchemy answers "busy" (it may
  allow more when it has capacity).
- `eth_getLogs` ranges of 10 blocks on Ethereum: past buys reach back only a
  little, and the card says so.
- No alerts, and an hour of request logs.

**For a public launch: Pay As You Go, with a Usage Limit.** (Alchemy's older
pages on "auto-scale" and prepaid limits describe a retired model.)

1. Upgrade the account: $0.525 per million CU, 10,000 CU/s.
2. **Billing Settings** (dashboard.alchemy.com/settings/billing) → **Usage
   Limit**, in dollars or CU. Start around $25–50 a month (about 48–95M CU).
   Usage stops at the limit. Raise it deliberately, never ahead of need.
3. dashboard.alchemy.com/settings/alerts → **Create new alert**, three times:
   - a **Usage Alert** at 50% of the Usage Limit;
   - a **Usage Alert** at 80%;
   - an **Error Rate** alert at about 5% over 10 minutes. Refused origins and
     "busy" answers count as errors ("success" is a 2xx with no error field),
     so this is the alert that says the key is used elsewhere, or that
     visitors are being turned away.
4. Weekly, while traffic is new: **Request Logs** (7 days on Pay As You Go),
   filtered by 4xx and by method. A jump in `eth_getLogs` or `eth_simulateV1`,
   or many requests refused for their origin, means the key is in use
   somewhere else.

### 5. Check it

A few minutes after saving. Load the URL without printing it:

```bash
read -rs U        # paste the endpoint URL, then Enter
O=https://spdex.example
body='{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[]}'
post() { curl -sS -o /dev/null -w '%{http_code}\n' -X POST "$U" -H 'content-type: application/json' "$@"; }

post -H "Origin: $O" --data "$body"                          # expect 200
post --data "$body"                                           # expect 403 (Unspecified origin not on whitelist)
post -H 'Origin: https://evil.example' --data "$body"         # expect 403 (Origin not on whitelist.)

# The Guard's test-run, as the app sends it: expect a result array, not an error.
curl -sS -X POST "$U" -H 'content-type: application/json' -H "Origin: $O" --data '{"jsonrpc":"2.0","id":1,"method":"eth_simulateV1","params":[{"blockStateCalls":[{"stateOverrides":{"0x5d0e000000000000000000000000000000005d0e":{"balance":"0xde0b6b3a7640000"}},"calls":[{"from":"0x5d0e000000000000000000000000000000005d0e","to":"0x5d0e00000000000000000000000000000000beef","value":"0x1"}]}],"validation":false,"traceTransfers":true},"latest"]}'

# The browser's preflight: expect access-control-allow-origin: $O
curl -sS -i -X OPTIONS "$U" -H "Origin: $O" -H 'Access-Control-Request-Method: POST' | grep -i '^access-control'

# A keeper's proof, only if a keeper uses this key: expect a "result" holding "accountProof".
curl -sS -X POST "$U" -H 'content-type: application/json' -H "Origin: $O" --data '{"jsonrpc":"2.0","id":1,"method":"eth_getProof","params":["0xE0f63A424a4439cBE457D80E4f4b51aD25b2c56C",["0x2cd15052f745ae9a174ed167090c02aab286845a4a6c734be356630a513bcdd9"],"finalized"]}' | head -c 200; echo
```

If `eth_simulateV1` is refused, switch on Transaction Simulation and try
again (which service gates it is *unverified*; it is priced as a Node API
method). The same key against `https://base-mainnet.g.alchemy.com/v2/…` should
be refused by the chain setting; that a switched-off service refuses its
methods is *unverified*. The last check reads one holder's SPX balance slot
(the Uniswap v2 SPX/WETH pair's, only because its address is public); "Proving
SPX held: `eth_getProof`", below, says what a refusal means.

Alchemy documents these refusals as HTTP 403 with JSON-RPC code -32600.
Whether a 403 carries CORS headers is *unverified*; without them a browser
sees only "Failed to fetch".

## What a visit costs

Not measured yet for this app. It reads prices, fees and, with a wallet
connected, the account's vaults on load and every 30 seconds while the page is
open; starting or stopping adds a few reads and one `eth_simulateV1`. Measure it
from the dashboard in the first days, and set the limit from that.

Abuse: a script at Free's 300 CU/s empties the month in about 28 hours; at Pay
As You Go's 10,000 CU/s it spends about $18.90 an hour, so a $50 Usage Limit
lasts about two and a half hours. Then the key is capped for everyone until
the month turns or the limit is raised.

## When the key is busy or capped

The app moves the visit to the public service by itself, and the footer then
names that one. People can go on; you lose the built-in service's longer logs.
The **Error Rate** alert is what tells you. Raise the limit or rotate the key.

If the public service fails too, the page says it can't reach Ethereum, and that
vaults keep their rules and their money.

## Build-time wiring

```bash
VITE_SPDEX_DEFAULT_RPC_URL=https://eth-mainnet.g.alchemy.com/v2/KEY
VITE_SPDEX_CANONICAL_ORIGIN=https://spdex.example            # or: https://spdex.example,https://spdex.eth.limo
VITE_SPDEX_PUBLIC_FALLBACK_RPC_URL=https://ethereum-rpc.publicnode.com
```

Write each canonical origin as the browser does (scheme, host and port, no
path, no trailing slash); commas or spaces separate several. A bare host
(`spdex.example`, as the Domains list writes it) is not an origin: `vite
build` refuses it. `apps/web/vite.config.ts` layers the committed
`.env.defaults` under the environment and `.env.local`, which is how the
public fallback reaches every build.

**Never commit a key.** `.env.local` is gitignored; `.env.defaults` leaves it
empty on purpose. The key is part of the build, so it is part of the CID and
published with the release's other settings (`docs/IPFS-RELEASE.md`): every
rotation is a new CID.

## Rotation

On any suspicion, and at least yearly.

**The graceful way** (planned, or a suspected leak):

1. Create a new app with the same settings **before** using it: Ethereum
   Mainnet only, Node API only, the same Domains. A new key with default
   settings is an unrestricted key.
2. Update `VITE_SPDEX_DEFAULT_RPC_URL` and rebuild.
3. Publish the new build and update the DNSLink record
   (`docs/IPFS-RELEASE.md`). Returning visitors pick up the new key on their
   next load.
4. Leave the old app live for an hour or so (open tabs and cached copies still
   use it), then delete it.

The Admin API makes the app the same way every time. Create an access key at
dashboard.alchemy.com/settings/security with only App Management (read and
write), and keep it in a password manager, never in the repo. Each allowlist
`PUT` replaces the whole list. (Endpoints as Alchemy documents them; not run
from here.)

```bash
curl -X POST https://admin-api.alchemy.com/v1/apps \
  -H "Authorization: Bearer $ALCHEMY_ACCESS_KEY" -H 'content-type: application/json' \
  -d '{"name":"spdex-release-2026-10","description":"Public by construction","networkAllowlist":["ETH_MAINNET"],"products":["node-api"]}'
curl -X PUT https://admin-api.alchemy.com/v1/apps/$APP_ID/origin-allowlist \
  -H "Authorization: Bearer $ALCHEMY_ACCESS_KEY" -H 'content-type: application/json' \
  -d '{"originAllowlist":[{"name":"canonical","value":"spdex.example"}]}'
```

**The emergency way** (the key is being drained now): the app → **App
Settings** tab → **Rotate API key**, then confirm; it needs a team admin. The
settings and allowlists are kept, and the old key stops working within 2
minutes, which breaks every open tab and every older build at once: rebuild
and publish straight away. If the section is missing, rotation isn't enabled
for the team: use the graceful way and delete the old app.

## Proving SPX held: `eth_getProof`

The app doesn't prove. A community keeper's paid address has to show, every 30
days and from Ethereum's own state, that it held 690 SPX at the end of a recent
block (`docs/KEEPER.md`, "Becoming a community keeper"). With
`SPDEX_KEEPER_PROVE=1` the keeper builds that proof from two reads through its
own endpoint:

- `eth_getBlockByNumber("finalized", false)`: the block proven, about 13
  minutes old; the keeper rebuilds its header and refuses it unless it hashes to
  the block's hash;
- `eth_getProof(SPX, [key], <that block>)`, where `key` is
  `keccak256(abi.encode(holder, 1))`, the holder's slot in SPX's balances
  (`cast index address <holder> 1` prints it).

**Which services answer it**, asked for the `finalized` block (about 64
blocks behind the head) on 2026-10-03 with the commands below:

| Service | `eth_getProof` at `finalized` |
|---|---|
| Alchemy's Node API, the test account's archive key (`SPDEX_FORK_RPC_URL`) | Answers: an account proof of 9 nodes (3,759 bytes) and the storage proof |
| The public fallback, `ethereum-rpc.publicnode.com` | Refuses: "distance to target block exceeds maximum proof window". It answered for the head block alone |
| Your own node | An archive node answers for any block. A full node answers only for blocks whose state it still holds: geth keeps the last 128 (*unverified*), which covers `finalized`; reth answers only as far back as its `--rpc.eth-proof-window` allows, the head alone by default (*unverified*) |

A keeper that proves needs an endpoint that answers. The public fallback doesn't.

**Check one.** With Foundry, expect JSON with `accountProof` and
`storageProof`:

```bash
read -rs U        # paste the endpoint URL, then Enter
cast proof --rpc-url "$U" -B finalized 0xE0f63A424a4439cBE457D80E4f4b51aD25b2c56C \
  0x2cd15052f745ae9a174ed167090c02aab286845a4a6c734be356630a513bcdd9   # the SPX/WETH pair's balance slot; any holder's will do
```

With `curl` alone, use step 5's last check. A service with no Domains list
needs no `Origin`; the built-in key refuses every request without one (add
`--rpc-headers "Origin: $O"` to `cast`).
