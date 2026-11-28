import { test } from "node:test";
import assert from "node:assert/strict";
import { openBooks } from "../src/books.mjs";
import { aging, remindersDue, checkSchedule, DEFAULT_SCHEDULE } from "../src/collections.mjs";
import { createInvoice } from "../src/invoice.mjs";
import { addDays } from "../src/dates.mjs";
import { InvoiceError } from "../src/errors.mjs";
import { tempDir, draft } from "../test-support/helpers.mjs";

const PATTERN = "CV-{YYYY}-{seq:4}";

/** Run the reminder job once a day from `from` to `to`; return what went out, by date. */
function everyDay(books, from, to) {
  const sent = [];
  for (let day = from; day <= to; day = addDays(day, 1)) for (const r of books.remind(day)) sent.push([day, r.number, r.kind]);
  return sent;
}

test("a daily job sends each step of the schedule once, on its day", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  books.issue(draft({ issueDate: "2026-03-02" })); // Net 30: due 2026-04-01
  assert.deepEqual(everyDay(books, "2026-03-02", "2026-06-30"), [
    ["2026-03-29", "CV-2026-0001", "courtesy"],
    ["2026-04-01", "CV-2026-0001", "due"],
    ["2026-04-08", "CV-2026-0001", "overdue"],
    ["2026-04-22", "CV-2026-0001", "overdue"],
    ["2026-05-16", "CV-2026-0001", "final"],
  ]);
  assert.equal(books.reminders().length, 5);
});

test("a job that missed days sends the one reminder that is due now, not a burst", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  books.issue(draft({ issueDate: "2026-03-02" }));
  assert.deepEqual(books.remind("2026-04-10").map((r) => [r.kind, r.offset]), [["overdue", 7]]);
  assert.deepEqual(books.remind("2026-04-10"), [], "running again the same day sends nothing");
  assert.deepEqual(books.remind("2026-04-12"), []);
  assert.deepEqual(books.remind("2026-04-30").map((r) => r.offset), [21]);
});

test("reminders stop once the invoice is paid, and show the balance while it is not", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  const { invoice } = books.issue(draft({ issueDate: "2026-03-02" }));
  books.pay(invoice.number, { date: "2026-04-03", amount: "200.00", reference: "ACH 55120" });
  const [late] = books.remind("2026-04-08");
  assert.equal(late.subject, "Invoice CV-2026-0001 is 7 days past due: 346.98 USD");
  assert.equal(late.to, "ap@grocery01.example");
  books.pay(invoice.number, { date: "2026-04-09", amount: "346.98" });
  assert.deepEqual(everyDay(books, "2026-04-09", "2026-07-31"), []);
});

test("no reminder is dated before the invoice it is about", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  books.issue(draft({ issueDate: "2026-03-02", terms: "Due on receipt" }));
  assert.deepEqual(everyDay(books, "2026-03-02", "2026-03-02"), [["2026-03-02", "CV-2026-0001", "due"]]);
});

test("a custom schedule is checked before it is used", () => {
  assert.equal(checkSchedule(DEFAULT_SCHEDULE), DEFAULT_SCHEDULE);
  assert.throws(() => checkSchedule([]), /at least one step/);
  assert.throws(() => checkSchedule([{ offset: 7, kind: "overdue", subject: "a" }, { offset: 3, kind: "overdue", subject: "b" }]), /must rise/);
  assert.throws(() => checkSchedule([{ offset: 0, kind: "angry", subject: "a" }]), /kind must be one of/);
  assert.throws(() => checkSchedule([{ offset: 0, kind: "due", subject: "Pay {amount}" }]), /unknown field \{amount\}/);
  assert.throws(() => checkSchedule([{ offset: 0.5, kind: "due", subject: "a" }]), InvoiceError);
  const firm = [{ offset: 1, kind: "overdue", subject: "{number}: {daysPastDue} day late" }];
  const invoice = createInvoice(draft({ number: "CV-2026-0001" }));
  assert.equal(remindersDue([invoice], [], "2026-04-02", firm)[0].subject, "CV-2026-0001: 1 day late");
});

test("payments are recorded once, never above the balance, never before the invoice", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  const { invoice } = books.issue(draft({ issueDate: "2026-03-02" }));
  const first = books.pay(invoice.number, { date: "2026-03-20", amount: "500.00", reference: "ACH 1" });
  assert.equal(first.payment.id, "CV-2026-0001.P1");
  assert.equal(first.duplicate, false);
  assert.equal(books.pay(invoice.number, { date: "2026-03-20", amount: "500.00", reference: "ACH 1" }).duplicate, true);
  assert.throws(() => books.pay(invoice.number, { date: "2026-03-21", amount: "46.99" }), /exceeds the balance due of 4698/);
  assert.throws(() => books.pay(invoice.number, { date: "2026-03-01", amount: "1.00" }), /before CV-2026-0001 was issued/);
  assert.throws(() => books.pay("CV-2026-0042", { date: "2026-03-21", amount: "1.00" }), /no invoice numbered CV-2026-0042/);
  assert.throws(() => books.pay(invoice.number, { date: "2026-03-21", amount: "0.00" }), /greater than zero/);
  const second = books.pay(invoice.number, { date: "2026-03-25", amount: "46.98" });
  assert.equal(second.payment.id, "CV-2026-0001.P2");
  assert.equal(books.get(invoice.number).payments.length, 2);
  assert.deepEqual(books.check().problems, []);
});

test("aging puts each open balance in its bucket, per customer", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  const other = { id: "C-0003", name: "Bakery account 03 (demo)" };
  books.issue(draft({ issueDate: "2026-01-05" })); // due 02-04
  books.issue(draft({ issueDate: "2026-02-10", customer: other })); // due 03-12
  const third = books.issue(draft({ issueDate: "2026-03-30" })).invoice; // due 04-29
  books.pay(third.number, { date: "2026-04-01", amount: "46.98" });
  const report = aging(books.invoices(), "2026-04-15");
  assert.deepEqual(report.rows.map((r) => [r.customer, r.current, r["31-60"], r["61-90"], r.total]), [
    ["Grocery account 01 (demo)", 50_000, 0, 54_698, 104_698],
    ["Bakery account 03 (demo)", 0, 54_698, 0, 54_698],
  ]);
  assert.equal(report.totals.total, 159_396);
  assert.equal(aging(books.invoices(), "2026-01-01").totals.total, 0);
});
