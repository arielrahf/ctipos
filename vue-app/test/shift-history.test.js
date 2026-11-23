import assert from "node:assert/strict";
import { test } from "node:test";
import { filterCompletedShiftSessions } from "../src/domain/shiftHistory.js";

const now = new Date(2025, 5, 23, 12);
const shifts = [
  { id: "open", status: "open", endedAt: "" },
  { id: "today", status: "closed", endedAt: "2025-06-23T09:00:00" },
  { id: "yesterday", status: "closed", endedAt: "2025-06-22T21:00:00" },
  { id: "week", status: "closed", endedAt: "2025-06-17T21:00:00" },
  { id: "older", status: "closed", endedAt: "2025-06-16T21:00:00" }
];

test("shift history presets return only completed shifts within their date range", () => {
  assert.deepEqual(
    filterCompletedShiftSessions(shifts, "today", "", now).map(shift => shift.id),
    ["today"]
  );
  assert.deepEqual(
    filterCompletedShiftSessions(shifts, "yesterday", "", now).map(shift => shift.id),
    ["yesterday"]
  );
  assert.deepEqual(
    filterCompletedShiftSessions(shifts, "last7days", "", now).map(shift => shift.id),
    ["today", "yesterday", "week"]
  );
});

test("custom date selects matching completed shifts and rejects invalid dates", () => {
  assert.deepEqual(
    filterCompletedShiftSessions(shifts, "date", "2025-06-17", now).map(shift => shift.id),
    ["week"]
  );
  assert.deepEqual(filterCompletedShiftSessions(shifts, "date", "2025-02-31", now), []);
});
