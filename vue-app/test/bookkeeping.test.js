import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBookkeepingMonthlyReport,
  buildBookkeepingReport,
  getBookkeepingDateRange,
  getBookkeepingMonthDateRange,
  getJakartaDate
} from "../src/domain/bookkeeping.js";

test("bookkeeping date ranges use inclusive Jakarta dates and exclusive UTC end bounds", () => {
  assert.deepEqual(getBookkeepingDateRange("2026-11-11", "2026-11-13"), {
    start: "2026-11-10T17:00:00.000Z",
    end: "2026-11-13T17:00:00.000Z",
    dates: ["2026-11-11", "2026-11-12", "2026-11-13"]
  });
  assert.equal(getJakartaDate(new Date("2026-11-10T17:30:00.000Z")), "2026-11-11");
  assert.throws(() => getBookkeepingDateRange("2026-02-30", "2026-03-01"));
  assert.throws(() => getBookkeepingDateRange("2026-11-12", "2026-11-11"));
});

test("monthly bookkeeping reports bucket orders and refunds by Jakarta month", () => {
  const orders = [
    {
      id: 1,
      created_at: "2026-01-31T16:59:00.000Z",
      total: 1000,
      subtotal: 1000,
      payment_method_title: "Tunai",
      order_items: [{
        id: 10,
        product_id: 1,
        product_name: "Kopi",
        quantity: 1,
        price: 1000,
        subtotal: 1000
      }]
    },
    {
      id: 2,
      created_at: "2026-02-01T03:00:00.000Z",
      total: 2000,
      subtotal: 2000,
      payment_method_title: "Tunai",
      order_items: []
    }
  ];
  const refunds = [{
    created_at: "2026-02-02T03:00:00.000Z",
    quantity: 1,
    amount: 500,
    order_item: {
      id: 10,
      product_id: 1,
      product_name: "Kopi",
      quantity: 1,
      price: 1000,
      subtotal: 1000,
      order: {
        id: 1,
        created_at: "2026-01-31T16:59:00.000Z",
        payment_method_title: "Tunai",
        subtotal: 1000
      }
    }
  }];

  const january = buildBookkeepingMonthlyReport(orders, refunds, 2026, 1);
  const february = buildBookkeepingMonthlyReport(orders, refunds, 2026, 2);

  assert.deepEqual(getBookkeepingMonthDateRange(2028, 2), {
    startDate: "2028-02-01",
    endDate: "2028-02-29"
  });
  assert.equal(january.totals.grossSales, 1000);
  assert.equal(january.totals.refundAmount, 0);
  assert.equal(february.totals.grossSales, 2000);
  assert.equal(february.totals.refundAmount, 500);
  assert.equal(february.totals.netSales, 1500);
  assert.throws(() => getBookkeepingMonthDateRange(2026, 13));
});

test("bookkeeping aggregates sales by order date and refunds by refund date", () => {
  const report = buildBookkeepingReport([
    {
      created_at: "2026-11-10T18:00:00.000Z",
      total: 33000,
      payment_method_title: "Tunai",
      order_items: [{
        product_id: 7,
        product_name: "Kopi Susu",
        quantity: 2,
        price: 15000,
        subtotal: 30000,
        product: { sku: "KP7", category: { name: "Kopi" } }
      }]
    },
    {
      created_at: "2026-11-12T02:00:00.000Z",
      total: 11000,
      payment_method_title: "QRIS",
      order_items: [{
        product_id: 7,
        product_name: "Kopi Susu",
        quantity: 1,
        price: 11000,
        product: { sku: "KP7", category: { name: "Kopi" } }
      }]
    }
  ], [{
    created_at: "2026-11-11T03:00:00.000Z",
    quantity: 1,
    amount: 16500,
    order_item: {
      product_id: 7,
      product_name: "Kopi Susu",
      quantity: 2,
      price: 15000,
      product: { sku: "KP7", category: { name: "Kopi" } },
      order: { payment_method_title: "Tunai" }
    }
  }], "2026-11-11", "2026-11-12");

  assert.deepEqual(report.days, [
    {
      date: "2026-11-11",
      orderCount: 1,
      quantitySold: 2,
      quantityRefunded: 1,
      grossSales: 33000,
      discount: 0,
      refundAmount: 16500,
      netSales: 16500
    },
    {
      date: "2026-11-12",
      orderCount: 1,
      quantitySold: 1,
      quantityRefunded: 0,
      grossSales: 11000,
      discount: 0,
      refundAmount: 0,
      netSales: 11000
    }
  ]);
  assert.deepEqual(report.itemRows, [{
    id: 7,
    name: "Kopi Susu",
    sku: "KP7",
    category: "Kopi",
    quantitySold: 3,
    quantityRefunded: 1,
    itemSalesAmount: 41000,
    refundAmount: 16500,
    netQuantity: 2,
    netItemSalesAmount: 26000
  }]);
  assert.deepEqual(report.totals, {
    orderCount: 2,
    quantitySold: 3,
    quantityRefunded: 1,
    grossSales: 44000,
    discount: 0,
    refundAmount: 16500,
    netSales: 27500
  });
  assert.deepEqual(report.paymentRows.map(row => [row.title, row.grossAmount, row.refundAmount, row.netAmount]), [
    ["QRIS", 11000, 0, 11000],
    ["Tunai", 33000, 16500, 16500]
  ]);
});

