import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getScheduleSwapForCell,
  isSwappableShiftCode
} from "../src/domain/scheduleSwap.js";

test("only working shift codes can be swapped", () => {
  for (const code of ["M", "E", "MD", "MS", "A1", "DAY-1"]) {
    assert.equal(isSwappableShiftCode(code), true);
  }
  for (const code of ["", "OFF", "IZIN", "INVALID CODE"]) {
    assert.equal(isSwappableShiftCode(code), false);
  }
});

test("pending and accepted swaps identify both participant cells by account", () => {
  const request = {
    shift_date: "2026-11-26",
    requester_id: "account-ariel",
    recipient_id: "account-gina",
    requester_employee_name: "Ariel",
    recipient_employee_name: "Gina",
    status: "accepted"
  };
  const requests = [request];

  assert.equal(getScheduleSwapForCell(requests, {
    account_id: "account-ariel",
    name: "Ariel"
  }, "2026-11-26"), request);
  assert.equal(getScheduleSwapForCell(requests, {
    account_id: "account-gina",
    name: "Gina"
  }, "2026-11-26"), request);
  assert.equal(getScheduleSwapForCell(requests, {
    account_id: "account-gina",
    name: "Gina"
  }, "2026-11-27"), null);
});

test("legacy unlinked rows match swap participants by normalized identity", () => {
  const request = {
    shift_date: "2026-11-26",
    requester_id: "account-ariel",
    recipient_id: "account-gina",
    requester_employee_name: "Ariel",
    recipient_employee_name: "Gina",
    status: "pending"
  };
  const employee = { name: "Hazriel" };

  assert.equal(getScheduleSwapForCell([request], employee, "2026-11-26"), request);
  assert.equal(getScheduleSwapForCell([
    { ...request, status: "rejected" }
  ], employee, "2026-11-26"), null);
});
