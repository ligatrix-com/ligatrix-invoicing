// An invoice: who bills whom, for what, with tax, terms and payments. Every
// figure is an integer in minor units and is recomputed from the lines, so a
// total can never disagree with the lines it came from.

import { toMinor, decimalsFor, divideRounded, toSafeNumber } from "./money.mjs";
import { isDate, dueDateFor, daysBetween } from "./dates.mjs";
import { InvoiceError } from "./errors.mjs";

const RATE = /^\d{1,2}(\.\d{1,4})?$/;
const PPM = 1_000_000n;

/** Parse a tax or discount rate given as a percent string ("8.875") into parts per million. */
export function rateToPpm(rate) {
  if (rate === undefined || rate === null || rate === "" || rate === 0 || rate === "0") return 0;
  const text = String(rate).trim();
  if (!RATE.test(text)) throw new InvoiceError(`rate "${rate}" must be a percent between 0 and 99.9999, e.g. "8.875"`);
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 10_000 + Number(fraction.padEnd(4, "0"));
}

/** Parts per million back to the shortest percent string: 88750 -> "8.875", 80000 -> "8". */
export function ppmToRate(ppm) {
  const whole = Math.trunc(ppm / 10_000);
  const fraction = String(ppm % 10_000).padStart(4, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}

/** amount x ppm / 1,000,000, rounded half away from zero, in integers only. */
export function applyRate(amount, ppm) {
  return toSafeNumber(divideRounded(BigInt(amount) * BigInt(ppm), PPM));
}

/** Quantity as a decimal string with up to 3 places ("1.5" hours), held in thousandths. */
function quantityToMilli(quantity) {
  const text = String(quantity ?? "").trim();
  if (!/^\d+(\.\d{1,3})?$/.test(text)) throw new InvoiceError(`quantity "${quantity}" must be a positive number with up to 3 decimals`);
  const [whole, fraction = ""] = text.split(".");
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, "0"));
  if (milli <= 0) throw new InvoiceError(`quantity "${quantity}" must be greater than zero`);
  return toSafeNumber(BigInt(milli), "quantity");
}

function party(value, label, problems) {
  if (!value || typeof value !== "object" || typeof value.name !== "string" || value.name.trim() === "") {
    problems.push(`${label}: a name is required`);
    return null;
  }
  const out = { name: value.name.trim() };
  for (const key of ["id", "email", "taxId"]) if (value[key]) out[key] = String(value[key]);
  if (value.address) out.address = Array.isArray(value.address) ? value.address.map(String) : String(value.address).split("\n");
  return Object.freeze(out);
}

function computeLine(line, currency, where) {
  if (!line || typeof line !== "object") throw new InvoiceError(`${where}: must be an object`);
  if (typeof line.description !== "string" || line.description.trim() === "") throw new InvoiceError(`${where}: a description is required`);
  const milli = quantityToMilli(line.quantity ?? "1");
  let unitPrice;
  try {
    unitPrice = toMinor(line.unitPrice, currency);
  } catch (error) {
    throw new InvoiceError(`${where}: unitPrice ${error.message}`);
  }
  if (unitPrice < 0) throw new InvoiceError(`${where}: unitPrice cannot be negative`);
  const gross = toSafeNumber(divideRounded(BigInt(unitPrice) * BigInt(milli), 1000n), `${where} amount`);
  const discountPpm = rateToPpm(line.discount);
  const discount = applyRate(gross, discountPpm);
  const taxPpm = rateToPpm(line.taxRate);
  return Object.freeze({
    description: line.description.trim(),
    ...(line.sku ? { sku: String(line.sku) } : {}),
    ...(line.account ? { account: String(line.account) } : {}),
    quantity: String(line.quantity ?? "1"),
    unitPrice,
    discountRate: ppmToRate(discountPpm),
    discount,
    net: gross - discount,
    taxRate: ppmToRate(taxPpm),
    taxPpm,
  });
}

/**
 * Build a computed, frozen invoice from its input. A draft has no number yet;
 * the register gives it one when it is issued. Throws InvoiceError listing every problem.
 * @param {object} input
 */
