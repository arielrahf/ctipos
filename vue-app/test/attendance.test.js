import assert from "node:assert/strict";
import { test } from "node:test";
import { getJakartaDate } from "../src/domain/attendance.js";

test("attendance date uses Asia/Jakarta across UTC midnight", () => {
  assert.equal(getJakartaDate("2026-11-21T17:00:00.000Z"), "2026-11-22");
});
