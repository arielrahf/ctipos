function amount(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

export function removePendingReservationCartItems(cartItems = []) {
  return (Array.isArray(cartItems) ? cartItems : [])
    .filter(item => !item?.pendingOrderId);
}

export function getReservationOrderValue(orders = []) {
  return (Array.isArray(orders) ? orders : []).reduce((total, order) => {
    const refunds = (Array.isArray(order?.order_items) ? order.order_items : [])
      .reduce((totals, item) => {
        const itemRefunds = Array.isArray(item?.order_item_refunds)
          ? item.order_item_refunds
          : [];
        for (const refund of itemRefunds) {
          totals.amount += amount(refund?.amount);
          totals.deposit += amount(refund?.reservation_deposit_refund);
        }
        return totals;
      }, { amount: 0, deposit: 0 });
    const netOrderValue = Math.max(0, amount(order?.total) - refunds.amount);
    const netDepositApplied = Math.max(
      0,
      amount(order?.deposit_applied) - refunds.deposit
    );
    return total + Math.max(0, netOrderValue - netDepositApplied);
  }, 0);
}

export function getReservationProgress(reservation, orders = [], pendingOrders = []) {
  const minimumOrder = amount(reservation?.minimum_order);
  const pendingTotal = (Array.isArray(pendingOrders) ? pendingOrders : [])
    .reduce((total, order) => total + amount(order?.total), 0);
  const pendingDepositApplied = Math.min(
    pendingTotal,
    amount(reservation?.deposit_balance)
  );
  const orderValue = amount(reservation?.deposit_received_total) +
    getReservationOrderValue(orders) +
    Math.max(0, pendingTotal - pendingDepositApplied);
  return {
    minimumOrder,
    orderValue,
    remaining: Math.max(0, minimumOrder - orderValue),
    percent: minimumOrder > 0
      ? Math.min(100, Math.round(orderValue / minimumOrder * 100))
      : 100
  };
}

export function getReservationPaymentAllocation(total, depositBalance) {
  const orderTotal = amount(total);
  const availableDeposit = amount(depositBalance);
  const depositApplied = Math.min(orderTotal, availableDeposit);
  return {
    depositApplied,
    amountDue: orderTotal - depositApplied,
    depositRemaining: availableDeposit - depositApplied
  };
}

