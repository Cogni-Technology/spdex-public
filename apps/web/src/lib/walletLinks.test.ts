import { describe, expect, it } from "vitest";
import { isMobileBrowser, pageAddress, walletAppLinks } from "./walletLinks.js";

describe("walletAppLinks", () => {
  it("opens this page in each wallet's browser, in the format each one publishes", () => {
    const links = walletAppLinks("https://www.spdex.io/?x=1");
    expect(links).toEqual([
      { id: "metamask", name: "MetaMask", href: "https://metamask.app.link/dapp/www.spdex.io/?x=1" },
      { id: "coinbase", name: "Coinbase Wallet", href: "https://go.cb-w.com/dapp?cb_url=https%3A%2F%2Fwww.spdex.io%2F%3Fx%3D1" },
      { id: "trust", name: "Trust Wallet", href: "https://link.trustwallet.com/open_url?coin_id=60&url=https%3A%2F%2Fwww.spdex.io%2F%3Fx%3D1" },
    ]);
  });

  it("works for an IPFS gateway's path too", () => {
    const [metamask] = walletAppLinks("https://ipfs.example/ipfs/bafy123/");
    expect(metamask!.href).toBe("https://metamask.app.link/dapp/ipfs.example/ipfs/bafy123/");
  });
});

describe("pageAddress", () => {
  it("never carries the fragment: a shared config or receipt there is the person's to pass on", () => {
    expect(pageAddress({ origin: "https://www.spdex.io", pathname: "/", search: "" })).toBe("https://www.spdex.io/");
    expect(pageAddress({ origin: "https://g.example", pathname: "/ipfs/bafy/", search: "?a=b" })).toBe("https://g.example/ipfs/bafy/?a=b");
  });
});

describe("isMobileBrowser", () => {
  it("knows phones and tablets, iPadOS's desktop disguise included", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
    const android = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15";
    const linux = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36";
    expect(isMobileBrowser({ userAgent: iphone })).toBe(true);
    expect(isMobileBrowser({ userAgent: android })).toBe(true);
    expect(isMobileBrowser({ userAgent: mac, maxTouchPoints: 5 })).toBe(true);
    expect(isMobileBrowser({ userAgent: mac, maxTouchPoints: 0 })).toBe(false);
    expect(isMobileBrowser({ userAgent: linux })).toBe(false);
    expect(isMobileBrowser(null)).toBe(false);
  });
});
