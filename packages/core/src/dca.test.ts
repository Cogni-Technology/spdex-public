import { describe, expect, it } from "vitest";
import { DcaPlanSchema, MAX_DCA_BUYS, MIN_DCA_INTERVAL_SECONDS } from "./dca.js";

const ETH = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const SPX = "0xe0f63a424a4439cbe457d80e4f4b51ad25b2c56c";
const plan = {
  id: "dca-1",
  chainId: 1,
  sell: ETH,
  buy: SPX,
  amountPerBuy: "10000000000000000",
  intervalSeconds: 86_400,
  maxBuys: 10,
  startAt: 1_790_000_000,
};

describe("DcaPlanSchema", () => {
  it("accepts an honest plan, before and after its vault exists", () => {
    expect(DcaPlanSchema.parse({ ...plan, buy: SPX.toUpperCase().replace("0X", "0x") })).toEqual(plan);
    const vault = `0x${"ab".repeat(20)}`;
    expect(DcaPlanSchema.parse({ ...plan, vault }).vault).toBe(vault);
  });

  it("refuses an amount that isn't a positive whole number of base units, as a string", () => {
    for (const amountPerBuy of ["0", "-1", "1.5", "1e18", "", " 1", 1]) {
      expect(() => DcaPlanSchema.parse({ ...plan, amountPerBuy })).toThrow();
    }
  });

  it("holds the interval and the number of buys to their limits", () => {
    expect(() => DcaPlanSchema.parse({ ...plan, intervalSeconds: MIN_DCA_INTERVAL_SECONDS - 1 })).toThrow();
    expect(DcaPlanSchema.parse({ ...plan, intervalSeconds: MIN_DCA_INTERVAL_SECONDS }).intervalSeconds).toBe(300);
    expect(() => DcaPlanSchema.parse({ ...plan, maxBuys: 0 })).toThrow();
    expect(() => DcaPlanSchema.parse({ ...plan, maxBuys: MAX_DCA_BUYS + 1 })).toThrow();
  });

  it("sells ether alone, and never buys what it sells", () => {
    expect(() => DcaPlanSchema.parse({ ...plan, sell: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" })).toThrow(/sells ether/);
    expect(() => DcaPlanSchema.parse({ ...plan, buy: ETH })).toThrow(/cannot buy the token it sells/);
  });

  it("refuses a vault that isn't one", () => {
    expect(() => DcaPlanSchema.parse({ ...plan, vault: `0x${"0".repeat(40)}` })).toThrow(/zero address/);
    expect(() => DcaPlanSchema.parse({ ...plan, vault: "0x1234" })).toThrow();
  });
});