test("bookkeeping net sales excludes tax and Tax Service after refunds", () => {
  const report = buildBookkeepingReport([
    {
      id: 1,
      created_at: "2026-11-11T03:00:00.000Z",
      total: 40425,
      subtotal: 35000,
      tax: 3675,
      additional_fee: 1750,
      payment_method_title: "QRIS",
      order_charges: [
        { charge_type: "tax", charge_title: "PPN", amount: 3675 },
        { charge_type: "additional_fee", charge_title: "Tax Service", amount: 1750 }
      ],
      order_items: [{
        id: 101,
        product_name: "Kopi",
        quantity: 1,
        price: 35000,
        subtotal: 35000
      }]
    },
    {
      id: 2,
      created_at: "2026-11-12T03:00:00.000Z",
      total: 23000,
      subtotal: 20000,
      tax: 2000,
      additional_fee: 1000,
      payment_method_title: "QRIS",
      order_charges: [
        { charge_type: "tax", charge_title: "PPN", amount: 2000 },
        { charge_type: "additional_fee", charge_title: "Tax Service", amount: 1000 }
      ],
      order_items: [{
        id: 202,
        product_name: "Teh",
        quantity: 2,
        price: 10000,
        subtotal: 20000
      }]
    }
  ], [{
    created_at: "2026-11-12T04:00:00.000Z",
    quantity: 2,
    amount: 23000,
    order_item: {
      id: 202,
      product_name: "Teh",
      price: 10000,
      subtotal: 20000,
      order: {
        id: 2,
        payment_method_title: "QRIS",
        subtotal: 20000,
        tax: 2000,
        additional_fee: 1000,
        order_charges: [
          { charge_type: "tax", charge_title: "PPN", amount: 2000 },
          { charge_type: "additional_fee", charge_title: "Tax Service", amount: 1000 }
        ]
      }
    }
  }], "2026-11-11", "2026-11-12");

  assert.deepEqual(report.days.map(day => [day.grossSales, day.refundAmount, day.netSales]), [
    [40425, 0, 35000],
    [23000, 23000, 0]
  ]);
  assert.deepEqual(report.totals, {
    orderCount: 2,
    quantitySold: 3,
    quantityRefunded: 2,
    grossSales: 63425,
    discount: 0,
    refundAmount: 23000,
    netSales: 35000
  });
  assert.deepEqual(report.paymentRows.map(row => [row.grossAmount, row.refundAmount, row.netAmount]), [
    [63425, 23000, 35000]
  ]);
  assert.deepEqual(report.taxColumns.map(charge => charge.title), ["PPN", "Tax Service"]);
  assert.deepEqual(report.taxRows.map(row => [row.date, ...row.amounts, row.total]), [
    ["2026-11-11", 3675, 1750, 5425],
    ["2026-11-12", 0, 0, 0]
  ]);
  assert.deepEqual(report.taxTotals, [3675, 1750]);
  assert.equal(report.taxGrandTotal, 5425);
});

test("bookkeeping keeps empty dates and refund-only products in the selected range", () => {
  const report = buildBookkeepingReport([], [{
    created_at: "2026-11-12T05:00:00.000Z",
    quantity: 1,
    amount: 7000,
    order_item: { product_name: "Menu lama", order: { payment_method_title: "Tunai" } }
  }], "2026-11-11", "2026-11-13");

  assert.equal(report.days.length, 3);
  assert.equal(report.days[0].netSales, 0);
  assert.equal(report.days[1].quantityRefunded, 1);
  assert.equal(report.days[2].netSales, 0);
  assert.equal(report.itemRows[0].name, "Menu lama");
  assert.equal(report.itemRows[0].sku, "");
  assert.equal(report.itemRows[0].netQuantity, -1);
});

