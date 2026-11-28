// Amounts are held as integers in minor units (cents for USD), never as floats,
// so that sums are exact. These helpers parse, divide and format them.

const DECIMALS = { USD: 2, EUR: 2, GBP: 2, CAD: 2, AUD: 2, JPY: 0, MAD: 2, CHF: 2, KWD: 3 };

/** Number of minor-unit decimals for an ISO 4217 code (2 when unknown). */
export function decimalsFor(currency) {
  return Object.hasOwn(DECIMALS, currency) ? DECIMALS[currency] : 2;
}

function safe(value, what) {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${what} is outside the exact integer range`);
  return value;
}

/**
 * Parse a decimal string such as "1,234.50" or "-12.3" into minor units.
 * Integers are taken as minor units already. Throws on anything ambiguous.
 */
export function toMinor(value, currency = "USD") {
  if (Number.isInteger(value)) return safe(value, `amount ${value}`);
  if (typeof value !== "string") throw new TypeError(`amount must be an integer of minor units or a decimal string, got ${typeof value}`);
  const decimals = decimalsFor(currency);
  const text = value.trim().replace(/,/g, "");
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new RangeError(`not an amount: "${value}"`);
  const [, sign, whole, fraction = ""] = match;
  if (fraction.length > decimals) throw new RangeError(`"${value}" has more than ${decimals} decimals for ${currency}`);
  const minor = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
  return safe(Number(sign ? -minor : minor), `"${value}"`);
}

/**
 * numerator / denominator, rounded half away from zero, in BigInt only.
 * The one rounding rule of the package: 2.5 -> 3, -2.5 -> -3, 2.4999 -> 2.
 */
export function divideRounded(numerator, denominator) {
  if (typeof numerator !== "bigint" || typeof denominator !== "bigint") throw new TypeError("divideRounded takes BigInt values");
  if (denominator <= 0n) throw new RangeError("denominator must be positive");
  const quotient = numerator / denominator;
  const remainder = numerator % denominator;
  const twice = (remainder < 0n ? -remainder : remainder) * 2n;
  if (twice < denominator) return quotient;
  return quotient + (numerator < 0n ? -1n : 1n);
}

/** A BigInt result back to a Number, refusing anything that would lose a cent. */
export function toSafeNumber(value, what = "amount") {
  return safe(Number(value), `${what} ${value}`);
}

/** Format minor units as a plain decimal string: 123450 -> "1234.50". */
export function fromMinor(minor, currency = "USD") {
  if (!Number.isInteger(minor)) throw new TypeError("minor units must be an integer");
  const decimals = decimalsFor(currency);
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor).toString().padStart(decimals + 1, "0");
  if (decimals === 0) return sign + abs;
  return `${sign}${abs.slice(0, -decimals)}.${abs.slice(-decimals)}`;
}

/** Format for people: 123450 -> "1,234.50" (accounting style puts negatives in parentheses). */
export function formatAmount(minor, currency = "USD", { accounting = false } = {}) {
  const plain = fromMinor(Math.abs(minor), currency);
  const [whole, fraction] = plain.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = fraction === undefined ? grouped : `${grouped}.${fraction}`;
  if (minor >= 0) return body;
  return accounting ? `(${body})` : `-${body}`;
}
