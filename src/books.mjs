// The books: a folder of plain JSON-lines files that holds every issued invoice.
//
//   books.json       the numbering pattern, fixed when the first invoice is issued
//   invoices.jsonl   the register: one line per issued invoice, in number order
//   payments.jsonl   every payment received, against an invoice number
//   reminders.jsonl  every reminder sent, so none is sent twice
//
// Every change happens inside one lock (lock.mjs) and is written atomically
// (files.mjs). The next number is read from the register itself, inside the
// same lock that writes the invoice, so a number exists exactly when its
// invoice does: a crash before the write uses no number, and two processes can
// never be handed the same one.

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInvoice, invoiceInput } from "./invoice.mjs";
import { remindersDue, DEFAULT_SCHEDULE } from "./collections.mjs";
import { journalEntries } from "./journal.mjs";
import { isDate } from "./dates.mjs";
import { toMinor } from "./money.mjs";
import { auditSequence, checkPattern, formatNumber, prefixFor } from "./numbering.mjs";
import { readLines, toLines, writeFileAtomic } from "./files.mjs";
import { withLock } from "./lock.mjs";
import { InvoiceError } from "./errors.mjs";

export const DEFAULT_PATTERN = "INV-{YYYY}-{seq:4}";

function storedPattern(file) {
  if (!existsSync(file)) return null;
  try {
    return checkPattern(JSON.parse(readFileSync(file, "utf8")).pattern);
  } catch (error) {
    throw new InvoiceError(`${file}: ${error.message}`);
  }
}

/**
 * Open the books in `dir`; the folder is created by the first write. The numbering pattern is fixed
 * by the first invoice issued; asking for a different one later is refused, as
 * it would quietly start a second series.
 * @param {string} dir
 * @param {{ pattern?: string, lock?: { timeoutMs?: number, staleMs?: number } }} [options]
 */
export function openBooks(dir, { pattern, lock = {} } = {}) {
  if (pattern !== undefined) checkPattern(pattern);
  const files = {
    settings: join(dir, "books.json"),
    lock: join(dir, ".lock"),
    invoices: join(dir, "invoices.jsonl"),
    payments: join(dir, "payments.jsonl"),
    reminders: join(dir, "reminders.jsonl"),
  };
  const locked = (fn) => {
    mkdirSync(dir, { recursive: true });
    return withLock(files.lock, fn, lock);
  };
  const settled = (found) => {
    if (found && pattern && found !== pattern) {
      throw new InvoiceError(`these books number invoices as ${found}; issuing as ${pattern} would start a second series`);
    }
    return found ?? pattern ?? DEFAULT_PATTERN;
  };
  let active = settled(storedPattern(files.settings));

  const register = () => readLines(files.invoices);

  function rebuild(record, payments = []) {
    return createInvoice({
      ...record.invoice,
      payments: payments.filter((p) => p.number === record.number).map(({ date, amount, reference }) => ({ date, amount, reference })),
    });
  }

  const everything = () => {
    const payments = readLines(files.payments);
    return register().map((record) => rebuild(record, payments));
  };

  return {
    dir,
    get pattern() {
      return active;
    },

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
          if (existing) return { invoice: rebuild(existing, readLines(files.payments)), duplicate: true };
        }
        active = settled(storedPattern(files.settings));
        if (!existsSync(files.settings)) writeFileAtomic(files.settings, `${JSON.stringify({ format: "ligatrix-invoicing/1", pattern: active }, null, 2)}\n`);
        const pattern = active;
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

    /**
     * Record a payment against an invoice. Overpayment and a payment dated before
     * the invoice are refused. A payment with the same reference on the same
     * invoice is recorded once: the earlier one comes back with duplicate: true.
     */
    pay(number, { date, amount, reference }) {
      return locked(() => {
        const payments = readLines(files.payments);
        const record = register().find((r) => r.number === number);
        if (!record) throw new InvoiceError(`no invoice numbered ${number}`);
        const before = rebuild(record, payments);
        if (reference) {
          const seen = payments.find((p) => p.number === number && p.reference === reference);
          if (seen) return { payment: seen, invoice: before, duplicate: true };
        }
        if (!isDate(date)) throw new InvoiceError(`payment date "${date}" must be a real date as YYYY-MM-DD`);
        if (date < before.issueDate) throw new InvoiceError(`payment date ${date} is before ${number} was issued (${before.issueDate})`);
        const minor = toMinor(amount, before.currency);
        if (minor <= 0) throw new InvoiceError("a payment must be greater than zero");
        const paid = before.payments.reduce((sum, p) => sum + p.amount, 0);
        if (paid + minor > before.total) {
          throw new InvoiceError(`a payment of ${minor} on ${number} exceeds the balance due of ${before.total - paid} (minor units)`);
        }
        const payment = {
          id: `${number}.P${before.payments.length + 1}`,
          number,
          date,
          amount: minor,
          ...(reference ? { reference: String(reference) } : {}),
        };
        writeFileAtomic(files.payments, toLines([...payments, payment]));
        return { payment, invoice: rebuild(record, [...payments, payment]), duplicate: false };
      });
    },

    /** Every payment received, in the order recorded. */
    payments() {
      return readLines(files.payments);
    },

    /**
     * Work out the reminders due on `today`, record them as sent, and return them.
     * Running it again the same day returns nothing new.
     */
    remind(today, { schedule = DEFAULT_SCHEDULE } = {}) {
      if (!isDate(today)) throw new InvoiceError(`"${today}" must be a real date as YYYY-MM-DD`);
      return locked(() => {
        const sent = readLines(files.reminders);
        const due = remindersDue(everything(), sent, today, schedule);
        if (due.length) writeFileAtomic(files.reminders, toLines([...sent, ...due]));
        return due;
      });
    },

    /** Every reminder sent, in the order sent. */
    reminders() {
      return readLines(files.reminders);
    },

    /** Every issued invoice with the payments recorded against it, in register order. */
    invoices() {
      return everything();
    },

    /** Every invoice and payment as balanced journal entries in the ledger's import format. */
    journal(options) {
      return journalEntries(everything(), options);
    },

    /** One invoice by its number, with its payments. */
    get(number) {
      const invoice = everything().find((i) => i.number === number);
      if (!invoice) throw new InvoiceError(`no invoice numbered ${number}`);
      return invoice;
    },

    /** Everything wrong with the register: numbering, recomputation, repeated references. */
    check() {
      const records = register();
      const payments = readLines(files.payments);
      const problems = auditSequence(records);
      const references = new Set();
      const numbers = new Set(records.map((r) => r.number));
      for (const p of payments) if (!numbers.has(p.number)) problems.push(`payment ${p.id}: no invoice numbered ${p.number}`);
      for (const record of records) {
        try {
          const invoice = rebuild(record, payments);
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
      return { invoices: records.length, payments: payments.length, problems };
    },
  };
}
