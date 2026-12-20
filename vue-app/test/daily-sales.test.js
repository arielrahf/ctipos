import assert from "node:assert/strict";
import { test } from "node:test";
import { sumDailyNetSales } from "../src/domain/dailySales.js";

test("daily net sales subtract refunds from the day's sales", () => {
  assert.equal(
    sumDailyNetSales(
      [{ total: 100000 }, { total: "50000" }],
      [{ amount: 20000 }, { amount: "5000" }]
    ),
    125000
  );
});
