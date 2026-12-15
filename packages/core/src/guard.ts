/**
 * Guard verdicts — the vocabulary of refusal.
 *
 * Every rejection names a specific violated invariant. "Transaction looks
 * unsafe" is useless to a user deciding whether to sign and useless to an
 * agent deciding whether a test regressed; `MIN_OUT_NOT_MET, expected
 * 1000000, simulated 412` is actionable for both.
 */

export const GUARD_VIOLATIONS = [
  /** The transaction targets a different chain than the host. */
  "CHAIN_MISMATCH",
  /**
   * A vault transaction is not the one its intent describes: another target,
   * calldata, value, chain or plan; a vault the claimed release's factory did
   * not make for this account on these terms; a creation sent anywhere but
   * the latest release's factory, or with a buy fee above the app's ceiling or
   * a community window outside the factory's bounds; a buy fee paid to anyone
   * but the vault's owner. In simulation: a vault created for someone else, on
   * other terms, somewhere else; a buy made by another caller, paid to someone
   * else, or logged in the other release's layout.
   */
  "VAULT_MALFORMED",
  /**
   * Simulation shows a vault transaction falling short: the vault not holding
   * what was paid in, the owner receiving less than the buy's floor or less
   * than a closing vault held, or the buy fee's recipient less than its fee.
   */
  "VAULT_NOT_DELIVERED",
  /** A token leaves the account, or something but WETH leaves the vault. */
  "UNEXPECTED_TOKEN_TRANSFER",
  /** More ether leaves than the call declared. */
  "UNEXPECTED_ETH_TRANSFER",
  /** Simulation shows the account granting an allowance. */
  "UNEXPECTED_APPROVAL",
  /** The transaction reverts. */
  "SIMULATION_REVERTED",
  /** The service cannot simulate. */
  "SIMULATION_UNAVAILABLE",
  /** Effects were observed that could not be decoded, so cannot be judged. */
  "UNDECODABLE_EFFECTS",
] as const;

export type GuardViolationCode = (typeof GUARD_VIOLATIONS)[number];

export interface GuardViolation {
  code: GuardViolationCode;
  message: string;
  /** Machine-readable specifics — expected vs actual, offending address, etc. */
  detail?: Record<string, string>;
}

/**
 * Verdict levels.
 *
 * `unverified` is deliberately distinct from `verified`. When the RPC cannot
 * simulate, the static layer alone passed — a real but much weaker statement.
 * Collapsing the two would let a downgraded RPC silently weaken the security
 * model, which is precisely the failure the UNVERIFIED banner exists to
 * prevent. The Guard never decides on the user's behalf whether that is
 * acceptable; it reports honestly and the UI makes it impossible to miss.
 */
export type GuardLevel = "verified" | "unverified" | "rejected";

export interface GuardVerdict {
  level: GuardLevel;
  /** True only for `verified` and `unverified`; never for `rejected`. */
  signable: boolean;
  violations: GuardViolation[];
  /** Non-blocking notes — e.g. simulation unavailable, high price impact. */
  warnings: GuardViolation[];
}

export function rejected(violations: GuardViolation[]): GuardVerdict {
  return { level: "rejected", signable: false, violations, warnings: [] };
}

export function verified(warnings: GuardViolation[] = []): GuardVerdict {
  return { level: "verified", signable: true, violations: [], warnings };
}

export function unverified(warnings: GuardViolation[]): GuardVerdict {
  return { level: "unverified", signable: true, violations: [], warnings };
}
