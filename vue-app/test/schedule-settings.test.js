import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_OUTLET_SCHEDULE_SETTINGS,
  EMPTY_OUTLET_SCHEDULE_SETTINGS,
  describeShiftHours,
  getInventoryStagesForShift,
  getInventoryReminderWindow,
  getShiftWindow,
  isShiftActiveAt,
  isOutletClosedDate,
  isInventoryComplete,
  normalizeOutletScheduleSettings,
  validateOutletScheduleSettings
} from "../../supabase/functions/_shared/shiftSchedule.js";

test("legacy shift defaults preserve role-specific MD hours and Sunday closure", () => {
  const waiter = getShiftWindow("2026-11-26", "MD", "waiter");
  const kitchen = getShiftWindow("2026-11-26", "MD", "kitchen");
  const admin = getShiftWindow("2026-11-26", "MD", "admin");

  assert.equal(new Date(waiter.startAt).toISOString(), "2026-11-26T07:00:00.000Z");
  assert.equal(new Date(kitchen.startAt).toISOString(), "2026-11-26T06:00:00.000Z");
  assert.equal(new Date(admin.startAt).toISOString(), "2026-11-26T06:00:00.000Z");
  assert.deepEqual(normalizeOutletScheduleSettings(null).shiftTemplates.M.sessions, [
    { start: "09:30", end: "17:30" }
  ]);
  assert.equal(isOutletClosedDate("2026-11-22"), true);
});

test("legacy persisted settings retain their MD role hours and inventory rules", () => {
  const settings = normalizeOutletScheduleSettings({
    closedDays: [0],
    shiftTemplates: {
      M: { label: "Morning", start: "09:30", end: "17:30" },
      MD: {
        label: "Middle",
        start: "13:00",
        end: "21:00",
        roleTimes: {
          waiter: { start: "14:00", end: "22:00" },
          barista: { start: "14:30", end: "22:30" }
        }
      },
      E: { label: "Evening", start: "16:00", end: "00:00" },
      MS: { label: "Morning Split", start: "09:30", end: "00:00" }
    }
  });

  assert.equal(getShiftWindow("2026-11-26", "MD", "waiter", settings).startLabel, "14.00");
  assert.equal(getShiftWindow("2026-11-26", "MD", "barista", settings).startLabel, "14.30");
  assert.deepEqual(getInventoryStagesForShift("waiter", "M", settings), ["Opening"]);
  assert.deepEqual(getInventoryStagesForShift("kitchen", "MD", settings), ["Opening", "Closing"]);
});

test("outlet-specific shift times support overnight shifts and reminder windows", () => {
  const settings = normalizeOutletScheduleSettings(DEFAULT_OUTLET_SCHEDULE_SETTINGS);
  settings.closedDays = [1];
  settings.shiftTemplates.E.sessions[0].start = "18:15";
  settings.shiftTemplates.E.sessions[0].end = "02:15";
  settings.shiftTemplates.MD.variants[0] = {
    group: "waiter",
    start: "15:00",
    end: "23:00",
    sessions: [{ start: "15:00", end: "23:00" }]
  };

  const evening = getShiftWindow("2026-11-26", "E", "barista", settings);
  const middle = getInventoryReminderWindow("2026-11-26", "waiter", "MD", settings);

  assert.equal(new Date(evening.startAt).toISOString(), "2026-11-26T11:15:00.000Z");
  assert.equal(new Date(evening.endAt).toISOString(), "2026-11-26T19:15:00.000Z");
  assert.equal(new Date(middle.firstAvailableAt).toISOString(), "2026-11-26T08:00:00.000Z");
  assert.equal(new Date(middle.deadlineAt).toISOString(), "2026-11-26T16:00:00.000Z");
  assert.equal(isOutletClosedDate("2026-11-22", settings), false);
  assert.equal(isOutletClosedDate("2026-11-23", settings), true);
  assert.equal(getInventoryReminderWindow("2026-11-23", "waiter", "M", settings), null);
});

test("schedule settings validation rejects invalid times and allows no closed days", () => {
  const settings = normalizeOutletScheduleSettings(DEFAULT_OUTLET_SCHEDULE_SETTINGS);
  settings.closedDays = [];

  const validated = validateOutletScheduleSettings(settings);
  assert.deepEqual(validated, settings);
  assert.match(describeShiftHours(settings), /M \(Morning\)/);

  settings.shiftTemplates.M.sessions[0].end = settings.shiftTemplates.M.sessions[0].start;
  assert.equal(validateOutletScheduleSettings(settings), null);
});

