const JAKARTA_TIME_ZONE = "Asia/Jakarta";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateText(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function shiftDate(value, days) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

export function getJakartaDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: JAKARTA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function getBookkeepingDateRange(startDate, endDate) {
  if (
    !isValidDateText(startDate) ||
    !isValidDateText(endDate) ||
    startDate > endDate
  ) {
    throw new Error("Pilih rentang tanggal yang valid.");
  }

  const dates = [];
  for (let date = startDate; date <= endDate; date = shiftDate(date, 1)) {
    dates.push(date);
  }

  return {
    start: new Date(`${startDate}T00:00:00+07:00`).toISOString(),
    end: new Date(`${shiftDate(endDate, 1)}T00:00:00+07:00`).toISOString(),
    dates
  };
}

export function getBookkeepingMonthDateRange(year, month) {
  if (
    !Number.isInteger(year) ||
    year < 2000 ||
    year > 9999 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12
  ) {
    throw new Error("Pilih tahun dan bulan yang valid.");
  }
  const monthText = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    startDate: `${year}-${monthText}-01`,
    endDate: `${year}-${monthText}-${String(lastDay).padStart(2, "0")}`
  };
}

export function getBookkeepingRefundTaxColumnTitles(taxColumns) {
  const getTitles = type => [...new Set(
    (Array.isArray(taxColumns) ? taxColumns : [])
      .filter(column => column.type === type)
      .map(column => String(column.title || "").trim())
      .filter(Boolean)
  )].join(" / ");
  return {
    tax: getTitles("tax") || "Pajak",
    additionalFee: getTitles("additional_fee") || "Biaya Tambahan"
  };
}

export function buildBookkeepingSalesTypeRows(transactionRows) {
  const rows = new Map();
  for (const transaction of Array.isArray(transactionRows) ? transactionRows : []) {
    const title = String(transaction.orderType || "").trim() || "Tidak diketahui";
    if (!rows.has(title)) {
      rows.set(title, {
        title,
        orderIds: new Set(),
        grossSales: 0,
        discount: 0,
        refundAmount: 0,
        netSales: 0,
        totalAmount: 0
      });
    }
    const row = rows.get(title);
    if (transaction.orderId !== null && transaction.orderId !== undefined) {
      row.orderIds.add(String(transaction.orderId));
    }
    row.grossSales += numberValue(transaction.grossSales);
    row.discount += numberValue(transaction.discount);
    row.refundAmount += numberValue(transaction.refundAmount);
    row.netSales += numberValue(transaction.netSales);
    row.totalAmount += numberValue(transaction.totalAmount);
  }
  return [...rows.values()]
    .map(({ orderIds, ...row }) => ({ ...row, orderCount: orderIds.size }))
    .sort((left, right) => left.title.localeCompare(right.title, "id"));
}

export function buildBookkeepingSalesSummary(report) {
  const transactionRows = Array.isArray(report?.transactionRows)
    ? report.transactionRows
    : [];
  const taxAmount = transactionRows.reduce(
    (total, row) => total + numberValue(row.tax),
    0
  );
  const additionalFeeAmount = transactionRows.reduce(
    (total, row) => total + numberValue(row.additionalFee),
    0
  );
  const grossSales = transactionRows.reduce(
    (total, row) => total + numberValue(row.grossSales),
    0
  );
  const netSales = (Array.isArray(report?.itemRows) ? report.itemRows : [])
    .reduce((total, item) => total + numberValue(item.netItemSalesAmount), 0);
  const netRefundAmount = (Array.isArray(report?.itemRows) ? report.itemRows : [])
    .reduce((total, item) => total + numberValue(item.refundAmount), 0);
  const totalCollected = (Array.isArray(report?.paymentRows) ? report.paymentRows : [])
    .reduce((total, payment) =>
      total + numberValue(payment.grossAmount) - numberValue(payment.refundAmount), 0);
  const refundChargeMap = new Map();
  if (netRefundAmount > 0) {
    for (const item of Array.isArray(report?.itemRows) ? report.itemRows : []) {
      for (const detail of Array.isArray(item.refundTaxDetails) ? item.refundTaxDetails : []) {
        if (
          !["tax", "additional_fee"].includes(detail.type) ||
          numberValue(detail.amount) <= 0
        ) continue;
        const key = `${detail.type}:${detail.key}`;
        const row = refundChargeMap.get(key) || {
          label: detail.title,
          amount: 0,
          refundChargeType: detail.type
        };
        row.amount += numberValue(detail.amount);
        refundChargeMap.set(key, row);
      }
    }
  }
  const refundChargeRows = [...refundChargeMap.values()];

  return [
    { label: "Penjualan Kotor", amount: grossSales },
    { label: "Diskon/Promo", amount: numberValue(report?.totals?.discount) },
    { label: "Refund Bersih (nilai item)", amount: netRefundAmount },
    ...refundChargeRows,
    { label: "Penjualan Bersih", amount: netSales, emphasis: true },
    { label: "Biaya Tambahan", amount: additionalFeeAmount },
    { label: "Pajak", amount: taxAmount },
    { label: "Total Terkumpul", amount: totalCollected, emphasis: true }
  ];
}

