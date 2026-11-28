import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { hostname } from "node:os";
import { openBooks } from "../src/books.mjs";
import { withLock } from "../src/lock.mjs";
import { InvoiceError } from "../src/errors.mjs";
import { tempDir, draft } from "../test-support/helpers.mjs";

const PATTERN = "CV-{YYYY}-{seq:4}";

test("issuing numbers invoices in order and restarts each year", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  const numbers = ["2026-03-02", "2026-03-02", "2026-04-10", "2027-01-04", "2027-01-05"]
    .map((issueDate) => books.issue(draft({ issueDate })).invoice.number);
  assert.deepEqual(numbers, ["CV-2026-0001", "CV-2026-0002", "CV-2026-0003", "CV-2027-0001", "CV-2027-0002"]);
  assert.deepEqual(books.check(), { invoices: 5, payments: 0, problems: [] });
  assert.equal(books.get("CV-2026-0002").total, 54_698);
});

test("an invalid draft uses no number", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  books.issue(draft());
  assert.throws(() => books.issue(draft({ lines: [] })), InvoiceError);
  assert.equal(books.issue(draft()).invoice.number, "CV-2026-0002");
});

test("an order already invoiced is not invoiced twice", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  const first = books.issue(draft({ reference: "SO-10034" }));
  const again = books.issue(draft({ reference: "SO-10034" }));
  assert.equal(first.duplicate, false);
  assert.equal(again.duplicate, true);
  assert.equal(again.invoice.number, first.invoice.number);
  assert.equal(books.invoices().length, 1);
});

test("numbers follow the order of issue: a back-dated invoice is refused", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  books.issue(draft({ issueDate: "2026-03-10" }));
  assert.throws(() => books.issue(draft({ issueDate: "2026-03-09" })), /numbers must follow the order of issue/);
});

test("the register is read strictly: a damaged or cut record stops everything", () => {
  const dir = tempDir();
  const books = openBooks(dir, { pattern: PATTERN });
  books.issue(draft());
  const file = join(dir, "invoices.jsonl");
  const good = readFileSync(file, "utf8");
  writeFileSync(file, good.slice(0, -10));
  assert.throws(() => books.issue(draft()), /cut short/);
  writeFileSync(file, `${good}{not json}\n`);
  assert.throws(() => books.invoices(), /invoices\.jsonl:2: the record is damaged/);
});

test("check finds a number removed from the middle of the register", () => {
  const dir = tempDir();
  const books = openBooks(dir, { pattern: PATTERN });
  for (let i = 0; i < 3; i += 1) books.issue(draft());
  const file = join(dir, "invoices.jsonl");
  const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
  writeFileSync(file, `${lines[0]}\n${lines[2]}\n`);
  assert.deepEqual(books.check().problems, ["CV-2026-: gap between 1 and 3"]);
  assert.throws(() => books.issue(draft()), /the register is damaged: CV-2026-: gap between 1 and 3/);
});

test("writes leave no temporary files behind", () => {
  const dir = tempDir();
  const books = openBooks(dir, { pattern: PATTERN });
  for (let i = 0; i < 5; i += 1) books.issue(draft());
  assert.deepEqual(readdirSync(dir).sort(), ["books.json", "invoices.jsonl"]);
});

test("the numbering pattern is fixed by the first invoice", () => {
  const dir = tempDir();
  openBooks(dir, { pattern: PATTERN }).issue(draft());
  assert.equal(openBooks(dir).pattern, PATTERN, "reopened without a pattern, the books keep theirs");
  assert.equal(openBooks(dir).issue(draft()).invoice.number, "CV-2026-0002");
  assert.throws(() => openBooks(dir, { pattern: "INV-{seq}" }), /these books number invoices as CV-\{YYYY\}-\{seq:4\}/);
  const late = openBooks(tempDir(), { pattern: "INV-{seq}" });
  assert.equal(late.pattern, "INV-{seq}");
  assert.equal(openBooks(tempDir()).pattern, "INV-{YYYY}-{seq:4}");
  const shared = tempDir();
  const first = openBooks(shared, { pattern: PATTERN });
  const second = openBooks(shared, { pattern: "INV-{seq}" });
  first.issue(draft());
  assert.throws(() => second.issue(draft()), /would start a second series/, "checked again inside the lock");
});

test("a lock held by a live process makes a writer wait, then give up and say who holds it", () => {
  const dir = tempDir();
  const books = openBooks(dir, { pattern: PATTERN, lock: { timeoutMs: 150 } });
  withLock(join(dir, ".lock"), () => {
    assert.throws(() => books.issue(draft()), /the books are locked by process \d+ on .+ since/);
  });
  assert.equal(books.issue(draft()).invoice.number, "CV-2026-0001");
});

test("a lock left by a process that died is broken, and only that lock", () => {
  const dir = tempDir();
  const lock = join(dir, ".lock");
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
  const deadPid = Number(child.stdout);
  writeFileSync(lock, JSON.stringify({ pid: deadPid, host: hostname(), token: "dead", since: "2026-03-01T00:00:00Z" }));
  const books = openBooks(dir, { pattern: PATTERN, lock: { timeoutMs: 2_000 } });
  assert.equal(books.issue(draft()).invoice.number, "CV-2026-0001");
  assert.ok(!existsSync(lock), "the lock is released after the write");
  assert.ok(!existsSync(`${lock}.break`));
});

test("a lock from another machine is never broken by guesswork", () => {
  const dir = tempDir();
  writeFileSync(join(dir, ".lock"), JSON.stringify({ pid: 1, host: "another-host.example", token: "x", since: "2026-03-01T00:00:00Z" }));
  const books = openBooks(dir, { pattern: PATTERN, lock: { timeoutMs: 100 } });
  assert.throws(() => books.issue(draft()), /locked by process 1 on another-host\.example/);
});

test("a lock file that was never written is broken once it is old", () => {
  const dir = tempDir();
  appendFileSync(join(dir, ".lock"), "");
  const books = openBooks(dir, { pattern: PATTERN, lock: { timeoutMs: 1_000, staleMs: 50 } });
  assert.equal(books.issue(draft()).invoice.number, "CV-2026-0001");
});

test("a payment written with a decimal comma is refused and records nothing", () => {
  const books = openBooks(tempDir(), { pattern: PATTERN });
  books.issue(draft());
  assert.throws(() => books.pay("CV-2026-0001", { date: "2026-03-20", amount: "6,34", reference: "x1" }), /not an amount: "6,34"/);
  assert.equal(books.get("CV-2026-0001").payments.length, 0);
  assert.equal(books.pay("CV-2026-0001", { date: "2026-03-20", amount: "6.34", reference: "x1" }).payment.amount, 634);
});
