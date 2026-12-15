import { describe, expect, it } from "vitest";
import {
  createChosenWalletStore,
  createWalletRegistry,
  readAnnouncement,
  WALLET_KEY,
  type WalletHost,
} from "./wallets.js";
import type { Eip1193Provider } from "./wallet.js";

class Store {
  map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
}

const provider = (name: string): Eip1193Provider & { name: string } => ({ name, request: async () => null });

/** A window: wallets that answer every request, and a legacy `ethereum`. */
function host(wallets: { uuid: string; name: string; rdns: string; icon?: string; provider: Eip1193Provider }[], ethereum?: Eip1193Provider) {
  const target = new EventTarget();
  const page = target as unknown as WalletHost;
  if (ethereum !== undefined) page.ethereum = ethereum;
  const announceAll = () => {
    for (const { provider: p, ...info } of wallets) {
      target.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: { info: { icon: "", ...info }, provider: p } }));
    }
  };
  target.addEventListener("eip6963:requestProvider", announceAll);
  return { page, announceAll, target };
}

const METAMASK = { uuid: "u-1", name: "MetaMask", rdns: "io.metamask", provider: provider("metamask") };
const RABBY = { uuid: "u-2", name: "Rabby Wallet", rdns: "io.rabby", provider: provider("rabby") };

describe("readAnnouncement: only a well-formed wallet, and nothing it sends loads anything", () => {
  it("keeps an inline icon and drops one that would fetch", () => {
    const base = { info: { uuid: "u", name: "W", rdns: "com.w" }, provider: provider("w") };
    expect(readAnnouncement({ ...base, info: { ...base.info, icon: "data:image/svg+xml;base64,PHN2Zy8+" } })?.icon).toBe(
      "data:image/svg+xml;base64,PHN2Zy8+",
    );
    for (const icon of ["https://evil.example/pixel.png", "//evil.example/x.svg", "data:text/html,<script>", "javascript:alert(1)", 7]) {
      expect(readAnnouncement({ ...base, info: { ...base.info, icon } })?.icon).toBeNull();
    }
    expect(readAnnouncement({ ...base, info: { ...base.info, icon: `data:image/png;base64,${"A".repeat(200_001)}` } })?.icon).toBeNull();
  });

  it("refuses an announcement with no provider to call, or no name, uuid or rdns", () => {
    const good = { info: { uuid: "u", name: "W", rdns: "com.w" }, provider: provider("w") };
    expect(readAnnouncement(good)).not.toBeNull();
    for (const bad of [
      null,
      "x",
      { ...good, provider: {} },
      { ...good, info: { ...good.info, uuid: "" } },
      { ...good, info: { ...good.info, name: "   " } },
      { ...good, info: { ...good.info, rdns: 3 } },
    ]) {
      expect(readAnnouncement(bad)).toBeNull();
    }
  });

  it("shows a name as plain, short text", () => {
    const wallet = readAnnouncement({ info: { uuid: "u", name: `  Very\n   ${"Long".repeat(30)}`, rdns: "COM.W" }, provider: provider("w") });
    expect(wallet?.name.startsWith("Very Long")).toBe(true);
    expect(wallet?.name.length).toBe(60);
    expect(wallet?.rdns).toBe("com.w");
  });
});

describe("createWalletRegistry: which wallet the page talks to", () => {
  it("with no announcements, is window.ethereum as it always was", () => {
    const legacy = provider("legacy");
    const registry = createWalletRegistry(host([], legacy).page, createChosenWalletStore(new Store()));
    expect(registry.provider()).toBe(legacy);
    expect(registry.needsChoice()).toBe(false);
  });

  it("with one wallet, is that wallet and asks nothing", () => {
    const registry = createWalletRegistry(host([METAMASK], provider("other")).page, createChosenWalletStore(new Store()));
    expect(registry.snapshot().wallets.map((w) => w.name)).toEqual(["MetaMask"]);
    expect(registry.provider()).toBe(METAMASK.provider);
    expect(registry.needsChoice()).toBe(false);
  });

  it("with several and none picked, asks; until then, is window.ethereum", () => {
    const legacy = provider("legacy");
    const registry = createWalletRegistry(host([METAMASK, RABBY], legacy).page, createChosenWalletStore(new Store()));
    expect(registry.needsChoice()).toBe(true);
    expect(registry.provider()).toBe(legacy);
  });

  it("remembers a pick by rdns, so the next page load goes straight to it", () => {
    const storage = new Store();
    const first = createWalletRegistry(host([METAMASK, RABBY]).page, createChosenWalletStore(storage));
    first.choose("u-2");
    expect(first.provider()).toBe(RABBY.provider);
    expect(first.needsChoice()).toBe(false);
    expect(storage.map.get(WALLET_KEY)).toBe("io.rabby");

    // A new load: new uuids, same wallets.
    const again = createWalletRegistry(
      host([
        { ...METAMASK, uuid: "v-1" },
        { ...RABBY, uuid: "v-2" },
      ]).page,
      createChosenWalletStore(storage),
    );
    expect(again.provider()).toBe(RABBY.provider);
    expect(again.needsChoice()).toBe(false);
  });

  it("asks again when the wallet picked here is gone", () => {
    const storage = new Store();
    storage.map.set(WALLET_KEY, "io.uninstalled");
    const registry = createWalletRegistry(host([METAMASK, RABBY]).page, createChosenWalletStore(storage));
    expect(registry.needsChoice()).toBe(true);
  });

  it("ignores a pick it doesn't know, and a stored value that isn't an rdns", () => {
    const storage = new Store();
    storage.map.set(WALLET_KEY, "<script>");
    const registry = createWalletRegistry(host([METAMASK, RABBY]).page, createChosenWalletStore(storage));
    registry.choose("nope");
    expect(registry.snapshot().chosen).toBeNull();
    expect(storage.map.get(WALLET_KEY)).toBe("<script>");
  });

  it("tells subscribers when a wallet arrives late, and not again for a repeat", () => {
    const late = host([METAMASK]);
    const wired = createWalletRegistry(late.page, createChosenWalletStore(new Store()));
    let wiredCalls = 0;
    wired.subscribe(() => void (wiredCalls += 1));
    late.announceAll();
    late.announceAll();
    expect(wiredCalls).toBe(0); // the same wallet again changes nothing
    late.target.dispatchEvent(
      new CustomEvent("eip6963:announceProvider", { detail: { info: { uuid: "u-9", name: "Late", rdns: "com.late" }, provider: provider("late") } }),
    );
    expect(wiredCalls).toBe(1);
    expect(wired.snapshot().wallets.map((w) => w.name)).toEqual(["MetaMask", "Late"]);
  });

  it("works with no window at all", () => {
    const registry = createWalletRegistry(null, createChosenWalletStore(null));
    expect(registry.provider()).toBeNull();
    expect(registry.snapshot().wallets).toEqual([]);
  });
});
