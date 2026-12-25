import assert from "node:assert/strict";
import test from "node:test";

import {
  dateAtStartOfDayUtc,
  dateInTimeZone,
  isCalendarDate,
  nextCalendarDate,
} from "../lib/domain/time-zone.ts";

test("validates real calendar dates and rejects malformed dates", () => {
  assert.equal(isCalendarDate("2026-02-28"), true);
  assert.equal(isCalendarDate("2026-02-29"), false);
  assert.equal(isCalendarDate("26-02-28"), false);
  assert.equal(isCalendarDate("2026-13-01"), false);
});

test("increments calendar dates without relying on local machine time", () => {
  assert.equal(nextCalendarDate("2026-12-31"), "2027-01-01");
  assert.equal(nextCalendarDate("2024-02-28"), "2024-02-29");
  assert.throws(() => nextCalendarDate("2026-02-30"), /Invalid calendar date/);
});

test("resolves Nairobi midnight to the correct UTC instant", () => {
  assert.equal(dateAtStartOfDayUtc("2026-12-25", "Africa/Nairobi").toISOString(), "2026-12-24T21:00:00.000Z");
});

test("uses the correct offset on either side of a daylight-saving transition", () => {
  assert.equal(dateAtStartOfDayUtc("2026-03-08", "America/New_York").toISOString(), "2026-03-08T05:00:00.000Z");
  assert.equal(dateAtStartOfDayUtc("2026-11-01", "America/New_York").toISOString(), "2026-11-01T04:00:00.000Z");
});

test("formats a UTC instant as the organization's calendar date", () => {
  assert.equal(dateInTimeZone(new Date("2026-12-24T22:00:00.000Z"), "Africa/Nairobi"), "2026-12-25");
});

test("rejects unknown IANA time zones", () => {
  assert.throws(() => dateAtStartOfDayUtc("2026-12-25", "Not/A_Real_Zone"), RangeError);
});
