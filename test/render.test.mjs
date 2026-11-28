import { test } from "node:test";
import assert from "node:assert/strict";
import { createInvoice } from "../src/invoice.mjs";
import { toHtml, toText, toPdf } from "../src/render.mjs";
import { draft } from "../test-support/helpers.mjs";

const invoice = createInvoice(draft({
  number: "CV-2026-0003",
  reference: "SO-10034",
  lines: [
    { description: "Packing tape, 48 mm", sku: "TAPE-048", quantity: "29", unitPrice: "6.99", taxRate: "7.25" },
    { description: "Folding crates", quantity: "3", unitPrice: "99.99", discount: "12.5", taxRate: "7.25" },
  ],
  payments: [{ date: "2026-03-20", amount: "100.00", reference: "ACH 55120" }],
  notes: "Pay by ACH to the account on file. Thank you.",
}));

/** Every object offset in the cross-reference table must point at that object's header. */
function assertWellFormed(pdf) {
  const text = pdf.toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.endsWith("%%EOF\n"));
  const xref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  assert.equal(text.slice(xref, xref + 5), "xref\n");
  const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.ok(offsets.length >= 7);
  offsets.forEach((offset, i) => assert.equal(text.slice(offset, offset + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
  for (const m of text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const start = m.index + m[0].length;
    assert.equal(text.slice(start + Number(m[1]), start + Number(m[1]) + 10), "\nendstream", "each stream is exactly its stated length");
  }
  return text;
}

test("the PDF is well formed and carries the figures", () => {
  const text = assertWellFormed(toPdf(invoice));
  assert.match(text, /\(Invoice CV-2026-0003\) Tj/);
  assert.match(text, /\(Folding crates \\\(less 12\.5%\\\)\) Tj/, "a discount is shown, and brackets are escaped");
  assert.match(text, /\(Balance due\) Tj/);
  assert.match(text, /\(Invoice CV-2026-0003  -  page 1 of 1\) Tj/);
});

test("the PDF breaks a long invoice across pages and numbers them", () => {
  const lines = Array.from({ length: 90 }, (_, i) => ({ description: `Carton ${i + 1}`, quantity: "1", unitPrice: "1.00" }));
  const text = assertWellFormed(toPdf(createInvoice(draft({ number: "CV-2026-0009", lines }))));
  const count = Number(/\/Count (\d+)/.exec(text)[1]);
  assert.ok(count >= 2);
  assert.match(text, new RegExp(`page ${count} of ${count}`));
});

test("typographic marks print in WinAnsi, and other characters cannot break the file", () => {
  const text = assertWellFormed(toPdf(createInvoice(draft({ number: "CV-2026-0010",
    lines: [{ description: "Café crates – “stackable” … 中", unitPrice: "1.00" }] }))));
  assert.ok(text.includes("(Caf\xe9 crates \x96 \x93stackable\x94 \x85 ?) Tj"));
});

test("HTML escapes everything it prints", () => {
  const tricky = createInvoice(draft({ customer: { name: "<script>alert(1)</script> & Co", email: "\"x\"@example.com" } }));
  const html = toHtml(tricky);
  assert.ok(!html.includes("<script>"));
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; Co/);
  assert.match(html, /&quot;x&quot;@example\.com/);
});

test("text lines up and shows the balance after payments", () => {
  const text = toText(invoice);
  assert.match(text, /^INVOICE CV-2026-0003\n/);
  assert.match(text, /Reference SO-10034/);
  assert.match(text, /To:   Grocery account 01 \(demo\) \(C-0001\)/);
  assert.match(text, /Paid\s+-100\.00 USD/);
  assert.match(text, /Balance due\s+398\.91 USD/);
  for (const line of text.split("\n")) assert.ok(line.length <= 72, line);
});

test("a draft is printed as a draft, never with a number", () => {
  const unnumbered = createInvoice(draft());
  assert.match(toText(unnumbered), /^DRAFT INVOICE \(NOT YET NUMBERED\)/);
  assert.match(toHtml(unnumbered), /<h1>Draft invoice \(not yet numbered\)<\/h1>/);
  assert.match(toPdf(unnumbered).toString("latin1"), /\(Draft invoice \\\(not yet numbered\\\)\) Tj/);
});
