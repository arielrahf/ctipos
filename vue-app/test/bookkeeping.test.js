import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildBookkeepingSalesSummary,
  buildBookkeepingSalesTypeRows,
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
  assert.equal(getJakartaDate("invalid timestamp"), "");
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
      netSalesBeforeRefund: 33000,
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
      netSalesBeforeRefund: 11000,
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
    grossItemSalesAmount: 41000,
    netItemSalesBeforeRefundAmount: 41000,
    refundAmount: 15000,
    refundTaxDetails: [],
    refundTaxAmount: 0,
    refundTaxServiceAmount: 0,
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
    netSalesBeforeRefund: 44000,
    netSales: 27500
  });
  assert.deepEqual(report.paymentRows.map(row => [
    row.title,
    row.grossAmount,
    row.netAmountBeforeRefund,
    row.refundAmount,
    row.netAmount
  ]), [
    ["QRIS", 11000, 11000, 0, 11000],
    ["Tunai", 33000, 33000, 16500, 16500]
  ]);
});

test("bookkeeping groups category sales by menu group instead of subcategory", () => {
  const foodItem = {
    product_id: 1,
    product_name: "Roti",
    quantity: 1,
    price: 90,
    subtotal: 90,
    discount_amount: 10,
    product: { category: { name: "Bakery", menu_group: "Makanan" } }
  };
  const report = buildBookkeepingReport([{
    id: 1,
    created_at: "2026-11-11T03:00:00.000Z",
    subtotal: 365,
    tax: 36.5,
    total: 401.5,
    order_items: [
      foodItem,
      {
        product_id: 2,
        product_name: "Cake",
        quantity: 1,
        price: 200,
        subtotal: 200,
        product: { category: { name: "Dessert", menu_group: "Makanan" } }
      },
      {
        product_id: 3,
        product_name: "Kopi",
        quantity: 1,
        price: 50,
        subtotal: 50,
        product: { category: { name: "Kopi", menu_group: "Minuman" } }
      },
      {
        product_id: 4,
        product_name: "Menu Lama",
        quantity: 1,
        price: 25,
        subtotal: 25,
        product: { category: { name: "Lainnya" } }
      }
    ]
  }], [{
    created_at: "2026-11-11T04:00:00.000Z",
    quantity: 1,
    amount: 90,
    order_item: {
      ...foodItem,
      order: {
        subtotal: 365,
        discount_amount: 0,
        tax: 36.5,
        additional_fee: 0
      }
    }
  }], "2026-11-11", "2026-11-11");

  assert.deepEqual(report.categorySalesRows, [
    {
      menuGroup: "Makanan",
      netItemsSold: 1,
      grossSales: 329,
      refundAmount: 90,
      netSalesBeforeRefund: 290,
      netSales: 200,
      taxAmounts: [29]
    },
    {
      menuGroup: "Minuman",
      netItemsSold: 1,
      grossSales: 55,
      refundAmount: 0,
      netSalesBeforeRefund: 50,
      netSales: 50,
      taxAmounts: [5]
    },
    {
      menuGroup: "Tidak diketahui",
      netItemsSold: 1,
      grossSales: 27.5,
      refundAmount: 0,
      netSalesBeforeRefund: 25,
      netSales: 25,
      taxAmounts: [2.5]
    }
  ]);
  assert.equal(
    report.categorySalesRows.reduce((total, row) => total + row.netItemsSold, 0),
    report.totals.quantitySold - report.totals.quantityRefunded
  );
});

