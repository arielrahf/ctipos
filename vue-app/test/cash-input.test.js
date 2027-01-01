import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCashInput, parseCashInput } from "../src/domain/cashInput.js";

test("cash input formats thousands with Indonesian separators and parses to an integer", () => {
  assert.equal(formatCashInput("10000"), "10.000");
  assert.equal(formatCashInput("Rp 1250000"), "1.250.000");
  assert.equal(parseCashInput("10.000"), 10000);
  assert.equal(parseCashInput("Rp 1.250.000"), 1250000);
  assert.equal(parseCashInput(""), null);
});
