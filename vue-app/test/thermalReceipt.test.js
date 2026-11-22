import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatCrewTicket,
  formatCustomerReceipt,
  formatReceiptDate,
  formatReceiptTime
} from "../src/domain/thermalReceipt.js";

test("receipt date and time use the requested Indonesian formats", () => {
  const timestamp = "2026-11-22T04:30:00.000Z";

  assert.equal(formatReceiptDate(timestamp), "22/11/26");
  assert.equal(formatReceiptTime(timestamp), "11.30.00");
});

test("customer thermal receipt includes payment totals and wraps long item names", () => {
  const receipt = formatCustomerReceipt({
    orderId: "123",
    displayOrderNumber: 7,
    customerName: "Dina",
    orderType: "Dine In",
    createdAt: "2026-11-22T04:30:00.000Z",
    paymentMethodTitle: "Tunai",
    subtotal: 24000,
    total: 24000,
    cashReceived: 30000,
    changeDue: 6000,
    items: [{
      name: "Kopi Susu Gula Aren Extra Shot",
      quantity: 2,
      price: 12000,
      subtotal: 24000
    }]
  });

  assert.match(receipt, /NOTA PEMBAYARAN/);
  assert.match(receipt, /NOTA PEMBAYARAN\nNomor Pesanan: #7/);
  assert.match(receipt, /Tanggal: 22\/11\/26\nWaktu: 11\.30\.00/);
  assert.match(receipt, /Waktu: 11\.30\.00\n-+/);
  assert.match(receipt, /Kopi Susu Gula Aren Extra\nShot/);
  assert.match(receipt, /Uang diterima: Rp30\.000/);
  assert.match(receipt, /Kembalian: Rp6\.000/);
  assert.ok(receipt.split("\n").every(line => line.length <= 32));
});

test("crew ticket prints order notes without customer receipt prices", () => {
  const ticket = formatCrewTicket({
    displayOrderNumber: 8,
    createdAt: "2026-11-22T04:30:00.000Z",
    customerName: "Rina",
    orderType: "Take Away",
    items: [{ name: "Kopi Susu", quantity: 1, price: 18000, notes: "Less ice, no sugar" }]
  });

  assert.match(ticket, /^Nomor Pesanan: #8\nTanggal: 22\/11\/26\nWaktu: 11\.30\.00\nPelanggan: Rina\nJenis pesanan: Take Away/);
  assert.doesNotMatch(ticket, /ORDER UNTUK CREW/);
  assert.match(ticket, /1 x Kopi Susu\nCatatan: Less ice, no sugar\n\n\n\n +\*\*INI BUKAN STRUK\*\*$/);
  assert.doesNotMatch(ticket, /Rp18\.000/);
});
