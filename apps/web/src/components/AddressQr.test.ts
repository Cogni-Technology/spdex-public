import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { encodeQr, qrPath } from "../lib/qr.js";
import { AddressQr } from "./AddressQr.js";

const ADDRESS = "0xE0f63A424a4439cBE457D80E4f4b51aD25b2c56C";

describe("AddressQr", () => {
  it("draws the address's code dark on white, whatever the theme, with the address printed under it", () => {
    const html = renderToStaticMarkup(createElement(AddressQr, { address: ADDRESS, label: "QR code of your wallet address" }));
    const code = encodeQr(ADDRESS);
    expect(html).toContain(`viewBox="0 0 ${code.size + 8} ${code.size + 8}"`);
    expect(html).toContain('fill="#ffffff"');
    expect(html).toContain(`d="${qrPath(code)}" fill="#000000"`);
    expect(html).toContain('aria-label="QR code of your wallet address"');
    expect(html).toContain(`<code>${ADDRESS}</code>`);
  });
});
