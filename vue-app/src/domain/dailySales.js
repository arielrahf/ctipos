function amount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sumDailyNetSales(orders, refunds) {
  const salesTotal = (Array.isArray(orders) ? orders : [])
    .reduce((total, order) => total + amount(order?.total), 0);
  const refundTotal = (Array.isArray(refunds) ? refunds : [])
    .reduce((total, refund) => total + amount(refund?.amount), 0);

  return salesTotal - refundTotal;
}
