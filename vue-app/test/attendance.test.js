import assert from "node:assert/strict";
import { test } from "node:test";
import { getAttendanceStatus, getJakartaDate } from "../src/domain/attendance.js";

test("attendance date uses Asia/Jakarta across UTC midnight", () => {
  assert.equal(getJakartaDate("2026-11-21T17:00:00.000Z"), "2026-11-22");
});

test("attendance status identifies an unfinished previous clock-out", () => {
  assert.equal(getAttendanceStatus(null, { attendance_date: "2026-11-21" }), "pending");
  assert.equal(getAttendanceStatus({ id: "today" }, null), "present");
  assert.equal(getAttendanceStatus(null, null), "absent");
});
