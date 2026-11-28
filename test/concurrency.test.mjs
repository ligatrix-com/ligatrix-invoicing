// The core guarantee under real contention: many separate processes issue
// invoices into the same books at the same moment, and the register comes out
// with every number from 1 to N exactly once, each worker's invoices intact.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openBooks } from "../src/books.mjs";
import { tempDir } from "../test-support/helpers.mjs";

const WORKER = fileURLToPath(new URL("../test-support/issue-worker.mjs", import.meta.url));
const WORKERS = 8;
const EACH = 40;

function runWorker(dir, id) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WORKER, dir, String(id), String(EACH)], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(JSON.parse(out.trim().split("\n").at(-1))) : reject(new Error(`worker ${id} exited ${code}: ${err}`))));
  });
}

test(`${WORKERS} processes issuing ${EACH} invoices each at once: no gaps, no duplicates, nothing lost`, async () => {
  const dir = tempDir("invoicing-race-");
  const reports = await Promise.all(Array.from({ length: WORKERS }, (_, i) => runWorker(dir, i + 1)));
  const books = openBooks(dir, { pattern: "CV-{YYYY}-{seq:4}" });
  const total = WORKERS * EACH;

  const given = reports.flat();
  assert.equal(given.length, total, "every worker was given a number for every invoice");
  assert.equal(new Set(given).size, total, "no number was given twice");

  const register = books.invoices();
  const expected = Array.from({ length: total }, (_, i) => `CV-2026-${String(i + 1).padStart(4, "0")}`);
  assert.deepEqual(register.map((i) => i.number), expected, "the register holds 1..N in order, with no gap");
  assert.deepEqual([...given].sort(), expected, "the numbers handed out are exactly the ones in the register");
  assert.equal(new Set(register.map((i) => i.reference)).size, total, "no worker's invoice was lost or overwritten");
  assert.deepEqual(books.check().problems, []);
});