export function buildBookkeepingMonthlyReport(orders, refunds, year, month) {
  const { startDate, endDate } = getBookkeepingMonthDateRange(year, month);
  const monthKey = startDate.slice(0, 7);
  const inMonth = rows => (Array.isArray(rows) ? rows : []).filter(row =>
    timestampDate(row.created_at).slice(0, 7) === monthKey
  );
  return buildBookkeepingReport(
    inMonth(orders),
    inMonth(refunds),
    startDate,
    endDate
  );
}

function jakartaDateFromTimestamp(value) {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? "" : getJakartaDate(timestamp);
}

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function itemNetUnitValue(item) {
  const quantity = Math.max(0, Math.trunc(numberValue(item.quantity)));
  const subtotal = Number(item.subtotal);
  if (
    quantity > 0 &&
    item.subtotal !== null &&
    item.subtotal !== undefined &&
    item.subtotal !== "" &&
    Number.isFinite(subtotal)
  ) {
    return Math.max(0, subtotal) / quantity;
  }
  return Math.max(0, numberValue(item.price));
}

function relationValue(value) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

function productDetails(item) {
  const product = relationValue(item.product || item.products);
  const category = relationValue(product?.category || product?.categories);
  const menuGroup = String(category?.menu_group || product?.menu_group || "").trim();
  return {
    id: item.product_id || product?.id || "",
    name: String(item.product_name || product?.name || "").trim(),
    sku: String(product?.sku || "").trim(),
    category: String(category?.name || "").trim() || "Tidak diketahui",
    menuGroup: menuGroup || "Tidak diketahui"
  };
}

function normalizePaymentKey(title) {
  return String(title || "").trim().toLocaleLowerCase("id-ID") ||
    "metode tidak diketahui";
}

function timestampDate(value) {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? "" : getJakartaDate(timestamp);
}

function moneyCents(value) {
  return Math.round(numberValue(value) * 100);
}

function allocateAmount(total, weights) {
  const totalCents = moneyCents(total);
  const weightTotal = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
  if (!weights.length) return [];
  if (weightTotal <= 0) return weights.map(() => 0);

  const parts = weights.map(weight => {
    const exactCents = totalCents * Math.max(0, weight) / weightTotal;
    const baseCents = Math.floor(exactCents);
    return { baseCents, remainder: exactCents - baseCents };
  });
  let remainingCents = totalCents - parts.reduce((sum, part) => sum + part.baseCents, 0);
  const allocationOrder = parts
    .map((part, index) => ({ index, remainder: part.remainder }))
    .sort((left, right) => right.remainder - left.remainder);
  for (let index = 0; index < remainingCents; index += 1) {
    parts[allocationOrder[index].index].baseCents += 1;
  }
  return parts.map(part => part.baseCents / 100);
}

function taxServiceAmount(charges) {
  return (Array.isArray(charges) ? charges : []).reduce((total, charge) => {
    const type = String(charge?.charge_type || "").trim().toLocaleLowerCase("id-ID");
    const title = String(charge?.charge_title || charge?.title || "")
      .trim()
      .toLocaleLowerCase("id-ID");
    return type !== "tax" && title === "tax service"
      ? total + Math.max(0, numberValue(charge.amount))
      : total;
  }, 0);
}

