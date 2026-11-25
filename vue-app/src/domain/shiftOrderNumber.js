export function getNextShiftOrderNumber(shift) {
  const sequence = Number(shift?.orderSequence);
  return Number.isSafeInteger(sequence) && sequence >= 0 ? sequence + 1 : null;
}

export function recordShiftOrderNumber(shift, orderId, assignedNumber) {
  const key = String(orderId);
  const orderNumber = Number(assignedNumber);
  if (!Number.isSafeInteger(orderNumber) || orderNumber <= 0) {
    return { shift, orderNumber: null, changed: false };
  }
  const existingNumber = Number(shift?.orderNumbers?.[key]);
  const currentSequence = Number(shift?.orderSequence);
  const sequence = Number.isSafeInteger(currentSequence) && currentSequence >= 0
    ? Math.max(currentSequence, orderNumber)
    : orderNumber;
  if (existingNumber === orderNumber && currentSequence === sequence) {
    return { shift, orderNumber, changed: false };
  }
  return {
    shift: {
      ...shift,
      orderSequence: sequence,
      orderNumbers: { ...(shift.orderNumbers || {}), [key]: orderNumber }
    },
    orderNumber,
    changed: true
  };
}
