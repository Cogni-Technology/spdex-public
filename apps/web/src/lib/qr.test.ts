import { describe, expect, it } from "vitest";
import jsQR from "jsqr";
import { encodeQr, qrPath, QR_MAX_BYTES, type QrCode } from "./qr.js";

/** The code as a scanner sees it: RGBA pixels, `scale` per module, a four-module quiet zone. */
function scan(code: QrCode, scale = 4): string | null {
  const margin = 4;
  const side = (code.size + 2 * margin) * scale;
  const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
  code.dark.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (!dark) return;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const at = (((y + margin) * scale + dy) * side + (x + margin) * scale + dx) * 4;
          pixels[at] = pixels[at + 1] = pixels[at + 2] = 0;
        }
      }
    }),
  );
  return jsQR(pixels, side, side)?.data ?? null;
}

const ADDRESS = "0xE0f63A424a4439cBE457D80E4f4b51aD25b2c56C";

describe("encodeQr: what a scanner reads back is exactly the text", () => {
  it("encodes a checksummed address as version 3, which holds exactly its 42 bytes", () => {
    const code = encodeQr(ADDRESS);
    expect(code.version).toBe(3);
    expect(code.size).toBe(29);
    expect(scan(code)).toBe(ADDRESS);
  });

  it("reads back under every one of the eight masks", () => {
    for (let mask = 0; mask < 8; mask++) {
      const code = encodeQr(ADDRESS, { mask });
      expect(code.mask).toBe(mask);
      expect(scan(code), `mask ${mask}`).toBe(ADDRESS);
    }
  });

  it("reads back at every version, at both ends of each one's capacity", () => {
    const capacities = [14, 26, 42, 62, 84, 106];
    let previous = 0;
    capacities.forEach((most, index) => {
      for (const length of [previous + 1, most]) {
        const text = "x".repeat(length - 1) + String(length % 10);
        const code = encodeQr(text);
        expect(code.version, `${length} bytes`).toBe(index + 1);
        expect(scan(code), `${length} bytes`).toBe(text);
      }
      previous = most;
    });
    expect(QR_MAX_BYTES).toBe(106);
  });

  it("counts bytes, not characters: UTF-8 survives", () => {
    const text = "ethereum:0xe0f6…c56c ✓";
    expect(scan(encodeQr(text))).toBe(text);
  });

  it("refuses more than it can hold rather than drawing something that won't scan", () => {
    expect(() => encodeQr("x".repeat(QR_MAX_BYTES + 1))).toThrow(RangeError);
  });

  it("is the same code every time for the same text", () => {
    expect(encodeQr(ADDRESS)).toEqual(encodeQr(ADDRESS));
  });

  it("draws one square per dark module, offset by the quiet zone", () => {
    const code = encodeQr(ADDRESS);
    const dark = code.dark.flat().filter(Boolean).length;
    const path = qrPath(code);
    expect(path.match(/M/g)?.length).toBe(dark);
    // The top-left finder's corner module sits at (4, 4).
    expect(path.startsWith("M4 4h1v1h-1z")).toBe(true);
  });
});
