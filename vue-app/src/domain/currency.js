import { language } from "./language.js";

export function formatRupiah(value) {
  const locale = language.value === "en" ? "en-US" : "id-ID";
  const amount = new Intl.NumberFormat(locale, {
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
  return `Rp ${amount}`;
}