test("split shifts retain a break in their time windows and inventory reminders", () => {
  const settings = normalizeOutletScheduleSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS);
  settings.shiftTemplates.MS = {
    label: "Morning Split",
    start: "09:30",
    end: "00:00",
    sessions: [
      { start: "09:30", end: "13:30" },
      { start: "20:00", end: "00:00" }
    ],
    variants: [{
      group: "kitchen",
      start: "08:00",
      end: "00:00",
      sessions: [
        { start: "08:00", end: "12:00" },
        { start: "19:00", end: "00:00" }
      ]
    }],
    inventoryStagesByRole: { waiter: ["Opening"], barista: [], kitchen: [] }
  };

  const shift = getShiftWindow("2026-11-26", "MS", "waiter", settings);
  const kitchenShift = getShiftWindow("2026-11-26", "MS", "kitchen", settings);
  const reminder = getInventoryReminderWindow("2026-11-26", "waiter", "MS", settings);

  assert.equal(new Date(shift.startAt).toISOString(), "2026-11-26T02:30:00.000Z");
  assert.equal(new Date(shift.endAt).toISOString(), "2026-11-26T17:00:00.000Z");
  assert.deepEqual(shift.sessions.map(session => [
    new Date(session.startAt).toISOString(),
    new Date(session.endAt).toISOString()
  ]), [
    ["2026-11-26T02:30:00.000Z", "2026-11-26T06:30:00.000Z"],
    ["2026-11-26T13:00:00.000Z", "2026-11-26T17:00:00.000Z"]
  ]);
  assert.equal(isShiftActiveAt(Date.parse("2026-11-26T10:00:00.000Z"), shift), false);
  assert.equal(isShiftActiveAt(Date.parse("2026-11-26T14:00:00.000Z"), shift), true);
  assert.equal(new Date(reminder.deadlineAt).toISOString(), "2026-11-26T17:00:00.000Z");
  assert.equal(kitchenShift.startLabel, "08.00");
  assert.equal(kitchenShift.sessions.length, 2);
  assert.deepEqual(validateOutletScheduleSettings(settings), settings);
});

test("split shift validation rejects overlapping and excessive sessions", () => {
  const settings = normalizeOutletScheduleSettings(DEFAULT_OUTLET_SCHEDULE_SETTINGS);
  settings.shiftTemplates.M.sessions = [
    { start: "09:30", end: "13:30" },
    { start: "12:00", end: "17:30" }
  ];
  assert.equal(validateOutletScheduleSettings(settings), null);

  settings.shiftTemplates.M.sessions = [
    { start: "09:30", end: "13:30" },
    { start: "20:00", end: "00:00" }
  ];
  assert.ok(validateOutletScheduleSettings(settings));
  settings.shiftTemplates.M.sessions.push({ start: "21:00", end: "23:00" });
  assert.equal(validateOutletScheduleSettings(settings), null);
});

test("new outlet settings start empty instead of inheriting the current outlet's codes", () => {
  const settings = normalizeOutletScheduleSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS);

  assert.deepEqual(settings.shiftTemplates, {});
  assert.deepEqual(settings.closedDays, []);
  assert.equal(isOutletClosedDate("2026-11-22", settings), false);
});

test("custom codes, group-specific times, and inventory mappings work together", () => {
  const settings = normalizeOutletScheduleSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS);
  settings.shiftTemplates.D1 = {
    label: "Day",
    start: "09:00",
    end: "17:00",
    variants: [
      { group: "Kitchen/Admin", start: "08:00", end: "16:00" },
      { group: "Server/Barista", start: "10:00", end: "18:00" }
    ],
    inventoryStagesByRole: {
      waiter: ["Opening"],
      barista: ["Middle"],
      kitchen: ["Opening", "Closing"]
    }
  };

  const kitchen = getShiftWindow("2026-11-26", "D1", "kitchen", settings, "Kitchen/Admin");
  const server = getShiftWindow("2026-11-26", "D1", "waiter", settings, "Server/Barista");
  const barista = getShiftWindow("2026-11-26", "D1", "barista", settings, "Barista");
  const reminder = getInventoryReminderWindow(
    "2026-11-26",
    "waiter",
    "D1",
    settings,
    "Server/Barista"
  );

  assert.equal(new Date(kitchen.startAt).toISOString(), "2026-11-26T01:00:00.000Z");
  assert.equal(new Date(server.startAt).toISOString(), "2026-11-26T03:00:00.000Z");
  assert.equal(barista.startLabel, "10.00");
  assert.equal(reminder.inventoryStages[0], "Opening");
  assert.deepEqual(getInventoryStagesForShift("kitchen", "D1", settings), ["Opening", "Closing"]);
  assert.equal(isInventoryComplete("kitchen", "D1", "2026-11-26", [
    { operational_date: "2026-11-26", area: "kitchen", shift: "Opening", is_submitted: true },
    { operational_date: "2026-11-26", area: "kitchen", shift: "Closing", is_submitted: true }
  ], [], settings), true);
  const validated = validateOutletScheduleSettings(settings);
  assert.ok(validated);
  assert.deepEqual(validated.shiftTemplates.D1.sessions, [
    { start: "09:00", end: "17:00" }
  ]);

  settings.shiftTemplates.D1.variants[1].group = "Kitchen/Admin";
  assert.equal(validateOutletScheduleSettings(settings), null);
});
