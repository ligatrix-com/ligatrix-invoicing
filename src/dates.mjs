// Calendar dates as YYYY-MM-DD strings, computed in UTC so no time zone can shift a day.

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isDate(text) {
  if (typeof text !== "string" || !DATE.test(text)) return false;
  const d = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === text;
}

export function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function endOfMonth(date) {
  const d = new Date(`${date}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

/** Payment terms to a due date: "Due on receipt", "Net 30", "Net 15 EOM" (net days after the end of the month). */
export function dueDateFor(issueDate, terms) {
  const text = String(terms ?? "").trim().toLowerCase();
  if (text === "due on receipt" || text === "net 0") return issueDate;
  const match = /^net\s+(\d{1,3})(\s+eom)?$/.exec(text);
  if (!match) throw new RangeError(`unknown payment terms "${terms}" (use "Due on receipt", "Net 30" or "Net 15 EOM")`);
  const start = match[2] ? endOfMonth(issueDate) : issueDate;
  return addDays(start, Number(match[1]));
}
