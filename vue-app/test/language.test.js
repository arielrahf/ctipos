import assert from "node:assert/strict";
import { test } from "node:test";
import {
  language,
  normalizeLanguage,
  setLanguage,
  translate
} from "../src/domain/language.js";

test("language selection supports Indonesian and English with Indonesian fallback", () => {
  assert.equal(normalizeLanguage("en"), "en");
  assert.equal(normalizeLanguage("id"), "id");
  assert.equal(normalizeLanguage("unknown"), "id");

  setLanguage("en");
  assert.equal(translate("Keluar"), "Sign Out");
  assert.equal(translate("Lokasi Absensi"), "Attendance Location");
  assert.equal(translate("Jadwal Mingguan"), "Weekly Schedule");
  assert.equal(translate("Reservasi"), "Reservations");
  assert.equal(translate("Aktif dan akan datang"), "Active and Upcoming");
  assert.equal(translate("RIWAYAT INVENTORY"), "INVENTORY HISTORY");
  assert.equal(translate("Kelompok menu"), "Menu group");
  assert.equal(translate("Metode Pembayaran"), "Payment Methods");
  assert.equal(translate("Beli X dapat Y"), "Buy X, Get Y");
  assert.equal(translate("PERMINTAAN BARANG"), "ITEM REQUEST");
  assert.equal(translate("NOTA PEMBAYARAN"), "PAYMENT RECEIPT");
  assert.equal(translate("Pilih metode pembayaran"), "Select payment method");
  assert.equal(translate("Minggu"), "Sunday");
  assert.equal(translate("Minggu (periode)"), "Week");
  assert.equal(translate("Selesai"), "Completed");
  assert.equal(translate("Selesai (kolom)"), "Ended");
  assert.equal(translate("Kembali ke menu Kasir"), "Back to Cashier Menu");
  assert.equal(translate("Pesanan Baru"), "New Order");
  assert.equal(
    translate("Pesanan baru dimulai. Keranjang dan nama pelanggan sudah dikosongkan."),
    "New order started. The cart and customer name have been cleared."
  );
  assert.equal(translate("Nama Barang"), "Item Name");
  assert.equal(translate("Nama kustom"), "Nama kustom");
  assert.equal(translate("Kopi Arabika"), "Kopi Arabika");
  assert.equal(translate("2 transaksi dan 4 refund dimuat."), "Loaded 2 transactions and 4 refunds.");
  assert.equal(translate("2 bulan berhasil diekspor dalam satu file Excel."), "Successfully exported 2 months to one Excel file.");
  assert.equal(translate("Katalog Barista belum memiliki barang."), "The Barista catalog does not have any items yet.");
  assert.equal(translate("Pembukuan gagal dimuat: Permission denied"), "Failed to load bookkeeping: Permission denied");
  assert.equal(translate("RINGKASAN PENJUALAN"), "SALES SUMMARY");
  assert.equal(translate("Hari ini"), "Today");
  assert.equal(translate("Bulan ini"), "This month");
  assert.equal(translate("menu ditampilkan"), "menu items shown");
  assert.equal(translate("Tanpa kategori"), "Uncategorized");
  assert.equal(translate("Penjualan setelah refund per bulan"), "Sales after refunds per month");
  assert.equal(translate("Grafik penjualan gagal dimuat: Timeout"), "Failed to load sales chart: Timeout");
  assert.equal(translate("KATALOG INVENTORY"), "INVENTORY CATALOG");
  assert.equal(translate("Perubahan disimpan ke katalog bersama."), "Changes are saved to the shared catalog.");
  assert.equal(translate("Ubah role akun yang sudah terdaftar."), "Change the role of a registered account.");
  assert.equal(translate("Kas Awal"), "Opening Cash");
  assert.equal(translate("Akhiri Shift"), "End Shift");
  assert.equal(translate("Menu tidak ditemukan."), "No menus found.");
  assert.equal(translate("Nominal penjualan bersih"), "Net sales amount");
  assert.equal(translate("RINCIAN DISKON/PROMO"), "DISCOUNT/PROMOTION DETAILS");
  assert.equal(translate("Kopi Arabika"), "Kopi Arabika");
  assert.equal(translate("refund"), "refund");
  assert.equal(translate("Pilih printer Bluetooth yang tersedia pada perangkat ini."), "Select an available Bluetooth printer on this device.");

  setLanguage("id");
  assert.equal(translate("Keluar"), "Keluar");
  assert.equal(language.value, "id");
});