function taxRecapCharges(order) {
  const grouped = new Map();
  for (const charge of Array.isArray(order.order_charges) ? order.order_charges : []) {
    const type = String(charge?.charge_type || "").trim().toLocaleLowerCase("id-ID");
    const title = String(charge?.charge_title || charge?.title || "").trim();
    const normalizedTitle = title.toLocaleLowerCase("id-ID");
    if (type !== "tax" && normalizedTitle !== "tax service") continue;
    const label = title || (type === "tax" ? "Pajak" : "Tax Service");
    const key = label.toLocaleLowerCase("id-ID");
    const current = grouped.get(key) || {
      key,
      title: label,
      type,
      amount: 0
    };
    current.amount += Math.max(0, numberValue(charge.amount));
    if (type === "tax") current.type = "tax";
    grouped.set(key, current);
  }

  const charges = [...grouped.values()];
  const recordedTax = Math.max(0, numberValue(order.tax));
  const listedTax = charges
    .filter(charge => charge.type === "tax")
    .reduce((total, charge) => total + charge.amount, 0);
  const unlistedTax = Math.max(0, recordedTax - listedTax);
  if (unlistedTax > 0) {
    const key = "pajak";
    const fallback = grouped.get(key);
    if (fallback) fallback.amount += unlistedTax;
    else charges.unshift({ key, title: "Pajak", type: "tax", amount: unlistedTax });
  }
  if (!charges.length && recordedTax > 0) {
    charges.push({ key: "pajak", title: "Pajak", type: "tax", amount: recordedTax });
  }
  return charges;
}

function refundChargeAmounts(refundAmount, refundedItemValue, allocatedTax, allocatedFee, allocatedTaxService) {
  const chargeTotal = allocatedTax + allocatedFee;
  const refundedCharges = Math.min(
    chargeTotal,
    Math.max(0, refundAmount - refundedItemValue)
  );
  const tax = chargeTotal > 0
    ? Math.round(refundedCharges * allocatedTax / chargeTotal * 100) / 100
    : 0;
  const fee = Math.round((refundedCharges - tax) * 100) / 100;
  const taxServiceShare = allocatedFee > 0
    ? Math.min(1, Math.max(0, allocatedTaxService / allocatedFee))
    : 0;
  const taxService = Math.min(
    allocatedTaxService,
    Math.round(fee * taxServiceShare * 100) / 100
  );
  return { tax, fee, taxService, charges: refundedCharges };
}

function allocateItemCharge(total, itemSubtotal, orderSubtotal) {
  if (orderSubtotal <= 0 || itemSubtotal <= 0) return 0;
  const share = Math.min(1, itemSubtotal / orderSubtotal);
  return Math.round(Math.max(0, numberValue(total)) * share * 100) / 100;
}

function addItemRow(items, item, {
  sold = 0,
  refunded = 0,
  grossAmount = 0,
  discountAmount = 0,
  taxAmount = 0,
  taxDetails = [],
  refundedItemValue = 0,
  refundTaxDetails = [],
  soldOrderId
} = {}) {
  const details = productDetails(item);
  if (!details.name) return;
  const key = details.id ? `id:${details.id}` : `name:${details.name.toLocaleLowerCase("id-ID")}`;
  const current = items.get(key) || {
    ...details,
    quantitySold: 0,
    quantityRefunded: 0,
    grossItemSalesAmount: 0,
    discountAmount: 0,
    taxAmount: 0,
    refundAmount: 0,
    taxAmounts: new Map(),
    refundTaxAmounts: new Map(),
    soldOrderIds: new Set()
  };
  current.quantitySold += sold;
  current.quantityRefunded += refunded;
  current.grossItemSalesAmount += grossAmount;
  current.discountAmount += discountAmount;
  current.taxAmount += taxAmount;
  current.refundAmount += refundedItemValue;
  if (soldOrderId !== undefined) current.soldOrderIds.add(soldOrderId);
  for (const detail of taxDetails) {
    if (!detail?.key) continue;
    current.taxAmounts.set(
      detail.key,
      (current.taxAmounts.get(detail.key) || 0) + numberValue(detail.amount)
    );
  }
  for (const detail of refundTaxDetails) {
    if (detail.amount <= 0) continue;
    const currentDetail = current.refundTaxAmounts.get(detail.key) || {
      key: detail.key,
      title: detail.title,
      type: detail.type,
      amount: 0
    };
    currentDetail.amount += detail.amount;
    current.refundTaxAmounts.set(detail.key, currentDetail);
  }
  if (current.category === "Tidak diketahui" && details.category !== "Tidak diketahui") {
    current.category = details.category;
  }
  if (current.menuGroup === "Tidak diketahui" && details.menuGroup !== "Tidak diketahui") {
    current.menuGroup = details.menuGroup;
  }
  if (!current.sku && details.sku) current.sku = details.sku;
  items.set(key, current);
}

