import test from "node:test";
import assert from "node:assert/strict";
import {
  applyInventoryEdit,
  baristaClosingVariance,
  createInventoryItems,
  formatSignedVariance,
  getInventoryShiftAccess,
  inventoryColumns,
  isSundayDate
} from "../src/domain/inventory.js";

test("staff access follows role, shift schedule, time, and Sunday rules", () => {
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "waiter",
      date: "2026-11-18",
      minute: 10 * 60,
      scheduledShift: "M"
    }).shifts,
    ["Opening"]
  );
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "waiter",
      date: "2026-11-18",
      minute: 18 * 60,
      scheduledShift: "M"
    }).shifts,
    []
  );
  assert.equal(isSundayDate("2026-11-22"), true);
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "barista",
      date: "2026-11-22",
      minute: 10 * 60,
      scheduledShift: "M"
    }).shifts,
    []
  );
});

test("admin and tester access preserve their different closing behavior", () => {
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "admin",
      date: "2026-11-18",
      minute: 600,
      closingSubmitted: true
    }).shifts,
    ["Opening", "Closing"]
  );
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "tester",
      date: "2026-11-22",
      minute: 600,
      closingSubmitted: true
    }).shifts,
    ["Opening", "Closing", "Middle"]
  );
});

test("Evening closing grace applies only until 01:00 for the prior operation date", () => {
  const access = getInventoryShiftAccess({
    role: "barista",
    date: "2026-11-17",
    minute: 30,
    previousDate: "2026-11-16",
    previousShift: "E"
  });
  assert.deepEqual(access.shifts, ["Closing"]);
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "barista",
      date: "2026-11-17",
      minute: 61,
      previousDate: "2026-11-16",
      previousShift: "E"
    }).shifts,
    []
  );
});

test("inventory rows carry forward closing stock but keep token stock manual", () => {
  const rows = createInventoryItems(
    [{ name: "Milk" }, { name: "Token Listrik" }],
    [],
    [{ name: "Milk", ending: 8 }, { name: "Token Listrik", ending: 100 }]
  );
  assert.equal(rows[0].opening, 8);
  assert.equal(rows[1].opening, "");
  assert.equal(rows[0].out, 0);
});

test("Barista physical closing variance and middle columns match inventory rules", () => {
  const item = { opening: 20, in: 2, out: 5, ending: 14 };
  applyInventoryEdit(item, "ending", "14", {
    area: "barista",
    shift: "Closing",
    isToken: false
  });
  assert.equal(baristaClosingVariance(item), -3);
  assert.equal(item.spoiled, -3);
  assert.equal(formatSignedVariance(item.spoiled), "-3");
  assert.deepEqual(
    inventoryColumns("barista", "Middle").map(column => column.key),
    ["name", "in", "out"]
  );
});
