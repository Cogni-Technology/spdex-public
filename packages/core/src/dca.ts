/**
 * An auto-buy as the app holds it: what the person asked for, before and after
 * the vault that does it exists.
 *
 * The chain is the source of truth. A vault's terms are fixed at creation and
 * read from it, so a plan is either about to become a vault (the form's) or
 * rebuilt from one; where the two differ, the vault is right and the Guard
 * says so.
 *
 * Every plan ends: at most `maxBuys` buys of `amountPerBuy`, at most one in
 * each `intervalSeconds` from `startAt`. A missed window is skipped, never
 * made up later.
 */

import { z } from "zod";
import { AddressSchema, ChainIdSchema } from "./primitives.js";

/** The shortest interval a plan may have, checked by the schema and the Guard alike. */
export const MIN_DCA_INTERVAL_SECONDS = 300;
export const MAX_DCA_INTERVAL_SECONDS = 366 * 86_400;
/** Every plan ends; this is the most buys one may schedule. */
export const MAX_DCA_BUYS = 1_000;

/** Native ether's pseudo-address: `NATIVE_TOKEN` in @spdex/chain, which core does not depend on. */
const NATIVE_ETHER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

/**
 * A positive whole amount in a token's base units, as a decimal string: not a
 * bigint, because `JSON.stringify` throws on one, and not a number, because
 * 1e18 doesn't survive as one.
 */
export const BaseUnitsSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,77}$/, "must be a positive whole number of base units");

export const DcaPlanSchema = z
  .object({
    /** Host-made and stable. */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "lowercase id"),
    /** Token addresses mean something on one chain only. */
    chainId: ChainIdSchema,
    /** What each buy spends: ether, since a vault pays with nothing else. */
    sell: AddressSchema,
    /** What each buy acquires. */
    buy: AddressSchema,
    amountPerBuy: BaseUnitsSchema,
    intervalSeconds: z.number().int().min(MIN_DCA_INTERVAL_SECONDS).max(MAX_DCA_INTERVAL_SECONDS),
    maxBuys: z.number().int().min(1).max(MAX_DCA_BUYS),
    /** Unix seconds at which the first window opens, by the chain's clock, not this computer's. */
    startAt: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    /** The vault, once it exists. */
    vault: AddressSchema.optional(),
  })
  .refine((plan) => plan.sell !== plan.buy, { message: "a plan cannot buy the token it sells" })
  .refine((plan) => plan.sell === NATIVE_ETHER, {
    message: "a plan sells ether: a vault pays with nothing else",
    path: ["sell"],
  })
  .refine((plan) => plan.vault === undefined || !/^0x0{40}$/.test(plan.vault), {
    message: "the zero address is not a vault",
    path: ["vault"],
  });
export type DcaPlan = z.infer<typeof DcaPlanSchema>;
