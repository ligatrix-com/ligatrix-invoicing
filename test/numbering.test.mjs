import { test } from "node:test";
import assert from "node:assert/strict";
import { formatNumber, prefixFor, checkPattern, auditSequence } from "../src/numbering.mjs";
import { InvoiceError } from "../src/errors.mjs";

test("patterns format the year, month and a padded sequence", () => {
  assert.equal(formatNumber("INV-{YYYY}-{seq:4}", { date: "2026-03-01", seq: 7 }), "INV-2026-0007");
  assert.equal(formatNumber("CV{YY}{MM}-{seq:3}", { date: "2026-11-30", seq: 42 }), "CV2611-042");
  assert.equal(formatNumber("N{seq}", { date: "2026-01-01", seq: 12 }), "N12");
  assert.equal(formatNumber("INV-{seq:2}", { date: "2026-01-01", seq: 123 }), "INV-123", "a wider number is never cut");
  assert.equal(prefixFor("CV-{YYYY}-{seq:4}", "2027-01-02"), "CV-2027-");
});

test("a pattern must end with its sequence and use known parts only", () => {
  assert.throws(() => checkPattern("{seq}-{YYYY}"), InvoiceError);
  assert.throws(() => checkPattern("INV-{YYYY}"), /must end with \{seq\}/);
  assert.throws(() => checkPattern("{seq}-{seq}"), /more than one/);
  assert.throws(() => checkPattern("INV-{DD}-{seq}"), /unknown parts: \{DD\}/);
  assert.throws(() => formatNumber("INV-{seq}", { date: "2026-01-01", seq: 0 }), /positive integer/);
});

test("the audit names gaps, duplicates and a series that does not start at 1", () => {
  assert.deepEqual(auditSequence(["A-1", "A-2", "A-4", "A-4"]), ["A-: gap between 2 and 4", "A-4: issued twice"]);
  assert.deepEqual(auditSequence(["B-0003", "B-0004"]), ["B-: starts at 3, not 1"]);
  assert.deepEqual(auditSequence([{ prefix: "CV-2026-", seq: 1 }, { prefix: "CV-2027-", seq: 1 }, { prefix: "CV-2026-", seq: 2 }]), []);
  assert.deepEqual(auditSequence([]), []);
});
