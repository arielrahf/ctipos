function normalizedTitle(value) {
  return String(value || "").trim().toLocaleLowerCase("id-ID");
}

export function buildShiftReport(orders, paymentMethods = [], refunds = []) {
  const paymentTotals = new Map();
  const ensurePaymentMethod = title => {
    const label = String(title || "").trim() || "Metode tidak diketahui";
    const key = normalizedTitle(label);
    if (!paymentTotals.has(key)) {
      paymentTotals.set(key, { title: label, grossAmount: 0, refundAmount: 0 });
    }
    return paymentTotals.get(key);
  };
  ensurePaymentMethod("Tunai");
  paymentMethods.forEach(method => ensurePaymentMethod(method.title));

  const itemTotals = new Map();
  for (const order of orders || []) {
    const payment = ensurePaymentMethod(order.payment_method_title);
    payment.grossAmount += Number(order.total) || 0;

    for (const item of order.order_items || []) {
      const name = String(item.product_name || "").trim();
      const quantity = Math.max(0, Number(item.quantity) || 0);
      if (!name || quantity === 0) continue;
      const totals = itemTotals.get(name) || { quantity: 0, refundedQuantity: 0 };
      totals.quantity += quantity;
      itemTotals.set(name, totals);
    }
  }

  let refundTotal = 0;
  for (const refund of refunds || []) {
    const amount = Math.max(0, Number(refund.amount) || 0);
    const quantity = Math.max(0, Number(refund.quantity) || 0);
    const payment = ensurePaymentMethod(refund.payment_method_title);
    payment.refundAmount += amount;
    refundTotal += amount;

    const name = String(refund.product_name || "").trim();
    if (!name || quantity === 0) continue;
    const totals = itemTotals.get(name) || { quantity: 0, refundedQuantity: 0 };
    totals.refundedQuantity += quantity;
    itemTotals.set(name, totals);
  }

  const paymentSummary = [...paymentTotals.values()].map(payment => ({
    ...payment,
    amount: payment.grossAmount - payment.refundAmount
  }));
  const itemSales = [...itemTotals]
    .map(([name, totals]) => ({
      name,
      ...totals,
      netQuantity: Math.max(0, totals.quantity - totals.refundedQuantity)
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "id"));
  const cashTotal = paymentSummary.find(method => normalizedTitle(method.title) === "tunai")?.amount || 0;
  return { paymentTotals: paymentSummary, itemSales, cashTotal, refundTotal };
}

export function calculateShiftCashVariance(openingCash, cashSales, closingCash) {
  return Number(closingCash) - (Number(openingCash) + Number(cashSales));
}

export function summarizeShiftSales(orders) {
  const rows = Array.isArray(orders) ? orders : [];
  return {
    orderCount: rows.length,
    itemCount: rows.reduce((total, order) => {
      const items = Array.isArray(order?.order_items) ? order.order_items : [];
      return total + items.reduce(
        (orderTotal, item) => orderTotal + Math.max(0, Number(item.quantity) || 0),
        0
      );
    }, 0)
  };
}

export function sumShiftRevenue(paymentTotals) {
  const rows = Array.isArray(paymentTotals) ? paymentTotals : [];
  return rows.reduce((total, payment) => total + (Number(payment?.amount) || 0), 0);
}
