import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getInventoryReminderWindow,
  getReminderBucket,
  getShiftWindow,
  isInventoryComplete,
  scheduleIdentity
} from "../../supabase/functions/_shared/shiftSchedule.js";

test("shift reminder windows use the role-specific Jakarta shift times", () => {
  const waiterMiddle = getShiftWindow("2026-11-26", "MD", "waiter");
  const baristaMiddle = getShiftWindow("2026-11-26", "MD", "barista");
  const kitchenMiddle = getShiftWindow("2026-11-26", "MD", "kitchen");
  const evening = getShiftWindow("2026-11-26", "E", "barista");

  assert.equal(new Date(waiterMiddle.startAt).toISOString(), "2026-11-26T07:00:00.000Z");
  assert.equal(new Date(waiterMiddle.endAt).toISOString(), "2026-11-26T15:00:00.000Z");
  assert.equal(new Date(baristaMiddle.startAt).toISOString(), "2026-11-26T07:00:00.000Z");
  assert.equal(new Date(baristaMiddle.endAt).toISOString(), "2026-11-26T15:00:00.000Z");
  assert.equal(new Date(kitchenMiddle.startAt).toISOString(), "2026-11-26T06:00:00.000Z");
  assert.equal(new Date(evening.endAt).toISOString(), "2026-11-26T17:00:00.000Z");
});

test("inventory reminders wait for an allowed submission window and skip MS", () => {
  const morning = getInventoryReminderWindow("2026-11-26", "waiter", "M");
  const middle = getInventoryReminderWindow("2026-11-26", "barista", "MD");
  const evening = getInventoryReminderWindow("2026-11-26", "waiter", "E");
  const kitchenMiddle = getInventoryReminderWindow("2026-11-26", "kitchen", "MD");

  assert.equal(new Date(morning.firstAvailableAt).toISOString(), "2026-11-26T02:30:00.000Z");
  assert.equal(new Date(morning.deadlineAt).toISOString(), "2026-11-26T10:30:00.000Z");
  assert.equal(new Date(middle.firstAvailableAt).toISOString(), "2026-11-26T07:00:00.000Z");
  assert.equal(new Date(middle.deadlineAt).toISOString(), "2026-11-26T15:00:00.000Z");
  assert.equal(new Date(evening.firstAvailableAt).toISOString(), "2026-11-26T09:00:00.000Z");
  assert.equal(new Date(evening.deadlineAt).toISOString(), "2026-11-26T17:00:00.000Z");
  assert.equal(new Date(kitchenMiddle.firstAvailableAt).toISOString(), "2026-11-26T06:00:00.000Z");
  assert.equal(new Date(kitchenMiddle.deadlineAt).toISOString(), "2026-11-26T14:00:00.000Z");
  assert.equal(getInventoryReminderWindow("2026-11-26", "barista", "MS"), null);
  assert.equal(getInventoryReminderWindow("2026-11-26", "kitchen", "MS"), null);
});

test("inventory completion follows each role's required entries", () => {
  const sessions = [
    { operational_date: "2026-11-26", area: "kitchen", shift: "Opening", is_submitted: true },
    { operational_date: "2026-11-26", area: "kitchen", shift: "Closing", is_submitted: true },
    { operational_date: "2026-11-26", area: "waiter", shift: "Opening", is_submitted: true }
  ];

  assert.equal(isInventoryComplete("kitchen", "M", "2026-11-26", sessions, []), true);
  assert.equal(isInventoryComplete("waiter", "E", "2026-11-26", sessions, []), false);
  assert.equal(isInventoryComplete("waiter", "M", "2026-11-26", sessions, []), true);
  assert.equal(isInventoryComplete("barista", "MD", "2026-11-26", [], [
    { operational_date: "2026-11-26", area: "barista" }
  ]), true);
});

test("repeating notifications advance every ninety minutes", () => {
  const start = Date.parse("2026-11-26T02:30:00Z");

  assert.equal(getReminderBucket(start, start), 0);
  assert.equal(getReminderBucket(start + 89 * 60_000, start), 0);
  assert.equal(getReminderBucket(start + 90 * 60_000, start), 1);
  assert.equal(getReminderBucket(start + 180 * 60_000, start), 2);
  assert.equal(getReminderBucket(start - 1, start), -1);
});

test("legacy schedule names use the same linked identity aliases", () => {
  assert.equal(scheduleIdentity("  RIZKY B "), "rizki");
  assert.equal(scheduleIdentity("Hazriel"), "ariel");
});
