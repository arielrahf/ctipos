import { ref, watch } from "vue";

export const activeToast = ref(null);

let toastTimeoutId = 0;
let nextToastId = 0;

export function showToast(message, type = "error") {
  const text = String(message || "").trim();
  if (!text || typeof window === "undefined") return;

  const toast = {
    id: ++nextToastId,
    message: text,
    type: type === "success" ? "success" : "error"
  };
  activeToast.value = toast;
  if (toastTimeoutId) window.clearTimeout(toastTimeoutId);
  toastTimeoutId = window.setTimeout(() => {
    if (activeToast.value?.id === toast.id) activeToast.value = null;
    toastTimeoutId = 0;
  }, 3200);
}

export function watchForToast(messageSource, type = "error") {
  return watch(messageSource, message => {
    if (message) showToast(message, type);
  });
}
