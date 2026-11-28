import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { openBooks } from "../src/books.mjs";
import { createInvoice } from "../src/invoice.mjs";
import { journalEntries, checkEntry, toJsonLines, JOURNAL_SCHEMA, DEFAULT_ACCOUNTS } from "../src/journal.mjs";
import { validate } from "../src/schema.mjs";
import { tempDir, draft } from "../test-support/helpers.mjs";

const SCHEMA_FILE = new URL("../schemas/journal-entry.schema.json", import.meta.url);

function books() {
  const b = openBooks(tempDir(), { pattern: "CV-{YYYY}-{seq:4}" });
  const { invoice } = b.issue(draft({
    issueDate: "2026-03-02",
    lines: [
      { description: "Pallets, 1200 x 1000", sku: "PAL-1200", quantity: "12", unitPrice: "42.50", taxRate: "7.25" },
      { description: "Folding crates", sku: "CRT-FOLD", quantity: "3", unitPrice: "99.99", discount: "12.5", taxRate: "8" },
      { description: "Late fee, February", quantity: "1", unitPrice: "25.00", account: "4100" },
    ],
  }));
  b.pay(invoice.number, { date: "2026-03-20", amount: "500.00", reference: "ACH 55120" });
  return b;
}

test("an invoice posts receivable against sales, discounts and tax per rate", () => {
  const [entry] = books().journal();
  assert.deepEqual(entry, {
    externalId: "invoicing:CV-2026-0001",
    date: "2026-03-02",
    currency: "USD",
    memo: "Invoice CV-2026-0001 to Grocery account 01 (demo)",
    ref: "CV-2026-0001",
    lines: [
      { account: "1100", debit: 85_545, memo: "Grocery account 01 (demo)" },
      { account: "4000", credit: 80_997 },
      { account: "4100", credit: 2_500 },
      { account: "4900", debit: 3_750, memo: "Discounts given" },
      { account: "2100", credit: 3_698, memo: "Sales tax 7.25% on 510.00" },
      { account: "2100", credit: 2_100, memo: "Sales tax 8% on 262.47" },
    ],
  });
  assert.deepEqual(checkEntry(entry), []);
});

test("a payment posts cash against the receivable", () => {
  const entries = books().journal();
  assert.deepEqual(entries[1], {
    externalId: "invoicing:CV-2026-0001.P1",
    date: "2026-03-20",
    currency: "USD",
    memo: "Payment received for invoice CV-2026-0001 (ACH 55120)",
    ref: "CV-2026-0001",
    lines: [{ account: "1000", debit: 50_000 }, { account: "1100", credit: 50_000, memo: "Grocery account 01 (demo)" }],
  });
});

test("the journal is the same every time it is worked out, and is JSON lines", () => {
  const b = books();
  const text = toJsonLines(b.journal());
  assert.equal(toJsonLines(b.journal()), text);
  assert.equal(text.split("\n").filter(Boolean).length, 2);
  assert.ok(text.endsWith("\n"));
  assert.deepEqual(JSON.parse(text.split("\n")[0]).lines[0].account, "1100");
});

test("accounts can be mapped to another chart", () => {
  const [entry] = books().journal({ accounts: { receivable: "AR", sales: "REV-1" } });
  assert.deepEqual(entry.lines.map((l) => l.account), ["AR", "REV-1", "4100", "4900", "2100", "2100"]);
  assert.equal(DEFAULT_ACCOUNTS.cash, "1000");
});

test("an invoice for nothing posts nothing, and a draft cannot be posted", () => {
  const free = createInvoice(draft({ number: "CV-2026-0002", lines: [{ description: "Sample", unitPrice: "0.00" }] }));
  assert.deepEqual(journalEntries([free]), []);
  assert.throws(() => journalEntries([createInvoice(draft())]), /a draft cannot be posted/);
});

test("an entry the ledger would refuse is refused here first", () => {
  const good = books().journal()[1];
  const cases = [
    [{ ...good, lines: [good.lines[0]] }, /\/lines must have at least 2 items/],
    [{ ...good, lines: [{ account: "1000", debit: 5, credit: 5 }, good.lines[1]] }, /\/lines\/0 must match exactly one of 2 forms/],
    [{ ...good, lines: [{ account: "1000", debit: 0 }, good.lines[1]] }, /\/lines\/0\/debit must be at least 1/],
    [{ ...good, lines: [{ account: "1000", debit: 1.5 }, good.lines[1]] }, /\/lines\/0\/debit must be an integer/],
    [{ ...good, externalId: "CV-2026-0001" }, /\/externalId must match/],
    [{ ...good, date: "2026-02-30" }, /\/date must be a valid date/],
    [{ ...good, posted: true }, /\/posted is not allowed/],
    [{ ...good, memo: "" }, /\/memo must be at least 1 characters/],
    [{ ...good, lines: [{ account: "1000", debit: 50_001 }, good.lines[1]] }, /debits 50001 and credits 50000 differ/],
  ];
  for (const [entry, expected] of cases) assert.match(checkEntry(entry).join("; "), expected);
});

test("the checker refuses a schema keyword it cannot check, rather than skip it", () => {
  assert.throws(() => validate({ type: "string", contentEncoding: "base64" }, "x"), /keyword "contentEncoding" .* is not supported/);
  assert.throws(() => validate({ type: "string", format: "email" }, "x"), /format "email" is not supported/);
  assert.deepEqual(validate({ type: "integer", minimum: 1 }, 1), []);
});

test("the schema is ligatrix-ledger's, carried byte for byte", () => {
  assert.equal(JOURNAL_SCHEMA.$id, "https://github.com/ligatrix-com/ligatrix-ledger/schemas/journal-entry.schema.json");
  const digest = createHash("sha256").update(readFileSync(SCHEMA_FILE)).digest("hex");
  assert.equal(digest, "1eabda5964cc0b7938da11f443e7f08bf3ec794263101f3a6e0614daa0842c12");
});
