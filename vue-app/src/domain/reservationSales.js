function amountInCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
}

export function reservationOrderNetSalesCents(order) {
  const refundedCents = (order.order_items || []).reduce(
    (total, item) => total + (item.order_item_refunds || []).reduce(
      (itemTotal, refund) => itemTotal + amountInCents(refund.amount),
      0
    ),
    0
  );
  return Math.max(0, amountInCents(order.total) - refundedCents);
}
