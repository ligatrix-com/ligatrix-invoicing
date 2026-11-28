# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

[0.1.0]: https://github.com/ligatrix-com/ligatrix-invoicing/releases/tag/v0.1.0
