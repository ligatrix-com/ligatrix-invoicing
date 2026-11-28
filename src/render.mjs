// An invoice as print-ready HTML, plain text, or a PDF written byte by byte
// (PDF 1.4, standard fonts, no dependencies). A draft prints as a draft, never
// with a number it has not been given.

import { formatAmount } from "./money.mjs";

const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function money(invoice, minor) {
  return `${formatAmount(minor, invoice.currency)} ${invoice.currency}`;
}

const paidOf = (invoice) => invoice.payments.reduce((s, p) => s + p.amount, 0);
const title = (invoice) => (invoice.number ? `Invoice ${invoice.number}` : "Draft invoice (not yet numbered)");
const dates = (invoice) => `Issued ${invoice.issueDate}   Due ${invoice.dueDate}${invoice.terms ? ` (${invoice.terms})` : ""}`;
const describe = (l) => `${l.description}${l.discount ? ` (less ${l.discountRate}%)` : ""}`;
const partyLines = (p) => [p.name, ...(p.id ? [`Account ${p.id}`] : []), ...(p.address ?? []), ...(p.email ? [p.email] : []),
  ...(p.taxId ? [`Tax ID ${p.taxId}`] : [])];

function totalsRows(invoice) {
  const paid = paidOf(invoice);
  return [
    ["Subtotal", invoice.subtotal],
    ...invoice.taxes.map((t) => [`Tax ${t.rate}% on ${formatAmount(t.base, invoice.currency)}`, t.amount]),
    ["Total", invoice.total],
    ...(paid ? [["Paid", -paid], ["Balance due", invoice.total - paid]] : []),
  ];
}

/** A complete HTML page that prints cleanly on Letter or A4 (the browser's Save as PDF works too). */
export function toHtml(invoice) {
  const party = (p) => partyLines(p).map((line, i) => (i ? esc(line) : `<strong>${esc(line)}</strong>`)).join("<br>");
  const rows = invoice.lines.map((l) => `<tr><td>${esc(describe(l))}</td><td class="n">${esc(l.quantity)}</td>`
    + `<td class="n">${esc(formatAmount(l.unitPrice, invoice.currency))}</td><td class="n">${l.taxPpm ? `${esc(l.taxRate)}%` : ""}</td>`
    + `<td class="n">${esc(formatAmount(l.net, invoice.currency))}</td></tr>`).join("\n");
  const totals = totalsRows(invoice).map(([label, amount], i, all) => `<tr${i === all.length - 1 ? ' class="due"' : ""}><td>${esc(label)}</td>`
    + `<td class="n">${esc(money(invoice, amount))}</td></tr>`).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title(invoice))}</title>
