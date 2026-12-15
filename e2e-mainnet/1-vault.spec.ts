/**
 * An auto-buy's life through the published page, from the owner agent: Start
 * auto-buy (one confirmation), then Stop and refund. Each step is read back from
 * the vault's own events and balances, as e2e/auto-buy.spec.ts does on the
 * pinned fork. The page offers no way to make a buy; `2-keeper` makes one.
 *
 * Two buys of $5, the least the form takes, daily: the first is due at once, and
 * the vault is closed straight after. The buy fee is the app's own default for
 * that size, so it may sit at the 0.69% ceiling: the case a small saver meets.
 */

import { CURRENT_SOURCE, DEFAULT_TURN_BUCKETS, defaultCommunityWindow, vaultBudget } from "../packages/vault/src/index.js";
import { expect, test } from "../e2e/fixtures.js";
import { FACTORY, SPX, WETH, ethBalance, feeOf, minedReceipt, tokenBalance } from "./chain.js";
import { closeOpenVaults, eventIn, vaultOnChain } from "./vaults.js";
import { MINED_WITHIN_MS, agents, pageWallet, settleMined } from "./wallet.js";

test.describe.configure({ mode: "serial" });
test.afterEach(async () => {
  await settleMined();
});
test.afterAll(async () => {
  await closeOpenVaults();
  await settleMined();
});

const UI_WAIT = () => MINED_WITHIN_MS() + 60_000;
const BUYS = 2;
/** The form takes dollars; the vault's own terms say how much ETH that came to. */
const BUY_USD = "5";

test("sets up an auto-buy in one confirmation, and stops it", async ({ page, context }) => {
  const { owner } = agents();
  const wallet = await pageWallet(context, owner, "vault: create and fund");
  await page.goto("/");
  await page.getByTestId("connect").click();

  // ── Created and funded ──
  await page.getByTestId("amount").fill(BUY_USD);
  await page.getByTestId("every-86400").click();
  await page.getByTestId("count").fill(String(BUYS));
  const start = page.getByTestId("start");
  await expect(start).toBeEnabled({ timeout: 120_000 });
  const ether0 = await ethBalance(owner.address);
  await start.click();
  await expect(page.getByTestId("notice")).toContainText("Your auto-buy is on", { timeout: UI_WAIT() });

  expect(wallet.hashes).toHaveLength(1);
  const creation = await minedReceipt(wallet.hashes[0]!, MINED_WITHIN_MS());
  const created = eventIn(creation, FACTORY, "VaultCreated");
  const vault = created.vault.toLowerCase();
  const card = page.locator(`[data-vault="${vault}"]`);
  await expect(card).toHaveAttribute("data-status", "due", { timeout: UI_WAIT() });
  expect(created.owner).toBe(owner.address);
  const { terms } = created;
  expect(terms).toMatchObject({
    tokenOut: SPX,
    interval: 86_400n,
    maxBuys: BigInt(BUYS),
    communityWindow: defaultCommunityWindow(86_400n),
    turnBuckets: DEFAULT_TURN_BUCKETS,
  });
  const buyWei = terms.amountPerBuy;
  // Five dollars is under 0.01 ETH while an ETH is over $500.
  expect(buyWei).toBeLessThan(10n ** 16n);
  const budget = vaultBudget(terms);
  expect(created.funded).toBe(budget);
  expect(await tokenBalance(WETH, vault)).toBe(budget);
  expect(ether0 - (await ethBalance(owner.address))).toBe(budget + feeOf(creation));

  // ── Stop and refund: everything put in comes back as ETH ──
  wallet.doing = "vault: close and withdraw";
  const held = (await vaultOnChain(vault)).status.wethBalance;
  // A keeper may have made the due buy already: on Ethereum one is watching.
  const made = (await vaultOnChain(vault)).buysDone;
  expect(held).toBe(budget - made * (buyWei + terms.keeperReward));
  const ether1 = await ethBalance(owner.address);
  await card.getByTestId("stop").click();
  await card.getByTestId("stop-yes").click();
  await expect(page.getByTestId("notice")).toContainText("Auto-buy stopped", { timeout: UI_WAIT() });
  expect(wallet.hashes).toHaveLength(2);
  const closing = await minedReceipt(wallet.hashes[1]!, MINED_WITHIN_MS());
  expect(eventIn(closing, vault, "Closed").amount).toBe(held);
  expect((await ethBalance(owner.address)) - ether1).toBe(held - feeOf(closing));
  expect(await tokenBalance(WETH, vault)).toBe(0n);
  expect(await vaultOnChain(vault)).toMatchObject({ release: "v2", closed: true, buysDone: made });
});
