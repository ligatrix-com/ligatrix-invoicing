import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createInvoice, recordPayment, statusOn, rateToPpm, ppmToRate, applyRate, invoiceInput } from "../src/invoice.mjs";
import { InvoiceError } from "../src/errors.mjs";
import { forAll, seedFromEnv } from "../test-support/random.mjs";

const seller = { name: "Corvane Supply Co.", email: "billing@corvane.example" };
const customer = { id: "C-0001", name: "Grocery account 01 (demo)", email: "ap@grocery01.example" };
const base = {
  issueDate: "2026-02-15",
  seller,
  customer,
  lines: [
    { description: "Pallets, 1200 x 1000", sku: "PAL-1200", quantity: "12", unitPrice: "42.50", taxRate: "7.25" },
    { description: "Delivery, scheduled", quantity: "1", unitPrice: "85.00" },
  ],
};

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/tax-and-rounding.json", import.meta.url), "utf8"));

for (const fixture of fixtures.cases) {
  test(`fixture: ${fixture.name}`, () => {
    const input = { ...base, currency: fixture.currency ?? "USD", lines: fixture.lines };
    if (fixture.expectError) {
      assert.throws(() => createInvoice(input), (error) => error instanceof InvoiceError && error.message.includes(fixture.expectError));
      return;
    }
    const invoice = createInvoice(input);
    assert.equal(invoice.subtotal, fixture.expect.subtotal, fixture.why);
    assert.deepEqual(invoice.taxes.map((t) => [t.rate, t.base, t.amount]), fixture.expect.taxes, fixture.why);
    assert.equal(invoice.total, fixture.expect.total, fixture.why);
  });
}

test("computes subtotal, tax per rate, total and the due date", () => {
  const invoice = createInvoice(base);
  assert.equal(invoice.subtotal, 51_000 + 8_500);
  assert.deepEqual(invoice.taxes.map((t) => [t.rate, t.base, t.amount]), [["7.25", 51_000, 3_698]]);
  assert.equal(invoice.total, 63_198);
  assert.equal(invoice.dueDate, "2026-03-17");
  assert.equal(invoice.terms, "Net 30");
  assert.equal(invoice.number, null);
  assert.equal(invoice.lines[0].sku, "PAL-1200");
  assert.ok(Object.isFrozen(invoice) && Object.isFrozen(invoice.lines[0]));
});

test("rates parse to parts per million and print back in their shortest form", () => {
  assert.equal(rateToPpm("8.875"), 88_750);
  assert.equal(rateToPpm("8.00"), 80_000);
  assert.equal(rateToPpm(undefined), 0);
  assert.equal(ppmToRate(88_750), "8.875");
  assert.equal(ppmToRate(80_000), "8");
  assert.equal(ppmToRate(0), "0");
  assert.equal(applyRate(1_000, 50_000), 50);
  assert.equal(applyRate(5, 100_000), 1);
  assert.equal(applyRate(-5, 100_000), -1);
  assert.throws(() => rateToPpm("101"), InvoiceError);
  assert.throws(() => rateToPpm("8.12345"), InvoiceError);
});

test("every problem is listed in one refusal", () => {
  try {
    createInvoice({ number: "", issueDate: "2026-02-30", seller: {}, customer: { name: "x" }, currency: "usd",
      lines: [{ description: "", unitPrice: "1" }, { description: "a", quantity: "0", unitPrice: "1" }, { description: "b", unitPrice: "1.001" }] });
    assert.fail("should refuse");
  } catch (error) {
    assert.ok(error instanceof InvoiceError);
    assert.ok(error.problems.length >= 7, error.message);
    assert.ok(error.problems.some((p) => p.startsWith("line 3:")), error.message);
  }
  assert.throws(() => createInvoice({ ...base, lines: [{ description: "x", unitPrice: "-1" }] }), /cannot be negative/);
  assert.throws(() => createInvoice({ ...base, dueDate: "2026-01-01" }), /before issueDate/);
  assert.throws(() => createInvoice({ ...base, lines: [] }), /at least one line/);
  assert.throws(() => createInvoice({ ...base, terms: "Net 45 days" }), /unknown payment terms/);
});

