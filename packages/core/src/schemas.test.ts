import { describe, expect, it } from "vitest";
import { AddressSchema } from "./primitives.js";

const WETH = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";

describe("AddressSchema", () => {
  it("normalises checksummed addresses to lowercase", () => {
    // Every Guard check is an equality comparison. A checksummed address
    // comparing unequal to its lowercase twin would silently disable a safety
    // check, so normalisation happens once, at the schema boundary.
    expect(AddressSchema.parse(WETH)).toBe(WETH.toLowerCase());
  });

  it("makes checksummed and lowercase forms compare equal after parsing", () => {
    const a = AddressSchema.parse(WETH);
    const b = AddressSchema.parse(WETH.toLowerCase());
    expect(a).toBe(b);
  });

  it("rejects wrong-length and non-hex addresses", () => {
    expect(() => AddressSchema.parse("0x1234")).toThrow();
    expect(() => AddressSchema.parse(`0x${"z".repeat(40)}`)).toThrow();
    expect(() => AddressSchema.parse(WETH.slice(2))).toThrow();
  });
});
