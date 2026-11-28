import { test } from "node:test";
import assert from "node:assert/strict";
import { toMinor, fromMinor, formatAmount, divideRounded, decimalsFor, toSafeNumber } from "../src/money.mjs";

test("decimal strings parse to exact minor units", () => {
  assert.equal(toMinor("1,234.50"), 123_450);
  assert.equal(toMinor("0.07"), 7);
  assert.equal(toMinor("-12.3"), -1_230);
  assert.equal(toMinor("12"), 1_200);
  assert.equal(toMinor("5000", "JPY"), 5_000);
  assert.equal(toMinor("1.234", "KWD"), 1_234);
  assert.equal(toMinor(4_250), 4_250);
});

test("ambiguous or inexact amounts are refused, never rounded", () => {
  assert.throws(() => toMinor("1.005"), /more than 2 decimals/);
  assert.throws(() => toMinor("12.5", "JPY"), /more than 0 decimals/);
  assert.throws(() => toMinor("1e3"), /not an amount/);
  assert.throws(() => toMinor("12,50 EUR"), /not an amount/);
  assert.throws(() => toMinor(12.5), TypeError);
  assert.throws(() => toMinor("99999999999999999.99"), /exact integer range/);
  assert.throws(() => toMinor(2 ** 53), /exact integer range/);
});

test("a comma is read only as a thousands separator in groups of three", () => {
  assert.equal(toMinor("1,234.56"), 123_456);
  assert.equal(toMinor("12,345"), 1_234_500);
  assert.equal(toMinor("-1,234.50"), -123_450);
  assert.equal(toMinor("1,234,567.89"), 123_456_789);
  assert.equal(toMinor("100,000", "JPY"), 100_000);
});

test("a comma used any other way is refused, never stripped", () => {
  // "12,50" once became 1,250.00: a decimal comma must be an error, not a hundredfold amount.
  for (const text of ["12,50", "6,34", "22,90", "1,2,3", ",5", "1,23.00", "0,500", "1,234,56", "1234,567", "1,,234", "1,234,"]) {
    assert.throws(() => toMinor(text), (error) => error instanceof RangeError
      && error.message.startsWith(`not an amount: "${text}"`)
      && /a comma only separates thousands, in groups of three digits/.test(error.message), text);
  }
});

test("divideRounded rounds half away from zero, in both directions", () => {
  assert.equal(divideRounded(5n, 2n), 3n);
  assert.equal(divideRounded(-5n, 2n), -3n);
  assert.equal(divideRounded(4_999_999n, 1_000_000n), 5n);
  assert.equal(divideRounded(2_499_999n, 1_000_000n), 2n);
  assert.equal(divideRounded(2_500_000n, 1_000_000n), 3n);
  assert.equal(divideRounded(-2_500_000n, 1_000_000n), -3n);
  assert.equal(divideRounded(0n, 7n), 0n);
  assert.throws(() => divideRounded(1, 2), TypeError);
  assert.throws(() => divideRounded(1n, 0n), RangeError);
});

test("formatting groups thousands and keeps the currency's decimals", () => {
  assert.equal(fromMinor(123_450), "1234.50");
  assert.equal(fromMinor(5), "0.05");
  assert.equal(fromMinor(-5), "-0.05");
  assert.equal(fromMinor(5_000, "JPY"), "5000");
  assert.equal(formatAmount(123_456_789), "1,234,567.89");
  assert.equal(formatAmount(-123_450, "USD", { accounting: true }), "(1,234.50)");
  assert.equal(formatAmount(1_000_000, "JPY"), "1,000,000");
  assert.equal(decimalsFor("XYZ"), 2);
});

test("a BigInt result too large for a Number is refused", () => {
  assert.equal(toSafeNumber(9_007_199_254_740_991n), Number.MAX_SAFE_INTEGER);
  assert.throws(() => toSafeNumber(9_007_199_254_740_993n), /exact integer range/);
});
