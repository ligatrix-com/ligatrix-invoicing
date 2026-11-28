// What is owed, how late it is, and which reminder goes out today.

import { statusOn } from "./invoice.mjs";
import { addDays } from "./dates.mjs";
import { formatAmount } from "./money.mjs";
import { InvoiceError } from "./errors.mjs";

export const BUCKETS = Object.freeze(["current", "1-30", "31-60", "61-90", "90+"]);

function bucketFor(days) {
  if (days <= 0) return "current";
  if (days <= 30) return "1-30";
  if (days <= 60) return "31-60";
  if (days <= 90) return "61-90";
  return "90+";
}

/** Receivables aging: open balances per customer in the standard 30-day buckets. */
export function aging(invoices, asOf) {
  const rows = new Map();
  const totals = Object.fromEntries(BUCKETS.map((b) => [b, 0]));
  for (const invoice of invoices) {
    if (invoice.issueDate > asOf) continue;
    const status = statusOn(invoice, asOf);
    if (status.balance === 0) continue;
    const bucket = bucketFor(status.daysPastDue);
    const name = invoice.customer.name;
    if (!rows.has(name)) rows.set(name, { customer: name, ...Object.fromEntries(BUCKETS.map((b) => [b, 0])), total: 0, invoices: [] });
    const row = rows.get(name);
    row[bucket] += status.balance;
    row.total += status.balance;
    row.invoices.push(invoice.number);
    totals[bucket] += status.balance;
  }
  const list = [...rows.values()].sort((a, b) => b.total - a.total || a.customer.localeCompare(b.customer));
  return { asOf, rows: list, totals: { ...totals, total: list.reduce((s, r) => s + r.total, 0) } };
}

/**
 * The standard reminder plan, in days relative to the due date. Subjects may use
 * {number}, {dueDate}, {balance} and {daysPastDue}.
 */
export const DEFAULT_SCHEDULE = Object.freeze([
  { offset: -3, kind: "courtesy", subject: "Invoice {number} is due on {dueDate}" },
  { offset: 0, kind: "due", subject: "Invoice {number} is due today: {balance}" },
  { offset: 7, kind: "overdue", subject: "Invoice {number} is 7 days past due: {balance}" },
  { offset: 21, kind: "overdue", subject: "Invoice {number} is 21 days past due: {balance}" },
  { offset: 45, kind: "final", subject: "Final notice: invoice {number} is {daysPastDue} days past due" },
].map(Object.freeze));

const KINDS = new Set(["courtesy", "due", "overdue", "final"]);
const FIELDS = new Set(["number", "dueDate", "balance", "daysPastDue"]);

/** Check a schedule: offsets strictly rising, known kinds, known fields in the subjects. */
export function checkSchedule(schedule) {
  if (!Array.isArray(schedule) || schedule.length === 0) throw new InvoiceError("a reminder schedule needs at least one step");
  const problems = [];
  schedule.forEach((step, i) => {
    const where = `step ${i + 1}`;
    if (!Number.isInteger(step?.offset) || Math.abs(step.offset) > 365) problems.push(`${where}: offset must be whole days, within a year of the due date`);
    else if (i > 0 && step.offset <= schedule[i - 1].offset) problems.push(`${where}: offsets must rise from one step to the next`);
    if (!KINDS.has(step?.kind)) problems.push(`${where}: kind must be one of ${[...KINDS].join(", ")}`);
    if (typeof step?.subject !== "string" || step.subject.trim() === "") problems.push(`${where}: a subject is required`);
    else for (const [, field] of step.subject.matchAll(/\{([^}]*)\}/g)) if (!FIELDS.has(field)) problems.push(`${where}: unknown field {${field}}`);
  });
  if (problems.length) throw new InvoiceError(`reminder schedule: ${problems.join("; ")}`, problems);
  return schedule;
}

/**
 * The reminders to send on `today`, given those already sent ({ number, offset }).
 *
 * For each invoice with a balance on that day, only the latest step that has
 * fallen due is considered, and only if neither it nor a later step was sent.
 * So a job that runs every day sends each step once, a job that missed a few
 * days sends one reminder (the right one) rather than a burst, and a paid
 * invoice gets nothing.
 */
export function remindersDue(invoices, sent, today, schedule = DEFAULT_SCHEDULE) {
  checkSchedule(schedule);
  const latestSent = new Map();
  for (const s of sent) latestSent.set(s.number, Math.max(latestSent.get(s.number) ?? -Infinity, s.offset));
  const out = [];
  for (const invoice of invoices) {
    if (invoice.issueDate > today) continue;
    const status = statusOn(invoice, today);
    if (status.balance === 0) continue;
    const reached = schedule.filter((step) => addDays(invoice.dueDate, step.offset) <= today && addDays(invoice.dueDate, step.offset) >= invoice.issueDate);
    const step = reached.at(-1);
    if (!step || (latestSent.get(invoice.number) ?? -Infinity) >= step.offset) continue;
    const fields = {
      number: invoice.number,
      dueDate: invoice.dueDate,
      balance: `${formatAmount(status.balance, invoice.currency)} ${invoice.currency}`,
      daysPastDue: String(status.daysPastDue),
    };
    out.push({
      number: invoice.number,
      date: today,
      offset: step.offset,
      kind: step.kind,
      to: invoice.customer.email ?? null,
      customer: invoice.customer.name,
      subject: step.subject.replace(/\{(\w+)\}/g, (_, f) => fields[f]),
      balance: status.balance,
    });
  }
  return out;
}
