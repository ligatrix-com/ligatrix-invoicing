import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

/** A fresh temporary folder, removed when the test file ends. */
export function tempDir(name = "invoicing-") {
  const dir = mkdtempSync(join(tmpdir(), name));
  after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export const SELLER = Object.freeze({
  name: "Corvane Supply Co.",
  address: ["100 Example Park, Warehouse 2", "Columbus, OH 43215"],
  email: "billing@corvane.example",
});

export function draft(overrides = {}) {
  return {
    issueDate: "2026-03-02",
    terms: "Net 30",
    seller: SELLER,
    customer: { id: "C-0001", name: "Grocery account 01 (demo)", email: "ap@grocery01.example" },
    lines: [{ description: "Pallets, 1200 x 1000", sku: "PAL-1200", quantity: "12", unitPrice: "42.50", taxRate: "7.25" }],
    ...overrides,
  };
}
