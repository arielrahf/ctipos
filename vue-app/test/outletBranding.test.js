import assert from "node:assert/strict";
import { test } from "node:test";
import {
  getOutletReceiptQrUrl,
  LEGACY_OUTLET_BRANDING,
  normalizeOutletBranding
} from "../src/domain/outletBranding.js";

test("legacy KoPinisi outlet keeps its existing receipt details", () => {
  const branding = normalizeOutletBranding({}, LEGACY_OUTLET_BRANDING.name);

  assert.equal(branding.name, LEGACY_OUTLET_BRANDING.name);
  assert.equal(branding.address, LEGACY_OUTLET_BRANDING.address);
  assert.equal(branding.wifi, LEGACY_OUTLET_BRANDING.wifi);
});

test("outlet branding uses DEVIEL when no outlet name is configured", () => {
  assert.equal(normalizeOutletBranding({}).name, "DEVIEL");
});

test("new outlet branding does not inherit KoPinisi-specific contact details", () => {
  const branding = normalizeOutletBranding({}, "DEVIEL Setiabudi");

  assert.equal(branding.name, "DEVIEL Setiabudi");
  assert.equal(branding.address, "");
  assert.equal(branding.phone, "");
  assert.equal(branding.wifi, "");
});

test("legacy default QR mode normalizes to no QR", () => {
  const branding = normalizeOutletBranding({
    qrMode: "default",
    qrImageUrl: "/legacy-qr.png"
  }, "DEVIEL Setiabudi");

  assert.equal(branding.qrMode, "none");
  assert.equal(getOutletReceiptQrUrl(branding), "");
});

test("receipt QR URL is returned only for configured QR modes", () => {
  assert.equal(getOutletReceiptQrUrl({
    qrMode: "image",
    qrImageUrl: "/outlet-qr.png"
  }), "/outlet-qr.png");
  assert.equal(getOutletReceiptQrUrl({
    qrMode: "url",
    qrCodeUrl: "data:image/png;base64,generated"
  }), "data:image/png;base64,generated");
  assert.equal(getOutletReceiptQrUrl({
    qrMode: "none",
    qrImageUrl: "/stale-qr.png"
  }), "");
});
