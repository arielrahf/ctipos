export const CUSTOMER_RECEIPT_COPY_FORMATS = Object.freeze({
  FEEDBACK: "feedback",
  SIMPLE: "simple"
});

export const MAX_CUSTOMER_RECEIPT_COPIES = 5;

export function createDefaultCustomerReceiptCopyFormats() {
  return Array.from(
    { length: MAX_CUSTOMER_RECEIPT_COPIES },
    (_, index) => index === 0
      ? CUSTOMER_RECEIPT_COPY_FORMATS.FEEDBACK
      : CUSTOMER_RECEIPT_COPY_FORMATS.SIMPLE
  );
}

export function normalizeCustomerReceiptCopyFormats(value) {
  const defaults = createDefaultCustomerReceiptCopyFormats();
  return defaults.map((fallback, index) => {
    const saved = Array.isArray(value) ? value[index] : null;
    return Object.values(CUSTOMER_RECEIPT_COPY_FORMATS).includes(saved)
      ? saved
      : fallback;
  });
}

export function isValidCustomerReceiptCopyFormats(value) {
  return Array.isArray(value) &&
    value.length === MAX_CUSTOMER_RECEIPT_COPIES &&
    value.every(format => Object.values(CUSTOMER_RECEIPT_COPY_FORMATS).includes(format));
}
