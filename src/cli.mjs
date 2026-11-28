// invoice <command> [options]: the books from the command line.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { openBooks } from "./books.mjs";
import { createInvoice, statusOn } from "./invoice.mjs";
import { aging, BUCKETS } from "./collections.mjs";
import { toHtml, toText, toPdf } from "./render.mjs";
import { toJsonLines } from "./journal.mjs";
import { formatAmount } from "./money.mjs";
import { isDate } from "./dates.mjs";
import { InvoiceError } from "./errors.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

export const HELP = `Usage: invoice <command> [options]

Commands:
  issue <drafts.json>                  number each draft and write it to the books
  pay <number> --amount A --date D     record a payment (--reference R records it once)
  remind --on DATE                     record and print the reminders due that day
  show <number>                        print one invoice; --pdf F and --html F write files
  list [--as-of DATE]                  every invoice with its status on that day
  aging --as-of DATE                   open balances per customer in 30-day buckets
  journal [--out FILE]                 every invoice and payment as ledger journal entries
  check                                the register: gaps, duplicates, damaged records

Options:
  --books DIR      the folder holding the books (default: $INVOICING_BOOKS, else ./books)
  --pattern P      numbering for new books (default: INV-{YYYY}-{seq:4})
  --json           machine-readable output
  --help           show this help
  --version        print the version

A drafts file holds { "seller": {...}, "drafts": [ {...}, ... ] }.
Exit codes: 0 success, 1 a problem with the books or the input, 2 wrong usage.
`;

class UsageError extends Error {}

const VALUED = new Set(["books", "pattern", "amount", "date", "reference", "on", "asOf", "pdf", "html", "out"]);

