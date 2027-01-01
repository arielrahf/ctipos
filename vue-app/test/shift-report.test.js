import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildShiftReport,
  calculateShiftCashVariance,
  createClosedShiftReportSnapshot,
  mergeShiftReportOrders,
  summarizeShiftSales,
  sumShiftRevenue,
  sumShiftRevenueExcludingTax
} from "../src/domain/shiftReport.js";

test("shift report includes shift-linked orders missing from the time-based query without duplicates", () => {
  const timeBasedOrder = {
    id: 1,
    payment_method_title: "Tunai",
    total: 10000,
    order_items: [{ product_name: "Kopi", quantity: 1, subtotal: 10000 }]
  };
  const linkedOrder = {
    id: 2,
    payment_method_title: "QRIS",
    total: 15000,
    order_items: [{ product_name: "Teh", quantity: 1, subtotal: 15000 }]
  };
  const mergedOrders = mergeShiftReportOrders(
    [timeBasedOrder],
    [timeBasedOrder, linkedOrder]
  );
  const report = buildShiftReport(mergedOrders);

  assert.equal(mergedOrders.length, 2);
  assert.equal(report.paymentTotals.find(payment => payment.title === "Tunai").grossAmount, 10000);
  assert.equal(report.paymentTotals.find(payment => payment.title === "QRIS").grossAmount, 15000);
  assert.deepEqual(report.itemSales.map(item => item.name), ["Kopi", "Teh"]);
});