function sumTaxAmounts(items, taxColumns) {
  return taxColumns.map(column =>
    items.reduce(
      (total, item) => total + (item.taxAmounts.get(column.key) || 0),
      0
    )
  );
}

export function buildBookkeepingReport(orders, refunds, startDate, endDate) {
  const { dates } = getBookkeepingDateRange(startDate, endDate);
  const dateSet = new Set(dates);
  const dailyByDate = new Map(dates.map(date => [date, {
    date,
    orderCount: 0,
    quantitySold: 0,
    quantityRefunded: 0,
    grossSales: 0,
    discount: 0,
    refundAmount: 0,
    netSalesBeforeRefund: 0,
    netSales: 0
  }]));
  const items = new Map();
  const payments = new Map();
  const taxColumnMap = new Map();
  const taxAmountsByDate = new Map(dates.map(date => [date, new Map()]));
  const taxAmountsBeforeRefundByDate = new Map(dates.map(date => [date, new Map()]));
  const taxAmountsByPayment = new Map();
  const addTaxAmount = (
    date,
    charge,
    amount,
    beforeRefund = false,
    paymentMethodTitle = ""
  ) => {
    if (!dateSet.has(date)) return;
    if (!taxColumnMap.has(charge.key)) {
      taxColumnMap.set(charge.key, {
        key: charge.key,
        title: charge.title,
        type: charge.type
      });
    }
    const dailyTaxes = taxAmountsByDate.get(date);
    dailyTaxes.set(charge.key, (dailyTaxes.get(charge.key) || 0) + amount);
    const paymentKey = normalizePaymentKey(paymentMethodTitle);
    if (!taxAmountsByPayment.has(paymentKey)) {
      taxAmountsByPayment.set(paymentKey, new Map());
    }
    const paymentTaxes = taxAmountsByPayment.get(paymentKey);
    paymentTaxes.set(charge.key, (paymentTaxes.get(charge.key) || 0) + amount);
    if (beforeRefund) {
      const dailyTaxesBeforeRefund = taxAmountsBeforeRefundByDate.get(date);
      dailyTaxesBeforeRefund.set(
        charge.key,
        (dailyTaxesBeforeRefund.get(charge.key) || 0) + amount
      );
    }
  };

  const paymentFor = title => {
    const name = String(title || "").trim() || "Metode tidak diketahui";
    const key = normalizePaymentKey(name);
    if (!payments.has(key)) {
      payments.set(key, {
        title: name,
        grossAmount: 0,
        refundAmount: 0,
        netAmount: 0
      });
    }
    return payments.get(key);
  };

  for (const order of Array.isArray(orders) ? orders : []) {
    const date = jakartaDateFromTimestamp(order.created_at);
    const daily = dailyByDate.get(date);
    if (!daily || !dateSet.has(date)) continue;

    const total = numberValue(order.total);
    daily.orderCount += 1;
    daily.grossSales += total;
    daily.discount += Math.max(0, numberValue(order.discount_amount));
    paymentFor(order.payment_method_title).grossAmount += total;

    for (const item of Array.isArray(order.order_items) ? order.order_items : []) {
      const quantity = Math.max(0, Math.trunc(numberValue(item.quantity)));
      const subtotal = Number(item.subtotal);
      const amount = Number.isFinite(subtotal)
        ? subtotal
        : numberValue(item.price) * quantity;
      const discountAmount = Math.max(0, numberValue(item.discount_amount));
      daily.quantitySold += quantity;
      addItemRow(items, item, {
        sold: quantity,
        grossAmount: amount + discountAmount,
        discountAmount
      });
    }
  }

  for (const refund of Array.isArray(refunds) ? refunds : []) {
    const date = jakartaDateFromTimestamp(refund.created_at);
    const daily = dailyByDate.get(date);
    if (!daily || !dateSet.has(date)) continue;

    const quantity = Math.max(0, Math.trunc(numberValue(refund.quantity)));
    const amount = Math.max(0, numberValue(refund.amount));
    const item = refund.order_item || refund.orderItem || refund;
    const order = relationValue(item.order || item.orders);
    const unitPrice = itemNetUnitValue(item);
    const refundedItemValue = Math.min(amount, unitPrice * quantity);
    daily.quantityRefunded += quantity;
    daily.refundAmount += amount;
    paymentFor(order?.payment_method_title || refund.payment_method_title).refundAmount += amount;
    addItemRow(items, item, {
      refunded: quantity,
      refundedItemValue
    });
  }

  const days = [...dailyByDate.values()];
  const paymentRows = [...payments.values()]
    .map(payment => ({
      ...payment,
      netAmount: payment.grossAmount - payment.refundAmount
    }))
    .sort((left, right) => left.title.localeCompare(right.title, "id"));

  const transactionRows = [];
  for (const order of Array.isArray(orders) ? orders : []) {
    const orderDate = timestampDate(order.created_at);
    if (!dateSet.has(orderDate)) continue;

    const orderItems = Array.isArray(order.order_items) ? order.order_items : [];
    const weights = orderItems.map(item => Math.max(0, numberValue(item.subtotal)));
    const taxByItem = allocateAmount(order.tax, weights);
    const feeByItem = allocateAmount(order.additional_fee, weights);
    const taxServiceByItem = allocateAmount(taxServiceAmount(order.order_charges), weights);
    const recapCharges = taxRecapCharges(order).map(charge => ({
      ...charge,
      itemAmounts: allocateAmount(charge.amount, weights)
    }));

    orderItems.forEach((item, index) => {
      const details = productDetails(item);
      if (!details.name) return;
      const allocatedTax = taxByItem[index] || 0;
      const allocatedFee = feeByItem[index] || 0;
      const allocatedTaxService = taxServiceByItem[index] || 0;
      const itemRecapCharges = recapCharges.map(charge => ({
        key: charge.key,
        title: charge.title,
        type: charge.type,
        amount: charge.itemAmounts[index] || 0
      }));
      const originalItemValue = Math.max(0, numberValue(item.subtotal));
      const itemDiscount = Math.max(0, numberValue(item.discount_amount));
      const grossItemValue = originalItemValue + itemDiscount;
      addItemRow(items, item, {
        taxAmount: allocatedTax,
        taxDetails: itemRecapCharges,
        soldOrderId: order.id ?? order
      });
      itemRecapCharges.forEach((charge, chargeIndex) => {
        addTaxAmount(
          orderDate,
          charge,
          charge.amount,
          true,
          order.payment_method_title
        );
      });

      transactionRows.push({
        date: orderDate,
        time: order.created_at,
        grossSales: grossItemValue,
        discount: itemDiscount,
        refundAmount: 0,
        netSales: originalItemValue,
        additionalFee: allocatedFee,
        tax: allocatedTax,
        taxService: allocatedTaxService,
        totalAmount: originalItemValue + allocatedFee + allocatedTax,
        note: String(item.notes || "").trim(),
        customerName: String(order.customer_name || "").trim(),
        orderType: String(order.order_type || "").trim(),
        category: details.category,
        itemName: details.name,
        itemQuantity: Math.max(0, Math.trunc(numberValue(item.quantity))),
        paymentMethod: String(order.payment_method_title || "").trim(),
        orderId: order.id
      });
    });
  }

  for (const refund of Array.isArray(refunds) ? refunds : []) {
    const item = relationValue(refund.order_item || refund.orderItem);
    const order = relationValue(item?.order || item?.orders);
    if (!item || !order) continue;
    const refundDate = timestampDate(refund.created_at);
    if (!dateSet.has(refundDate)) continue;
    const details = productDetails(item);
    if (!details.name) continue;
    const amount = Math.max(0, numberValue(refund.amount));
    const orderSubtotal = Math.max(
      0,
      numberValue(order.subtotal) - numberValue(order.discount_amount)
    );
    const itemSubtotal = Math.max(0, numberValue(item.subtotal));
    const allocatedTax = allocateItemCharge(order.tax, itemSubtotal, orderSubtotal);
    const allocatedFee = allocateItemCharge(order.additional_fee, itemSubtotal, orderSubtotal);
    const allocatedTaxService = allocateItemCharge(
      taxServiceAmount(order.order_charges),
      itemSubtotal,
      orderSubtotal
    );
    const refundQuantity = Math.max(0, Math.trunc(numberValue(refund.quantity)));
    const refundedItemValue = Math.min(
      amount,
      itemNetUnitValue(item) * refundQuantity
    );
    const refundedCharges = refundChargeAmounts(
      amount,
      refundedItemValue,
      allocatedTax,
      allocatedFee,
      allocatedTaxService
    );
    const recapCharges = taxRecapCharges(order).map(charge => ({
      ...charge,
      amount: allocateItemCharge(charge.amount, itemSubtotal, orderSubtotal)
    }));
    const recapChargeAmounts = recapCharges.map(charge => charge.amount);
    const unlistedCharges = Math.max(
      0,
      allocatedTax + allocatedFee -
        recapChargeAmounts.reduce((total, value) => total + value, 0)
    );
    const feeCharges = (Array.isArray(order.order_charges) ? order.order_charges : [])
        .filter(charge =>
          String(charge?.charge_type || "").trim().toLocaleLowerCase("id-ID") === "additional_fee"
        )
        .map(charge => ({
          key: String(charge?.charge_title || charge?.title || "Biaya Tambahan")
            .trim()
            .toLocaleLowerCase("id-ID"),
          title: String(charge?.charge_title || charge?.title || "Biaya Tambahan").trim(),
          type: "additional_fee",
          amount: allocateItemCharge(charge.amount, itemSubtotal, orderSubtotal)
        }));
    const listedFeeAmount = feeCharges.reduce((total, charge) => total + charge.amount, 0);
    if (allocatedFee > listedFeeAmount) {
        feeCharges.push({
          key: "biaya tambahan",
          title: "Biaya Tambahan",
          type: "additional_fee",
          amount: allocatedFee - listedFeeAmount
        });
    }
    const refundedFeeAmounts = allocateAmount(
        refundedCharges.fee,
        feeCharges.map(charge => charge.amount)
    );
    const refundedRecapCharges = allocateAmount(
      refundedCharges.charges,
      [...recapChargeAmounts, unlistedCharges]
    );
    addItemRow(items, item, {
      taxDetails: recapCharges.map((charge, index) => ({
        ...charge,
        amount: -(refundedRecapCharges[index] || 0)
      })),
      refundTaxDetails: [
        ...recapCharges
          .map((charge, index) => ({ ...charge, amount: refundedRecapCharges[index] || 0 }))
          .filter(charge => charge.type === "tax"),
        ...feeCharges.map((charge, index) => ({
          ...charge,
          amount: refundedFeeAmounts[index] || 0
        }))
      ]
    });
    recapCharges.forEach((charge, chargeIndex) => {
      const refundAmount = refundedRecapCharges[chargeIndex] || 0;
      addTaxAmount(
        refundDate,
        charge,
        refundAmount ? -refundAmount : 0,
        false,
        order.payment_method_title
      );
    });
    transactionRows.push({
      date: refundDate,
      time: refund.created_at,
      grossSales: 0,
      discount: 0,
      refundAmount: amount,
      netSales: refundedItemValue ? -refundedItemValue : 0,
      additionalFee: refundedCharges.fee ? -refundedCharges.fee : 0,
      tax: refundedCharges.tax ? -refundedCharges.tax : 0,
      taxService: refundedCharges.taxService ? -refundedCharges.taxService : 0,
      totalAmount: -amount,
      note: String(item.notes || "").trim(),
      customerName: String(order.customer_name || "").trim(),
      orderType: String(order.order_type || "").trim(),
      category: details.category,
      itemName: details.name,
      itemQuantity: Math.max(0, Math.trunc(numberValue(refund.quantity))),
      paymentMethod: String(order.payment_method_title || "").trim(),
      orderId: order.id
    });
  }
  const taxColumns = [...taxColumnMap.values()];
  if (taxColumns.length) {
    for (const payment of paymentRows) {
      payment.taxAmounts = taxColumns.map(column =>
        taxAmountsByPayment.get(normalizePaymentKey(payment.title))?.get(column.key) || 0
      );
    }
  }
  const itemRows = [...items.values()]
    .map(item => {
      const {
        discountAmount,
        refundTaxAmounts,
        taxAmounts,
        soldOrderIds,
        ...publicItem
      } = item;
      delete publicItem.menuGroup;
      delete publicItem.taxAmount;
      const grossItemSalesAmount = publicItem.grossItemSalesAmount + item.taxAmount;
      const netItemSalesBeforeRefundAmount = publicItem.grossItemSalesAmount - discountAmount;
      const refundTaxDetails = [...refundTaxAmounts.values()];
      return {
        ...publicItem,
        ...(taxColumns.length
          ? { taxAmounts: taxColumns.map(column => taxAmounts.get(column.key) || 0) }
          : {}),
        grossItemSalesAmount,
        netItemSalesBeforeRefundAmount,
        netQuantity: publicItem.quantitySold - publicItem.quantityRefunded,
        refundTaxDetails,
        refundTaxAmount: refundTaxDetails
          .filter(detail => detail.type === "tax")
          .reduce((total, detail) => total + detail.amount, 0),
        refundTaxServiceAmount: refundTaxDetails
          .filter(detail => detail.type !== "tax")
          .reduce((total, detail) => total + detail.amount, 0),
        netItemSalesAmount: publicItem.grossItemSalesAmount - discountAmount - publicItem.refundAmount
      };
    })
    .sort((left, right) =>
      right.quantitySold - left.quantitySold ||
      left.name.localeCompare(right.name, "id")
    );
  const categoryItems = [...items.values()];
  const buildCategorySalesRow = (menuGroup, groupItems) => {
    const transactionIds = new Set(
      groupItems.flatMap(item => [...item.soldOrderIds])
    );
    const totals = groupItems.reduce((totals, item) => ({
      menuGroup,
      transactionCount: totals.transactionCount,
      grossSales: totals.grossSales + item.grossItemSalesAmount + item.taxAmount,
      refundAmount: totals.refundAmount + item.refundAmount,
      netSalesBeforeRefund: totals.netSalesBeforeRefund + item.grossItemSalesAmount - item.discountAmount,
      netSales: totals.netSales + item.grossItemSalesAmount - item.discountAmount - item.refundAmount
    }), {
      menuGroup,
      transactionCount: 0,
      grossSales: 0,
      refundAmount: 0,
      netSalesBeforeRefund: 0,
      netSales: 0
    });
    totals.transactionCount = transactionIds.size;
    return taxColumns.length
      ? { ...totals, taxAmounts: sumTaxAmounts(groupItems, taxColumns) }
      : totals;
  };
  const knownMenuGroups = [...new Set([
    "Makanan",
    "Minuman",
    ...categoryItems.map(item => String(item.menuGroup || "").trim()).filter(Boolean)
  ])];
  const categorySalesRows = knownMenuGroups.map(menuGroup =>
    buildCategorySalesRow(
      menuGroup,
      categoryItems.filter(item => item.menuGroup === menuGroup)
    )
  ).sort((left, right) => {
    const defaultOrder = new Map([["Makanan", 0], ["Minuman", 1]]);
    return (defaultOrder.get(left.menuGroup) ?? 2) - (defaultOrder.get(right.menuGroup) ?? 2) ||
      left.menuGroup.localeCompare(right.menuGroup, "id");
  });
  const unknownGroupItems = categoryItems.filter(item => !item.menuGroup);
  if (unknownGroupItems.length) {
    categorySalesRows.push(
      buildCategorySalesRow("Tidak diketahui", unknownGroupItems)
    );
  }
  const categoryTransactionCount = new Set(
    categoryItems.flatMap(item => [...item.soldOrderIds])
  ).size;
  transactionRows.sort((left, right) =>
    left.date.localeCompare(right.date) ||
    String(left.time).localeCompare(String(right.time)) ||
    String(left.orderId ?? "").localeCompare(String(right.orderId ?? "")) ||
    left.itemName.localeCompare(right.itemName, "id")
  );

  const taxByDate = new Map();
  const taxByPayment = new Map();
  const taxBeforeRefundByDate = new Map();
  const taxBeforeRefundByPayment = new Map();
  for (const transaction of transactionRows) {
    const tax = numberValue(transaction.tax) + numberValue(transaction.taxService);
    taxByDate.set(transaction.date, (taxByDate.get(transaction.date) || 0) + tax);
    const paymentKey = normalizePaymentKey(transaction.paymentMethod);
    taxByPayment.set(paymentKey, (taxByPayment.get(paymentKey) || 0) + tax);
    if (transaction.refundAmount === 0) {
      taxBeforeRefundByDate.set(
        transaction.date,
        (taxBeforeRefundByDate.get(transaction.date) || 0) + tax
      );
      taxBeforeRefundByPayment.set(
        paymentKey,
        (taxBeforeRefundByPayment.get(paymentKey) || 0) + tax
      );
    }
  }
  for (const day of days) {
    day.netSalesBeforeRefund =
      day.grossSales - (taxBeforeRefundByDate.get(day.date) || 0);
    day.netSales = day.grossSales - day.refundAmount - (taxByDate.get(day.date) || 0);
  }
  for (const payment of paymentRows) {
    const paymentKey = normalizePaymentKey(payment.title);
    payment.netAmountBeforeRefund =
      payment.grossAmount - (taxBeforeRefundByPayment.get(paymentKey) || 0);
    payment.netAmount -= taxByPayment.get(paymentKey) || 0;
  }

  const taxRows = days.map(day => {
    const amountsBeforeRefund = taxColumns.map(column =>
      taxAmountsBeforeRefundByDate.get(day.date)?.get(column.key) || 0
    );
    const amounts = taxColumns.map(column =>
      taxAmountsByDate.get(day.date)?.get(column.key) || 0
    );
    return {
      date: day.date,
      amountsBeforeRefund,
      amounts,
      totalBeforeRefund: amountsBeforeRefund.reduce((total, amount) => total + amount, 0),
      total: amounts.reduce((total, amount) => total + amount, 0)
    };
  });
  const taxTotalsBeforeRefund = taxColumns.map((column, index) =>
    taxRows.reduce((total, row) => total + row.amountsBeforeRefund[index], 0)
  );
  const taxGrandTotalBeforeRefund = taxTotalsBeforeRefund.reduce(
    (total, amount) => total + amount,
    0
  );
  const taxTotals = taxColumns.map((column, index) =>
    taxRows.reduce((total, row) => total + row.amounts[index], 0)
  );
  const taxGrandTotal = taxTotals.reduce((total, amount) => total + amount, 0);

  const totals = days.reduce((result, day) => ({
    orderCount: result.orderCount + day.orderCount,
    quantitySold: result.quantitySold + day.quantitySold,
    quantityRefunded: result.quantityRefunded + day.quantityRefunded,
    grossSales: result.grossSales + day.grossSales,
    discount: result.discount + day.discount,
    refundAmount: result.refundAmount + day.refundAmount,
    netSalesBeforeRefund: result.netSalesBeforeRefund + day.netSalesBeforeRefund,
    netSales: result.netSales + day.netSales
  }), {
    orderCount: 0,
    quantitySold: 0,
    quantityRefunded: 0,
    grossSales: 0,
    discount: 0,
    refundAmount: 0,
    netSalesBeforeRefund: 0,
    netSales: 0
  });

  return {
    startDate,
    endDate,
    days,
    itemRows,
    categorySalesRows,
    categoryTransactionCount,
    paymentRows,
    transactionRows,
    taxColumns,
    taxRows,
    taxTotals,
    taxGrandTotal,
    taxTotalsBeforeRefund,
    taxGrandTotalBeforeRefund,
    totals
  };
}
