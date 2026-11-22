import assert from "node:assert/strict";
import { test } from "node:test";
import { getAttendanceCompletion, getJakartaDate } from "../src/domain/attendance.js";

test("attendance date uses Asia/Jakarta across UTC midnight", () => {
  assert.equal(getJakartaDate("2026-11-21T17:00:00.000Z"), "2026-11-22");
});

test("attendance completion tracks clock-in and clock-out independently", () => {
  assert.deepEqual(
    getAttendanceCompletion({ clock_in_at: "2026-11-22T01:00:00.000Z", clock_out_at: null }),
    { clockIn: true, clockOut: false }
  );
  assert.deepEqual(
    getAttendanceCompletion({ clock_in_at: "2026-11-22T01:00:00.000Z", clock_out_at: "2026-11-22T09:00:00.000Z" }),
    { clockIn: true, clockOut: true }
  );
  assert.deepEqual(getAttendanceCompletion(null), { clockIn: false, clockOut: false });
});
