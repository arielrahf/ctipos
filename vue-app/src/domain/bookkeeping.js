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
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: JAKARTA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(value);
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

function jakartaDateFromTimestamp(value) {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime()) ? "" : getJakartaDate(timestamp);
}

function numberValue(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function relationValue(value) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

function productDetails(item) {
  const product = relationValue(item.product || item.products);
  const category = relationValue(product?.category || product?.categories);
  return {
    id: item.product_id || product?.id || "",
    name: String(item.product_name || product?.name || "").trim(),
    sku: String(product?.sku || "").trim(),
    category: String(category?.name || "").trim() || "Tidak diketahui"
  };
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

function addItemRow(items, item, { sold = 0, refunded = 0, amount = 0, refundAmount = 0 } = {}) {
  const details = productDetails(item);
  if (!details.name) return;
  const key = details.id ? `id:${details.id}` : `name:${details.name.toLocaleLowerCase("id-ID")}`;
  const current = items.get(key) || {
    ...details,
    quantitySold: 0,
    quantityRefunded: 0,
    itemSalesAmount: 0,
    refundAmount: 0
  };
  current.quantitySold += sold;
  current.quantityRefunded += refunded;
  current.itemSalesAmount += amount;
  current.refundAmount += refundAmount;
  if (current.category === "Tidak diketahui" && details.category !== "Tidak diketahui") {
    current.category = details.category;
  }
  if (!current.sku && details.sku) current.sku = details.sku;
  items.set(key, current);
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
    refundAmount: 0,
    netSales: 0
  }]));
  const items = new Map();
  const payments = new Map();

  const paymentFor = title => {
    const name = String(title || "").trim() || "Metode tidak diketahui";
    const key = name.toLocaleLowerCase("id-ID");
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
    paymentFor(order.payment_method_title).grossAmount += total;

    for (const item of Array.isArray(order.order_items) ? order.order_items : []) {
      const quantity = Math.max(0, Math.trunc(numberValue(item.quantity)));
      const subtotal = Number(item.subtotal);
      const amount = Number.isFinite(subtotal)
        ? subtotal
        : numberValue(item.price) * quantity;
      daily.quantitySold += quantity;
      addItemRow(items, item, { sold: quantity, amount });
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
    daily.quantityRefunded += quantity;
    daily.refundAmount += amount;
    paymentFor(order?.payment_method_title || refund.payment_method_title).refundAmount += amount;
    addItemRow(items, item, { refunded: quantity, refundAmount: amount });
  }

  const days = [...dailyByDate.values()].map(day => ({
    ...day,
    netSales: day.grossSales - day.refundAmount
  }));
  const itemRows = [...items.values()]
    .map(item => ({
      ...item,
      netQuantity: item.quantitySold - item.quantityRefunded
    }))
    .sort((left, right) =>
      right.quantitySold - left.quantitySold ||
      left.name.localeCompare(right.name, "id")
    );
  const paymentRows = [...payments.values()]
    .map(payment => ({
      ...payment,
      netAmount: payment.grossAmount - payment.refundAmount
    }))
    .sort((left, right) => left.title.localeCompare(right.title, "id"));
  const refundsByItemId = new Map();
  for (const refund of Array.isArray(refunds) ? refunds : []) {
    const item = relationValue(refund.order_item || refund.orderItem);
    const itemId = item?.id || refund.order_item_id;
    if (itemId == null) continue;
    const key = String(itemId);
    const current = refundsByItemId.get(key) || [];
    current.push(refund);
    refundsByItemId.set(key, current);
  }

  const transactionRows = [];
  const includedOrderIds = new Set();
  for (const order of Array.isArray(orders) ? orders : []) {
    const orderDate = timestampDate(order.created_at);
    if (!dateSet.has(orderDate)) continue;
    if (order.id != null) includedOrderIds.add(String(order.id));

    const orderItems = Array.isArray(order.order_items) ? order.order_items : [];
    const weights = orderItems.map(item => Math.max(0, numberValue(item.subtotal)));
    const taxByItem = allocateAmount(order.tax, weights);
    const feeByItem = allocateAmount(order.additional_fee, weights);

    orderItems.forEach((item, index) => {
      const details = productDetails(item);
      if (!details.name) return;
      const itemRefunds = item.id == null
        ? []
        : refundsByItemId.get(String(item.id)) || [];
      const refundAmount = itemRefunds.reduce(
        (sum, refund) => sum + Math.max(0, numberValue(refund.amount)),
        0
      );
      const refundedQuantity = itemRefunds.reduce(
        (sum, refund) => sum + Math.max(0, Math.trunc(numberValue(refund.quantity))),
        0
      );
      const allocatedTax = taxByItem[index] || 0;
      const allocatedFee = feeByItem[index] || 0;
      const originalItemValue = Math.max(0, numberValue(item.subtotal));
      const refundedItemValue = Math.min(
        refundAmount,
        Math.max(0, numberValue(item.price)) * refundedQuantity
      );
      const chargeTotal = allocatedTax + allocatedFee;
      const refundedCharges = Math.min(
        chargeTotal,
        Math.max(0, refundAmount - refundedItemValue)
      );
      const refundedTax = chargeTotal > 0
        ? Math.round(refundedCharges * allocatedTax / chargeTotal * 100) / 100
        : 0;
      const refundedFee = refundedCharges - refundedTax;

      transactionRows.push({
        date: orderDate,
        time: order.created_at,
        grossSales: originalItemValue,
        discount: 0,
        refundAmount,
        netSales: originalItemValue - refundedItemValue,
        additionalFee: allocatedFee - refundedFee,
        tax: allocatedTax - refundedTax,
        totalAmount: originalItemValue - refundAmount + allocatedFee + allocatedTax,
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
    if (!item || !order || (order.id != null && includedOrderIds.has(String(order.id)))) continue;
    const refundDate = timestampDate(refund.created_at);
    if (!dateSet.has(refundDate)) continue;
    const details = productDetails(item);
    if (!details.name) continue;
    const amount = Math.max(0, numberValue(refund.amount));
    transactionRows.push({
      date: refundDate,
      time: refund.created_at,
      grossSales: 0,
      discount: 0,
      refundAmount: amount,
      netSales: 0,
      additionalFee: 0,
      tax: 0,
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
  transactionRows.sort((left, right) =>
    left.date.localeCompare(right.date) ||
    String(left.time).localeCompare(String(right.time)) ||
    String(left.orderId ?? "").localeCompare(String(right.orderId ?? "")) ||
    left.itemName.localeCompare(right.itemName, "id")
  );

  const totals = days.reduce((result, day) => ({
    orderCount: result.orderCount + day.orderCount,
    quantitySold: result.quantitySold + day.quantitySold,
    quantityRefunded: result.quantityRefunded + day.quantityRefunded,
    grossSales: result.grossSales + day.grossSales,
    refundAmount: result.refundAmount + day.refundAmount,
    netSales: result.netSales + day.netSales
  }), {
    orderCount: 0,
    quantitySold: 0,
    quantityRefunded: 0,
    grossSales: 0,
    refundAmount: 0,
    netSales: 0
  });

  return { startDate, endDate, days, itemRows, paymentRows, transactionRows, totals };
}
