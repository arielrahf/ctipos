import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterCompletedShiftSessions,
  filterOrdersForShift,
  getShiftForOrder,
  getNextShiftSelection,
  getShiftEndReportForRemoteUpdate,
  reconcileCashierShiftHistory
} from "../src/domain/shiftHistory.js";
import { getShiftPeriod } from "../src/domain/shiftPeriod.js";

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

test("shift transactions compare instants across timezone offsets", () => {
  const shift = {
    startedAt: "2025-06-23T09:00:00+07:00",
    endedAt: "2025-06-23T10:00:00+07:00",
    employeeId: "USER-1"
  };
  const orders = [
    { id: "inside", created_at: "2025-06-23T02:30:00Z", created_by: "user-1" },
    { id: "outside", created_at: "2025-06-23T03:01:00Z", created_by: "user-1" },
    { id: "other-employee", created_at: "2025-06-23T02:45:00Z", created_by: "user-2" }
  ];

  assert.deepEqual(filterOrdersForShift(orders, shift).map(order => order.id), ["inside"]);
});

test("order-linked shift determines the period even when transaction time is later", () => {
  const dayShift = {
    id: "day-shift",
    startedAt: "2025-06-23T12:00:00+07:00",
    endedAt: "2025-06-23T23:00:00+07:00",
    employeeId: "cashier-1"
  };
  const lateOrder = {
    id: "late-order",
    kasir_shift_id: "day-shift",
    created_at: "2025-06-23T15:00:00Z",
    created_by: "cashier-1"
  };

  assert.equal(getShiftForOrder(lateOrder, [dayShift]), dayShift);
  assert.equal(getShiftPeriod(getShiftForOrder(lateOrder, [dayShift]).startedAt), "Siang");
  const legacyOrder = { ...lateOrder, kasir_shift_id: null };
  assert.equal(getShiftForOrder(legacyOrder, [dayShift]), dayShift);
  assert.deepEqual(
    filterOrdersForShift([lateOrder], dayShift).map(order => order.id),
    ["late-order"]
  );
});

test("deselecting a previous shift restores the active shift selection", () => {
  assert.equal(getNextShiftSelection("previous", "previous", "active"), "active");
  assert.equal(getNextShiftSelection("active", "previous", "active"), "previous");
  assert.equal(getNextShiftSelection("previous", "previous"), "");
});

test("remote shift updates preserve the matching previous End Shift report", () => {
  const report = { paymentTotals: [{ title: "Tunai", amount: 10000 }] };
  assert.equal(
    getShiftEndReportForRemoteUpdate(
      "closed-shift",
      { id: "closed-shift", status: "open" },
      { id: "closed-shift", endShiftReport: report }
    ),
    report
  );
  assert.equal(
    getShiftEndReportForRemoteUpdate(
      "closed-shift",
      { id: "closed-shift", status: "open" },
      { id: "different-shift", endShiftReport: report }
    ),
    null
  );
});

test("remote cashier shift history removes deleted local shifts and preserves local reports", () => {
  const endShiftReport = { paymentTotals: [{ title: "Tunai", amount: 10000 }] };
  const localShifts = [
    {
      id: "kept",
      status: "closed",
      orderNumbers: { "123": 4 },
      endShiftReport
    },
    { id: "deleted", status: "closed" }
  ];
  const remoteShifts = [{
    id: "kept",
    cashier_id: "cashier-1",
    employee_name: "Ariel",
    opening_cash: 50000,
    closing_cash: 70000,
    started_at: "2025-06-23T08:00:00Z",
    ended_at: "2025-06-23T16:00:00Z",
    order_sequence: 4
  }];

  const reconciled = reconcileCashierShiftHistory(remoteShifts, localShifts);

  assert.deepEqual(reconciled.map(shift => shift.id), ["kept"]);
  assert.equal(reconciled[0].employeeId, "cashier-1");
  assert.deepEqual(reconciled[0].orderNumbers, { "123": 4 });
  assert.equal(reconciled[0].endShiftReport, endShiftReport);
});
