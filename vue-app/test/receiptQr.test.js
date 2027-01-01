import assert from "node:assert/strict";
import { test } from "node:test";
import {
  generateReceiptQrDataUrl,
  isValidReceiptQrUrl
} from "../src/domain/receiptQr.js";

test("receipt QR accepts only safe HTTP and HTTPS URLs", () => {
  assert.equal(isValidReceiptQrUrl("https://example.com/feedback"), true);
  assert.equal(isValidReceiptQrUrl("http://localhost:3000/feedback"), true);
  assert.equal(isValidReceiptQrUrl("javascript:alert(1)"), false);
  assert.equal(isValidReceiptQrUrl("ftp://example.com/file"), false);
  assert.equal(isValidReceiptQrUrl("https://user:pass@example.com/feedback"), false);
  assert.equal(isValidReceiptQrUrl(`https://example.com/${"a".repeat(2050)}`), false);
});

test("receipt QR generator returns a PNG data URL", async () => {
  const qrDataUrl = await generateReceiptQrDataUrl("https://example.com/feedback");

  assert.match(qrDataUrl, /^data:image\/png;base64,/);
  assert.throws(
    () => generateReceiptQrDataUrl("javascript:alert(1)"),
    /HTTP atau HTTPS/
  );
});
