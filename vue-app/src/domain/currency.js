import { language } from "./language.js";
import { ref } from "vue";

export const outletCurrencyCode = ref("IDR");

export const supportedOutletCurrencies = [
  { code: "IDR", name: "Rupiah Indonesia" },
  { code: "USD", name: "US Dollar" },
  { code: "SGD", name: "Singapore Dollar" },
  { code: "MYR", name: "Malaysian Ringgit" },
  { code: "EUR", name: "Euro" },
  { code: "JPY", name: "Japanese Yen" }
];

export function setOutletCurrencyCode(code) {
  outletCurrencyCode.value = supportedOutletCurrencies.some(item => item.code === code)
    ? code
    : "IDR";
}

export function getOutletCurrencySymbol(code = outletCurrencyCode.value) {
  try {
    const parts = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
      maximumFractionDigits: 0
    }).formatToParts(0);
    return parts.find(part => part.type === "currency")?.value || code;
  } catch {
    return code;
  }
}

export function formatRupiah(value) {
  const locale = language.value === "en" ? "en-US" : "id-ID";
  if (outletCurrencyCode.value === "IDR") {
    const amount = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 0
    }).format(Number(value) || 0);
    return `Rp ${amount}`;
  }
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency: outletCurrencyCode.value,
      maximumFractionDigits: outletCurrencyCode.value === "JPY" ? 0 : 0
    }).format(Number(value) || 0);
  } catch {
    return `${outletCurrencyCode.value} ${new Intl.NumberFormat(locale, {
      maximumFractionDigits: 0
    }).format(Number(value) || 0)}`;
  }
}
