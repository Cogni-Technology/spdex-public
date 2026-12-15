/**
 * Auto-buy, in a real browser against the pinned fork: set up, watched,
 * bought, topped up and stopped with real transactions, signed by fresh keys.
 * What the page says is checked against the chain.
 */

import type { Page } from "@playwright/test";
import { buyFee, defaultCommunityWindow, encodeCreateVault, fundingRoom, vaultsCreatedBy, type VaultPlan } from "../packages/vault/src/index.js";
import { FORK_CHAIN_ID, FORK_URL, PUBLIC_URL, SPX, ethBalance, expect, feePaid, test, tokenBalance } from "./fixtures.js";
import { ETHER, FACTORY, chainNow, buyOutsideThePage, closeLeftoverVaults, createV1VaultAs, createVaultAs, ensureContracts, freshAccount, keyWallet, receiptOf, sendAs, vaultOnChain } from "./vaults.js";

const PHONE = { width: 390, height: 844 };
const WEEK = 604_800n;

test.beforeAll(ensureContracts);
test.afterEach(closeLeftoverVaults);

/** Every host the page itself asked anything of, by the request's method. */
function watchHosts(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.port !== "5179") asked.push(url.origin);
  });
  return asked;
}

/** Continue, pressed until it takes: the gate ignores a tap in its first 400 ms. */
async function pastDisclaimer(page: Page): Promise<void> {
  await expect(async () => {
    await page.getByTestId("disclaimer-continue").click({ timeout: 1_000 });
    await expect(page.getByTestId("disclaimer")).toHaveCount(0, { timeout: 500 });
  }).toPass();
}

async function plan(amountPerBuy: bigint, maxBuys: bigint): Promise<VaultPlan> {
  return {
    marketIndex: 0n,
    amountPerBuy,
    interval: WEEK,
    maxBuys,
    startAt: await chainNow(),
    keeperReward: buyFee(amountPerBuy).reward,
    maxSlippageBps: 200n,
    communityWindow: defaultCommunityWindow(WEEK),
    turnBuckets: 0n,
  };
}

test("set up, buy, look back, stop: the whole of it, on a phone", async ({ page, context }) => {
  await page.setViewportSize(PHONE);
  const owner = await freshAccount(ETHER, { owner: true });
  const wallet = await keyWallet(context, owner);
  await page.goto("/");

  // The figures are there before a wallet is.
  await expect(page.getByTestId("buys")).toHaveText("12");
  // The risks are in the open, not only in a fold.
  await expect(page.getByTestId("risks")).toContainText("Unaudited");
  await expect(page.getByTestId("risks")).toBeVisible();
  await page.getByTestId("connect").click();

  await page.getByTestId("count").fill("3");
  await expect(page.getByTestId("buys")).toHaveText("3");
  const start = page.getByTestId("start");
  await expect(start).toBeEnabled({ timeout: 60_000 });
  await start.click();

  await expect(page.getByTestId("notice")).toContainText("Your auto-buy is on", { timeout: 120_000 });
  const card = page.getByTestId("vault");
  await expect(card).toHaveCount(1);
  const address = (await card.getAttribute("data-vault"))!;
  const made = await vaultOnChain(address);
  expect(made.owner).toBe(owner.address);
  // $25 at the pinned block's price, about $2,450 an ETH.
  expect(made.terms.amountPerBuy).toBeGreaterThan(ETHER / 110n);
  expect(made.terms.amountPerBuy).toBeLessThan(ETHER / 90n);
  expect(made.terms.maxBuys).toBe(3n);
  expect(made.terms.interval).toBe(WEEK);
  // What went in is exactly what the three buys and their fees need.
  expect(made.status.wethBalance).toBe(3n * (made.terms.amountPerBuy + made.terms.keeperReward));
  expect(fundingRoom(made)).toBe(0n);

  // The notice is its title and an ×, and the app offers no way to send the buy.
  await page.getByTestId("notice-dismiss").click();
  await expect(page.getByTestId("notice")).toHaveCount(0);
  await expect(card).toHaveAttribute("data-status", "due");
  await expect(card.getByRole("button", { name: "Buy now" })).toHaveCount(0);
  // Somebody else's program sends it, and the open page finds out by itself.
  await buyOutsideThePage(owner, address);
  await expect(card.getByTestId("buys-done")).toContainText("1 of 3 buys done", { timeout: 60_000 });
  const bought = await vaultOnChain(address);
  expect(bought.buysDone).toBe(1n);
  expect(await tokenBalance(SPX, owner.address)).toBeGreaterThan(0n);
  await expect(card.getByTestId("next-buy")).toContainText(/in (6d 23h|7d 0h)/);
  await expect(page.getByTestId("spx-balance")).toContainText("SPX");
  await card.getByText("Past buys and details").click();
  await expect(card.locator('[data-testid="past-entry"][data-kind="bought"]')).toHaveCount(1);

  // Nothing is wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);

  // Stopping asks once, then everything left comes back.
  const held = (await vaultOnChain(address)).status.wethBalance;
  const before = await ethBalance(owner.address);
  await card.getByTestId("stop").click();
  await card.getByTestId("stop-no").click();
  expect(wallet.hashes).toHaveLength(1);
  await card.getByTestId("stop").click();
  await card.getByTestId("stop-yes").click();
  await expect(page.getByTestId("notice")).toContainText("Auto-buy stopped", { timeout: 120_000 });
  expect((await vaultOnChain(address)).closed).toBe(true);
  expect(await ethBalance(owner.address)).toBe(before + held - (await feePaid(wallet.hashes[1]!)));
  // And the form is back for another.
  await expect(page.getByTestId("buy-form")).toBeVisible();
  await expect(page.getByTestId("earlier")).toContainText("Earlier auto-buys (1)");
});

