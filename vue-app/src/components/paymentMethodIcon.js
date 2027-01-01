import {
  Banknote,
  CreditCard,
  Landmark,
  MoreHorizontal,
  QrCode,
  Smartphone
} from "@lucide/vue";
import { resolvePaymentMethodIcon } from "../domain/paymentMethods.js";

const paymentMethodIcons = {
  cash: Banknote,
  qris: QrCode,
  transfer: Landmark,
  ewallet: Smartphone,
  edc: CreditCard,
  other: MoreHorizontal
};

export function getPaymentMethodIconComponent(method) {
  return paymentMethodIcons[resolvePaymentMethodIcon(method)] || MoreHorizontal;
}
