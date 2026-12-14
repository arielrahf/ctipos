import assert from "node:assert/strict";
import { test } from "node:test";
import {
  EMPTY_OUTLET_SCHEDULE_SETTINGS,
  describeShiftHours,
  haveSameDivisionColors,
  isValidDivisionColor,
  getInventoryStagesForShift,
  getInventoryReminderWindow,
  getShiftWindow,
  isShiftActiveAt,
  isOutletClosedDate,
  isInventoryComplete,
  normalizeOutletScheduleSettings,
  validateOutletScheduleSettings
} from "../../supabase/functions/_shared/shiftSchedule.js";

test("missing outlet settings do not inherit global shift times or closed days", () => {
  const settings = normalizeOutletScheduleSettings(null);

  assert.deepEqual(settings.shiftTemplates, {});
  assert.deepEqual(settings.closedDays, []);
  assert.equal(getShiftWindow("2026-11-26", "MD", "waiter", settings), null);
  assert.equal(getInventoryReminderWindow("2026-11-26", "waiter", "M", settings), null);
  assert.equal(isOutletClosedDate("2026-11-22", settings), false);
});

test("legacy persisted settings retain their MD role hours and inventory rules", () => {
  const settings = normalizeOutletScheduleSettings({
    closedDays: [0],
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
        inventoryStagesByRole: {
          waiter: ["Middle"],
          barista: ["Middle"],
          kitchen: ["Opening", "Closing"]
        },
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
  const settings = normalizeOutletScheduleSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS);
  settings.closedDays = [1];
  settings.shiftTemplates.E = {
    label: "Evening",
    start: "18:15",
    end: "02:15",
    sessions: [{ start: "18:15", end: "02:15" }],
    variants: [],
    inventoryStagesByRole: { waiter: ["Closing"], barista: ["Closing"], kitchen: [] }
  };
  settings.shiftTemplates.MD = {
    label: "Middle",
    start: "13:00",
    end: "21:00",
    sessions: [{ start: "13:00", end: "21:00" }],
    variants: [{
      group: "waiter",
      start: "15:00",
      end: "23:00",
      sessions: [{ start: "15:00", end: "23:00" }]
    }],
    inventoryStagesByRole: { waiter: ["Middle"], barista: [], kitchen: [] }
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
  const settings = normalizeOutletScheduleSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS);
  settings.shiftTemplates.M = {
    label: "Morning",
    start: "09:30",
    end: "17:30",
    sessions: [{ start: "09:30", end: "17:30" }],
    variants: [],
    inventoryStagesByRole: { waiter: [], barista: [], kitchen: [] }
  };

  const validated = validateOutletScheduleSettings(settings);
  assert.deepEqual(validated, settings);
  assert.match(describeShiftHours(settings), /M \(Morning\)/);

  settings.shiftTemplates.M.sessions[0].end = settings.shiftTemplates.M.sessions[0].start;
  assert.equal(validateOutletScheduleSettings(settings), null);
});

test("division colors are normalized, persisted, and validated as hex colors", () => {
  assert.equal(isValidDivisionColor("#A1b2C3"), true);
  assert.equal(isValidDivisionColor("red"), false);
  assert.equal(isValidDivisionColor("#12345g"), false);

  const settings = normalizeOutletScheduleSettings({
    ...EMPTY_OUTLET_SCHEDULE_SETTINGS,
    divisionColors: { Server: "#aabbcc", kitchen: "#123456", invalid: "red" }
  });

  assert.deepEqual(settings.divisionColors, {
    server: "#AABBCC",
    kitchen: "#123456"
  });
  assert.deepEqual(validateOutletScheduleSettings(settings).divisionColors, settings.divisionColors);

  settings.divisionColors.server = "red";
  assert.equal(validateOutletScheduleSettings(settings), null);
});

test("division color save detects when the server drops custom colors", () => {
  assert.equal(haveSameDivisionColors({ server: "#AABBCC" }, {}), false);
  assert.equal(
    haveSameDivisionColors({ server: "#AABBCC" }, { server: "#AABBCC" }),
    true
  );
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
  const settings = normalizeOutletScheduleSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS);
  settings.shiftTemplates.M = {
    label: "Morning",
    start: "09:30",
    end: "17:30",
    sessions: [
      { start: "09:30", end: "13:30" },
      { start: "12:00", end: "17:30" }
    ],
    variants: [],
    inventoryStagesByRole: { waiter: [], barista: [], kitchen: [] }
  };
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