function parseArgs(argv) {
  const args = { _: [], json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--json") args.json = true;
    else if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--version") args.version = true;
    else if (a.startsWith("--")) {
      const key = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (!VALUED.has(key)) throw new UsageError(`unknown option ${a}`);
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${a} needs a value`);
      args[key] = value;
      i += 1;
    } else args._.push(a);
  }
  return args;
}

function need(args, key, what) {
  if (args[key] === undefined) throw new UsageError(`${what} needs --${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`);
  return args[key];
}

function needDate(args, key, what) {
  const value = need(args, key, what);
  if (!isDate(value)) throw new InvoiceError(`--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)} "${value}" must be a real date as YYYY-MM-DD`);
  return value;
}

const amount = (invoice, minor) => `${formatAmount(minor, invoice.currency)} ${invoice.currency}`;

/** Columns padded to line up; the columns named in `right` are aligned right (amounts). */
function table(rows, right = []) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  return rows.map((r) => r.map((c, i) => (right.includes(i) ? String(c).padStart(widths[i]) : String(c).padEnd(widths[i]))).join("  ").trimEnd())
    .join("\n");
}

function readDrafts(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InvoiceError(`cannot read ${file}: ${error.message}`);
  }
  if (!Array.isArray(data?.drafts)) throw new InvoiceError(`${file}: expected { "seller": {...}, "drafts": [...] }`);
  return data.drafts.map((d) => ({ seller: data.seller, ...d }));
}

const COMMANDS = {
  issue(args, books, out) {
    const [file] = args._;
    if (!file) throw new UsageError("issue needs a drafts file");
    const drafts = readDrafts(resolve(args.cwd, file));
    // Every draft is checked before any is issued, so one bad draft uses no number and issues nothing.
    drafts.forEach((d, i) => {
      try {
        createInvoice({ ...d, number: null });
      } catch (error) {
        if (!(error instanceof InvoiceError) && !(error instanceof RangeError)) throw error;
        throw new InvoiceError(`${file}, draft ${i + 1}: ${error.message}; nothing was issued`);
      }
    });
    const results = drafts.map((d) => books.issue(d));
    if (args.json) return out.json(results.map((r) => ({ number: r.invoice.number, duplicate: r.duplicate, total: r.invoice.total })));
    out.line(table(results.map(({ invoice, duplicate }) => [duplicate ? "already" : "issued", invoice.number, invoice.customer.name,
      amount(invoice, invoice.total), `due ${invoice.dueDate}`]), [3]));
  },

  pay(args, books, out) {
    const [number] = args._;
    if (!number) throw new UsageError("pay needs an invoice number");
    const date = needDate(args, "date", "pay");
    const { payment, invoice, duplicate } = books.pay(number, { date, amount: need(args, "amount", "pay"), reference: args.reference });
    const status = statusOn(invoice, date);
    if (args.json) return out.json({ payment, duplicate, status });
    out.line(`${duplicate ? "already recorded" : "paid"} ${amount(invoice, payment.amount)} on ${number}: ${status.status}, `
      + `balance ${amount(invoice, status.balance)}`);
  },

  remind(args, books, out) {
    const on = needDate(args, "on", "remind");
    const due = books.remind(on);
    if (args.json) return out.json(due);
    if (!due.length) return out.line(`no reminders due on ${on}`);
    out.line(table(due.map((r) => [r.kind, r.number, r.to ?? "(no email)", r.subject])));
  },

  show(args, books, out) {
    const [number] = args._;
    if (!number) throw new UsageError("show needs an invoice number");
    const invoice = books.get(number);
    if (args.pdf) writeFileSync(resolve(args.cwd, args.pdf), toPdf(invoice));
    if (args.html) writeFileSync(resolve(args.cwd, args.html), toHtml(invoice));
    if (args.pdf || args.html) return out.line(`wrote ${[args.pdf, args.html].filter(Boolean).join(" and ")}`);
    if (args.json) return out.json(invoice);
    out.write(toText(invoice));
  },

  list(args, books, out) {
    const asOf = args.asOf === undefined ? null : needDate(args, "asOf", "list");
    const invoices = books.invoices();
    const rows = invoices.map((invoice) => {
      const status = statusOn(invoice, asOf ?? invoice.dueDate);
      return { invoice, status };
    });
    if (args.json) return out.json(rows.map(({ invoice, status }) => ({ number: invoice.number, customer: invoice.customer.name, total: invoice.total, ...status })));
    if (!rows.length) return out.line("no invoices yet");
    out.line(table([["Number", "Issued", "Customer", "Total", "Balance", asOf ? `Status on ${asOf}` : "Status on due date"],
      ...rows.map(({ invoice, status }) => [invoice.number, invoice.issueDate, invoice.customer.name, formatAmount(invoice.total, invoice.currency),
        formatAmount(status.balance, invoice.currency), status.status])], [3, 4]));
  },

  aging(args, books, out) {
    const asOf = needDate(args, "asOf", "aging");
    const invoices = books.invoices();
    const report = aging(invoices, asOf);
    if (args.json) return out.json(report);
    const currency = invoices[0]?.currency ?? "USD";
    const cols = [...BUCKETS, "total"];
    out.line(`Receivables aging as of ${asOf} (${currency})`);
    out.line(table([["Customer", ...cols], ...report.rows.map((r) => [r.customer, ...cols.map((c) => formatAmount(r[c], currency))]),
      ["Total", ...cols.map((c) => formatAmount(report.totals[c], currency))]], [1, 2, 3, 4, 5, 6]));
  },

  journal(args, books, out) {
    const entries = books.journal();
    const text = toJsonLines(entries);
    if (args.out) {
      writeFileSync(resolve(args.cwd, args.out), text);
      const debits = entries.reduce((s, e) => s + e.lines.reduce((t, l) => t + (l.debit ?? 0), 0), 0);
      return out.line(`wrote ${entries.length} journal entries to ${args.out}, every one balanced (${formatAmount(debits)} debited and credited)`);
    }
    out.write(text);
  },

  check(args, books, out) {
    const { invoices, payments, problems } = books.check();
    if (args.json) out.json({ invoices, payments, problems });
    else if (problems.length) out.line(`${problems.length} problem(s) in the books:\n${problems.map((p) => `  ${p}`).join("\n")}`);
    else out.line(`${invoices} invoices and ${payments} payments, numbering complete with no gaps or duplicates`);
    return problems.length ? 1 : 0;
  },
};

/**
 * Run the command line. Returns the exit code.
 * @param {string[]} argv
 * @param {{ stdout?: { write(s: string): unknown }, stderr?: { write(s: string): unknown }, cwd?: string, env?: Record<string, string | undefined> }} [io]
 */
export function run(argv, { stdout = process.stdout, stderr = process.stderr, cwd = process.cwd(), env = process.env } = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    return 2;
  }
  args.cwd = cwd;
  if (args.version) {
    stdout.write(`${VERSION}\n`);
    return 0;
  }
  const command = args._.shift();
  if (args.help || !command) {
    stdout.write(HELP);
    return command || args.help ? 0 : 2;
  }
  const handler = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
  if (!handler) {
    stderr.write(`unknown command "${command}" (see invoice --help)\n`);
    return 2;
  }
  const out = {
    write: (s) => stdout.write(s),
    line: (s) => stdout.write(`${s}\n`),
    json: (value) => stdout.write(`${JSON.stringify(value, null, 2)}\n`),
  };
  try {
    const books = openBooks(resolve(cwd, args.books ?? env.INVOICING_BOOKS ?? "books"), args.pattern ? { pattern: args.pattern } : {});
    const code = handler(args, books, out);
    return Number.isInteger(code) ? code : 0;
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(`${error.message}\n`);
      return 2;
    }
    if (!(error instanceof InvoiceError) && !(error instanceof RangeError)) throw error;
    stderr.write(`${error.message}\n`);
    return 1;
  }
}
