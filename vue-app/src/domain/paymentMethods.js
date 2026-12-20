export const PAYMENT_METHOD_TYPES = Object.freeze({
  CASH: "cash",
  MANUAL: "manual",
  QR_STATIC: "qr_static"
});

export const DEFAULT_CASH_QUICK_AMOUNTS = Object.freeze([
  50000,
  100000,
  200000,
  500000
]);

const maximumCashQuickAmount = 999999999999;

export const PAYMENT_METHOD_ICON_OPTIONS = Object.freeze([
  { value: "cash", label: "Tunai" },
  { value: "qris", label: "QRIS / QR" },
  { value: "transfer", label: "Transfer bank" },
  { value: "ewallet", label: "E-Wallet" },
  { value: "edc", label: "Kartu / EDC" },
  { value: "other", label: "Lainnya" }
]);

const paymentMethodIconKeys = new Set(
  PAYMENT_METHOD_ICON_OPTIONS.map(option => option.value)
);

export function normalizeCashQuickAmounts(value) {
  if (value === null || value === undefined) {
    return [...DEFAULT_CASH_QUICK_AMOUNTS];
  }
  if (!Array.isArray(value)) {
    throw new Error("Daftar nominal cepat tidak valid.");
  }

  const amounts = value.map(amount => {
    const normalized = typeof amount === "number" ? amount : Number(amount);
    if (
      !Number.isSafeInteger(normalized) ||
      normalized <= 0 ||
      normalized > maximumCashQuickAmount
    ) {
      throw new Error("Nominal cepat harus berupa bilangan bulat positif maksimal 12 digit.");
    }
    return normalized;
  });
  if (new Set(amounts).size !== amounts.length) {
    throw new Error("Nominal cepat tidak boleh duplikat.");
  }
  return amounts;
}

export function resolvePaymentMethodType(method) {
  const type = String(method?.payment_type || "").trim();
  if (Object.values(PAYMENT_METHOD_TYPES).includes(type)) return type;

  const title = String(method?.title || "").trim().toLocaleLowerCase("id-ID");
  return ["tunai", "cash"].includes(title)
    ? PAYMENT_METHOD_TYPES.CASH
    : PAYMENT_METHOD_TYPES.MANUAL;
}

export function resolvePaymentMethodIcon(method) {
  const selectedIcon = String(method?.icon_key || "").trim();
  if (paymentMethodIconKeys.has(selectedIcon)) return selectedIcon;

  const title = String(method?.title || "").trim().toLocaleLowerCase("id-ID");
  if (resolvePaymentMethodType(method) === PAYMENT_METHOD_TYPES.CASH || /\b(tunai|cash)\b/.test(title)) {
    return "cash";
  }
  if (resolvePaymentMethodType(method) === PAYMENT_METHOD_TYPES.QR_STATIC || /\b(qris|qr)\b/.test(title)) {
    return "qris";
  }
  if (/\b(transfer|bank)\b/.test(title)) return "transfer";
  if (/\b(e.?wallet|ovo|gopay|dana|shopee.?pay|link.?aja)\b/.test(title)) {
    return "ewallet";
  }
  if (/\b(edc|kartu|card)\b/.test(title)) return "edc";
  return "other";
}

export function isCashPaymentMethod(method) {
  return resolvePaymentMethodType(method) === PAYMENT_METHOD_TYPES.CASH;
}

export function isPaymentMethodIncludedInCashClosing(method) {
  if (typeof method?.include_in_cash_closing === "boolean") {
    return method.include_in_cash_closing;
  }
  return isCashPaymentMethod(method);
}

export function isCashPaymentTitle(title, methods = []) {
  const normalizedTitle = String(title || "").trim().toLocaleLowerCase("id-ID");
  const configuredMethod = methods.find(method =>
    String(method?.title || "").trim().toLocaleLowerCase("id-ID") === normalizedTitle
  );
  if (configuredMethod) return isPaymentMethodIncludedInCashClosing(configuredMethod);
  return ["tunai", "cash"].includes(normalizedTitle);
}
