import assert from "node:assert/strict";
import test from "node:test";
import { reservationOrderNetSalesCents } from "../src/domain/reservationSales.js";

test("reservation order sales subtract refunds and preserve cents", () => {
  const order = {
    total: "250000.50",
    order_items: [
      {
        order_item_refunds: [
          { amount: "10000.25" },
          { amount: "500.10" }
        ]
      },
      {
        order_item_refunds: [{ amount: "1000.15" }]
      }
    ]
  };
  assert.equal(reservationOrderNetSalesCents(order), 23850000);
});

test("reservation order sales do not become negative after refunds", () => {
  assert.equal(reservationOrderNetSalesCents({
    total: "100",
    order_items: [{ order_item_refunds: [{ amount: "125" }] }]
  }), 0);
});
