// One of many processes issuing invoices into the same books at once.
// Usage: node issue-worker.mjs <dir> <worker> <count>
// Prints the numbers it was given, as JSON, on its last line.

import { openBooks } from "../src/books.mjs";

const [dir, worker, count] = process.argv.slice(2);
const books = openBooks(dir, { pattern: "CV-{YYYY}-{seq:4}", lock: { timeoutMs: 60_000 } });
const numbers = [];
for (let i = 1; i <= Number(count); i += 1) {
  const { invoice } = books.issue({
    issueDate: "2026-03-02",
    reference: `W${worker}-${i}`,
    seller: { name: "Corvane Supply Co." },
    customer: { id: "C-0001", name: "Grocery account 01 (demo)" },
    lines: [{ description: "Pallets, 1200 x 1000", sku: "PAL-1200", quantity: "1", unitPrice: 4250 }],
  });
  numbers.push(invoice.number);
}
process.stdout.write(`${JSON.stringify(numbers)}\n`);
