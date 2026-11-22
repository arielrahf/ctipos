import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCrewTicket, formatCustomerReceipt } from "../src/domain/thermalReceipt.js";

test("customer thermal receipt includes payment totals and wraps long item names", () => {
  const receipt = formatCustomerReceipt({
    orderId: "123",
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
  assert.match(receipt, /Kopi Susu Gula Aren Extra\nShot/);
  assert.match(receipt, /Uang diterima: Rp30\.000/);
  assert.match(receipt, /Kembalian: Rp6\.000/);
  assert.ok(receipt.split("\n").every(line => line.length <= 32));
});

test("crew ticket prints order notes without customer receipt prices", () => {
  const ticket = formatCrewTicket({
    customerName: "Rina",
    orderType: "Take Away",
    items: [{ name: "Kopi Susu", quantity: 1, price: 18000, notes: "Less ice, no sugar" }]
  });

  assert.match(ticket, /ORDER UNTUK CREW/);
  assert.match(ticket, /Less ice, no sugar/);
  assert.doesNotMatch(ticket, /Rp18\.000/);
});
