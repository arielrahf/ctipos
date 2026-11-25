import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getNextShiftOrderNumber,
  recordShiftOrderNumber
} from "../src/domain/shiftOrderNumber.js";

test("payment preview uses the next order number for the active shift", () => {
  assert.equal(getNextShiftOrderNumber({ orderSequence: 0 }), 1);
  assert.equal(getNextShiftOrderNumber({ orderSequence: 4 }), 5);
  assert.equal(getNextShiftOrderNumber({}), null);
});

test("server-assigned order numbers update local shift numbering consistently", () => {
  const firstShift = { orderSequence: 0, orderNumbers: {} };
  const firstOrder = recordShiftOrderNumber(firstShift, 101, 2);
  const secondOrder = recordShiftOrderNumber(firstOrder.shift, 102, 3);

  assert.equal(firstOrder.orderNumber, 2);
  assert.equal(secondOrder.orderNumber, 3);
  assert.equal(secondOrder.shift.orderSequence, 3);
});

test("server-assigned numbers replace stale local numbers and retries remain stable", () => {
  const staleShift = { orderSequence: 2, orderNumbers: { "201": 1 } };
  const first = recordShiftOrderNumber(staleShift, 201, 3);
  const retry = recordShiftOrderNumber(first.shift, 201, 3);

  assert.equal(first.orderNumber, 3);
  assert.equal(retry.orderNumber, 3);
  assert.equal(retry.changed, false);
  assert.equal(retry.shift.orderSequence, 3);
});