test("vaults from both factories are found, with nothing saved in this browser", async ({ page, context }) => {
  const owner = await freshAccount(ETHER, { owner: true });
  const terms = await plan(ETHER / 100n, 2n);
  const { communityWindow: _window, turnBuckets: _turns, ...older } = terms;
  const v1 = await createV1VaultAs(owner, older);
  const v2 = await createVaultAs(owner, terms);
  await keyWallet(context, owner, { trusted: true });
  await page.goto("/");

  // A wallet that trusts the site is known without a press.
  await expect(page.getByTestId("vault")).toHaveCount(2, { timeout: 60_000 });
  // The earlier factory's vaults take another call to buy, and are read the same.
  await buyOutsideThePage(owner, v1);
  await expect(page.locator(`[data-vault="${v1}"]`).getByTestId("buys-done")).toContainText("1 of 2 buys done", { timeout: 60_000 });
  for (const vault of [v1, v2]) {
    const card = page.locator(`[data-vault="${vault}"]`);
    await card.getByTestId("stop").click();
    await card.getByTestId("stop-yes").click();
    await expect.poll(async () => (await vaultOnChain(vault)).closed, { timeout: 60_000 }).toBe(true);
    await expect(card.getByTestId("stop")).toHaveCount(0, { timeout: 60_000 });
  }
});

test("a vault made without enough ETH can be topped up, with exactly what it needs", async ({ page, context }) => {
  const owner = await freshAccount(ETHER, { owner: true });
  const terms = await plan(ETHER / 100n, 2n);
  const made = await sendAs(owner, { to: FACTORY, data: encodeCreateVault(terms), value: terms.amountPerBuy });
  const vault = vaultsCreatedBy(FACTORY, made.logs)[0]!.vault;
  await keyWallet(context, owner, { trusted: true });
  await page.goto("/");
  const card = page.getByTestId("vault");
  await expect(card).toHaveAttribute("data-status", "needs-eth", { timeout: 60_000 });
  await card.getByTestId("add-eth").click();
  await expect(page.getByTestId("notice")).toContainText("Money added", { timeout: 120_000 });
  expect((await vaultOnChain(vault)).status.wethBalance).toBe(2n * (terms.amountPerBuy + terms.keeperReward));
  await expect(card.getByTestId("add-eth")).toHaveCount(0);
});

test("a wallet short of ETH is told how much more, and keeps enough to stop", async ({ page, context }) => {
  // Enough for two buys of about 0.0102 ETH, and nothing for the network.
  const owner = await freshAccount((ETHER * 205n) / 10_000n);
  await keyWallet(context, owner, { trusted: true });
  await page.goto("/");
  await page.getByTestId("count").fill("2");
  const more = page.getByTestId("get-eth");
  await expect(more).toContainText("You need about", { timeout: 60_000 });
  await expect(more.getByTestId("address-qr")).toContainText(new RegExp(owner.address, "i"));
  await expect(page.getByTestId("start")).toBeDisabled();
  // One buy fewer leaves room for both network fees.
  await page.getByTestId("count").fill("1");
  await expect(more).toHaveCount(0);
  await expect(page.getByTestId("start")).toBeEnabled();
});