test("payments move the status from open to partially paid to paid, and overpayment is refused", () => {
  let invoice = createInvoice(base);
  assert.equal(statusOn(invoice, "2026-03-01").status, "open");
  assert.equal(statusOn(invoice, "2026-03-20").status, "overdue");
  assert.equal(statusOn(invoice, "2026-03-20").daysPastDue, 3);
  invoice = recordPayment(invoice, { date: "2026-03-01", amount: "100.00" });
  assert.equal(statusOn(invoice, "2026-03-02").status, "partially-paid");
  assert.equal(statusOn(invoice, "2026-02-28").status, "open", "a payment dated later does not count yet");
  assert.throws(() => recordPayment(invoice, { date: "2026-03-05", amount: "9999.00" }), /exceeds the balance/);
  invoice = recordPayment(invoice, { date: "2026-03-05", amount: "531.98", reference: "ACH 1" });
  const status = statusOn(invoice, "2026-04-30");
  assert.deepEqual([status.status, status.balance, status.daysPastDue], ["paid", 0, 0]);
  assert.throws(() => createInvoice({ ...base, payments: [{ date: "2026-03-01", amount: "700.00" }] }), /exceed the invoice total/);
  assert.throws(() => createInvoice({ ...base, payments: [{ date: "2026-03-01", amount: "0" }] }), /greater than zero/);
});

test("an invoice rebuilt from its own input is identical", () => {
  const invoice = createInvoice({ ...base, number: "CV-2026-0001", reference: "SO-10034",
    lines: [{ description: "Hours", quantity: "3", unitPrice: "99.99", discount: "12.5", taxRate: "8", account: "4100" }] });
  assert.deepEqual(createInvoice(invoiceInput(invoice)), invoice);
});

test("property: totals always agree with their lines, and tax is within half a unit of exact", () => {
  const rates = ["0", "5", "6.5", "7.25", "8", "8.875", "10", "19.6"];
  forAll(seedFromEnv(20261128), 400, (rand) => ({
    currency: rand.pick(["USD", "USD", "EUR", "JPY", "KWD"]),
    lines: Array.from({ length: rand.int(1, 12) }, (_, i) => ({
      description: `Item ${i + 1}`,
      quantity: `${rand.int(1, 500)}${rand.next() < 0.3 ? `.${rand.int(0, 999)}` : ""}`,
      unitPrice: rand.int(0, 2_000_000),
      taxRate: rand.pick(rates),
      ...(rand.next() < 0.2 ? { discount: rand.pick(["2.5", "5", "10", "12.5"]) } : {}),
    })),
  }), ({ currency, lines }) => {
    const invoice = createInvoice({ ...base, currency, lines });
    assert.equal(invoice.subtotal, invoice.lines.reduce((s, l) => s + l.net, 0));
    assert.equal(invoice.total, invoice.subtotal + invoice.taxTotal);
    assert.equal(invoice.taxTotal, invoice.taxes.reduce((s, t) => s + t.amount, 0));
    const taxedBase = invoice.lines.filter((l) => l.taxPpm).reduce((s, l) => s + l.net, 0);
    assert.equal(invoice.taxes.reduce((s, t) => s + t.base, 0), taxedBase);
    for (const tax of invoice.taxes) {
      const exact = BigInt(tax.base) * BigInt(rateToPpm(tax.rate));
      const error = BigInt(tax.amount) * 1_000_000n - exact;
      assert.ok(error <= 500_000n && error >= -500_000n, `tax ${tax.amount} on ${tax.base} at ${tax.rate}%`);
    }
    for (const line of invoice.lines) assert.ok(Number.isSafeInteger(line.net) && line.net >= 0);
  });
});

test("a decimal comma in a unit price or a payment is refused with its place named", () => {
  const line = { description: "Packing tape, 48 mm", quantity: "34", unitPrice: "22,90", taxRate: "7.5" };
  assert.throws(() => createInvoice({ ...base, number: "CV-2026-0001", lines: [line] }),
    (error) => error instanceof InvoiceError && /^line 1: unitPrice not an amount: "22,90"/.test(error.message));
  const invoice = createInvoice({ ...base, number: "CV-2026-0001" });
  assert.throws(() => recordPayment(invoice, { date: "2026-03-01", amount: "6,34" }), /not an amount: "6,34"/);
  assert.throws(() => createInvoice({ ...base, number: "CV-2026-0001", payments: [{ date: "2026-03-01", amount: "6,34" }] }),
    /payment 1: not an amount: "6,34"/);
  const large = createInvoice({ ...base, number: "CV-2026-0002", lines: [{ ...line, quantity: "1", unitPrice: "1,250.00" }] });
  assert.equal(large.lines[0].unitPrice, 125_000);
  assert.equal(recordPayment(large, { date: "2026-03-01", amount: "1,000.00" }).payments[0].amount, 100_000);
});
