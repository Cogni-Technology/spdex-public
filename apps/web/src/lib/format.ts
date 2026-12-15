/**
 * How figures, times and addresses are written on the page.
 *
 * Everything is integer arithmetic on base units until the last step, so a
 * figure is never off by a float's rounding. Numbers are written in en-US
 * style; times in the device's own zone.
 */

const LOCALE = "en-US";

export interface FormatOptions {
  /** Digits after the point. Defaults to 6. */
  maxFraction?: number;
  /** Thousands separators: off for anything read back by a field. */
  group?: boolean;
}

/** Base units for display, trailing zeros trimmed, cut (not rounded) at `maxFraction`. */
export function formatAmount(value: bigint, decimals: number, options: FormatOptions = {}): string {
  const { maxFraction = 6, group = true } = options;
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const unit = 10n ** BigInt(decimals);
  const whole = abs / unit;
  const fraction = (abs % unit).toString().padStart(decimals, "0").slice(0, maxFraction).replace(/0+$/, "");
  const wholeText = group ? whole.toLocaleString(LOCALE) : whole.toString();
  const text = fraction ? `${wholeText}.${fraction}` : wholeText;
  return negative ? `-${text}` : text;
}

/** Base units to so many significant digits. `up` never shows a cost as less than it is. */
export function formatSignificant(
  value: bigint,
  decimals: number,
  significant = 4,
  rounding: "nearest" | "up" | "down" = "nearest",
): string {
  if (value === 0n) return "0";
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const unit = 10n ** BigInt(decimals);
  const whole = abs / unit;
  let fractionDigits: number;
  if (whole > 0n) {
    fractionDigits = Math.min(decimals, Math.max(0, significant - whole.toString().length));
  } else {
    const fraction = (abs % unit).toString().padStart(decimals, "0");
    fractionDigits = Math.min(decimals, fraction.search(/[1-9]/) + significant);
  }
  const step = 10n ** BigInt(decimals - fractionDigits);
  const remainder = abs % step;
  let rounded = abs - remainder;
  if (rounding === "up" ? remainder > 0n : rounding === "nearest" && remainder * 2n >= step) rounded += step;
  const text = formatAmount(rounded, decimals, { maxFraction: fractionDigits });
  return negative ? `-${text}` : text;
}

/** Wei as ETH, to five significant digits. */
export function ethText(wei: bigint, significant = 5, rounding: "nearest" | "up" | "down" = "nearest"): string {
  return formatSignificant(wei, 18, significant, rounding);
}

/** Millionths of a dollar as "$25.00"; a nonzero amount under a cent as "< $0.01". */
export function usdText(usd6: bigint): string {
  const negative = usd6 < 0n;
  const abs = negative ? -usd6 : usd6;
  if (abs > 0n && abs < 5_000n) return "< $0.01";
  const cents = (abs + 5_000n) / 10_000n;
  return `${negative ? "-" : ""}$${(cents / 100n).toLocaleString(LOCALE)}.${(cents % 100n).toString().padStart(2, "0")}`;
}

export function formatCount(count: number | bigint): string {
  return count.toLocaleString(LOCALE);
}

export function formatNumber(value: number, options: Intl.NumberFormatOptions = {}): string {
  return value.toLocaleString(LOCALE, options);
}

/** Basis points as a percentage, without the sign: 69 → "0.69". */
export function bpsPercentText(bps: number): string {
  if (!Number.isSafeInteger(bps) || bps < 0) throw new RangeError("a share is a whole, non-negative number of basis points");
  return formatNumber(bps / 100, { maximumFractionDigits: 2 });
}

/** "0x1234…abcd". */
export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

const UNITS: readonly (readonly [seconds: number, name: string])[] = [
  [604_800, "week"],
  [86_400, "day"],
  [3_600, "hour"],
  [60, "minute"],
  [1, "second"],
];

/** "every week", "every 2 weeks", "every 30 days". */
export function everyLabel(seconds: number): string {
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return "at an unknown interval";
  for (const [size, name] of UNITS) {
    if (seconds % size !== 0) continue;
    const count = seconds / size;
    return count === 1 ? `every ${name}` : `every ${formatCount(count)} ${name}s`;
  }
  return `every ${seconds} seconds`;
}

/** "6d 4h", "3h 12m", "8m", "< 1m". */
export function compactDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 60_000) return "< 1m";
  const total = Math.floor(ms / 60_000);
  const days = Math.floor(total / 1_440);
  const hours = Math.floor((total % 1_440) / 60);
  const minutes = total % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/** "Mon 14:30", in this device's zone. */
export function weekdayClock(unixSeconds: number): string {
  return new Intl.DateTimeFormat(LOCALE, { weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(unixSeconds * 1000));
}

/** "Dec 15, 14:30", in this device's zone. */
export function dateTime(ms: number): string {
  return new Intl.DateTimeFormat(LOCALE, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms));
}

/** "Mar 2, 2027", in this device's zone. */
export function dateText(ms: number): string {
  return new Intl.DateTimeFormat(LOCALE, { month: "short", day: "numeric", year: "numeric" }).format(new Date(ms));
}

/** Etherscan's page for a transaction or an address; null off Ethereum, where it has none. */
export function explorerUrl(chainId: number, kind: "tx" | "address", value: string): string | null {
  return chainId === 1 ? `https://etherscan.io/${kind}/${value}` : null;
}
