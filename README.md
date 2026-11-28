# ligatrix-invoicing

Invoices with gap-free numbering, tax, PDFs and reminders, posted straight to the ledger.

![CI](https://github.com/ligatrix-com/ligatrix-invoicing/actions/workflows/ci.yml/badge.svg)

![What the library does, and the output of npm run example](docs/invoicing.svg)

## Why

An invoice is a promise in writing, and the tax office, the auditor and the customer all read it. It has to be right to
the cent, it has to carry a number that was never skipped and never used twice, and it has to reach the books the day it
is issued. Most small invoicing setups fail on one of the three: a spreadsheet total that drifts from its lines, a
missing number nobody can explain at audit, or a month-end where someone types every invoice into the accounts again.

This library does the three in one place:

- **Exact.** Every figure is recomputed from the lines in whole cents, with one rounding rule and tax once per rate.
- **Gap-free.** Numbers come from one locked register. A crash uses no number; many processes issuing at once never get
  the same one. `invoice check` names any gap or duplicate.
- **Posted.** Every invoice and payment becomes a balanced journal entry in the import format of
  [ligatrix-ledger](https://github.com/ligatrix-com/ligatrix-ledger), safe to post again.

Between them sit the parts a business needs every week: a PDF that needs no library, payments partial or full, an aging
report, and reminders that go out on a schedule, once each. This is invoice CV-2026-0004 from the example, as the PDF the
library writes:

![Invoice CV-2026-0004 rendered as PDF by this library](docs/invoice-example.png)

## Quick start

Node.js 20 or later; nothing to install.

```sh
git clone https://github.com/ligatrix-com/ligatrix-invoicing.git && cd ligatrix-invoicing
npm test
npm run example
```

`npm run example` takes the September orders of Corvane Supply Co., a fictional distributor, from draft to ledger: it
issues six invoices, records four payments, sends the reminders due on 14 October, checks the numbering, writes the
journal entries, then has eight processes issue 200 invoices at once and shows the numbers still run 1 to 200. It exits 1
if any step does not do what it should. `npm run example -- --out <dir>` keeps the books and the journal.

## Usage

Every command works on one folder of books: `--books <dir>`, else `$INVOICING_BOOKS`, else `./books`.

### `invoice issue <drafts.json> [--pattern P]`

Numbers each draft and writes it to the register. A drafts file holds the seller once and the drafts:

```json
{
  "seller": { "name": "Corvane Supply Co.", "email": "billing@corvane.example" },
  "drafts": [
    {
      "issueDate": "2026-09-15",
      "reference": "SO-10018",
      "customer": { "id": "C-0001", "name": "Grocery account 01 (demo)", "email": "ap@grocery01.example" },
      "lines": [{ "description": "Nitrile gloves, case of 1000", "sku": "GLV-NIT", "quantity": "34", "unitPrice": "22.90", "discount": "5", "taxRate": "7.5" }]
    }
  ]
}
```

Amounts and rates are strings, so nothing passes through a floating-point number. The dot is the decimal mark; a
comma is read only as a thousands separator in groups of three (`"1,234.56"`), and any other comma, such as `"12,50"`, is
refused rather than guessed at. The same rule applies to `invoice pay --amount`. Terms default to `Net 30`; `Due on
receipt` and `Net 15 EOM` also work, and a `dueDate` wins over terms. A draft whose `reference` (an order number) was
already invoiced is not invoiced again: the earlier invoice is printed as `already`. The first invoice fixes the
pattern (default `INV-{YYYY}-{seq:4}`); a different pattern later is refused rather than starting a second series.

### `invoice pay <number> --amount A --date D [--reference R]`

```text
$ invoice pay CV-2026-0004 --amount 300.00 --date 2026-10-10 --reference "Check 2214"
paid 300.00 USD on CV-2026-0004: partially-paid, balance 495.15 USD
```

A payment over the balance, or dated before the invoice, is refused. The same reference on the same invoice is recorded
once, so a bank file imported twice does not pay twice.

### `invoice remind --on DATE`

Records and prints the reminders due that day, by the schedule in [docs/calculation-rules.md](docs/calculation-rules.md):
3 days before the due date, on the day, then 7, 21 and 45 days late. Each step goes out once; a run that missed some days
sends the one right reminder, not a burst. Paid invoices get nothing.

```text
$ invoice remind --on 2026-10-14
overdue   CV-2026-0003  payables@clinic11.example  Invoice CV-2026-0003 is 7 days past due: 634.78 USD
courtesy  CV-2026-0004  ap@grocery01.example       Invoice CV-2026-0004 is due on 2026-10-15
```

With `--json` the same list comes back as data, ready for whatever sends your email.

### `invoice show <number> [--pdf F] [--html F]`

Prints the invoice as plain text for an email body, or writes it as a PDF (the one pictured above, under Why) or a
print-ready HTML page.

### `invoice list [--as-of DATE]` and `invoice aging --as-of DATE`

```text
$ invoice aging --as-of 2026-10-31
Receivables aging as of 2026-10-31 (USD)
Customer                      current      1-30  31-60  61-90   90+     total
Clinic account 11 (demo)         0.00    634.78   0.00   0.00  0.00    634.78
Grocery account 01 (demo)        0.00    495.15   0.00   0.00  0.00    495.15
Auto parts account 08 (demo)     0.00     45.69   0.00   0.00  0.00     45.69
Total                            0.00  1,175.62   0.00   0.00  0.00  1,175.62
```

### `invoice journal [--out FILE]` and `invoice check`

```text
$ invoice journal --out corvane-2026-09.jsonl
wrote 10 journal entries to corvane-2026-09.jsonl, every one balanced (4,848.25 debited and credited)

$ invoice check
6 invoices and 4 payments, numbering complete with no gaps or duplicates
```

`journal` writes JSON lines for `ledger import`; what is posted to which account is in
[docs/journal-posting.md](docs/journal-posting.md). `check` exits 1 and lists every problem it finds in the register.

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | A problem with the books or the input, named on stderr |
| `2` | Wrong usage: unknown command or option, missing argument |

### From code

```js
import { openBooks, toPdf } from "@ligatrix/invoicing";
import { writeFileSync } from "node:fs";

const books = openBooks("books", { pattern: "CV-{YYYY}-{seq:4}" });
const { invoice } = books.issue({
  issueDate: "2026-09-15",
  reference: "SO-10018",
  seller: { name: "Corvane Supply Co." },
  customer: { name: "Grocery account 01 (demo)", email: "ap@grocery01.example" },
  lines: [{ description: "Nitrile gloves, case of 1000", quantity: "34", unitPrice: "22.90", discount: "5", taxRate: "7.5" }],
});
books.pay(invoice.number, { date: "2026-10-10", amount: "300.00", reference: "Check 2214" });
writeFileSync(`${invoice.number}.pdf`, toPdf(books.get(invoice.number)));
const due = books.remind("2026-10-14");
const entries = books.journal();
```

`createInvoice`, `statusOn`, `aging`, `remindersDue`, `journalEntries` and the renderers also work on their own, without
books. Types are in `src/index.d.ts`.

## Configuration

| Setting | Where | Default |
| --- | --- | --- |
| Books folder | `--books`, `INVOICING_BOOKS`, `openBooks(dir)` | `./books` |
| Number pattern | `--pattern`, `openBooks(dir, { pattern })`; fixed by the first invoice | `INV-{YYYY}-{seq:4}` |
| Currency | `currency` on a draft, any ISO 4217 code | `USD` |
| Payment terms | `terms` or `dueDate` on a draft | `Net 30` |
| Reminder schedule | `books.remind(day, { schedule })` | 3 before, on the day, 7, 21, 45 after |
| Ledger accounts | `books.journal({ accounts })`, or `account` on a line | 1000, 1100, 2100, 4000, 4900 |
| Lock wait | `openBooks(dir, { lock: { timeoutMs, staleMs } })` | 15 s, 10 s |

## The example

[`examples/corvane/drafts-2026-09.json`](examples/corvane/drafts-2026-09.json) holds six September 2026 orders of
Corvane Supply Co., a fictional distributor: taxed and exempt lines, two tax rates, a volume discount, a delivery charge
and Net 15 and Net 30 terms. Every name, address, order and rate is invented demo data. `npm run example` runs the whole
month through the real command; posted into ligatrix-ledger, the entries give a trial balance of 1,816.85 in cash and
1,175.62 still receivable, which is the aging report's total.

## Design notes

- **The register is the counter.** There is no separate sequence to drift from the invoices: the next number is read from
  the register inside the lock that writes the invoice, so a number exists exactly when its invoice does.
- **A lock any process can see.** The lock is a file created exclusively and holding its owner's process id and host.
  One left by a process that has died is broken safely; one held by another host is never broken, only waited for.
- **Atomic writes.** Every file is written to a temporary file, flushed, and renamed into place, then the folder is
  flushed. A crash leaves the old file or the new one, never half of either, and a record cut short is refused on read.
- **Integers only.** Amounts are minor units, rates parts per million, quantities thousandths, and every division goes
  through one `BigInt` rounding rule. See [docs/calculation-rules.md](docs/calculation-rules.md).
- **A PDF written by hand.** About a hundred lines write PDF 1.4 with the standard Helvetica and Courier fonts, page breaks
  and page numbers. No font files, no dependency. Those fonts cover the WinAnsi character set (Western European letters
  and common punctuation); any other character, such as 東京, prints as `?` in the PDF, while the HTML and text output
  keep it as written.
- **The ledger's own schema.** Entries are validated against the ledger's JSON Schema, carried byte for byte, by a small
  validator that refuses any keyword it does not know rather than skipping it.
- **Plain files.** The books are JSON lines a person can read, diff and back up. Nothing needs a database.

## Testing

```sh
npm test
npm run lint
```

78 tests on `node:test`: thirteen tax and rounding fixtures and a seeded property test that totals always agree with their
lines; amounts with a comma, read only as a thousands separator and refused otherwise, in the parser, on a draft line, on
a payment and at the command line; numbering patterns and the audit for gaps and duplicates; the books against a damaged register, a back-dated
invoice, a repeated order, a stale lock, a lock from another host and a lock held too long; eight processes issuing
320 invoices at once with no gap, no duplicate and nothing lost; the reminder schedule across missed days and partial
payments; the PDF, HTML and text output; every journal entry against the ledger's schema; and the command line both
in-process and as a real process. A failing property test prints its seed, and `INVOICING_SEED=<seed> npm test`
replays that exact run. CI runs the tests, the lint and `npm run example` on Node.js 20 and 22.

## Part of six

One example company, Corvane Supply Co., runs through six systems that work together:
[handover](https://github.com/ligatrix-com/ligatrix-handover) ·
[ledger](https://github.com/ligatrix-com/ligatrix-ledger) ·
[invoicing](https://github.com/ligatrix-com/ligatrix-invoicing) ·
[portal](https://github.com/ligatrix-com/ligatrix-portal) ·
[integrations](https://github.com/ligatrix-com/ligatrix-integrations) ·
[infra](https://github.com/ligatrix-com/ligatrix-infra).

## Versioning and support

Releases follow [Semantic Versioning](https://semver.org). While the version is 0.x, a minor release may change the
command-line output or the programmatic API; every change is listed in the [changelog](CHANGELOG.md). The books format is
versioned on its own (`"format": "ligatrix-invoicing/1"` in `books.json`), and books written by any 0.x release open with
every later one. The latest 0.2.x release is supported; report security problems as described in
[SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE), Copyright (c) 2026 Ligatrix LLC.

---
Built and maintained by the [Ligatrix](https://ligatrix.com) team. We build systems like this for companies: [book a call](https://ligatrix.com/contact/sales).
