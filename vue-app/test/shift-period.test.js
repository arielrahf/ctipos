import assert from "node:assert/strict";
import { test } from "node:test";
import { getShiftPeriod } from "../src/domain/shiftPeriod.js";

test("classifies shift start time using Jakarta day periods", () => {
  const cases = [
    ["2026-12-19T21:59:00Z", "Malam"],
    ["2026-12-19T22:00:00Z", "Pagi"],
    ["2026-12-20T03:59:00Z", "Pagi"],
    ["2026-12-20T04:00:00Z", "Siang"],
    ["2026-12-20T07:59:00Z", "Siang"],
    ["2026-12-20T08:00:00Z", "Sore"],
    ["2026-12-20T11:59:00Z", "Sore"],
    ["2026-12-20T12:00:00Z", "Malam"],
    ["2026-12-20T21:59:00Z", "Malam"]
  ];

  for (const [startedAt, expected] of cases) {
    assert.equal(getShiftPeriod(startedAt), expected, startedAt);
  }
});

test("does not show a period for missing or invalid shift start times", () => {
  assert.equal(getShiftPeriod(""), "");
  assert.equal(getShiftPeriod("not-a-timestamp"), "");
});
