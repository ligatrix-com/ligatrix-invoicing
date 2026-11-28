import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { run, HELP } from "../src/cli.mjs";
import { checkEntry } from "../src/journal.mjs";
import { tempDir, draft, SELLER } from "../test-support/helpers.mjs";

const BIN = fileURLToPath(new URL("../bin/invoice.mjs", import.meta.url));

function cli(cwd, ...argv) {
  let out = "";
  let err = "";
  // write returns true, as process.stdout.write does, so a handler that returns it is caught here.
  const code = run(argv, { cwd, env: {}, stdout: { write: (s) => { out += s; return true; } }, stderr: { write: (s) => { err += s; return true; } } });
  return { code, out, err };
}

/** Run a command that must succeed: exit 0 exactly, not merely something falsy or truthy. */
function ok(cwd, ...argv) {
  const result = cli(cwd, ...argv);
  assert.equal(result.code, 0, `invoice ${argv.join(" ")}: ${result.err}`);
  return result;
}

function setup() {
  const cwd = tempDir("invoicing-cli-");
  const drafts = [
    { ...draft({ issueDate: "2026-03-02", reference: "SO-10034" }), seller: undefined },
    { ...draft({ issueDate: "2026-03-05", reference: "SO-10025", customer: { id: "C-0009", name: "School account 09 (demo)" } }), seller: undefined },
  ];
  writeFileSync(join(cwd, "drafts.json"), JSON.stringify({ seller: SELLER, drafts }));
  return cwd;
}

test("issue numbers the drafts, and issuing the same orders again changes nothing", () => {
  const cwd = setup();
  const first = cli(cwd, "issue", "drafts.json", "--pattern", "CV-{YYYY}-{seq:4}");
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^issued  CV-2026-0001  Grocery account 01 \(demo\)  546\.98 USD  due 2026-04-01$/m);
  assert.match(first.out, /^issued  CV-2026-0002  School account 09 \(demo\)\s+546\.98 USD  due 2026-04-04$/m);
  assert.match(cli(cwd, "issue", "drafts.json").out, /^already  CV-2026-0001/m);
  assert.equal(cli(cwd, "check").out, "2 invoices and 0 payments, numbering complete with no gaps or duplicates\n");
});

