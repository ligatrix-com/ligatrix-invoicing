// Types for @ligatrix/invoicing. Every amount is an integer in the currency's minor unit.

export type Minor = number;
export type IsoDate = string;

export interface Party {
  name: string;
  id?: string;
  email?: string;
  taxId?: string;
  address?: string[] | string;
}

export interface LineInput {
  description: string;
  sku?: string;
  /** Revenue account for this line when posting; the books' sales account otherwise. */
  account?: string;
  /** Decimal string with up to 3 places, "1" when absent. */
  quantity?: string;
  /** Decimal string ("42.50") or integer minor units. */
  unitPrice: string | Minor;
  /** Percent string with up to 4 decimals ("7.25"). */
  taxRate?: string;
  /** Percent string with up to 4 decimals ("12.5"). */
  discount?: string;
}

export interface PaymentInput {
  date: IsoDate;
  amount: string | Minor;
  reference?: string;
}

export interface InvoiceInput {
  number?: string | null;
  currency?: string;
  issueDate: IsoDate;
  dueDate?: IsoDate;
  /** "Due on receipt", "Net 30", "Net 15 EOM"; "Net 30" when neither terms nor dueDate is given. */
  terms?: string;
  /** The business document billed, such as an order number. Invoiced once. */
  reference?: string;
  seller: Party;
  customer: Party;
  lines: LineInput[];
  notes?: string;
  payments?: PaymentInput[];
}

export interface Line {
  readonly description: string;
  readonly sku?: string;
  readonly account?: string;
  readonly quantity: string;
  readonly unitPrice: Minor;
  readonly discountRate: string;
  readonly discount: Minor;
  readonly net: Minor;
  readonly taxRate: string;
  readonly taxPpm: number;
}

export interface Tax {
  readonly rate: string;
  readonly base: Minor;
  readonly amount: Minor;
}

export interface Payment {
  readonly date: IsoDate;
  readonly amount: Minor;
  readonly reference?: string;
}

export interface Invoice {
  readonly number: string | null;
  readonly currency: string;
  readonly decimals: number;
  readonly issueDate: IsoDate;
  readonly dueDate: IsoDate;
  readonly terms: string | null;
  readonly reference?: string;
  readonly seller: Readonly<Party>;
  readonly customer: Readonly<Party>;
  readonly lines: readonly Line[];
  readonly subtotal: Minor;
  readonly taxes: readonly Tax[];
  readonly taxTotal: Minor;
  readonly total: Minor;
  readonly notes: string | null;
  readonly payments: readonly Payment[];
}

export type StatusName = "open" | "partially-paid" | "overdue" | "paid";

export interface Status {
  number: string | null;
  status: StatusName;
  balance: Minor;
  paid: Minor;
  daysPastDue: number;
}

export interface ScheduleStep {
  offset: number;
  kind: "courtesy" | "due" | "overdue" | "final";
  subject: string;
}

export interface Reminder {
  number: string;
  date: IsoDate;
  offset: number;
  kind: ScheduleStep["kind"];
  to: string | null;
  customer: string;
  subject: string;
  balance: Minor;
}

export interface AgingRow {
  customer: string;
  current: Minor;
  "1-30": Minor;
  "31-60": Minor;
  "61-90": Minor;
  "90+": Minor;
  total: Minor;
  invoices: string[];
}

export interface AgingReport {
  asOf: IsoDate;
  rows: AgingRow[];
  totals: Omit<AgingRow, "customer" | "invoices">;
}

export interface Accounts {
  receivable: string;
  sales: string;
  discounts: string;
  salesTax: string;
  cash: string;
}

export interface JournalLine {
  account: string;
  debit?: Minor;
  credit?: Minor;
  memo?: string;
}

/** One entry in ligatrix-ledger's import format (schemas/journal-entry.schema.json). */
export interface JournalEntry {
  externalId: string;
  date: IsoDate;
  currency: string;
  memo: string;
  ref?: string;
  reverses?: string;
  lines: JournalLine[];
}

export interface RecordedPayment {
  id: string;
  number: string;
  date: IsoDate;
  amount: Minor;
  reference?: string;
}

export interface LockOptions {
  timeoutMs?: number;
  staleMs?: number;
}

export interface Books {
  readonly dir: string;
  readonly pattern: string;
  issue(draft: InvoiceInput): { invoice: Invoice; duplicate: boolean };
  pay(number: string, payment: PaymentInput): { payment: RecordedPayment; invoice: Invoice; duplicate: boolean };
  payments(): RecordedPayment[];
  remind(today: IsoDate, options?: { schedule?: readonly ScheduleStep[] }): Reminder[];
  reminders(): Reminder[];
  invoices(): Invoice[];
  get(number: string): Invoice;
  journal(options?: { accounts?: Partial<Accounts> }): JournalEntry[];
  check(): { invoices: number; payments: number; problems: string[] };
}

export const DEFAULT_PATTERN: string;
export function openBooks(dir: string, options?: { pattern?: string; lock?: LockOptions }): Books;

export function createInvoice(input: InvoiceInput): Invoice;
export function recordPayment(invoice: Invoice, payment: PaymentInput): Invoice;
export function statusOn(invoice: Invoice, today: IsoDate): Status;
export function invoiceInput(invoice: Invoice): InvoiceInput;
export function rateToPpm(rate: string | number | undefined | null): number;
export function ppmToRate(ppm: number): string;
export function applyRate(amount: Minor, ppm: number): Minor;

export function formatNumber(pattern: string, at: { date: IsoDate; seq: number }): string;
export function prefixFor(pattern: string, date: IsoDate): string;
export function checkPattern(pattern: string): string;
export function auditSequence(numbers: ReadonlyArray<string | { prefix: string; seq: number }>): string[];

export const BUCKETS: readonly ["current", "1-30", "31-60", "61-90", "90+"];
export const DEFAULT_SCHEDULE: readonly ScheduleStep[];
export function aging(invoices: readonly Invoice[], asOf: IsoDate): AgingReport;
export function remindersDue(invoices: readonly Invoice[], sent: ReadonlyArray<{ number: string; offset: number }>, today: IsoDate,
  schedule?: readonly ScheduleStep[]): Reminder[];
export function checkSchedule(schedule: readonly ScheduleStep[]): readonly ScheduleStep[];

export const DEFAULT_ACCOUNTS: Readonly<Accounts>;
export const JOURNAL_SCHEMA: object;
export function journalEntries(invoices: readonly Invoice[], options?: { accounts?: Partial<Accounts> }): JournalEntry[];
export function checkEntry(entry: unknown): string[];
export function toJsonLines(entries: readonly JournalEntry[]): string;
export function validate(schema: object, value: unknown, path?: string): Array<{ path: string; message: string }>;

export function toHtml(invoice: Invoice): string;
export function toText(invoice: Invoice): string;
export function toPdf(invoice: Invoice): Buffer;

export function dueDateFor(issueDate: IsoDate, terms: string): IsoDate;
export function addDays(date: IsoDate, days: number): IsoDate;
export function daysBetween(from: IsoDate, to: IsoDate): number;
export function isDate(text: unknown): boolean;

export function toMinor(value: string | Minor, currency?: string): Minor;
export function fromMinor(minor: Minor, currency?: string): string;
export function formatAmount(minor: Minor, currency?: string, options?: { accounting?: boolean }): string;
export function divideRounded(numerator: bigint, denominator: bigint): bigint;

export function withLock<T>(path: string, fn: () => T, options?: LockOptions): T;

export class InvoiceError extends Error {
  readonly problems: string[];
  constructor(message: string, problems?: string[]);
}