export function createInvoice(input) {
  const problems = [];
  const currency = input?.currency ?? "USD";
  if (!/^[A-Z]{3}$/.test(currency)) problems.push(`currency "${currency}" must be a three-letter ISO 4217 code`);
  const number = input?.number ?? null;
  if (number !== null && (typeof number !== "string" || number.trim() === "")) problems.push("number: must be a non-empty string when given");
  if (!isDate(input?.issueDate)) problems.push(`issueDate "${input?.issueDate}" must be a real date as YYYY-MM-DD`);
  const seller = party(input?.seller, "seller", problems);
  const customer = party(input?.customer, "customer", problems);

  let dueDate = input?.dueDate ?? null;
  const terms = input?.terms ?? (dueDate ? null : "Net 30");
  if (dueDate !== null && !isDate(dueDate)) problems.push(`dueDate "${dueDate}" must be a real date as YYYY-MM-DD`);
  if (dueDate === null && isDate(input?.issueDate)) {
    try {
      dueDate = dueDateFor(input.issueDate, terms);
    } catch (error) {
      problems.push(error.message);
    }
  }
  if (isDate(dueDate) && isDate(input?.issueDate) && dueDate < input.issueDate) problems.push("dueDate comes before issueDate");

  const lines = [];
  if (!Array.isArray(input?.lines) || input.lines.length === 0) problems.push("lines: an invoice needs at least one line");
  else {
    input.lines.forEach((line, i) => {
      const where = `line ${i + 1}`;
      try {
        lines.push(computeLine(line, currency, where));
      } catch (error) {
        if (!(error instanceof InvoiceError) && !(error instanceof RangeError) && !(error instanceof TypeError)) throw error;
        problems.push(error.message.startsWith("line ") ? error.message : `${where}: ${error.message}`);
      }
    });
  }

  const payments = [];
  (input?.payments ?? []).forEach((payment, i) => {
    try {
      payments.push(paymentRecord(payment, currency, `payment ${i + 1}`));
    } catch (error) {
      problems.push(error.message);
    }
  });
  if (problems.length) throw new InvoiceError(problems.join("; "), problems);

  const subtotal = lines.reduce((sum, line) => sum + line.net, 0);
  // Tax is computed once per rate on the summed base, as most tax authorities expect, not per line.
  const byRate = new Map();
  for (const line of lines) {
    if (!line.taxPpm) continue;
    if (!byRate.has(line.taxPpm)) byRate.set(line.taxPpm, 0);
    byRate.set(line.taxPpm, byRate.get(line.taxPpm) + line.net);
  }
  const taxes = [...byRate.entries()].map(([ppm, base]) => Object.freeze({ rate: ppmToRate(ppm), base, amount: applyRate(base, ppm) }));
  const taxTotal = taxes.reduce((sum, tax) => sum + tax.amount, 0);
  const total = subtotal + taxTotal;
  const paid = payments.reduce((sum, p) => sum + p.amount, 0);
  if (paid > total) throw new InvoiceError(`payments of ${paid} exceed the invoice total of ${total} (minor units)`);

  return Object.freeze({
    number: number === null ? null : number.trim(),
    currency,
    decimals: decimalsFor(currency),
    issueDate: input.issueDate,
    dueDate,
    terms,
    ...(input.reference ? { reference: String(input.reference) } : {}),
    seller,
    customer,
    lines: Object.freeze(lines),
    subtotal,
    taxes: Object.freeze(taxes),
    taxTotal,
    total,
    notes: input.notes ? String(input.notes) : null,
    payments: Object.freeze(payments),
  });
}

function paymentRecord(payment, currency, where) {
  if (!payment || typeof payment !== "object") throw new InvoiceError(`${where}: must be an object`);
  if (!isDate(payment.date)) throw new InvoiceError(`${where}: date "${payment.date}" must be a real date`);
  let amount;
  try {
    amount = toMinor(payment.amount, currency);
  } catch (error) {
    throw new InvoiceError(`${where}: ${error.message}`);
  }
  if (amount <= 0) throw new InvoiceError(`${where}: amount must be greater than zero`);
  return Object.freeze({ date: payment.date, amount, ...(payment.reference ? { reference: String(payment.reference) } : {}) });
}

/** A new invoice with one more payment recorded. Overpayment is refused. */
export function recordPayment(invoice, { date, amount, reference }) {
  const paid = invoice.payments.reduce((sum, p) => sum + p.amount, 0);
  const minor = toMinor(amount, invoice.currency);
  if (paid + minor > invoice.total) {
    throw new InvoiceError(`payment of ${minor} exceeds the balance due of ${invoice.total - paid} (minor units)`);
  }
  return createInvoice({
    ...invoiceInput(invoice),
    payments: [...invoice.payments, { date, amount: minor, ...(reference ? { reference } : {}) }],
  });
}

/** Status on a given day: paid, partially-paid, overdue or open, with the balance and days past due. */
export function statusOn(invoice, today) {
  const paidToDate = invoice.payments.filter((p) => p.date <= today).reduce((sum, p) => sum + p.amount, 0);
  const balance = invoice.total - paidToDate;
  const daysPastDue = Math.max(0, daysBetween(invoice.dueDate, today));
  let status;
  if (balance === 0) status = "paid";
  else if (daysPastDue > 0) status = "overdue";
  else if (paidToDate > 0) status = "partially-paid";
  else status = "open";
  return { number: invoice.number, status, balance, paid: paidToDate, daysPastDue: balance === 0 ? 0 : daysPastDue };
}

/** The input shape that rebuilds an invoice exactly (amounts in minor units). */
export function invoiceInput(invoice) {
  return {
    ...(invoice.number ? { number: invoice.number } : {}),
    currency: invoice.currency,
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    ...(invoice.terms ? { terms: invoice.terms } : {}),
    ...(invoice.reference ? { reference: invoice.reference } : {}),
    seller: invoice.seller,
    customer: invoice.customer,
    lines: invoice.lines.map((l) => ({
      description: l.description,
      ...(l.sku ? { sku: l.sku } : {}),
      ...(l.account ? { account: l.account } : {}),
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      taxRate: l.taxRate,
      ...(l.discount ? { discount: l.discountRate } : {}),
    })),
    ...(invoice.notes ? { notes: invoice.notes } : {}),
    payments: invoice.payments,
  };
}
