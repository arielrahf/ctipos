import { ref } from "vue";

export const activeConfirmation = ref(null);
let pendingConfirmation = null;

export function requestConfirmation(message, options = {}) {
  const normalizedMessage = String(message || "").trim();
  if (!normalizedMessage) throw new TypeError("Pesan konfirmasi wajib diisi.");

  if (pendingConfirmation) {
    const resolvePrevious = pendingConfirmation;
    pendingConfirmation = null;
    activeConfirmation.value = null;
    resolvePrevious(false);
  }

  return new Promise(resolve => {
    pendingConfirmation = resolve;
    activeConfirmation.value = {
      title: options.title || "Konfirmasi",
      message: normalizedMessage,
      cancelLabel: options.cancelLabel || "Batal",
      confirmLabel: options.confirmLabel || "Lanjutkan",
      tone: options.tone === "danger" ? "danger" : "warning"
    };
  });
}

export function resolveConfirmation(confirmed) {
  const resolve = pendingConfirmation;
  pendingConfirmation = null;
  activeConfirmation.value = null;
  resolve?.(Boolean(confirmed));
}
