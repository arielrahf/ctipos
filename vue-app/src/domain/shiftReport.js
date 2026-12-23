import { isCashPaymentTitle } from "./paymentMethods.js";

function normalizedTitle(value) {
  return String(value || "").trim().toLocaleLowerCase("id-ID");
}

export function isShiftSummaryCharge(charge) {
  const type = normalizedTitle(charge?.charge_type);
  return type === "tax" ||
    type === "additional_fee" ||
    normalizedTitle(charge?.charge_title || charge?.title) === "tax service";
}

export function mergeShiftReportOrders(timeBasedOrders, linkedOrders) {
  const ordersById = new Map();
  for (const order of [...(timeBasedOrders || []), ...(linkedOrders || [])]) {
    ordersById.set(String(order.id), order);
  }
  return [...ordersById.values()];
}

export function buildShiftReport(
  orders,
  paymentMethods = [],
  refunds = [],
  deposits = [],
  cashClosingMethods = paymentMethods
) {
  const paymentTotals = new Map();
  const promotionTotals = new Map();
  let discountTotal = 0;
  const configuredPaymentMethods = Array.isArray(paymentMethods) ? paymentMethods : [];
  const cashClosingPaymentMethods = Array.isArray(cashClosingMethods)
    ? cashClosingMethods
    : configuredPaymentMethods;
  const orderRows = Array.isArray(orders) ? orders : [];
  const refundRows = Array.isArray(refunds) ? refunds : [];
  const depositRows = Array.isArray(deposits) ? deposits : [];
  const ensurePaymentMethod = title => {
    const label = String(title || "").trim() || "Metode tidak diketahui";
    const key = normalizedTitle(label);
    if (!paymentTotals.has(key)) {
      paymentTotals.set(key, { title: label, grossAmount: 0, refundAmount: 0 });
    }
    return paymentTotals.get(key);
  };
  configuredPaymentMethods.forEach(method => ensurePaymentMethod(method.title));

  const itemTotals = new Map();
  const chargeTotals = new Map();
  const ensureCharge = (title, percentage) => {
    const label = String(title || "").trim() || "Biaya";
    const rate = Number(percentage);
    const key = `${normalizedTitle(label)}:${Number.isFinite(rate) ? rate : ""}`;
    if (!chargeTotals.has(key)) {
      chargeTotals.set(key, {
        title: label,
        percentage: Number.isFinite(rate) ? rate : null,
        grossAmount: 0,
        refundAmount: 0
      });
    }
    return chargeTotals.get(key);
  };
  const ensureItem = name => {
    if (!itemTotals.has(name)) {
      itemTotals.set(name, {
        quantity: 0,
        amount: 0,
        refundedQuantity: 0,
        refundedAmount: 0,
        refundCharges: []
      });
    }
    return itemTotals.get(name);
  };
  for (const order of orderRows) {
    const payment = ensurePaymentMethod(order.payment_method_title);
    const total = Math.max(0, Number(order.total) || 0);
    const depositApplied = Math.min(total, Math.max(0, Number(order.deposit_applied) || 0));
    payment.grossAmount += total - depositApplied;

    const discountAmount = Math.max(0, Number(order.discount_amount) || 0);
    if (discountAmount > 0) {
      discountTotal += discountAmount;
      const orderPromotions = Array.isArray(order.order_promotions)
        ? order.order_promotions
        : order.order_promotions
          ? [order.order_promotions]
          : [];
      const promotionRows = orderPromotions.length
        ? orderPromotions
        : [{ code: "", title: "Promo tanpa rincian", discount_amount: discountAmount }];
      for (const orderPromotion of promotionRows) {
        const code = String(orderPromotion?.code || "").trim();
        const title = String(orderPromotion?.title || "").trim();
        const key = code
          ? `code:${normalizedTitle(code)}`
          : title
            ? `title:${normalizedTitle(title)}`
            : "unknown";
        if (!promotionTotals.has(key)) {
          promotionTotals.set(key, {
            code,
            title: title || (code ? "" : "Promo tanpa rincian"),
            amount: 0,
            orderCount: 0
          });
        }
        const promotion = promotionTotals.get(key);
        const promotionDiscount = Number(orderPromotion?.discount_amount);
        promotion.amount += Number.isFinite(promotionDiscount)
          ? Math.max(0, promotionDiscount)
          : promotionRows.length === 1
            ? discountAmount
            : 0;
        promotion.orderCount += 1;
      }
    }

    for (const charge of order.order_charges || []) {
      if (!isShiftSummaryCharge(charge)) continue;
      const chargeTotal = ensureCharge(charge.charge_title, charge.percentage);
      chargeTotal.grossAmount += Number(charge.amount) || 0;
    }

    for (const item of order.order_items || []) {
      const name = String(item.product_name || "").trim();
      const quantity = Math.max(0, Number(item.quantity) || 0);
      if (!name || quantity === 0) continue;
      const totals = ensureItem(name);
      totals.quantity += quantity;
      const subtotal = Number(item.subtotal);
      totals.amount += Number.isFinite(subtotal)
        ? subtotal
        : (Number(item.price) || 0) * quantity;
    }
  }

  let refundTotal = 0;
  for (const refund of refundRows) {
    const amount = Math.max(0, Number(refund.amount) || 0);
    const depositRefund = Math.min(amount, Math.max(0, Number(refund.deposit_refund_amount) || 0));
    const quantity = Math.max(0, Number(refund.quantity) || 0);
    const payment = ensurePaymentMethod(refund.payment_method_title);
    payment.refundAmount += amount - depositRefund;
    refundTotal += amount;

    for (const charge of refund.chargeRefunds || []) {
      const chargeTotal = ensureCharge(charge.title, charge.percentage);
      chargeTotal.refundAmount += Math.max(0, Number(charge.amount) || 0);
    }

    const name = String(refund.product_name || "").trim();
    if (!name) continue;
    const totals = ensureItem(name);
    totals.refundedQuantity += quantity;
    totals.refundedAmount += amount;
    for (const charge of refund.chargeRefunds || []) {
      const title = String(charge.title || "").trim() || "Pajak";
      const percentage = Number(charge.percentage);
      const existingCharge = totals.refundCharges.find(item =>
        normalizedTitle(item.title) === normalizedTitle(title) &&
        (Number.isFinite(percentage) ? Number(item.percentage) === percentage : item.percentage === null)
      );
      if (existingCharge) {
        existingCharge.amount += Math.max(0, Number(charge.amount) || 0);
      } else {
        totals.refundCharges.push({
          title,
          percentage: Number.isFinite(percentage) ? percentage : null,
          amount: Math.max(0, Number(charge.amount) || 0)
        });
      }
    }
  }

  for (const deposit of depositRows) {
    const payment = ensurePaymentMethod(deposit.payment_method_title);
    payment.grossAmount += Math.max(0, Number(deposit.amount) || 0);
  }

  const paymentSummary = [...paymentTotals.values()].map(payment => ({
    ...payment,
    amount: payment.grossAmount - payment.refundAmount
  }));
  const chargeSummary = [...chargeTotals.values()]
    .map(charge => ({
      ...charge,
      amount: charge.grossAmount - charge.refundAmount
    }))
    .sort((left, right) => left.title.localeCompare(right.title, "id") ||
      (left.percentage || 0) - (right.percentage || 0));
  const itemSales = [...itemTotals]
    .map(([name, totals]) => ({
      name,
      ...totals,
      unitPrice: totals.quantity > 0 ? totals.amount / totals.quantity : null,
      netAmount: totals.amount - totals.refundedAmount,
      netQuantity: Math.max(0, totals.quantity - totals.refundedQuantity)
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "id"));
  const cashTotal = paymentSummary.reduce(
    (total, method) => isCashPaymentTitle(method.title, cashClosingPaymentMethods)
      ? total + method.amount
      : total,
    0
  );
  return {
    paymentTotals: paymentSummary,
    itemSales,
    discountTotal,
    promotionTotals: [...promotionTotals.values()]
      .sort((left, right) =>
        (left.code || left.title).localeCompare(right.code || right.title, "id")
      ),
    chargeTotals: chargeSummary,
    cashTotal,
    refundTotal
  };
}

export function calculateShiftCashVariance(openingCash, cashSales, closingCash) {
  return Number(closingCash) - (Number(openingCash) + Number(cashSales));
}

export function createClosedShiftReportSnapshot(shift, report) {
  const expectedClosingCash =
    (Number(shift?.openingCash) || 0) + (Number(report?.cashTotal) || 0);
  const closingCash = shift?.closingCash === null || shift?.closingCash === undefined
    ? null
    : Number(shift.closingCash);
  return {
    paymentTotals: Array.isArray(report?.paymentTotals) ? report.paymentTotals : [],
    itemSales: Array.isArray(report?.itemSales) ? report.itemSales : [],
    discountTotal: Math.max(0, Number(report?.discountTotal) || 0),
    promotionTotals: Array.isArray(report?.promotionTotals) ? report.promotionTotals : [],
    chargeTotals: Array.isArray(report?.chargeTotals) ? report.chargeTotals : [],
    expectedClosingCash,
    cashVariance: closingCash === null
      ? null
      : closingCash - expectedClosingCash,
    refundTotal: Number(report?.refundTotal) || 0
  };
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

export function sumShiftRevenueExcludingTax(paymentTotals, chargeTotals) {
  const taxes = Array.isArray(chargeTotals) ? chargeTotals : [];
  const taxTotal = taxes.reduce((total, charge) => total + (Number(charge?.amount) || 0), 0);
  return sumShiftRevenue(paymentTotals) - taxTotal;
}