test("bookkeeping counts net items by menu group instead of subcategory", () => {
  const report = buildBookkeepingReport([
    {
      id: 1,
      created_at: "2026-11-11T03:00:00.000Z",
      order_items: [
        {
          product_id: 1,
          product_name: "Roti",
          quantity: 2,
          price: 90,
          subtotal: 180,
          product: { category: { name: "Bakery", menu_group: "Makanan" } }
        },
        {
          product_id: 2,
          product_name: "Cake",
          quantity: 3,
          price: 200,
          subtotal: 600,
          product: { category: { name: "Dessert", menu_group: "Makanan" } }
        }
      ]
    },
    {
      id: 2,
      created_at: "2026-11-11T04:00:00.000Z",
      order_items: [
        {
          product_id: 3,
          product_name: "Roti",
          quantity: 1,
          price: 90,
          subtotal: 90,
          product: { category: { name: "Bakery", menu_group: "Makanan" } }
        },
        {
          product_id: 4,
          product_name: "Kopi",
          quantity: 2,
          price: 50,
          subtotal: 100,
          product: { category: { name: "Kopi", menu_group: "Minuman" } }
        }
      ]
    }
  ], [], "2026-11-11", "2026-11-11");

  assert.deepEqual(
    report.categorySalesRows.map(row => [row.menuGroup, row.netItemsSold]),
    [["Makanan", 6], ["Minuman", 2]]
  );
  assert.equal(
    report.categorySalesRows.reduce((total, row) => total + row.netItemsSold, 0),
    8
  );
});

test("bookkeeping reports manually created Kasir menu groups", () => {
  const report = buildBookkeepingReport([{
    id: 8,
    created_at: "2026-11-11T03:00:00.000Z",
    subtotal: 100,
    total: 100,
    order_items: [{
      product_id: 8,
      product_name: "Paket Kopi Roti",
      quantity: 1,
      price: 100,
      subtotal: 100,
      product: { menu_group: "Bundling" }
    }]
  }], [], "2026-11-11", "2026-11-11");

  assert.equal(
    report.categorySalesRows.find(row => row.menuGroup === "Bundling")?.netSales,
    100
  );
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

  assert.deepEqual(report.days.map(day => [
    day.grossSales,
    day.refundAmount,
    day.netSalesBeforeRefund,
    day.netSales
  ]), [
    [40425, 0, 35000, 35000],
    [23000, 23000, 20000, 0]
  ]);
  assert.deepEqual(report.totals, {
    orderCount: 2,
    quantitySold: 3,
    quantityRefunded: 2,
    grossSales: 63425,
    discount: 0,
    refundAmount: 23000,
    netSalesBeforeRefund: 55000,
    netSales: 35000
  });
  assert.deepEqual(report.paymentRows.map(row => [
    row.grossAmount,
    row.netAmountBeforeRefund,
    row.refundAmount,
    row.netAmount
  ]), [
    [63425, 55000, 23000, 35000]
  ]);
  assert.deepEqual(report.taxColumns.map(charge => charge.title), ["PPN", "Tax Service"]);
  assert.deepEqual(report.taxRows.map(row => [row.date, ...row.amounts, row.total]), [
    ["2026-11-11", 3675, 1750, 5425],
    ["2026-11-12", 0, 0, 0]
  ]);
  assert.deepEqual(report.taxRows.map(row => [
    row.date,
    ...row.amountsBeforeRefund,
    row.totalBeforeRefund
  ]), [
    ["2026-11-11", 3675, 1750, 5425],
    ["2026-11-12", 2000, 1000, 3000]
  ]);
  assert.deepEqual(report.taxTotalsBeforeRefund, [5675, 2750]);
  assert.equal(report.taxGrandTotalBeforeRefund, 8425);
  assert.deepEqual(report.taxTotals, [3675, 1750]);
  assert.equal(report.taxGrandTotal, 5425);
  const tea = report.itemRows.find(item => item.name === "Teh");
  assert.equal(tea.grossItemSalesAmount, 22000);
  assert.equal(tea.netItemSalesBeforeRefundAmount, 20000);
  assert.equal(tea.refundAmount, 20000);
  assert.equal(tea.refundTaxAmount, 2000);
  assert.equal(tea.refundTaxServiceAmount, 1000);
  assert.deepEqual(tea.refundTaxDetails.map(({ title, amount }) => [title, amount]), [
    ["PPN", 2000],
    ["Tax Service", 1000]
  ]);
  assert.equal(tea.netItemSalesAmount, 0);
});

