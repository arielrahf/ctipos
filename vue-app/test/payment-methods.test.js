import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isCashPaymentMethod,
  PAYMENT_METHOD_TYPES,
  resolvePaymentMethodType
} from "../src/domain/paymentMethods.js";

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
