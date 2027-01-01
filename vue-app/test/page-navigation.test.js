import assert from "node:assert/strict";
import test from "node:test";
import { getPageIdFromPath, getPagePath } from "../src/domain/pageNavigation.js";

test("page paths are stable and support direct refresh routes", () => {
  const routes = [
    ["login", "/login"],
    ["dashboard", "/dashboard"],
    ["attendance", "/attendance"],
    ["inventory", "/inventory"],
    ["requestOrder", "/request-order"],
    ["recipes", "/recipes"],
    ["orders", "/orders"],
    ["categories", "/categories"],
    ["tax", "/tax"],
    ["additionalFee", "/additional-fees"],
    ["discountPromo", "/discount-promotions"],
    ["paymentMethods", "/payment-methods"],
    ["salesUpload", "/sales-upload"],
    ["history", "/history"],
    ["bookkeeping", "/bookkeeping"],
    ["catalog", "/manage-inventory"],
    ["users", "/manage-accounts"],
    ["outletProfile", "/outlet-profile"],
    ["receiptSettings", "/receipt-settings"],
    ["schedule", "/shift-schedule"],
    ["export", "/export-excel"],
    ["outletSelection", "/outlet-selection"],
    ["outletAssignment", "/outlet-assignment-required"],
    ["outletExpired", "/outlet-access-expired"]
  ];

  for (const [pageId, path] of routes) {
    assert.equal(getPagePath(pageId), path);
    assert.equal(getPageIdFromPath(path), pageId);
  }

  assert.equal(getPagePath("kasir"), "/");
  assert.equal(getPageIdFromPath("/"), null);
  assert.equal(getPageIdFromPath("/dashboard/"), "dashboard");
});

test("legacy Indonesian page paths continue resolving for existing bookmarks", () => {
  const legacyPaths = [
    ["/absensi", "attendance"],
    ["/resep", "recipes"],
    ["/pesanan", "orders"],
    ["/kategori", "categories"],
    ["/biaya-tambahan", "additionalFee"],
    ["/diskon-promo", "discountPromo"],
    ["/metode-pembayaran", "paymentMethods"],
    ["/upload-penjualan", "salesUpload"],
    ["/riwayat", "history"],
    ["/pembukuan", "bookkeeping"],
    ["/kelola-barang", "catalog"],
    ["/kelola-akun", "users"],
    ["/kelola-outlet", "outletProfile"],
    ["/pengaturan-struk", "receiptSettings"],
    ["/jadwal-shift", "schedule"],
    ["/pilih-outlet", "outletSelection"],
    ["/outlet-belum-ditetapkan", "outletAssignment"],
    ["/masa-aktif-habis", "outletExpired"]
  ];

  for (const [path, pageId] of legacyPaths) {
    assert.equal(getPageIdFromPath(path), pageId);
  }
});

test("unknown page paths do not select an application page", () => {
  assert.equal(getPageIdFromPath("/not-a-page"), null);
  assert.equal(getPagePath("unknown"), "/dashboard");
});
