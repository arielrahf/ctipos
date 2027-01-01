import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_CASH_QUICK_AMOUNTS,
  isCashPaymentMethod,
  isCashPaymentTitle,
  isPaymentMethodIncludedInCashClosing,
  normalizeCashQuickAmounts,
  PAYMENT_METHOD_ICON_OPTIONS,
  PAYMENT_METHOD_TYPES,
  resolvePaymentMethodIcon,
  resolvePaymentMethodType
} from "../src/domain/paymentMethods.js";

test("cash quick amounts default for legacy methods and preserve editable presets", () => {
  assert.deepEqual(normalizeCashQuickAmounts(undefined), DEFAULT_CASH_QUICK_AMOUNTS);
  assert.deepEqual(normalizeCashQuickAmounts([25000, 75000]), [25000, 75000]);
  assert.deepEqual(normalizeCashQuickAmounts([]), []);
});

test("cash quick amounts reject invalid and duplicate values", () => {
  assert.throws(() => normalizeCashQuickAmounts([0]), /bilangan bulat positif/);
  assert.throws(() => normalizeCashQuickAmounts([1000000000000]), /bilangan bulat positif/);
  assert.throws(() => normalizeCashQuickAmounts([50000, 50000]), /tidak boleh duplikat/);
  assert.throws(() => normalizeCashQuickAmounts("50000,100000"), /tidak valid/);
});

test("legacy cash methods keep keypad behavior while explicit configuration wins", () => {
  assert.equal(resolvePaymentMethodType({ title: "Tunai" }), PAYMENT_METHOD_TYPES.CASH);
  assert.equal(resolvePaymentMethodType({ title: "Cash" }), PAYMENT_METHOD_TYPES.CASH);
  assert.equal(resolvePaymentMethodType({ title: "Cash", payment_type: "manual" }), PAYMENT_METHOD_TYPES.MANUAL);
  assert.equal(isCashPaymentMethod({ title: "QRIS", payment_type: "qr_static" }), false);
});

test("unknown payment type falls back safely from the method title", () => {
  assert.equal(resolvePaymentMethodType({ title: "Tunai", payment_type: "invalid" }), PAYMENT_METHOD_TYPES.CASH);
  assert.equal(resolvePaymentMethodType({ title: "Transfer", payment_type: null }), PAYMENT_METHOD_TYPES.MANUAL);
});

test("cash closing follows each method's declared setting", () => {
  const methods = [
    { title: "Cash", payment_type: "cash", include_in_cash_closing: true },
    { title: "QRIS", payment_type: "manual", include_in_cash_closing: false },
    { title: "Cashless", payment_type: "manual", include_in_cash_closing: true }
  ];

  assert.equal(isPaymentMethodIncludedInCashClosing(methods[0]), true);
  assert.equal(isCashPaymentTitle("Cash", methods), true);
  assert.equal(isCashPaymentTitle("QRIS", methods), false);
  assert.equal(isCashPaymentTitle("Cashless", methods), true);
});

test("payment method icons infer common methods and honor an explicit selection", () => {
  assert.equal(resolvePaymentMethodIcon({ title: "Tunai" }), "cash");
  assert.equal(resolvePaymentMethodIcon({ title: "QRIS", payment_type: "manual" }), "qris");
  assert.equal(resolvePaymentMethodIcon({ title: "Transfer Bank" }), "transfer");
  assert.equal(resolvePaymentMethodIcon({ title: "E-Wallet" }), "ewallet");
  assert.equal(resolvePaymentMethodIcon({ title: "EDC BCA" }), "edc");
  assert.equal(resolvePaymentMethodIcon({ title: "Pembayaran", icon_key: "qris" }), "qris");
  assert.equal(resolvePaymentMethodIcon({ title: "Tunai", icon_key: "unknown" }), "cash");
});

test("payment icon options are unique and include a fallback", () => {
  const keys = PAYMENT_METHOD_ICON_OPTIONS.map(option => option.value);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes("other"));
});
