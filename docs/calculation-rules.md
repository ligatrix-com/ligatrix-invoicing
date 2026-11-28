# How every figure is calculated

All amounts are integers in the currency's minor unit (cents for USD, whole yen for JPY, thousandths for KWD). Nothing that
can be recomputed is stored: an invoice's totals are always drawn again from its lines, so a total can never disagree
with the lines it came from.

## How an amount is read

An amount is an integer of minor units, or a decimal string with a dot as the decimal mark and no more decimals than the
currency has. A comma is read only as a thousands separator, in groups of exactly three digits after a first group that
does not start with 0: `"1,234.56"`, `"12,345"` and `"1,234,567.89"` are read, while `"12,50"`, `"1,2,3"`, `",5"`,
`"1,23.00"` and `"0,500"` are refused. A decimal comma is never guessed at, because reading `"12,50"` as 1,250.00 bills a
hundred times the amount.

## One rounding rule

Every division in the library goes through one function, `divideRounded`, which works on `BigInt` and rounds half away
from zero. No floating-point number is ever part of an amount.

| Figure | Rule |
| --- | --- |
| Line gross | unit price x quantity, the quantity in thousandths (`"14.5"` hours is 14,500), rounded to the minor unit |
| Line discount | gross x the discount percent, rounded |
| Line net | gross - discount |
| Subtotal | the sum of the line nets |
| Tax | for each rate, the sum of the nets carrying that rate x the rate, rounded once per rate |
| Total | subtotal + tax |
| Balance | total - the payments dated on or before the day asked about |

Rates are percent strings with up to four decimals (`"8.875"`), held as parts per million, so `"8"` and `"8.00"` are the
same rate and land in the same tax row.

Tax is rounded once per rate rather than per line, because rounding per line drifts: three lines of 0.05 at 10% carry 2
cents of tax on their 0.15 base, where rounding each line would give 3 cents. The fixtures in
[`test/fixtures/tax-and-rounding.json`](../test/fixtures/tax-and-rounding.json) pin this and the other edge cases:
half a cent of tax and just under it, fractional quantities, a discount with tax, two rates and an exempt line on
one invoice, one rate written two ways, zero-decimal and three-decimal currencies, a very large invoice, and a line too
large to hold exactly, which is refused.

## Due dates

| Terms | Due |
| --- | --- |
| `Due on receipt` | the issue date |
| `Net 30` | 30 days after the issue date |
| `Net 15 EOM` | 15 days after the end of the issue month |

An explicit `dueDate` wins over terms. Dates are calendar dates (`YYYY-MM-DD`) with no time zone, so a due date never
moves with the machine's clock.

## Status on a date

`paid` when the balance is zero; `overdue` when a balance remains after the due date; `partially-paid` when something
is paid and the due date has not passed; `open` otherwise. Aging puts each open balance in `current`, `1-30`, `31-60`,
`61-90` or `90+` days past due.

## Numbers

A pattern such as `INV-{YYYY}-{seq:4}` gives `INV-2026-0001`. It may use `{YYYY}`, `{YY}` and `{MM}` from the issue
date, and must end with the sequence (`{seq}`, or `{seq:N}` padded to N digits). Each prefix is its own series, so a
yearly pattern starts again at 1 each January.

The next number is the count of invoices already in the series plus one, read from the register inside the lock that
writes the new invoice. A number therefore exists exactly when its invoice does: a crash before the write uses no
number, and two processes can never be given the same one. An invoice dated before the last one in its series is
refused, so the numbers follow the order of issue.

## Reminders

The standard schedule, in days from the due date:

| Offset | Kind | Subject |
| --- | --- | --- |
| -3 | courtesy | Invoice {number} is due on {dueDate} |
| 0 | due | Invoice {number} is due today: {balance} |
| 7 | overdue | Invoice {number} is 7 days past due: {balance} |
| 21 | overdue | Invoice {number} is 21 days past due: {balance} |
| 45 | final | Final notice: invoice {number} is {daysPastDue} days past due |

On any day, an invoice with a balance gets the latest step it has reached, and only if neither that step nor a later
one was sent. A job that runs every day sends each step once; a job that missed a week sends the one right reminder,
not a burst. No step dated before the issue date is sent, and a paid invoice gets nothing. A schedule of your own is
checked the same way: offsets rising, known kinds, known fields.
