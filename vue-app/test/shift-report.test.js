import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildShiftReport,
  calculateShiftCashVariance,
  summarizeShiftSales,
  sumShiftRevenue
} from "../src/domain/shiftReport.js";

test("shift report groups payments and net item quantities without item prices", () => {
  const report = buildShiftReport([
    {
      payment_method_title: "Tunai",
      total: 10000,
      order_items: [{ product_name: "Ice Tiramisu Latte", quantity: 2 }]
    },
    {
      payment_method_title: "QRIS",
      total: 20000,
      order_items: [
        { product_name: "Ice Cappucino", quantity: 1 },
        { product_name: "Air Mineral", quantity: 3 }
      ]
    }
  ], [
    { title: "Tunai" },
    { title: "QRIS" },
    { title: "Transfer" }
  ], [
    {
      payment_method_title: "Tunai",
      product_name: "Ice Tiramisu Latte",
      quantity: 1,
      amount: 5000
    }
  ]);

  assert.deepEqual(report.paymentTotals, [
    { title: "Tunai", grossAmount: 10000, refundAmount: 5000, amount: 5000 },
    { title: "QRIS", grossAmount: 20000, refundAmount: 0, amount: 20000 },
    { title: "Transfer", grossAmount: 0, refundAmount: 0, amount: 0 }
  ]);
  assert.deepEqual(report.itemSales, [
    { name: "Air Mineral", quantity: 3, refundedQuantity: 0, netQuantity: 3 },
    { name: "Ice Cappucino", quantity: 1, refundedQuantity: 0, netQuantity: 1 },
    { name: "Ice Tiramisu Latte", quantity: 2, refundedQuantity: 1, netQuantity: 1 }
  ]);
  assert.equal(report.cashTotal, 5000);
  assert.equal(report.refundTotal, 5000);
});

test("shift cash variance compares actual cash to opening cash plus cash sales", () => {
  assert.equal(calculateShiftCashVariance(10000, 2000, 11000), -1000);
  assert.equal(calculateShiftCashVariance(10000, 2000, 12000), 0);
  assert.equal(calculateShiftCashVariance(10000, 2000, 12500), 500);
});

test("shift sales summary counts orders and all sold item quantities", () => {
  assert.deepEqual(summarizeShiftSales([
    { order_items: [{ quantity: 2 }, { quantity: 1 }] },
    { order_items: [{ quantity: 3 }] }
  ]), { orderCount: 2, itemCount: 6 });
});

test("shift revenue totals net amounts across payment methods without including cash balances", () => {
  assert.equal(sumShiftRevenue([
    { amount: 5000 },
    { amount: 20000 },
    { amount: -1000 }
  ]), 24000);
});
