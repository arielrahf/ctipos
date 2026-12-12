import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LEGACY_OUTLET_BRANDING,
  normalizeOutletBranding
} from "../src/domain/outletBranding.js";

test("legacy KoPinisi outlet keeps its existing receipt details", () => {
  const branding = normalizeOutletBranding({}, LEGACY_OUTLET_BRANDING.name);

  assert.equal(branding.name, LEGACY_OUTLET_BRANDING.name);
  assert.equal(branding.address, LEGACY_OUTLET_BRANDING.address);
  assert.equal(branding.wifi, LEGACY_OUTLET_BRANDING.wifi);
});

test("new outlet branding does not inherit KoPinisi-specific contact details", () => {
  const branding = normalizeOutletBranding({}, "CTI POS Setiabudi");

  assert.equal(branding.name, "CTI POS Setiabudi");
  assert.equal(branding.address, "");
  assert.equal(branding.phone, "");
  assert.equal(branding.wifi, "");
});