test("bookkeeping tax breakdowns are allocated by item, category, day, and payment after refunds", () => {
  const orderCharges = [
    { charge_type: "tax", charge_title: "PPN", amount: 40 },
    { charge_type: "additional_fee", charge_title: "Tax Service", amount: 20 }
  ];
  const foodItem = {
    id: 101,
    product_id: 1,
    product_name: "Makanan",
    quantity: 1,
    price: 100,
    subtotal: 100,
    product: { menu_group: "Makanan", category: { name: "Makanan", menu_group: "Makanan" } }
  };
  const drinkItem = {
    id: 102,
    product_id: 2,
    product_name: "Minuman",
    quantity: 1,
    price: 300,
    subtotal: 300,
    product: { menu_group: "Minuman", category: { name: "Minuman", menu_group: "Minuman" } }
  };
  const report = buildBookkeepingReport([{
    id: 1,
    created_at: "2026-11-11T03:00:00.000Z",
    payment_method_title: "QRIS",
    subtotal: 400,
    tax: 40,
    additional_fee: 20,
    total: 460,
    order_charges: orderCharges,
    order_items: [foodItem, drinkItem]
  }], [{
    created_at: "2026-11-12T03:00:00.000Z",
    quantity: 1,
    amount: 115,
    order_item: {
      ...foodItem,
      order: {
        payment_method_title: "QRIS",
        subtotal: 400,
        tax: 40,
        additional_fee: 20,
        order_charges: orderCharges
      }
    }
  }], "2026-11-11", "2026-11-12");

  assert.deepEqual(report.taxColumns.map(column => column.title), ["PPN", "Tax Service"]);
  assert.deepEqual(report.categorySalesRows.map(row => [row.menuGroup, row.taxAmounts]), [
    ["Makanan", [0, 0]],
    ["Minuman", [30, 15]]
  ]);
  assert.deepEqual(report.itemRows.map(row => [row.name, row.taxAmounts]), [
    ["Makanan", [0, 0]],
    ["Minuman", [30, 15]]
  ]);
  assert.deepEqual(report.taxRows.map(row => [row.date, row.amounts]), [
    ["2026-11-11", [40, 20]],
    ["2026-11-12", [-10, -5]]
  ]);
  assert.deepEqual(report.paymentRows.map(row => [row.title, row.taxAmounts]), [
    ["QRIS", [30, 15]]
  ]);
  assert.deepEqual(report.taxTotals, [30, 15]);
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
  assert.equal(report.itemRows[0].grossItemSalesAmount, 10900);
  assert.equal(report.itemRows[0].netItemSalesBeforeRefundAmount, 9000);
  assert.equal(report.itemRows[0].refundAmount, 4500);
  assert.equal(report.itemRows[0].refundTaxAmount, 450);
  assert.equal(report.itemRows[0].refundTaxServiceAmount, 0);
  assert.deepEqual(report.itemRows[0].refundTaxDetails.map(({ title, amount }) => [title, amount]), [
    ["PPN", 450]
  ]);
  assert.equal(report.itemRows[0].netItemSalesAmount, 4500);
  assert.deepEqual(
    buildBookkeepingSalesSummary(report)
      .filter(row => ["Penjualan Kotor", "Penjualan Bersih"].includes(row.label))
      .map(({ label, amount }) => [label, amount]),
    [
      ["Penjualan Kotor", 10000],
      ["Penjualan Bersih", 4500]
    ]
  );
  assert.deepEqual(
    buildBookkeepingSalesSummary(report)
      .filter(row => row.refundChargeType === "tax")
      .map(({ label, amount }) => [label, amount]),
    [["PPN", 450]]
  );
});

