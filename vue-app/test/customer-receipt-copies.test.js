import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CUSTOMER_RECEIPT_COPY_FORMATS,
  createDefaultCustomerReceiptCopyFormats,
  isValidCustomerReceiptCopyFormats,
  normalizeCustomerReceiptCopyFormats
} from "../src/domain/customerReceiptCopies.js";

test("customer copy layouts default to feedback QR first and simple afterward", () => {
  assert.deepEqual(createDefaultCustomerReceiptCopyFormats(), [
    "feedback",
    "simple",
    "simple",
    "simple",
    "simple"
  ]);
});

test("saved customer copy layouts are kept while missing or invalid values use defaults", () => {
  assert.deepEqual(normalizeCustomerReceiptCopyFormats([
    CUSTOMER_RECEIPT_COPY_FORMATS.SIMPLE,
    "invalid",
    CUSTOMER_RECEIPT_COPY_FORMATS.FEEDBACK
  ]), [
    "simple",
    "simple",
    "feedback",
    "simple",
    "simple"
  ]);
});

test("customer copy layouts must contain five supported formats", () => {
  assert.equal(isValidCustomerReceiptCopyFormats(
    createDefaultCustomerReceiptCopyFormats()
  ), true);
  assert.equal(isValidCustomerReceiptCopyFormats(["feedback"]), false);
  assert.equal(isValidCustomerReceiptCopyFormats([
    "feedback", "simple", "simple", "simple", "invalid"
  ]), false);
});
