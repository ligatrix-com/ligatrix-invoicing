// The books: a folder of plain JSON-lines files that holds every issued invoice.
//
//   invoices.jsonl   the register: one line per issued invoice, in number order
//
// Every change happens inside one lock (lock.mjs) and is written atomically
// (files.mjs). The next number is read from the register itself, inside the
// same lock that writes the invoice, so a number exists exactly when its
// invoice does: a crash before the write uses no number, and two processes can
// never be handed the same one.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createInvoice, invoiceInput } from "./invoice.mjs";
import { auditSequence, checkPattern, formatNumber, prefixFor } from "./numbering.mjs";
import { readLines, toLines, writeFileAtomic } from "./files.mjs";
import { withLock } from "./lock.mjs";
import { InvoiceError } from "./errors.mjs";

export const DEFAULT_PATTERN = "INV-{YYYY}-{seq:4}";

/**
 * Open (and create if needed) the books in `dir`.
 * @param {string} dir
 * @param {{ pattern?: string, lock?: { timeoutMs?: number, staleMs?: number } }} [options]
 */
export function openBooks(dir, { pattern = DEFAULT_PATTERN, lock = {} } = {}) {
  checkPattern(pattern);
  mkdirSync(dir, { recursive: true });
  const files = {
    lock: join(dir, ".lock"),
    invoices: join(dir, "invoices.jsonl"),
  };
  const locked = (fn) => withLock(files.lock, fn, lock);

  const register = () => readLines(files.invoices);

  function rebuild(record) {
    return createInvoice(record.invoice);
  }

  return {
    dir,
    pattern,

    /**
     * Give a draft the next number in its series and write it to the register.
     * A draft whose `reference` (an order number, say) was already invoiced is
     * not invoiced twice: the existing invoice comes back with duplicate: true.
     */
    issue(draft) {
      const preview = createInvoice({ ...draft, number: null });
      return locked(() => {
        const records = register();
        if (preview.reference) {
          const existing = records.find((r) => r.reference === preview.reference);
          if (existing) return { invoice: rebuild(existing), duplicate: true };
        }
        const prefix = prefixFor(pattern, preview.issueDate);
        const series = records.filter((r) => r.prefix === prefix);
        const problems = auditSequence(series);
        if (series.length && problems.length) throw new InvoiceError(`the register is damaged: ${problems.join("; ")}`);
        const last = series.at(-1);
        if (last && preview.issueDate < last.issueDate) {
          throw new InvoiceError(`issue date ${preview.issueDate} is before ${last.number} (${last.issueDate}); numbers must follow the order of issue`);
        }
        const seq = series.length + 1;
        const invoice = createInvoice({ ...invoiceInput(preview), number: formatNumber(pattern, { date: preview.issueDate, seq }) });
        const record = {
          number: invoice.number,
          prefix,
          seq,
          issueDate: invoice.issueDate,
          ...(invoice.reference ? { reference: invoice.reference } : {}),
          invoice: invoiceInput(invoice),
        };
        writeFileAtomic(files.invoices, toLines([...records, record]));
        return { invoice, duplicate: false };
      });
    },

    /** Every issued invoice, in register order. */
    invoices() {
      return register().map(rebuild);
    },

    /** One invoice by its number. */
    get(number) {
      const record = register().find((r) => r.number === number);
      if (!record) throw new InvoiceError(`no invoice numbered ${number}`);
      return rebuild(record);
    },

    /** Everything wrong with the register: numbering, recomputation, repeated references. */
    check() {
      const records = register();
      const problems = auditSequence(records);
      const references = new Set();
      for (const record of records) {
        try {
          const invoice = rebuild(record);
          if (invoice.number !== record.number) problems.push(`${record.number}: the stored invoice carries number ${invoice.number}`);
          if (record.number !== `${record.prefix}${String(record.seq).padStart(record.number.length - record.prefix.length, "0")}`) {
            problems.push(`${record.number}: does not match its prefix and sequence`);
          }
        } catch (error) {
          problems.push(`${record.number}: ${error.message}`);
        }
        if (record.reference) {
          if (references.has(record.reference)) problems.push(`${record.reference}: invoiced more than once`);
          references.add(record.reference);
        }
      }
      return { invoices: records.length, problems };
    },
  };
}
