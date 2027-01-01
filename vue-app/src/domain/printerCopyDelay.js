export const DEFAULT_PRINTER_COPY_DELAY_SECONDS = 2;
export const MAX_PRINTER_COPY_DELAY_SECONDS = 60;

export const PRINTER_COPY_DELAY_TYPES = [
  { key: "customer", label: "Nota Customer" },
  { key: "crew", label: "Nota Karyawan" },
  { key: "refund", label: "Nota Refund" },
  { key: "shift", label: "Nota End Shift" }
];

export function createDefaultPrinterCopyDelays(
  enabled = false,
  seconds = DEFAULT_PRINTER_COPY_DELAY_SECONDS
) {
  return Object.fromEntries(PRINTER_COPY_DELAY_TYPES.map(({ key }) => [
    key,
    { enabled, seconds }
  ]));
}

export function normalizePrinterCopyDelays(savedConfig = {}) {
  const savedCopyDelays = savedConfig.copyDelays &&
    typeof savedConfig.copyDelays === "object" &&
    !Array.isArray(savedConfig.copyDelays)
    ? savedConfig.copyDelays
    : {};
  const legacyCopyDelaySeconds =
    Number.isInteger(Number(savedConfig.copyDelaySeconds)) &&
    Number(savedConfig.copyDelaySeconds) >= 1 &&
    Number(savedConfig.copyDelaySeconds) <= MAX_PRINTER_COPY_DELAY_SECONDS
      ? Number(savedConfig.copyDelaySeconds)
      : DEFAULT_PRINTER_COPY_DELAY_SECONDS;

  return Object.fromEntries(PRINTER_COPY_DELAY_TYPES.map(({ key }) => {
    const savedDelay = savedCopyDelays[key];
    return [key, {
      enabled: typeof savedDelay?.enabled === "boolean"
        ? savedDelay.enabled
        : savedConfig.copyDelayEnabled === true,
      seconds: Number.isInteger(Number(savedDelay?.seconds)) &&
        Number(savedDelay.seconds) >= 1 &&
        Number(savedDelay.seconds) <= MAX_PRINTER_COPY_DELAY_SECONDS
        ? Number(savedDelay.seconds)
        : legacyCopyDelaySeconds
    }];
  }));
}

export function isValidPrinterCopyDelays(copyDelays) {
  return PRINTER_COPY_DELAY_TYPES.every(({ key }) =>
    typeof copyDelays?.[key]?.enabled === "boolean" &&
    Number.isInteger(copyDelays[key].seconds) &&
    copyDelays[key].seconds >= 1 &&
    copyDelays[key].seconds <= MAX_PRINTER_COPY_DELAY_SECONDS
  );
}

export function getPrinterCopyDelaySeconds(config, type) {
  const delay = config.copyDelays?.[type];
  return delay?.enabled ? delay.seconds : 0;
}
