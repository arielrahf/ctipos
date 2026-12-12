import assert from "node:assert/strict";
import test from "node:test";
import { getPageIdFromPath, getPagePath } from "../src/domain/pageNavigation.js";

test("page paths are stable and support direct refresh routes", () => {
  const routes = [
    ["login", "/login"],
    ["dashboard", "/dashboard"],
    ["attendance", "/absensi"],
    ["inventory", "/inventory"],
    ["requestOrder", "/request-order"],
    ["recipes", "/resep"],
    ["orders", "/pesanan"],
    ["categories", "/kategori"],
    ["tax", "/tax"],
    ["additionalFee", "/biaya-tambahan"],
    ["discountPromo", "/diskon-promo"],
    ["paymentMethods", "/metode-pembayaran"],
    ["salesUpload", "/upload-penjualan"],
    ["history", "/riwayat"],
    ["bookkeeping", "/pembukuan"],
    ["catalog", "/kelola-barang"],
    ["users", "/kelola-akun"],
    ["outletProfile", "/kelola-outlet"],
    ["receiptSettings", "/pengaturan-struk"],
    ["schedule", "/jadwal-shift"],
    ["export", "/export-excel"],
    ["outletSelection", "/pilih-outlet"],
    ["outletAssignment", "/outlet-belum-ditetapkan"],
    ["outletExpired", "/masa-aktif-habis"]
  ];

  for (const [pageId, path] of routes) {
    assert.equal(getPagePath(pageId), path);
    assert.equal(getPageIdFromPath(path), pageId);
  }

  assert.equal(getPagePath("kasir"), "/");
  assert.equal(getPageIdFromPath("/"), null);
  assert.equal(getPageIdFromPath("/dashboard/"), "dashboard");
});

test("unknown page paths do not select an application page", () => {
  assert.equal(getPageIdFromPath("/not-a-page"), null);
  assert.equal(getPagePath("unknown"), "/dashboard");
});
