import assert from "node:assert/strict";
import { test } from "node:test";
import { findScheduleEmployee, scheduleIdentity } from "../src/domain/scheduleIdentity.js";

test("linked schedule employees match account ID despite different display names", () => {
  const employees = [{
    account_id: "account-ariel",
    name: "Ariel",
    division: "Barista",
    shifts: { "2026-11-23": "M" }
  }];

  assert.equal(findScheduleEmployee(employees, {
    userId: "account-ariel",
    name: "Hazriel",
    division: "Barista"
  }), employees[0]);
  assert.equal(findScheduleEmployee(employees, {
    userId: "different-account",
    name: "Ariel",
    division: "Barista"
  }), null);
});

test("legacy schedule rows continue to match normalized names and aliases", () => {
  const employee = { name: "Hazriel", division: "Barista" };

  assert.equal(scheduleIdentity("  HAZRIEL "), "ariel");
  assert.equal(findScheduleEmployee([employee], {
    userId: "account-ariel",
    name: "Ariel",
    division: "Barista"
  }), employee);
  assert.equal(findScheduleEmployee([employee], {
    userId: "account-ariel",
    name: "Ariel",
    division: "Server"
  }), null);
});

test("waiter and server division labels identify the same schedule division", () => {
  const employee = { account_id: "account-ariel", name: "Ariel", division: "Waiter" };

  assert.equal(findScheduleEmployee([employee], {
    userId: "account-ariel",
    name: "Ariel",
    division: "server"
  }), employee);
});
