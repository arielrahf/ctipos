export function assignShiftOrderNumber(shift, orderId, fallbackSequence = 0) {
  const key = String(orderId);
  const existingNumber = Number(shift?.orderNumbers?.[key]);
  if (Number.isSafeInteger(existingNumber) && existingNumber > 0) {
    return { shift, orderNumber: existingNumber, changed: false };
  }

  const currentSequence = Number(shift?.orderSequence);
  const sequence = Number.isSafeInteger(currentSequence) && currentSequence >= 0
    ? currentSequence
    : fallbackSequence;
  const orderNumber = sequence + 1;
  return {
    shift: {
      ...shift,
      orderSequence: orderNumber,
      orderNumbers: { ...(shift.orderNumbers || {}), [key]: orderNumber }
    },
    orderNumber,
    changed: true
  };
}
