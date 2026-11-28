// Every invoice and every payment as balanced journal entries, in the import
// format of ligatrix-ledger (schemas/journal-entry.schema.json, carried here
// byte for byte from that repository).
//
//   invoice issued     Dr receivable (total)   Cr sales (gross, per account)
//                      Dr discounts (if any)   Cr sales tax (per rate)
//   payment received   Dr cash                 Cr receivable
//
// Entries are worked out from the books, never stored, so the same books always
// give the same entries. Each carries an externalId the ledger posts only once,
// so posting the whole journal again is safe.

import { readFileSync } from "node:fs";
import { formatAmount } from "./money.mjs";
import { validate } from "./schema.mjs";
import { InvoiceError } from "./errors.mjs";

export const JOURNAL_SCHEMA = JSON.parse(readFileSync(new URL("../schemas/journal-entry.schema.json", import.meta.url), "utf8"));

/** The accounts posted to, as codes in the ledger's starter chart. */
export const DEFAULT_ACCOUNTS = Object.freeze({
  receivable: "1100",
  sales: "4000",
  discounts: "4900",
  salesTax: "2100",
  cash: "1000",
});

const SOURCE = "invoicing";

function invoiceEntry(invoice, accounts) {
  const money = (minor) => formatAmount(minor, invoice.currency);
  const lines = [{ account: accounts.receivable, debit: invoice.total, memo: invoice.customer.name }];
  const sales = new Map();
  let discounts = 0;
  for (const line of invoice.lines) {
    const account = line.account ?? accounts.sales;
    sales.set(account, (sales.get(account) ?? 0) + line.net + line.discount);
    discounts += line.discount;
  }
  for (const [account, amount] of sales) lines.push({ account, credit: amount });
  if (discounts) lines.push({ account: accounts.discounts, debit: discounts, memo: "Discounts given" });
  for (const tax of invoice.taxes) lines.push({ account: accounts.salesTax, credit: tax.amount, memo: `Sales tax ${tax.rate}% on ${money(tax.base)}` });
  return {
    externalId: `${SOURCE}:${invoice.number}`,
    date: invoice.issueDate,
    currency: invoice.currency,
    memo: `Invoice ${invoice.number} to ${invoice.customer.name}`,
    ref: invoice.number,
    lines: lines.filter((l) => (l.debit ?? l.credit) > 0),
  };
}

function paymentEntry(invoice, payment, index, accounts) {
  return {
    externalId: `${SOURCE}:${invoice.number}.P${index + 1}`,
    date: payment.date,
    currency: invoice.currency,
    memo: `Payment received for invoice ${invoice.number}${payment.reference ? ` (${payment.reference})` : ""}`,
    ref: invoice.number,
    lines: [
      { account: accounts.cash, debit: payment.amount },
      { account: accounts.receivable, credit: payment.amount, memo: invoice.customer.name },
    ],
  };
}

/** Problems with one entry: the schema's, then the balance. */
export function checkEntry(entry) {
  const problems = validate(JOURNAL_SCHEMA, entry).map((e) => `${e.path} ${e.message}`);
  if (problems.length) return problems;
  const debits = entry.lines.reduce((s, l) => s + (l.debit ?? 0), 0);
  const credits = entry.lines.reduce((s, l) => s + (l.credit ?? 0), 0);
  if (debits !== credits) problems.push(`debits ${debits} and credits ${credits} differ`);
  return problems;
}

/**
 * The journal for a set of issued invoices with their payments, in date order.
 * Throws if any entry would not pass the ledger's schema or does not balance.
 * @param {ReadonlyArray<object>} invoices
 * @param {{ accounts?: Partial<typeof DEFAULT_ACCOUNTS> }} [options]
 */
export function journalEntries(invoices, { accounts = {} } = {}) {
  const chart = { ...DEFAULT_ACCOUNTS, ...accounts };
  const entries = [];
  for (const invoice of invoices) {
    if (!invoice.number) throw new InvoiceError("a draft cannot be posted: issue it first");
    if (invoice.total > 0) entries.push(invoiceEntry(invoice, chart));
    invoice.payments.forEach((payment, i) => entries.push(paymentEntry(invoice, payment, i, chart)));
  }
  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const problems = entries.flatMap((entry) => checkEntry(entry).map((p) => `${entry.externalId}: ${p}`));
  if (problems.length) throw new InvoiceError(`the journal would be refused: ${problems.join("; ")}`, problems);
  return entries;
}

/** The journal as JSON lines, the ledger's import format. */
export function toJsonLines(entries) {
  return entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
}