test("the bar sets how many buys and the total, and ends where the vault is full", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/");
  const bar = page.getByTestId("count");
  const summary = page.getByTestId("summary");
  const total = async () => Number((await summary.locator("strong").innerText()).replace(/[^0-9.]/g, ""));
  await page.getByTestId("preset-5").click();
  await page.getByTestId("every-86400").click();
  await expect(page.getByTestId("buys")).toHaveText("14");
  const fortnight = await total();
  // Dragged by its handle, as a finger would.
  const box = (await bar.boundingBox())!;
  const x = (count: number) => box.x + 14 + ((count - 1) / 59) * (box.width - 28);
  await page.mouse.move(x(14), box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x(30), box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("buys")).toHaveText("30");
  expect(await total()).toBeCloseTo((fortnight * 30) / 14, 0);
  // And by the arrow keys, one buy at a time.
  await bar.press("ArrowRight");
  await expect(page.getByTestId("buys")).toHaveText("31");
  // A bigger amount is held to what fits, and says so; the choice comes back with the smaller one.
  await page.getByTestId("amount").fill("250");
  await expect(page.getByTestId("buys")).toHaveText("4");
  await expect(page.getByTestId("vault-full")).toBeVisible();
  await page.getByTestId("preset-5").click();
  await expect(page.getByTestId("buys")).toHaveText("31");
  // Another rhythm starts from its own usual number.
  await page.getByTestId("every-2592000").click();
  await expect(page.getByTestId("buys")).toHaveText("6");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
});

test("a page reloaded while its vault is being created comes back to it", async ({ page, context }) => {
  const owner = await freshAccount(ETHER, { owner: true });
  const wallet = await keyWallet(context, owner, { trusted: true });
  await page.goto("/");
  await expect(page.getByTestId("start")).toBeEnabled({ timeout: 60_000 });
  // The receipt stays out of reach until after the reload.
  const hold = (body: string | null) => body !== null && body.includes("eth_getTransactionReceipt");
  let holding = true;
  await page.route(
    (url) => url.href.startsWith(FORK_URL) || url.href.startsWith(PUBLIC_URL),
    async (route) => {
      if (holding && hold(route.request().postData())) {
        return route.fulfill({
          status: 200,
          headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" },
          contentType: "application/json",
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, result: null }),
        });
      }
      return route.fallback();
    },
  );
  await page.getByTestId("start").click();
  await expect.poll(() => wallet.hashes.length, { timeout: 60_000 }).toBe(1);
  // The hash is known a moment before the fork has mined it.
  await expect.poll(() => receiptOf(wallet.hashes[0]!).then(() => true, () => false), { timeout: 30_000 }).toBe(true);
  holding = false;
  await page.reload();
  await expect(page.getByTestId("vault")).toHaveCount(1, { timeout: 60_000 });
  await expect(page.getByTestId("pending")).toHaveCount(0);
  expect(wallet.hashes).toHaveLength(1);
});

test("when the built-in service turns the page away, it uses the public one and says so", async ({ page }) => {
  await page.route(
    (url) => url.href.startsWith(FORK_URL),
    (route) => route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }, body: "origin not allowed" }),
  );
  await page.goto("/");
  await expect(page.getByTestId("footer-connection")).toContainText(`${new URL(PUBLIC_URL).host}, a public service`, { timeout: 60_000 });
  await expect(page.getByTestId("network-fee")).toContainText("about $");
});

