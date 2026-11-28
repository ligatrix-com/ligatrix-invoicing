# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-11-28

### Fixed

- A comma in an amount is read only as a thousands separator, in groups of exactly three digits (`1,234.56`, `12,345`).
  Every comma used to be stripped, so `invoice pay --amount "6,34"` recorded 634.00 and a draft `unitPrice` of `"22,90"`
  billed 2,290.00. `"12,50"`, `"1,2,3"`, `",5"`, `"1,23.00"` and `"0,500"` are now refused with the rule in the message,
  in `toMinor`, on a draft line, on a payment and at the command line (exit 1, nothing recorded).

### Changed

- `invoice issue` checks every draft in the file before it issues any, so one bad draft uses no number and issues
  nothing. The error names the draft and the line.
- A draft line's bad unit price is reported as `line N: unitPrice ...`.
- The README says how amounts are read, that the PDF's standard fonts print only the WinAnsi character set (any other
  character prints as `?`, while the HTML and text keep it), shows the PDF under Why, and links the six systems that
  share the Corvane example. The supported line is now 0.2.x.

## [0.1.0] - 2026-11-28

### Added

- The books: one folder of JSON-lines files holding the register, the payments and the reminders sent, every write atomic
  and every change made under one lock that processes on the same machine share.
- Gap-free numbering from the register itself, with patterns such as `INV-{YYYY}-{seq:4}`, a series per prefix, issue
  order enforced, the pattern fixed by the first invoice, and an order reference invoiced only once.
- `invoice check` and `auditSequence`: every gap, duplicate, damaged record and repeated reference in the register.
- Payments recorded once per reference, never above the balance and never before the invoice.
- A reminder schedule (3 days before the due date, on the day, then 7, 21 and 45 days late) that sends each step once
  and catches up after missed days without a burst.
- Journal entries in ligatrix-ledger's import format for every invoice and payment, validated against the ledger's own
  schema (`schemas/journal-entry.schema.json`, byte-identical) and for balance before they are written.
- The `invoice` command: `issue`, `pay`, `remind`, `show`, `list`, `aging`, `journal` and `check`, with `--json` and
  exit codes 0, 1 and 2.
- `npm run example`: Corvane Supply Co.'s September invoices (demo data) issued, collected, reminded and posted, and
  200 invoices issued by eight processes at once with no gap. CI runs it on Node.js 20 and 22.
- Thirteen tax and rounding fixtures and seeded property tests, replayable with `INVOICING_SEED`.

### Changed

- Carried over from the earlier invoicing library: exact invoice figures, terms to due dates, status and aging, and the
  HTML, text and PDF output. Tax is now grouped by rate value, so `"8"` and `"8.00"` are one tax row; line amounts are
  computed in `BigInt`; the PDF prints page numbers and maps typographic punctuation; a draft can be built and shown
  before it has a number. The version starts again at 0.1.0.

[0.2.0]: https://github.com/ligatrix-com/ligatrix-invoicing/releases/tag/v0.2.0
[0.1.0]: https://github.com/ligatrix-com/ligatrix-invoicing/releases/tag/v0.1.0
