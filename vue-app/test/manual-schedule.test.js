import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildManualWeeklySchedules,
  getScheduleWeekStarts
} from "../src/domain/manualSchedule.js";

test("manual schedule ranges split into Monday-based weeks", () => {
  assert.deepEqual(
    getScheduleWeekStarts("2026-12-10", "2026-12-22"),
    ["2026-12-07", "2026-12-14", "2026-12-21"]
  );
  assert.deepEqual(getScheduleWeekStarts("2026-12-13", "2026-12-13"), ["2026-12-07"]);
});

test("manual schedule rows include only selected dates and mark outlet closures OFF", () => {
  const [firstWeek, secondWeek] = buildManualWeeklySchedules({
    startDate: "2026-12-10",
    endDate: "2026-12-16",
    closedDays: [0],
    employees: [{ name: "Riki", account_id: "user-1", division: "barista" }]
  });

  assert.equal(firstWeek.week_start, "2026-12-07");
  assert.equal(firstWeek.schedule.employees[0].shifts["2026-12-09"], "");
  assert.equal(firstWeek.schedule.employees[0].shifts["2026-12-10"], "");
  assert.equal(firstWeek.schedule.employees[0].shifts["2026-12-13"], "OFF");
  assert.equal(secondWeek.week_start, "2026-12-14");
  assert.equal(secondWeek.schedule.employees[0].shifts["2026-12-14"], "");
  assert.equal(secondWeek.schedule.employees[0].shifts["2026-12-17"], "");
  assert.deepEqual(secondWeek.schedule.manual_period, {
    start_date: "2026-12-10",
    end_date: "2026-12-16"
  });
});

test("invalid or reversed manual schedule ranges are rejected", () => {
  assert.deepEqual(getScheduleWeekStarts("2026-02-30", "2026-03-01"), []);
  assert.deepEqual(getScheduleWeekStarts("2026-12-14", "2026-12-13"), []);
  assert.deepEqual(buildManualWeeklySchedules({
    startDate: "",
    endDate: "",
    employees: []
  }), []);
});