test("shift report groups payments and calculates per-product prices and refund totals", () => {
  const report = buildShiftReport([
    {
      payment_method_title: "Tunai",
      total: 10000,
      order_items: [{
        product_name: "Ice Tiramisu Latte",
        quantity: 2,
        price: 5000,
        subtotal: 10000
      }]
    },
    {
      payment_method_title: "QRIS",
      total: 20000,
      order_items: [
        { product_name: "Ice Cappucino", quantity: 1, price: 11000, subtotal: 11000 },
        { product_name: "Air Mineral", quantity: 3, price: 3000, subtotal: 9000 }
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
      amount: 5000,
      chargeRefunds: []
    }
  ]);

  assert.deepEqual(report.paymentTotals, [
    { title: "Tunai", grossAmount: 10000, refundAmount: 5000, amount: 5000 },
    { title: "QRIS", grossAmount: 20000, refundAmount: 0, amount: 20000 },
    { title: "Transfer", grossAmount: 0, refundAmount: 0, amount: 0 }
  ]);
  assert.deepEqual(report.itemSales, [
    {
      name: "Air Mineral",
      quantity: 3,
      amount: 9000,
      refundedQuantity: 0,
      refundedAmount: 0,
      refundCharges: [],
      unitPrice: 3000,
      netAmount: 9000,
      netQuantity: 3
    },
    {
      name: "Ice Cappucino",
      quantity: 1,
      amount: 11000,
      refundedQuantity: 0,
      refundedAmount: 0,
      refundCharges: [],
      unitPrice: 11000,
      netAmount: 11000,
      netQuantity: 1
    },
    {
      name: "Ice Tiramisu Latte",
      quantity: 2,
      amount: 10000,
      refundedQuantity: 1,
      refundedAmount: 5000,
      refundCharges: [],
      unitPrice: 5000,
      netAmount: 5000,
      netQuantity: 1
    }
  ]);
  assert.equal(report.cashTotal, 5000);
  assert.equal(report.refundTotal, 5000);
});

test("shift report totals discounts and groups their promotion details", () => {
  const report = buildShiftReport([
    {
      discount_amount: 1500,
      order_promotions: [{ code: "DISKON10", title: "Diskon 10%" }]
    },
    {
      discount_amount: 1000,
      order_promotions: { code: "DISKON10", title: "Diskon 10%" }
    },
    { discount_amount: 500 }
  ]);

  assert.equal(report.discountTotal, 3000);
  assert.deepEqual(report.promotionTotals, [
    { code: "DISKON10", title: "Diskon 10%", amount: 2500, orderCount: 2 },
    { code: "", title: "Promo tanpa rincian", amount: 500, orderCount: 1 }
  ]);
});

test("shift report attributes combined discounts to each promotion code", () => {
  const report = buildShiftReport([{
    discount_amount: 10000,
    order_promotions: [
      { code: "DISKON70", title: "Diskon 70%", discount_amount: 7000 },
      { code: "DISKON30", title: "Diskon 30%", discount_amount: 3000 }
    ]
  }]);

  assert.deepEqual(report.promotionTotals, [
    { code: "DISKON30", title: "Diskon 30%", amount: 3000, orderCount: 1 },
    { code: "DISKON70", title: "Diskon 70%", amount: 7000, orderCount: 1 }
  ]);
});

test("shift item prices average multiple sales and fall back to unit price", () => {
  const report = buildShiftReport([
    {
      payment_method_title: "Tunai",
      total: 7000,
      order_items: [
        { product_name: "Kopi Susu", quantity: 1, price: 1000 },
        { product_name: "Kopi Susu", quantity: 3, price: 2000, subtotal: 6000 }
      ]
    }
  ]);

  assert.deepEqual(report.itemSales, [{
    name: "Kopi Susu",
    quantity: 4,
    amount: 7000,
    refundedQuantity: 0,
    refundedAmount: 0,
    refundCharges: [],
    unitPrice: 1750,
    netAmount: 7000,
    netQuantity: 4
  }]);
});

test("shift totals include recorded taxes and additional fees after refunds", () => {
  const report = buildShiftReport([
    {
      payment_method_title: "Tunai",
      total: 34650,
      order_charges: [
        { charge_type: "additional_fee", charge_title: "Tax Service", percentage: 5, amount: 1500 },
        { charge_type: "tax", charge_title: "PPN", percentage: 10.5, amount: 3150 },
        { charge_type: "additional_fee", charge_title: "Kemasan", percentage: 2, amount: 600 }
      ]
    }
  ], [], [{
    payment_method_title: "Tunai",
    quantity: 1,
    amount: 10350,
    chargeRefunds: [
      { title: "PPN", percentage: 10.5, amount: 315 }
    ]
  }]);

  assert.deepEqual(report.chargeTotals, [
    {
      title: "Kemasan",
      percentage: 2,
      grossAmount: 600,
      refundAmount: 0,
      amount: 600
    },
    {
      title: "PPN",
      percentage: 10.5,
      grossAmount: 3150,
      refundAmount: 315,
      amount: 2835
    },
    {
      title: "Tax Service",
      percentage: 5,
      grossAmount: 1500,
      refundAmount: 0,
      amount: 1500
    }
  ]);
});

test("shift report groups refunded tax amounts by item without mixing them into its base price", () => {
  const report = buildShiftReport([{
    payment_method_title: "Tunai",
    total: 28875,
    subtotal: 25000,
    order_items: [{
      product_name: "Ice Americano",
      quantity: 1,
      price: 25000,
      subtotal: 25000
    }],
    order_charges: [
      { charge_type: "tax", charge_title: "PPN", percentage: 10.5, amount: 2625 },
      { charge_type: "additional_fee", charge_title: "Tax Service", percentage: 5, amount: 1250 }
    ]
  }], [], [{
    payment_method_title: "Tunai",
    product_name: "Ice Americano",
    quantity: 1,
    amount: 28875,
    chargeRefunds: [
      { title: "PPN", percentage: 10.5, amount: 2625 },
      { title: "Tax Service", percentage: 5, amount: 1250 }
    ]
  }]);

  assert.deepEqual(report.itemSales, [{
    name: "Ice Americano",
    quantity: 1,
    amount: 25000,
    refundedQuantity: 1,
    refundedAmount: 28875,
    refundCharges: [
      { title: "PPN", percentage: 10.5, amount: 2625 },
      { title: "Tax Service", percentage: 5, amount: 1250 }
    ],
    unitPrice: 25000,
    netAmount: -3875,
    netQuantity: 0
  }]);
});

test("shift report records reservation DP separately from full checkout payment", () => {
  const report = buildShiftReport([{
    payment_method_title: "QRIS",
    total: 250_000,
    deposit_applied: 0,
    order_items: [{ product_name: "Paket", quantity: 1, price: 250_000, subtotal: 250_000 }]
  }], [{ title: "Tunai" }, { title: "QRIS" }], [], [{
    payment_method_title: "Tunai",
    amount: 100_000
  }]);

  assert.equal(report.paymentTotals.find(payment => payment.title === "Tunai").amount, 100_000);
  assert.equal(report.paymentTotals.find(payment => payment.title === "QRIS").amount, 250_000);
  assert.equal(report.cashTotal, 100_000);
  assert.equal(report.refundTotal, 0);
});

test("configured Cash method replaces the fake Tunai row and contributes to cash total", () => {
  const report = buildShiftReport(
    [{ payment_method_title: "Cash", total: 90000 }],
    [{ title: "Cash", payment_type: "cash", include_in_cash_closing: true }]
  );

  assert.deepEqual(
    report.paymentTotals.map(payment => [payment.title, payment.amount]),
    [["Cash", 90000]]
  );
  assert.equal(report.cashTotal, 90000);
});

test("cash methods excluded by admin are not added to expected cash", () => {
  const report = buildShiftReport(
    [{ payment_method_title: "Cash", total: 90000 }],
    [{ title: "Cash", payment_type: "cash", include_in_cash_closing: false }]
  );

  assert.equal(report.paymentTotals.find(payment => payment.title === "Cash").amount, 90000);
  assert.equal(report.cashTotal, 0);
});

test("shift cash variance compares actual cash to opening cash plus cash sales", () => {
  assert.equal(calculateShiftCashVariance(10000, 2000, 11000), -1000);
  assert.equal(calculateShiftCashVariance(10000, 2000, 12000), 0);
  assert.equal(calculateShiftCashVariance(10000, 2000, 12500), 500);
});

test("closed shift snapshots can be rebuilt from remote sales and cash values", () => {
  const snapshot = createClosedShiftReportSnapshot({
    openingCash: 10000,
    closingCash: 12500
  }, {
    cashTotal: 2000,
    paymentTotals: [{ title: "Tunai", amount: 2000 }],
    itemSales: [{ name: "Kopi", quantity: 1 }],
    discountTotal: 1000,
    promotionTotals: [
      { code: "DISKON10", title: "Diskon 10%", amount: 1000, orderCount: 1 }
    ],
    chargeTotals: [],
    refundTotal: 500
  });

  assert.deepEqual(snapshot, {
    paymentTotals: [{ title: "Tunai", amount: 2000 }],
    itemSales: [{ name: "Kopi", quantity: 1 }],
    discountTotal: 1000,
    promotionTotals: [
      { code: "DISKON10", title: "Diskon 10%", amount: 1000, orderCount: 1 }
    ],
    chargeTotals: [],
    expectedClosingCash: 12000,
    cashVariance: 500,
    refundTotal: 500
  });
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

test("shift net revenue excludes recorded taxes after refunds", () => {
  assert.equal(sumShiftRevenueExcludingTax([
    { amount: 46000 },
    { amount: 69000 }
  ], [
    { amount: 10000 },
    { amount: 5000 }
  ]), 100000);
});