test("bookkeeping builds export detail rows with allocated charges and older-order refunds", () => {
  const report = buildBookkeepingReport([{
    id: 11,
    created_at: "2026-11-11T03:00:00.000Z",
    customer_name: "Pelanggan",
    order_type: "Dine In",
    payment_method_title: "QRIS",
    subtotal: 30000,
    tax: 3150,
    additional_fee: 1500,
    total: 34650,
    order_charges: [
      { charge_type: "tax", charge_title: "PPN", amount: 3150 },
      { charge_type: "additional_fee", charge_title: "Biaya Service", amount: 1500 }
    ],
    order_items: [
      {
        id: 101,
        product_id: 7,
        product_name: "Kopi Susu",
        quantity: 1,
        price: 10000,
        subtotal: 10000,
        product: { category: { name: "Kopi" } }
      },
      {
        id: 102,
        product_id: 8,
        product_name: "Roti",
        quantity: 2,
        price: 10000,
        subtotal: 20000,
        product: { category: { name: "Makanan" } }
      }
    ]
  }], [
    {
      created_at: "2026-11-12T04:00:00.000Z",
      quantity: 1,
      amount: 11000,
      order_item: {
        id: 102,
        product_name: "Roti",
        price: 10000,
        subtotal: 20000,
        order: {
          id: 11,
          payment_method_title: "QRIS",
          subtotal: 30000,
          tax: 3150,
          additional_fee: 1500,
          order_charges: [
            { charge_type: "tax", charge_title: "PPN", amount: 3150 },
            { charge_type: "additional_fee", charge_title: "Biaya Service", amount: 1500 }
          ]
        }
      }
    },
    {
      created_at: "2026-11-12T04:00:00.000Z",
      quantity: 1,
      amount: 5000,
      order_item: {
        id: 202,
        product_name: "Menu lama",
        order: {
          id: 20,
          created_at: "2026-11-10T03:00:00.000Z",
          customer_name: "Pelanggan lama",
          order_type: "Take Away",
          payment_method_title: "Tunai"
        }
      }
    }
  ], "2026-11-11", "2026-11-12");

  assert.deepEqual(report.transactionRows.map(row => [
    row.date,
    row.itemName,
    row.grossSales,
    row.refundAmount,
    row.netSales,
    row.additionalFee,
    row.tax,
    row.totalAmount
  ]), [
    ["2026-11-11", "Kopi Susu", 10000, 0, 10000, 500, 1050, 11550],
    ["2026-11-11", "Roti", 20000, 0, 20000, 1000, 2100, 23100],
    ["2026-11-12", "Roti", 0, 11000, -10000, -322.58, -677.42, -11000],
    ["2026-11-12", "Menu lama", 0, 5000, 0, 0, 0, -5000]
  ]);
});

test("bookkeeping keeps promotion discounts in sales rows and refunds net item value", () => {
  const report = buildBookkeepingReport([{
    id: 21,
    created_at: "2026-11-11T03:00:00.000Z",
    customer_name: "Pelanggan",
    order_type: "Dine In",
    payment_method_title: "QRIS",
    subtotal: 10000,
    discount_amount: 1000,
    tax: 900,
    additional_fee: 0,
    total: 9900,
    order_charges: [{ charge_type: "tax", charge_title: "PPN", amount: 900 }],
    order_items: [{
      id: 210,
      product_id: 7,
      product_name: "Kopi",
      quantity: 2,
      price: 5000,
      subtotal: 9000,
      discount_amount: 1000
    }]
  }], [{
    created_at: "2026-11-11T04:00:00.000Z",
    quantity: 1,
    amount: 4950,
    order_item: {
      id: 210,
      product_id: 7,
      product_name: "Kopi",
      quantity: 2,
      price: 5000,
      subtotal: 9000,
      order: {
        id: 21,
        customer_name: "Pelanggan",
        order_type: "Dine In",
        payment_method_title: "QRIS",
        subtotal: 10000,
        discount_amount: 1000,
        tax: 900,
        additional_fee: 0,
        order_charges: [{ charge_type: "tax", charge_title: "PPN", amount: 900 }]
      }
    }
  }], "2026-11-11", "2026-11-11");

  assert.deepEqual(report.transactionRows.map(row => [
    row.grossSales,
    row.discount,
    row.netSales,
    row.tax,
    row.totalAmount
  ]), [
    [10000, 1000, 9000, 900, 9900],
    [0, 0, -4500, -450, -4950]
  ]);
  assert.equal(report.days[0].discount, 1000);
  assert.equal(report.totals.discount, 1000);
});
