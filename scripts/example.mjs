// Corvane Supply Co.'s September invoicing, end to end, through the real command:
// issue six invoices, collect four payments, send the reminders that fall due,
// check the numbering, write the journal for the ledger, then let eight
// processes issue at once and show the numbers still have no gap.
//
// Runs in a temporary folder and exits 1 if any step does not do what it should,
// so CI runs it on every push. `npm run example -- --out <dir>` keeps the books
// and the journal in <dir>, ready to import into ligatrix-ledger.

import { copyFile, mkdir, mkdtemp, rm, readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../src/cli.mjs";
import { openBooks } from "../src/books.mjs";
import { checkEntry } from "../src/journal.mjs";

const drafts = fileURLToPath(new URL("../examples/corvane/drafts-2026-09.json", import.meta.url));
const worker = fileURLToPath(new URL("../test-support/issue-worker.mjs", import.meta.url));
const outIndex = process.argv.indexOf("--out");
const keep = outIndex > 0 ? resolve(process.argv[outIndex + 1]) : null;
const work = keep ?? (await mkdtemp(join(tmpdir(), "invoicing-example-")));

function invoice(...args) {
  process.stdout.write(`\n$ invoice ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ")}\n`);
  let out = "";
  const code = run(args, { cwd: work, env: {}, stdout: { write: (s) => { out += s; process.stdout.write(s); } } });
  if (code !== 0) throw new Error(`"invoice ${args.join(" ")}" exited ${code}`);
  return out;
}

function expect(condition, what) {
  if (!condition) throw new Error(what);
}

function race(dir, workers, each) {
  return Promise.all(Array.from({ length: workers }, (_, i) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [worker, dir, String(i + 1), String(each)], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("close", (code) => (code === 0 ? done(JSON.parse(out)) : fail(new Error(`worker ${i + 1} exited ${code}`))));
  })));
}

try {
  await mkdir(work, { recursive: true });
  await copyFile(drafts, join(work, "drafts-2026-09.json"));

  const issued = invoice("issue", "drafts-2026-09.json", "--pattern", "CV-{YYYY}-{seq:4}");
  expect((issued.match(/^issued /gm) ?? []).length === 6, "six invoices should be issued");
  const again = invoice("issue", "drafts-2026-09.json");
  expect((again.match(/^already /gm) ?? []).length === 6, "issuing the same orders again should issue nothing");

  invoice("pay", "CV-2026-0001", "--amount", "218.93", "--date", "2026-09-30", "--reference", "ACH 40112");
  invoice("pay", "CV-2026-0002", "--amount", "1029.60", "--date", "2026-10-02", "--reference", "ACH 40187");
  invoice("pay", "CV-2026-0005", "--amount", "268.32", "--date", "2026-10-06", "--reference", "Card 7731");
  const partial = invoice("pay", "CV-2026-0004", "--amount", "300.00", "--date", "2026-10-10", "--reference", "Check 2214");
  expect(/partially-paid, balance 495\.15 USD/.test(partial), "the partial payment should leave 495.15 due");

  const reminders = invoice("remind", "--on", "2026-10-14");
  expect(/^overdue\s+CV-2026-0003\b/m.test(reminders) && /^courtesy\s+CV-2026-0004\b/m.test(reminders), "two reminders should go out");
  expect(!/CV-2026-000[1256]/.test(reminders), "no reminder for an invoice that is paid or not yet near its due date");
  expect(/no reminders due/.test(invoice("remind", "--on", "2026-10-14")), "a second run the same day should send nothing");

  expect(/6 invoices and 4 payments, numbering complete/.test(invoice("check")), "the books should check clean");
  invoice("journal", "--out", "corvane-2026-09.jsonl");
  const entries = (await readFile(join(work, "corvane-2026-09.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l));
  expect(entries.length === 10, "six invoices and four payments should give ten entries");
  expect(entries.every((e) => checkEntry(e).length === 0), "every entry should pass the ledger's schema and balance");

  process.stdout.write("\n# Eight processes now issue 25 invoices each into new books, all at once.\n");
  const raceBooks = join(work, "race-books");
  const given = (await race(raceBooks, 8, 25)).flat();
  const numbers = openBooks(raceBooks).invoices().map((i) => i.number);
  const gapless = numbers.every((n, i) => n === `CV-2026-${String(i + 1).padStart(4, "0")}`);
  expect(numbers.length === 200 && gapless && new Set(given).size === 200, "200 numbers, 1 to 200, each once");
  process.stdout.write(`${numbers.length} invoices numbered ${numbers[0]} to ${numbers.at(-1)}: no gap, no duplicate.\n`);

  process.stdout.write("\nEvery step did what it should.\n");
} catch (error) {
  process.stderr.write(`\nexample failed: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  if (!keep) await rm(work, { recursive: true, force: true });
}