test("pay, remind, list, aging and journal work on the same books", () => {
  const cwd = setup();
  ok(cwd, "issue", "drafts.json", "--pattern", "CV-{YYYY}-{seq:4}");
  assert.equal(ok(cwd, "pay", "CV-2026-0001", "--amount", "546.98", "--date", "2026-03-30", "--reference", "ACH 1").out,
    "paid 546.98 USD on CV-2026-0001: paid, balance 0.00 USD\n");
  const reminders = ok(cwd, "remind", "--on", "2026-04-04");
  assert.match(reminders.out, /^due\s+CV-2026-0002\s+\(no email\)\s+Invoice CV-2026-0002 is due today: 546\.98 USD$/m);
  assert.equal(ok(cwd, "remind", "--on", "2026-04-04").out, "no reminders due on 2026-04-04\n");
  assert.match(ok(cwd, "list", "--as-of", "2026-04-10").out, /CV-2026-0002\s+2026-03-05\s+School account 09 \(demo\)\s+546\.98\s+546\.98\s+overdue/);
  assert.match(ok(cwd, "aging", "--as-of", "2026-04-10").out, /School account 09 \(demo\)\s+0\.00\s+546\.98/);
  const journal = ok(cwd, "journal", "--out", "journal.jsonl");
  assert.equal(journal.out, "wrote 3 journal entries to journal.jsonl, every one balanced (1,640.94 debited and credited)\n");
  const entries = readFileSync(join(cwd, "journal.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(entries.map((e) => e.externalId), ["invoicing:CV-2026-0001", "invoicing:CV-2026-0002", "invoicing:CV-2026-0001.P1"]);
  for (const entry of entries) assert.deepEqual(checkEntry(entry), []);
});

test("show prints the invoice and writes the PDF and HTML", () => {
  const cwd = setup();
  ok(cwd, "issue", "drafts.json");
  assert.match(ok(cwd, "show", "INV-2026-0001").out, /^INVOICE INV-2026-0001\n/);
  assert.equal(ok(cwd, "show", "INV-2026-0001", "--pdf", "a.pdf", "--html", "a.html").out, "wrote a.pdf and a.html\n");
  assert.ok(readFileSync(join(cwd, "a.pdf"), "latin1").startsWith("%PDF-1.4"));
  assert.ok(existsSync(join(cwd, "a.html")));
  assert.equal(JSON.parse(ok(cwd, "show", "INV-2026-0002", "--json").out).total, 54_698);
});

test("problems exit 1 and say what is wrong; wrong usage exits 2", () => {
  const cwd = setup();
  cli(cwd, "issue", "drafts.json");
  assert.deepEqual(cli(cwd, "pay", "INV-2026-0001", "--amount", "999.00", "--date", "2026-03-30"),
    { code: 1, out: "", err: "a payment of 99900 on INV-2026-0001 exceeds the balance due of 54698 (minor units)\n" });
  assert.equal(cli(cwd, "pay", "INV-2026-0001", "--amount", "1.001", "--date", "2026-03-30").code, 1);
  assert.equal(cli(cwd, "show", "INV-2026-0042").err, "no invoice numbered INV-2026-0042\n");
  assert.equal(cli(cwd, "remind", "--on", "2026-02-30").code, 1);
  assert.equal(cli(cwd, "issue", "missing.json").code, 1);
  assert.deepEqual(cli(cwd, "remind"), { code: 2, out: "", err: "remind needs --on\n" });
  assert.equal(cli(cwd, "aging").err, "aging needs --as-of\n");
  assert.equal(cli(cwd, "frobnicate").code, 2);
  assert.equal(cli(cwd, "list", "--colour", "red").err, "unknown option --colour\n");
  assert.equal(cli(cwd, "issue", "drafts.json", "--pattern", "X-{seq}").code, 1);
  assert.deepEqual(cli(cwd), { code: 2, out: HELP, err: "" });
  assert.equal(cli(cwd, "--help").code, 0);
});

test("check exits 1 on a damaged register", () => {
  const cwd = setup();
  cli(cwd, "issue", "drafts.json");
  const file = join(cwd, "books", "invoices.jsonl");
  writeFileSync(file, readFileSync(file, "utf8").split("\n")[1] + "\n");
  const result = cli(cwd, "check");
  assert.equal(result.code, 1);
  assert.match(result.out, /INV-2026-: starts at 2, not 1/);
});

test("read-only commands do not create a books folder", () => {
  const cwd = tempDir("invoicing-cli-");
  assert.equal(cli(cwd, "list").out, "no invoices yet\n");
  assert.ok(!existsSync(join(cwd, "books")));
});

test("the installed command runs as a real process", () => {
  const cwd = setup();
  const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  const env = { ...process.env, INVOICING_BOOKS: join(cwd, "ledger-books") };
  assert.equal(spawnSync(process.execPath, [BIN, "--version"], { encoding: "utf8" }).stdout, `${version}\n`);
  const issued = spawnSync(process.execPath, [BIN, "issue", "drafts.json"], { cwd, env, encoding: "utf8" });
  assert.equal(issued.status, 0, issued.stderr);
  assert.ok(existsSync(join(cwd, "ledger-books", "invoices.jsonl")), "INVOICING_BOOKS picks the folder");
  for (const args of [["show", "INV-2026-0001", "--pdf", "one.pdf"], ["remind", "--on", "2026-01-01"], ["list"], ["aging", "--as-of", "2026-06-30"],
    ["journal", "--out", "entries.jsonl"], ["pay", "INV-2026-0001", "--amount", "10.00", "--date", "2026-03-10"], ["check"]]) {
    const done = spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8" });
    assert.equal(done.status, 0, `invoice ${args.join(" ")}: ${done.stderr}`);
  }
  const bad = spawnSync(process.execPath, [BIN, "show", "nope"], { cwd, env, encoding: "utf8" });
  assert.equal(bad.status, 1);
});

test("pay with a decimal comma exits 1, names the rule and records nothing", () => {
  const cwd = setup();
  ok(cwd, "issue", "drafts.json", "--pattern", "CV-{YYYY}-{seq:4}");
  const bad = cli(cwd, "pay", "CV-2026-0001", "--amount", "6,34", "--date", "2026-03-20", "--reference", "x1");
  assert.equal(bad.code, 1);
  assert.equal(bad.out, "");
  assert.match(bad.err, /^not an amount: "6,34": a comma only separates thousands/);
  assert.equal(ok(cwd, "check").out, "2 invoices and 0 payments, numbering complete with no gaps or duplicates\n");
  assert.equal(ok(cwd, "pay", "CV-2026-0001", "--amount", "6.34", "--date", "2026-03-20", "--reference", "x1").out,
    "paid 6.34 USD on CV-2026-0001: partially-paid, balance 540.64 USD\n");
});

test("issue refuses a draft priced with a decimal comma and issues none of the file", () => {
  const cwd = tempDir("invoicing-cli-");
  const good = { ...draft({ reference: "SO-1" }), seller: undefined };
  const bad = { ...draft({ reference: "SO-2" }), seller: undefined, lines: [{ description: "Packing tape, 48 mm", quantity: "34", unitPrice: "22,90" }] };
  writeFileSync(join(cwd, "drafts.json"), JSON.stringify({ seller: SELLER, drafts: [good, bad] }));
  const result = cli(cwd, "issue", "drafts.json");
  assert.equal(result.code, 1);
  assert.match(result.err, /^drafts\.json, draft 2: line 1: unitPrice not an amount: "22,90".*; nothing was issued$/m);
  assert.equal(cli(cwd, "list").out, "no invoices yet\n");
});

test("the real process refuses a decimal comma with exit 1", () => {
  const cwd = setup();
  const env = { ...process.env, INVOICING_BOOKS: join(cwd, "books") };
  assert.equal(spawnSync(process.execPath, [BIN, "issue", "drafts.json"], { cwd, env, encoding: "utf8" }).status, 0);
  const paid = spawnSync(process.execPath, [BIN, "pay", "INV-2026-0001", "--amount", "6,34", "--date", "2026-03-20"], { cwd, env, encoding: "utf8" });
  assert.equal(paid.status, 1);
  assert.equal(paid.stdout, "");
  assert.match(paid.stderr, /not an amount: "6,34"/);
  const thousands = spawnSync(process.execPath, [BIN, "pay", "INV-2026-0001", "--amount", "1,000.00", "--date", "2026-03-20"], { cwd, env, encoding: "utf8" });
  assert.equal(thousands.status, 1, "1,000.00 parses, and is then refused only for exceeding the balance");
  assert.match(thousands.stderr, /a payment of 100000 on INV-2026-0001 exceeds the balance due of 54698/);
});
