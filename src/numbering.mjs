// Invoice numbers from a pattern: {YYYY}, {YY}, {MM} and {seq:N} (zero-padded to N digits).
// Many tax authorities require numbers that are unique, without gaps, and in
// the order the invoices were issued. The register (books.mjs) enforces it.

import { InvoiceError } from "./errors.mjs";

const SEQ = /\{seq(?::(\d{1,2}))?\}$/;

/** Check a pattern: it must end with {seq} or {seq:N}, so the sequence is the number's last part. */
export function checkPattern(pattern) {
  if (typeof pattern !== "string" || !SEQ.test(pattern)) {
    throw new InvoiceError(`numbering pattern "${pattern}" must end with {seq} or {seq:N}, e.g. "INV-{YYYY}-{seq:4}"`);
  }
  const fixed = pattern.replace(SEQ, "");
  if (/\{seq/.test(fixed)) throw new InvoiceError(`numbering pattern "${pattern}" has more than one {seq}`);
  const unknown = fixed.match(/\{[^}]*\}/g)?.filter((token) => !["{YYYY}", "{YY}", "{MM}"].includes(token));
  if (unknown?.length) throw new InvoiceError(`numbering pattern "${pattern}" has unknown parts: ${unknown.join(", ")}`);
  return pattern;
}

/** The part of the number before the sequence, for a date: "CV-{YYYY}-{seq:4}" on 2026-03-02 is "CV-2026-". */
export function prefixFor(pattern, date) {
  return checkPattern(pattern)
    .replace(SEQ, "")
    .replaceAll("{YYYY}", date.slice(0, 4))
    .replaceAll("{YY}", date.slice(2, 4))
    .replaceAll("{MM}", date.slice(5, 7));
}

export function formatNumber(pattern, { date, seq }) {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new InvoiceError("seq must be a positive integer");
  const width = Number(SEQ.exec(checkPattern(pattern))[1] ?? 1);
  return `${prefixFor(pattern, date)}${String(seq).padStart(width, "0")}`;
}

/**
 * Gaps, duplicates and a late start in issued numbers, grouped by prefix.
 * Takes { prefix, seq } records, or plain strings whose trailing digits are the sequence.
 */
export function auditSequence(numbers) {
  const groups = new Map();
  for (const item of numbers) {
    let prefix;
    let seq;
    if (typeof item === "string") {
      const match = /^(.*?)(\d+)$/.exec(item);
      if (!match) continue;
      [, prefix] = match;
      seq = Number(match[2]);
    } else ({ prefix, seq } = item);
    if (!groups.has(prefix)) groups.set(prefix, []);
    groups.get(prefix).push(seq);
  }
  const problems = [];
  for (const [prefix, seqs] of groups) {
    const sorted = [...seqs].sort((a, b) => a - b);
    if (sorted[0] !== 1) problems.push(`${prefix}: starts at ${sorted[0]}, not 1`);
    sorted.forEach((s, i) => {
      if (i > 0 && s === sorted[i - 1]) problems.push(`${prefix}${s}: issued twice`);
      if (i > 0 && s > sorted[i - 1] + 1) problems.push(`${prefix}: gap between ${sorted[i - 1]} and ${s}`);
    });
  }
  return problems;
}