<style>
  body { font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; max-width: 760px; margin: 40px auto; padding: 0 24px; }
  h1 { font-size: 28px; margin: 0 0 4px; }
  .meta, .parties { display: flex; justify-content: space-between; gap: 24px; margin: 24px 0; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 8px 6px; border-bottom: 1px solid #ddd; text-align: left; }
  th { font-size: 12px; color: #555; font-weight: 600; }
  .n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .totals { width: 50%; margin-left: auto; margin-top: 16px; }
  .due td { font-weight: 700; border-bottom: 2px solid #111; }
  .notes { margin-top: 32px; color: #444; white-space: pre-line; }
  @media print { body { margin: 0 auto; } }
</style>
</head>
<body>
<h1>${esc(title(invoice))}</h1>
<div class="meta"><div>Issued ${esc(invoice.issueDate)}<br>Due ${esc(invoice.dueDate)}${invoice.terms ? ` (${esc(invoice.terms)})` : ""}${invoice.reference ? `<br>Reference ${esc(invoice.reference)}` : ""}</div>
<div class="n">Amount due<br><strong>${esc(money(invoice, invoice.total - paidOf(invoice)))}</strong></div></div>
<div class="parties"><div>From<br>${party(invoice.seller)}</div><div>Bill to<br>${party(invoice.customer)}</div></div>
<table>
<thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Tax</th><th class="n">Amount</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<table class="totals"><tbody>
${totals}
</tbody></table>
${invoice.notes ? `<p class="notes">${esc(invoice.notes)}</p>` : ""}
</body>
</html>
`;
}

/** Fixed-width plain text, for email bodies and terminals. */
export function toText(invoice) {
  const width = 72;
  const line = (left, right = "") => `${left}${" ".repeat(Math.max(1, width - left.length - right.length))}${right}`;
  const out = [title(invoice).toUpperCase(), dates(invoice), ...(invoice.reference ? [`Reference ${invoice.reference}`] : []), "",
    `From: ${invoice.seller.name}`, `To:   ${invoice.customer.name}${invoice.customer.id ? ` (${invoice.customer.id})` : ""}`, "", "-".repeat(width)];
  for (const l of invoice.lines) {
    const desc = describe(l).length > 44 ? `${describe(l).slice(0, 43)}…` : describe(l);
    out.push(line(`${desc}  x${l.quantity}`, formatAmount(l.net, invoice.currency)));
  }
  out.push("-".repeat(width));
  for (const [label, amount] of totalsRows(invoice)) out.push(line(label, money(invoice, amount)));
  if (invoice.notes) out.push("", invoice.notes);
  return `${out.join("\n")}\n`;
}

// --- PDF ---------------------------------------------------------------------------------------

// The standard fonts use WinAnsiEncoding: Latin-1 letters print as themselves, the common
// typographic marks are mapped to their WinAnsi codes, and anything else becomes "?".
const WIN_ANSI = { "\u2018": "\x91", "\u2019": "\x92", "\u201c": "\x93", "\u201d": "\x94", "\u2022": "\x95", "\u2013": "\x96",
  "\u2014": "\x97", "\u2026": "\x85", "\u20ac": "\x80" };
const pdfText = (text) => String(text)
  .replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => WIN_ANSI[c] ?? "?")
  .replace(/([\\()])/g, "\\$1");

/** A one-or-more page PDF (US Letter) with Helvetica headings and Courier columns, so amounts line up exactly. */
export function toPdf(invoice) {
  const pages = [];
  let ops = [];
  let y = 0;
  const top = 742;
  const bottom = 60;
  const newPage = () => {
    if (ops.length) pages.push(ops.join("\n"));
    ops = [];
    y = top;
  };
  const text = (font, size, x, str) => ops.push(`BT /${font} ${size} Tf ${x} ${y} Td (${pdfText(str)}) Tj ET`);
  const right = (size, xRight, str) => text("F2", size, (xRight - pdfText(str).replace(/\\/g, "").length * 0.6 * size).toFixed(2), str);
  const rule = () => ops.push(`0.6 w 50 ${y + 4} m 562 ${y + 4} l S`);
  const advance = (dy) => {
    y -= dy;
    if (y < bottom) newPage();
  };

  newPage();
  text("F3", 22, 50, title(invoice));
  advance(26);
  text("F1", 10, 50, `${dates(invoice)}${invoice.reference ? `   Reference ${invoice.reference}` : ""}`);
  advance(28);
  const left = partyLines(invoice.seller);
  const rightCol = partyLines(invoice.customer);
  text("F3", 9, 50, "FROM");
  text("F3", 9, 320, "BILL TO");
  advance(14);
  for (let i = 0; i < Math.max(left.length, rightCol.length); i += 1) {
    if (left[i]) text("F1", 10, 50, left[i]);
    if (rightCol[i]) text("F1", 10, 320, rightCol[i]);
    advance(13);
  }
  advance(14);
  text("F3", 9, 50, "DESCRIPTION");
  right(9, 400, "QTY");
  right(9, 480, "PRICE");
  right(9, 562, "AMOUNT");
  advance(6);
  rule();
  advance(12);
  for (const l of invoice.lines) {
    text("F1", 10, 50, describe(l).length > 52 ? `${describe(l).slice(0, 51)}...` : describe(l));
    right(10, 400, l.quantity);
    right(10, 480, formatAmount(l.unitPrice, invoice.currency));
    right(10, 562, formatAmount(l.net, invoice.currency));
    advance(15);
  }
  rule();
  advance(14);
  for (const [label, amount] of totalsRows(invoice)) {
    text(label === "Total" || label === "Balance due" ? "F3" : "F1", 10, 320, label);
    right(10, 562, money(invoice, amount));
    advance(15);
  }
  if (invoice.notes) {
    advance(12);
    for (const note of invoice.notes.split("\n")) {
      text("F1", 9, 50, note);
      advance(12);
    }
  }
  pages.push(ops.join("\n"));
  const footer = (i) => `BT /F1 8 Tf 50 36 Td (${pdfText(`${title(invoice)}  -  page ${i + 1} of ${pages.length}`)}) Tj ET`;
  pages.forEach((content, i) => { pages[i] = `${content}\n${footer(i)}`; });

  // Objects: 1 catalog, 2 pages, 3-5 fonts, then per page a page object and its content stream.
  const objects = [];
  const pageIds = pages.map((_, i) => 6 + i * 2);
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>";
  objects[5] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  pages.forEach((content, i) => {
    const pageId = pageIds[i];
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;
  });
  let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(pdf, "latin1");
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) pdf += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info << /Title (${pdfText(title(invoice))}) /Producer (ligatrix-invoicing) >> >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
