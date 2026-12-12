import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getInventoryReminderWindow,
  getReminderBucket,
  getShiftWindow,
  isInventoryComplete,
  normalizeOutletScheduleSettings,
  scheduleIdentity
} from "../../supabase/functions/_shared/shiftSchedule.js";

const scheduleSettings = normalizeOutletScheduleSettings({
  closedDays: [],
  shiftTemplates: {
    M: {
      label: "Morning",
      start: "09:30",
      end: "17:30",
      inventoryStagesByRole: {
        waiter: ["Opening"],
        barista: ["Opening"],
        kitchen: ["Opening", "Closing"]
      }
    },
    MD: {
      label: "Middle",
      start: "13:00",
      end: "21:00",
      variants: [
        { group: "waiter", start: "14:00", end: "22:00" },
        { group: "barista", start: "14:00", end: "22:00" },
        { group: "kitchen", start: "13:00", end: "21:00" }
      ],
      inventoryStagesByRole: {
        waiter: ["Middle"],
        barista: ["Middle"],
        kitchen: ["Opening", "Closing"]
      }
    },
    E: {
      label: "Evening",
      start: "16:00",
      end: "00:00",
      inventoryStagesByRole: {
        waiter: ["Closing"],
        barista: ["Closing"],
        kitchen: ["Closing"]
      }
    },
    MS: {
      label: "Morning Split",
      start: "09:30",
      end: "00:00",
      sessions: [
        { start: "09:30", end: "13:30" },
        { start: "20:00", end: "00:00" }
      ],
      inventoryStagesByRole: { waiter: [], barista: [], kitchen: [] }
    }
  }
});

test("shift reminder windows use the role-specific Jakarta shift times", () => {
  const waiterMiddle = getShiftWindow("2026-11-26", "MD", "waiter", scheduleSettings);
  const baristaMiddle = getShiftWindow("2026-11-26", "MD", "barista", scheduleSettings);
  const kitchenMiddle = getShiftWindow("2026-11-26", "MD", "kitchen", scheduleSettings);
  const evening = getShiftWindow("2026-11-26", "E", "barista", scheduleSettings);

  assert.equal(new Date(waiterMiddle.startAt).toISOString(), "2026-11-26T07:00:00.000Z");
  assert.equal(new Date(waiterMiddle.endAt).toISOString(), "2026-11-26T15:00:00.000Z");
  assert.equal(new Date(baristaMiddle.startAt).toISOString(), "2026-11-26T07:00:00.000Z");
  assert.equal(new Date(baristaMiddle.endAt).toISOString(), "2026-11-26T15:00:00.000Z");
  assert.equal(new Date(kitchenMiddle.startAt).toISOString(), "2026-11-26T06:00:00.000Z");
  assert.equal(new Date(evening.endAt).toISOString(), "2026-11-26T17:00:00.000Z");
});

test("inventory reminders wait for an allowed submission window and skip MS", () => {
  const morning = getInventoryReminderWindow("2026-11-26", "waiter", "M", scheduleSettings);
  const middle = getInventoryReminderWindow("2026-11-26", "barista", "MD", scheduleSettings);
  const evening = getInventoryReminderWindow("2026-11-26", "waiter", "E", scheduleSettings);
  const kitchenMiddle = getInventoryReminderWindow(
    "2026-11-26", "kitchen", "MD", scheduleSettings
  );

  assert.equal(new Date(morning.firstAvailableAt).toISOString(), "2026-11-26T02:30:00.000Z");
  assert.equal(new Date(morning.deadlineAt).toISOString(), "2026-11-26T10:30:00.000Z");
  assert.equal(new Date(middle.firstAvailableAt).toISOString(), "2026-11-26T07:00:00.000Z");
  assert.equal(new Date(middle.deadlineAt).toISOString(), "2026-11-26T15:00:00.000Z");
  assert.equal(new Date(evening.firstAvailableAt).toISOString(), "2026-11-26T09:00:00.000Z");
  assert.equal(new Date(evening.deadlineAt).toISOString(), "2026-11-26T17:00:00.000Z");
  assert.equal(new Date(kitchenMiddle.firstAvailableAt).toISOString(), "2026-11-26T06:00:00.000Z");
  assert.equal(new Date(kitchenMiddle.deadlineAt).toISOString(), "2026-11-26T14:00:00.000Z");
  assert.equal(getInventoryReminderWindow("2026-11-26", "barista", "MS", scheduleSettings), null);
  assert.equal(getInventoryReminderWindow("2026-11-26", "kitchen", "MS", scheduleSettings), null);
});

test("inventory completion follows each role's required entries", () => {
  const sessions = [
    { operational_date: "2026-11-26", area: "kitchen", shift: "Opening", is_submitted: true },
    { operational_date: "2026-11-26", area: "kitchen", shift: "Closing", is_submitted: true },
    { operational_date: "2026-11-26", area: "waiter", shift: "Opening", is_submitted: true }
  ];

  assert.equal(isInventoryComplete("kitchen", "M", "2026-11-26", sessions, [], scheduleSettings), true);
  assert.equal(isInventoryComplete("waiter", "E", "2026-11-26", sessions, [], scheduleSettings), false);
  assert.equal(isInventoryComplete("waiter", "M", "2026-11-26", sessions, [], scheduleSettings), true);
  assert.equal(isInventoryComplete("barista", "MD", "2026-11-26", [], [
    { operational_date: "2026-11-26", area: "barista" }
  ], scheduleSettings), true);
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
