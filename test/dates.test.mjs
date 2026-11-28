import { test } from "node:test";
import assert from "node:assert/strict";
import { isDate, addDays, daysBetween, endOfMonth, dueDateFor } from "../src/dates.mjs";

test("only real calendar dates are dates", () => {
  assert.ok(isDate("2028-02-29"));
  assert.ok(!isDate("2026-02-29"));
  assert.ok(!isDate("2026-13-01"));
  assert.ok(!isDate("2026-1-01"));
  assert.ok(!isDate(20260101));
});

test("day arithmetic crosses months, years and leap days in UTC", () => {
  assert.equal(addDays("2026-01-31", 1), "2026-02-01");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(daysBetween("2026-03-01", "2026-03-31"), 30);
  assert.equal(daysBetween("2026-03-31", "2026-03-01"), -30);
  assert.equal(endOfMonth("2028-02-10"), "2028-02-29");
});

test("payment terms resolve to due dates", () => {
  assert.equal(dueDateFor("2026-01-20", "Net 15"), "2026-02-04");
  assert.equal(dueDateFor("2026-01-20", "net 30"), "2026-02-19");
  assert.equal(dueDateFor("2026-02-20", "Net 15 EOM"), "2026-03-15");
  assert.equal(dueDateFor("2026-02-20", "Due on receipt"), "2026-02-20");
  assert.equal(dueDateFor("2026-02-20", "Net 0"), "2026-02-20");
  assert.throws(() => dueDateFor("2026-02-20", "whenever"), /unknown payment terms/);
  assert.throws(() => dueDateFor("2026-02-20", "Net 1000"), /unknown payment terms/);
});
