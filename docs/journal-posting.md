# Posting to the ledger

`invoice journal` turns the books into journal entries in the import format of
[ligatrix-ledger](https://github.com/ligatrix-com/ligatrix-ledger). The format is a JSON Schema,
[`schemas/journal-entry.schema.json`](../schemas/journal-entry.schema.json), and this repository carries a byte-identical
copy of the ledger's file (a test pins its SHA-256). Every entry is checked against that schema, and for balance, before
it is written: a journal the ledger would refuse is never handed to it.

## What is posted

| Event | Debit | Credit |
| --- | --- | --- |
| Invoice issued | `1100` Accounts receivable, the total | `4000` Sales, the gross before discount (per account) |
| | `4900` Sales returns and discounts, the discount, if any | `2100` Sales tax payable, one line per rate |
| Payment received | `1000` Cash, the amount | `1100` Accounts receivable, the amount |

The codes are the ledger's starter chart. A line may name its own revenue account (`"account": "4100"`), and the
defaults can be changed in code: `books.journal({ accounts: { cash: "1010" } })`.

Corvane's invoice CV-2026-0004, 34 cases at 22.90 with 5% off and 7.5% tax, posts as:

```json
{
  "externalId": "invoicing:CV-2026-0004",
  "date": "2026-09-15",
  "currency": "USD",
  "memo": "Invoice CV-2026-0004 to Grocery account 01 (demo)",
  "ref": "CV-2026-0004",
  "lines": [
    { "account": "1100", "debit": 79515, "memo": "Grocery account 01 (demo)" },
    { "account": "4000", "credit": 77860 },
    { "account": "4900", "debit": 3893, "memo": "Discounts given" },
    { "account": "2100", "credit": 5548, "memo": "Sales tax 7.5% on 739.67" }
  ]
}
```

and its partial payment of 300.00 as `invoicing:CV-2026-0004.P1`: 1000 debited 30000, 1100 credited 30000.

## Posting twice is safe

Entries are worked out from the books every time, never stored, so the same books always give the same entries. Each
carries an `externalId`, `invoicing:<number>` for an invoice and `invoicing:<number>.P<n>` for its n-th payment. The
ledger skips an entry whose `externalId` it already holds with the same content, so the whole journal can be posted
again after every day's work and only the new entries land:

```sh
invoice journal --out entries.jsonl
ledger import books.json entries.jsonl
```

An entry whose content changed under the same `externalId` is refused by the ledger, because a posted entry is never
edited. The books make that impossible in normal use: an issued invoice is never changed, and payments are only added.

## What is not posted

A draft (an invoice with no number yet) is refused: issue it first. An invoice whose total is zero posts no entry,
since the ledger accepts no line of zero.