test.describe("a first visit", () => {
  test.use({ showDisclaimer: true });
  test("the disclaimer fits the screen, button and all, and only its text scrolls", async ({ page }) => {
    await page.goto("/");
    for (const size of [{ width: 390, height: 844 }, { width: 390, height: 664 }, { width: 320, height: 568 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(size);
      const box = (await page.getByTestId("disclaimer").boundingBox())!;
      expect(box.y, `${size.height} top`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${size.height} bottom`).toBeLessThanOrEqual(size.height);
      await expect(page.getByTestId("disclaimer-continue")).toBeInViewport({ ratio: 1 });
      const scrolls = await page.getByTestId("disclaimer-backdrop").evaluate((el) => el.scrollHeight > el.clientHeight);
      expect(scrolls, `${size.height} page scroll`).toBe(false);
      if (size.width < 400) expect(await page.getByTestId("disclaimer-text").evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    }
  });

  test("asks nothing of the network or the wallet until the disclaimer is continued past", async ({ page, context }) => {
    const owner = await freshAccount(ETHER);
    await keyWallet(context, owner, { trusted: true });
    const asked = watchHosts(page);
    await page.goto("/");
    await expect(page.getByTestId("disclaimer")).toBeVisible();
    await page.waitForTimeout(1_500);
    expect(asked).toEqual([]);
    await page.getByTestId("disclaimer-continue").click();
    await expect(page.getByTestId("wallet-line")).toBeVisible({ timeout: 60_000 });
    expect(new Set(asked)).toEqual(new Set([new URL(FORK_URL).origin]));
  });
});

test("a wallet on another network is asked to switch, and nothing can be started", async ({ page, context }) => {
  expect(FORK_CHAIN_ID).not.toBe(1);
  const owner = await freshAccount(ETHER);
  await keyWallet(context, owner, { trusted: true });
  await context.addInitScript(() => {
    const eth = (window as unknown as { ethereum: { request(args: { method: string }): Promise<unknown> } }).ethereum;
    const real = eth.request.bind(eth);
    eth.request = (args) => (args.method === "eth_chainId" ? Promise.resolve("0x1") : real(args));
  });
  await page.goto("/");
  await expect(page.getByTestId("wrong-network")).toContainText("Your wallet is on Ethereum", { timeout: 60_000 });
  await expect(page.getByTestId("start")).toHaveCount(0);
});

test.describe("from a phone's browser into a wallet app", () => {
  test.use({ showDisclaimer: true });

  test("the buttons stand apart, and the form and the disclaimer come along", async ({ page, browser }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148" }));
    await page.setViewportSize(PHONE);
    await page.goto("/");
    await pastDisclaimer(page);
    await page.getByTestId("preset-5").click();
    await page.getByTestId("every-86400").click();
    await page.getByTestId("count").fill("33");
    // Each wallet's button, then the line under them: none touches the next.
    const boxes = [];
    for (const id of ["metamask", "coinbase", "trust"]) boxes.push((await page.getByTestId(`wallet-link-${id}`).boundingBox())!);
    boxes.push((await page.getByText("Another wallet?").boundingBox())!);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.y - (boxes[i - 1]!.y + boxes[i - 1]!.height)).toBeGreaterThanOrEqual(8);

    const href = (await page.getByTestId("wallet-link-coinbase").getAttribute("href"))!;
    const address = new URL(href).searchParams.get("cb_url")!;
    // The wallet app's browser: no storage from the first, and a wallet in it.
    const inWallet = await browser.newContext();
    try {
      await keyWallet(inWallet, await freshAccount(ETHER));
      const there = await inWallet.newPage();
      await there.goto(address);
      await expect(there.getByTestId("buys")).toHaveText("33");
      await expect(there.getByTestId("disclaimer")).toHaveCount(0);
      await expect(there.getByTestId("amount")).toHaveValue("5");
      await expect(there.getByTestId("every-86400")).toHaveAttribute("aria-pressed", "true");
      // The address left behind vouches for nobody's disclaimer.
      expect(new URL(there.url()).search).toBe("");
      // Connecting takes the form away while the account is read; it comes back as it was, and after a reload too.
      await there.getByTestId("connect").click();
      await expect(there.getByTestId("wallet-line")).toBeVisible();
      await expect(there.getByTestId("start")).toBeEnabled({ timeout: 60_000 });
      for (const reload of [false, true]) {
        if (reload) await there.reload();
        await expect(there.getByTestId("buys")).toHaveText("33");
        await expect(there.getByTestId("amount")).toHaveValue("5");
        await expect(there.getByTestId("every-86400")).toHaveAttribute("aria-pressed", "true");
      }
    } finally {
      await inWallet.close();
    }
    // Passed on later, the same link fills in the form but shows the disclaimer.
    const later = await browser.newContext();
    try {
      const there = await later.newPage();
      await there.goto(address.replace(/_\d+$/, "_1700000000"));
      await expect(there.getByTestId("disclaimer")).toBeVisible();
      await pastDisclaimer(there);
      await expect(there.getByTestId("buys")).toHaveText("33");
    } finally {
      await later.close();
    }
  });
});
