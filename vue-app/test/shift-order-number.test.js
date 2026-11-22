import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assignShiftOrderNumber,
  getNextShiftOrderNumber
} from "../src/domain/shiftOrderNumber.js";

test("payment preview uses the next order number for the active shift", () => {
  assert.equal(getNextShiftOrderNumber({ orderSequence: 0 }), 1);
  assert.equal(getNextShiftOrderNumber({ orderSequence: 4 }), 5);
  assert.equal(getNextShiftOrderNumber({}), null);
});

test("order numbers start at one and increase independently for each shift", () => {
  const firstShift = { orderSequence: 0, orderNumbers: {} };
  const firstOrder = assignShiftOrderNumber(firstShift, 101);
  const secondOrder = assignShiftOrderNumber(firstOrder.shift, 102);
  const nextShiftOrder = assignShiftOrderNumber({ orderSequence: 0, orderNumbers: {} }, 103);

  assert.equal(firstOrder.orderNumber, 1);
  assert.equal(secondOrder.orderNumber, 2);
  assert.equal(nextShiftOrder.orderNumber, 1);
});

test("retrying the same saved order preserves its assigned shift number", () => {
  const first = assignShiftOrderNumber({ orderSequence: 0, orderNumbers: {} }, 201);
  const retry = assignShiftOrderNumber(first.shift, 201);

  assert.equal(retry.orderNumber, 1);
  assert.equal(retry.changed, false);
  assert.equal(retry.shift.orderSequence, 1);
});

test("legacy shifts continue after their already-counted orders", () => {
  const assigned = assignShiftOrderNumber({}, 301, 4);

  assert.equal(assigned.orderNumber, 5);
  assert.equal(assigned.shift.orderSequence, 5);
});