test("bookkeeping groups sales by order type and counts each order once", () => {
  const rows = buildBookkeepingSalesTypeRows([
    {
      orderId: 1,
      orderType: "Dine In",
      grossSales: 300,
      discount: 10,
      netSales: 290,
      totalAmount: 330
    },
    {
      orderId: 1,
      orderType: "Dine In",
      grossSales: 200,
      discount: 20,
      netSales: 180,
      totalAmount: 210
    },
    {
      orderId: 1,
      orderType: "Dine In",
      refundAmount: 50,
      netSales: -40,
      totalAmount: -50
    },
    {
      orderId: 2,
      orderType: "Take Away",
      grossSales: 100,
      netSales: 100,
      totalAmount: 110
    }
  ]);

  assert.deepEqual(rows, [
    {
      title: "Dine In",
      grossSales: 500,
      discount: 30,
      refundAmount: 50,
      netSales: 430,
      totalAmount: 490,
      orderCount: 1
    },
    {
      title: "Take Away",
      grossSales: 100,
      discount: 0,
      refundAmount: 0,
      netSales: 100,
      totalAmount: 110,
      orderCount: 1
    }
  ]);
});

test("bookkeeping sales summary uses menu prices and keeps tax and additional fee separate", () => {
  const report = buildBookkeepingReport([{
    id: 41,
    created_at: "2026-12-09T03:00:00.000Z",
    subtotal: 202000,
    discount_amount: 0,
    tax: 21210,
    additional_fee: 10100,
    total: 233310,
    order_charges: [
      { charge_type: "tax", charge_title: "PPN", amount: 21210 },
      { charge_type: "additional_fee", charge_title: "Tax Service", amount: 10100 }
    ],
    payment_method_title: "QRIS",
    order_items: [{
      id: 410,
      product_id: 1,
      product_name: "Kopi",
      quantity: 1,
      price: 202000,
      subtotal: 202000
    }]
  }], [], "2026-12-09", "2026-12-09");

  const summary = buildBookkeepingSalesSummary(report);
  assert.deepEqual(summary.map(row => [row.label, row.amount]), [
    ["Penjualan Kotor", 202000],
    ["Diskon/Promo", 0],
    ["Refund Bersih (nilai item)", 0],
    ["Penjualan Bersih", 202000],
    ["Biaya Tambahan", 10100],
    ["Pajak", 21210],
    ["Total Terkumpul", 233310]
  ]);
  assert.equal(summary.some(row => row.refundChargeType), false);
});

test("bookkeeping sales summary breaks refunded tax and additional fees down by charge", () => {
  const order = {
    id: 51,
    created_at: "2026-12-09T03:00:00.000Z",
    subtotal: 20000,
    discount_amount: 0,
    tax: 2000,
    additional_fee: 4000,
    total: 26000,
    order_charges: [
      { charge_type: "tax", charge_title: "PPN", amount: 2000 },
      { charge_type: "additional_fee", charge_title: "Tax Service", amount: 2000 },
      { charge_type: "additional_fee", charge_title: "Biaya Kemasan", amount: 2000 }
    ],
    payment_method_title: "QRIS",
    order_items: [{
      id: 510,
      product_id: 1,
      product_name: "Kopi",
      quantity: 2,
      price: 10000,
      subtotal: 20000
    }]
  };
  const report = buildBookkeepingReport([order], [{
    created_at: "2026-12-09T04:00:00.000Z",
    quantity: 1,
    amount: 13000,
    order_item: {
      ...order.order_items[0],
      order: { ...order, order_items: undefined }
    }
  }], "2026-12-09", "2026-12-09");

  assert.deepEqual(
    buildBookkeepingSalesSummary(report)
      .filter(row => row.refundChargeType)
      .map(({ label, amount, refundChargeType }) => [refundChargeType, label, amount]),
    [
        ["tax", "PPN", 1000],
        ["additional_fee", "Tax Service", 1000],
        ["additional_fee", "Biaya Kemasan", 1000]
    ]
  );
});
