export const PAYMENT_METHOD_TYPES = Object.freeze({
  CASH: "cash",
  MANUAL: "manual",
  QR_STATIC: "qr_static"
});

export function resolvePaymentMethodType(method) {
  const type = String(method?.payment_type || "").trim();
  if (Object.values(PAYMENT_METHOD_TYPES).includes(type)) return type;

  const title = String(method?.title || "").trim().toLocaleLowerCase("id-ID");
  return ["tunai", "cash"].includes(title)
    ? PAYMENT_METHOD_TYPES.CASH
    : PAYMENT_METHOD_TYPES.MANUAL;
}

export function isCashPaymentMethod(method) {
  return resolvePaymentMethodType(method) === PAYMENT_METHOD_TYPES.CASH;
}
