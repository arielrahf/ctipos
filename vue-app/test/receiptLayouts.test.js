import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDefaultReceiptLayouts,
  isReceiptSectionVisible,
  normalizeReceiptLayouts
} from "../src/domain/receiptLayouts.js";

test("receipt layouts provide independent defaults for all four receipt types", () => {
  const layouts = createDefaultReceiptLayouts();

  assert.deepEqual(layouts.customer.sectionOrder, [
    "branding", "orderNumber", "date", "time", "customer", "orderType",
    "items", "totals", "footer", "feedback", "status", "message"
  ]);
  assert.deepEqual(layouts.crew.sectionOrder, [
    "branding", "orderNumber", "date", "time", "customer", "orderType",
    "items", "notice", "message"
  ]);
  assert.deepEqual(layouts.shift.sectionOrder.slice(0, 3), [
    "branding", "shiftInfo", "cashManagement"
  ]);
  assert.deepEqual(layouts.refund.sectionOrder, [
    "branding", "orderInfo", "items", "total", "footer", "message"
  ]);
});

test("legacy grouped order information expands to editable per-field sections", () => {
  const layouts = normalizeReceiptLayouts({
    customer: {
      sectionOrder: ["branding", "orderInfo", "items"],
      hiddenSections: ["orderInfo"]
    }
  });

  assert.deepEqual(
    layouts.customer.sectionOrder.slice(0, 7),
    ["branding", "orderNumber", "date", "time", "customer", "orderType", "items"]
  );
  assert.deepEqual(layouts.customer.hiddenSections, [
    "orderNumber", "date", "time", "customer", "orderType"
  ]);
});

test("receipt layout normalization removes unknown/duplicate sections and caps custom text", () => {
  const layouts = normalizeReceiptLayouts({
    customer: {
      sectionOrder: ["items", "items", "not-a-section"],
      hiddenSections: ["totals", "not-a-section", "totals"],
      customText: "x".repeat(300)
    }
  });

  assert.equal(layouts.customer.sectionOrder[0], "items");
  assert.equal(new Set(layouts.customer.sectionOrder).size, layouts.customer.sectionOrder.length);
  assert.ok(!layouts.customer.sectionOrder.includes("not-a-section"));
  assert.deepEqual(layouts.customer.hiddenSections, ["totals"]);
  assert.equal(layouts.customer.customText.length, 240);
  assert.equal(isReceiptSectionVisible(layouts.customer, "totals"), false);
  assert.equal(isReceiptSectionVisible(layouts.customer, "items"), true);
});

test("receipt logos normalize independently and support a legacy shared logo", () => {
  const layouts = normalizeReceiptLayouts({
    customer: { logoUrl: "customer-logo.png" },
    shift: { logoUrl: "", logoEnabled: false }
  }, "legacy-logo.png");

  assert.equal(layouts.customer.logoUrl, "customer-logo.png");
  assert.equal(layouts.crew.logoUrl, "legacy-logo.png");
  assert.equal(layouts.shift.logoUrl, "");
  assert.equal(layouts.shift.logoEnabled, false);
  assert.equal(layouts.refund.logoUrl, "legacy-logo.png");
});
