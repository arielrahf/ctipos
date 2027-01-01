import assert from "node:assert/strict";
import { test } from "node:test";
import { setLanguage } from "../src/domain/language.js";
import {
  formatCrewTicket,
  formatCrewTicketEscPos,
  formatCustomerReceipt,
  formatCustomerReceiptEscPos,
  formatOrderItemNote,
  getCrewBundleContents,
  getCrewTicketItemsForGroups,
  normalizeOrderItemNote,
  formatReceiptChargePercentage,
  formatRefundReceiptEscPos,
  formatShiftReceiptEscPos,
  getRefundReceiptItems,
  getThermalPaperFormat,
  formatReceiptDate,
  formatReceiptTime
} from "../src/domain/thermalReceipt.js";

function printableText(bytes) {
  let text = "";
  for (let index = 0; index < bytes.length;) {
    if (bytes[index] === 0x1b) {
      index += [0x61, 0x45, 0x4d].includes(bytes[index + 1]) ? 3 : 2;
    } else if (bytes[index] === 0x1d && bytes[index + 1] === 0x21) {
      index += 3;
    } else if (bytes[index] === 0x1d && bytes[index + 1] === 0x76 && bytes[index + 2] === 0x30) {
      const widthBytes = bytes[index + 4] + (bytes[index + 5] << 8);
      const height = bytes[index + 6] + (bytes[index + 7] << 8);
      index += 8 + widthBytes * height;
    } else {
      const byte = bytes[index++];
      if (byte === 0x0a) text += "\n";
      else if (byte >= 0x20 && byte <= 0x7e) text += String.fromCharCode(byte);
    }
  }
  return text;
}

function containsBytes(bytes, expected) {
  return bytes.some((_, index) =>
    expected.every((byte, offset) => bytes[index + offset] === byte)
  );
}

function countByteSequence(bytes, expected) {
  let count = 0;
  for (let index = 0; index <= bytes.length - expected.length; index += 1) {
    if (expected.every((byte, offset) => bytes[index + offset] === byte)) count += 1;
  }
  return count;
}

function textHasAlignment(bytes, text, alignment) {
  const encoded = [...new TextEncoder().encode(text)];
  for (let index = 0; index <= bytes.length - encoded.length; index += 1) {
    if (!encoded.every((byte, offset) => bytes[index + offset] === byte)) continue;
    for (let commandIndex = index - 1; commandIndex >= 2; commandIndex -= 1) {
      if (bytes[commandIndex] === 0x61 && bytes[commandIndex - 1] === 0x1b) {
        return bytes[commandIndex + 1] === alignment;
      }
    }
  }
  return false;
}

test("receipt date and time use the requested Indonesian formats", () => {
  const timestamp = "2026-11-22T04:30:00.000Z";

  assert.equal(formatReceiptDate(timestamp), "22/11/26");
  assert.equal(formatReceiptTime(timestamp), "11.30.00");
});

test("customer receipts follow the selected language", () => {
  setLanguage("en");
  try {
    const receipt = formatCustomerReceipt({
      orderId: "123",
      displayOrderNumber: 7,
      createdAt: "2026-11-22T04:30:00.000Z",
      subtotal: 10000,
      total: 10000,
      items: []
    });

    assert.match(receipt, /PAYMENT RECEIPT/);
    assert.match(receipt, /Order Number/);
    assert.match(receipt, /Date/);
    assert.match(receipt, /Time/);
    assert.match(receipt, /Rp10,000/);
    assert.doesNotMatch(receipt, /NOTA PEMBAYARAN|Nomor Pesanan|Tanggal|Waktu/);
  } finally {
    setLanguage("id");
  }
});

test("order item note labels are normalized without duplicates on every receipt path", () => {
  const note = "Catatan: Catatan: MIDELLO HOUSE BLEND";
  const order = {
    subtotal: 10000,
    total: 10000,
    items: [{ name: "Kopi", quantity: 1, price: 10000, subtotal: 10000, notes: note }]
  };
  const customerReceipt = formatCustomerReceipt(order);
  const customerEscPos = printableText(formatCustomerReceiptEscPos(order));
  const crewTicket = formatCrewTicket({ ...order, items: [{ ...order.items[0], notes: note }] });
  const crewEscPos = printableText(formatCrewTicketEscPos({
    ...order,
    items: [{ ...order.items[0], notes: note }]
  }));

  assert.equal(normalizeOrderItemNote(note), "MIDELLO HOUSE BLEND");
  assert.equal(formatOrderItemNote(note), "Catatan: MIDELLO HOUSE BLEND");
  for (const output of [customerReceipt, customerEscPos, crewTicket, crewEscPos]) {
    assert.match(output, /Catatan: MIDELLO HOUSE BLEND/);
    assert.doesNotMatch(output, /Catatan:\s+Catatan:/);
  }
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
  assert.match(receipt, /Tanggal\s+22\/11\/26\nWaktu\s+11\.30\.00/);
  assert.match(receipt, /Waktu\s+11\.30\.00\n-+/);
  assert.match(receipt, /Kopi Susu Gula Aren Extra\nShot/);
  assert.match(receipt, /Uang diterima\s+Rp30\.000/);
  assert.match(receipt, /Kembalian\s+Rp6\.000/);
  assert.ok(receipt.split("\n").every(line => line.length <= 32));
});

test("customer item and total lines align descriptions left and amounts right", () => {
  const receipt = formatCustomerReceipt({
    subtotal: 10000,
    total: 10000,
    items: [{ name: "Americano", quantity: 1, price: 10000, subtotal: 10000 }]
  });
  const lines = receipt.split("\n");

  assert.match(lines.find(line => line.startsWith("1 x Americano")), /^1 x Americano\s+Rp10\.000$/);
  assert.match(lines.find(line => line.startsWith("Subtotal")), /^Subtotal\s+Rp10\.000$/);
  assert.match(lines.find(line => line.startsWith("TOTAL")), /^TOTAL\s+Rp10\.000$/);
});

test("custom outlet branding is used across customer, refund, and shift receipts", () => {
  const branding = {
    name: "Outlet Cawang",
    tagline: "Kopi untuk semua",
    address: "Jl. Raya Cawang 12",
    phone: "+62 812-3456-7890",
    wifi: "cawang-wifi",
    instagram: "cawangcoffee",
    footer: "Sampai jumpa"
  };
  const order = {
    displayOrderNumber: 11,
    customerName: "Dina",
    orderType: "Dine In",
    subtotal: 18000,
    total: 18000,
    items: [{ name: "Americano", quantity: 1, subtotal: 18000 }]
  };
  const textReceipt = formatCustomerReceipt(order, 58, branding);
  const printedReceipt = printableText(
    formatCustomerReceiptEscPos(order, null, 58, null, false, branding)
  );
  const refundReceipt = printableText(formatRefundReceiptEscPos(order, null, 58, branding));
  const shiftReceipt = printableText(formatShiftReceiptEscPos({}, 58, branding));

  for (const receipt of [textReceipt, printedReceipt, refundReceipt, shiftReceipt]) {
    assert.match(receipt, /Outlet Cawang/);
    assert.match(receipt, /Jl\. Raya Cawang 12/);
    assert.match(receipt, /\+62 812-3456-7890/);
    assert.doesNotMatch(receipt, /KoPinisi Coffee|Bonjotan/);
  }
  assert.match(textReceipt, /Sampai jumpa/);
  assert.match(textReceipt, /cawang-wifi/);
  assert.match(printedReceipt, /cawangcoffee/);
  for (const receipt of [refundReceipt, shiftReceipt]) {
    assert.match(receipt, /Sampai jumpa/);
    assert.match(receipt, /cawang-wifi/);
    assert.match(receipt, /cawangcoffee/);
  }
});

test("customer receipts show promotion discounts and free item quantities without the promo code", () => {
  const order = {
    subtotal: 10000,
    discountAmount: 5000,
    promoCode: "BUY2GET1",
    order_promotions: [{ code: "BUY2GET1" }],
    total: 5500,
    items: [{
      name: "Kopi",
      quantity: 2,
      price: 5000,
      subtotal: 5000,
      promoFreeQuantity: 1
    }],
    charges: [{ title: "PPN", percentage: 10, amount: 500 }]
  };
  const receipt = formatCustomerReceipt(order);
  const printedReceipt = printableText(formatCustomerReceiptEscPos(order));

  assert.match(receipt, /1 item gratis/);
  assert.match(receipt, /Diskon\/Promo\s+-Rp5\.000/);
  assert.doesNotMatch(receipt, /BUY2GET1/);
  assert.match(printedReceipt, /Diskon\/Promo\s+-Rp 5\.000/);
  assert.doesNotMatch(printedReceipt, /BUY2GET1/);
});

test("customer receipts show reservation deposit applied and remaining payment", () => {
  const order = {
    displayOrderNumber: 20,
    customerName: "Ariel",
    reservationName: "UII",
    orderType: "Dine In",
    paymentMethodTitle: "QRIS",
    subtotal: 500_000,
    total: 500_000,
    depositApplied: 100_000,
    amountDue: 400_000,
    items: [{ name: "Paket", quantity: 1, subtotal: 500_000 }]
  };

  const textReceipt = formatCustomerReceipt(order);
  const thermalReceipt = printableText(formatCustomerReceiptEscPos(order));

  assert.match(textReceipt, /Pelanggan\s+UII - Ariel/);
  assert.match(textReceipt, /DP reservasi dipakai\s+Rp100\.000/);
  assert.match(textReceipt, /Perlu dibayar\s+Rp400\.000/);
  assert.ok(textReceipt.indexOf("**SUCCESS**") > textReceipt.indexOf("Perlu dibayar"));
  assert.match(thermalReceipt, /Pelanggan\s+UII - Ariel/);
  assert.match(thermalReceipt, /DP reservasi dipakai\s+Rp 100\.000/);
  assert.match(thermalReceipt, /Perlu dibayar\s+Rp 400\.000/);
  assert.ok(thermalReceipt.indexOf("**SUCCESS**") > thermalReceipt.indexOf("Perlu dibayar"));
});

test("customer copy can omit feedback QR while keeping the main receipt footer", () => {
  const order = {
    displayOrderNumber: 21,
    customerName: "Ariel",
    orderType: "Dine In",
    subtotal: 25_000,
    total: 25_000,
    paymentMethodTitle: "QRIS",
    depositApplied: 5_000,
    amountDue: 20_000,
    items: [{ name: "Kopi", quantity: 1, subtotal: 25_000 }]
  };
  const qrRaster = {
    widthBytes: 1,
    height: 8,
    data: new Uint8Array(8).fill(0xff)
  };
  const completeCopy = formatCustomerReceiptEscPos(order, null, 58, qrRaster, true);
  const simpleCopy = formatCustomerReceiptEscPos(order, null, 58, qrRaster, false);
  const completeText = printableText(completeCopy);
  const simpleText = printableText(simpleCopy);

  assert.equal(countByteSequence(completeCopy, [0x1d, 0x76, 0x30, 0]), 1);
  assert.equal(countByteSequence(simpleCopy, [0x1d, 0x76, 0x30, 0]), 0);
  assert.match(completeText, /Saran & Kritik/);
  assert.match(completeText, /DP reservasi dipakai\s+Rp 5\.000/);
  assert.ok(completeText.trimEnd().endsWith("**SUCCESS**"));
  assert.match(simpleText, /Nomor Pesanan: #21/);
  assert.match(simpleText, /Pelanggan\s+Ariel/);
  assert.match(simpleText, /Total\s+Rp 25\.000/);
  assert.match(simpleText, /DP reservasi dipakai\s+Rp 5\.000/);
  assert.match(simpleText, /Perlu dibayar\s+Rp 20\.000/);
  assert.doesNotMatch(simpleText, /Saran & Kritik|Pendapat anda sangat berarti/);
  assert.match(simpleText, /Kata sandi Wi-Fi: bugis510/);
  assert.match(simpleText, /Instagram: kopinisijogja/);
  assert.ok(simpleText.indexOf("**SUCCESS**") > simpleText.indexOf("Instagram: kopinisijogja"));
  assert.ok(simpleText.trimEnd().endsWith("**SUCCESS**"));
});

test("crew ticket prints order notes without customer receipt prices", () => {
  const order = {
    displayOrderNumber: 8,
    createdAt: "2026-11-22T04:30:00.000Z",
    customerName: "Rina",
    orderType: "Take Away",
    items: [{ name: "Kopi Susu", quantity: 1, price: 18000, notes: "Catatan: Less ice, no sugar" }]
  };
  const ticket = formatCrewTicket(order);

  assert.match(ticket, /^ *#8\n *Take Away\n *Rina\n *22\/11\/26 11\.30\.00\n-+/);
  assert.doesNotMatch(ticket, /ORDER UNTUK CREW/);
  const itemLine = ticket.split("\n").find(line => line.startsWith("Kopi Susu"));
  assert.equal(itemLine.length, 32);
  assert.match(itemLine, /^Kopi Susu\s+x 1$/);
  assert.match(ticket, /Catatan: Less ice, no sugar\n\n\n +\*\*INI BUKAN STRUK\*\*\n{4}$/);
  assert.doesNotMatch(ticket, /Catatan: Catatan:/);
  assert.doesNotMatch(ticket, /Rp18\.000/);
});

test("crew tickets print bundle contents scaled by bundle quantity", () => {
  const order = {
    items: [{
      name: "Paket Ngopi",
      quantity: 2,
      bundle_components: [
        { name: "Kopi Susu", quantity: 1 },
        { name: "Roti Bakar", quantity: 2 }
      ]
    }]
  };
  const tickets = [
    formatCrewTicket(order),
    printableText(formatCrewTicketEscPos(order))
  ];

  assert.deepEqual(getCrewBundleContents(order.items[0]), [
    { name: "Kopi Susu", quantity: 2 },
    { name: "Roti Bakar", quantity: 4 }
  ]);
  for (const ticket of tickets) {
    assert.match(ticket, /Paket Ngopi\s+x 2/);
    assert.match(ticket, /Isi paket: 2[×x] Kopi Susu \+\s*4[×x]\s*Roti Bakar/);
    assert.doesNotMatch(ticket, /Rp/);
  }
});

test("reservation receipts combine reservation and customer names", () => {
  const order = {
    display_order_number: 14,
    reservation_name: "UII",
    customer_name: "Ariel",
    order_type: "Dine In",
    items: [{ name: "Americano", quantity: 1 }],
    order_items: [{
      id: 21,
      product_name: "Americano",
      order_item_refunds: [{
        id: 31,
        quantity: 1,
        amount: 18000,
        reason: "Pesanan salah",
        created_at: "2026-11-22T04:45:00.000Z"
      }]
    }]
  };

  assert.match(formatCustomerReceipt(order), /Pelanggan\s+UII - Ariel/);
  assert.match(printableText(formatCustomerReceiptEscPos(order)), /Pelanggan\s+UII - Ariel/);
  assert.match(formatCrewTicket(order), /\n\s+UII - Ariel\n/);
  assert.match(printableText(formatCrewTicketEscPos(order)), /\nUII - Ariel\n/);
  assert.match(printableText(formatRefundReceiptEscPos(order)), /Pelanggan\s+UII - Ariel/);
});

test("customer receipt includes centered address and charge percentages", () => {
  const order = {
    displayOrderNumber: 9,
    customerName: "Dina",
    orderType: "Dine In",
    createdAt: "2026-11-22T04:30:00.000Z",
    paymentMethodTitle: "Tunai",
    subtotal: 10000,
    total: 11000,
    cashReceived: 12000,
    changeDue: 1000,
    charges: [{ title: "PPN", percentage: 10, amount: 1000 }],
    items: [{ name: "Americano", quantity: 1, price: 10000, subtotal: 10000 }]
  };
  const textReceipt = formatCustomerReceipt(order);
  const thermalReceipt = printableText(formatCustomerReceiptEscPos(order));

  assert.match(textReceipt, /Jl\. Bonjotan 2, Sardonoharjo/);
  assert.match(textReceipt, /Ngaglik, Kab\. Sleman/);
  assert.match(textReceipt, /PPN \(10%\)\s+Rp1\.000/);
  assert.match(thermalReceipt, /Jl\. Bonjotan 2, Sardonoharjo/);
  assert.match(thermalReceipt, /Ngaglik, Kab\. Sleman/);
  assert.match(thermalReceipt, /PPN \(10%\)/);
});

test("customer ESC/POS receipt includes a raster logo, feedback QR, and styled payment hierarchy", () => {
  const receipt = formatCustomerReceiptEscPos({
    displayOrderNumber: 7,
    customerName: "Dina",
    orderType: "Dine In",
    createdAt: "2026-11-22T04:30:00.000Z",
    paymentMethodTitle: "Tunai",
    subtotal: 24000,
    total: 24000,
    cashReceived: 30000,
    changeDue: 6000,
    items: [{ name: "Kopi Susu Gula Aren", quantity: 2, subtotal: 24000 }]
  },
  { widthBytes: 48, height: 40, data: new Uint8Array(48 * 40).fill(0x80) },
  58,
  { widthBytes: 48, height: 8, data: new Uint8Array(48 * 8).fill(0x80) });
  const text = printableText(receipt);

  assert.ok(containsBytes(receipt, [0x1d, 0x76, 0x30, 0]));
  assert.equal(countByteSequence(receipt, [0x1d, 0x76, 0x30, 0]), 6);
  assert.ok(containsBytes(receipt, [0x1d, 0x76, 0x30, 0, 48, 0, 8, 0]));
  assert.ok(containsBytes(receipt, [0x1b, 0x45, 1]));
  assert.match(text, /NOTA PEMBAYARAN/);
  assert.match(text, /Nomor Pesanan: #7/);
  assert.match(text, /Tanggal\s+22\/11\/26/);
  assert.match(text, /Waktu\s+11\.30\.00/);
  assert.match(text, /Kopi Susu Gula Aren x 2/);
  assert.match(text, /@Rp 12\.000/);
  assert.match(text, /Subtotal\s+Rp 24\.000/);
  assert.ok(text.indexOf("Metode") > text.indexOf("Total"));
  assert.match(text, /Uang diterima\s+Rp 30\.000/);
  assert.match(text, /Kembalian\s+Rp 6\.000/);
  assert.ok(text.indexOf("Saran & Kritik") > text.indexOf("Instagram: kopinisijogja"));
  assert.match(text, /Pendapat anda sangat berarti\s+bagi kami \^_\^/);
  assert.match(text, /\*\*SUCCESS\*\*/);
  assert.doesNotMatch(text, /Terima kasih/);
});

test("customer ESC/POS receipt can omit its logo independently", () => {
  const receipt = formatCustomerReceiptEscPos(
    { displayOrderNumber: 8, subtotal: 1000, total: 1000, items: [] },
    { widthBytes: 48, height: 8, data: new Uint8Array(48 * 8).fill(0x80) },
    58,
    null,
    false,
    { name: "Outlet Tes", receiptLayouts: { customer: { logoEnabled: false } } }
  );

  assert.equal(countByteSequence(receipt, [0x1d, 0x76, 0x30, 0]), 0);
  assert.match(printableText(receipt), /Outlet Tes/);
});

test("refund receipt prints only refunded items and omits customer payment details", () => {
  const receipt = formatRefundReceiptEscPos({
    displayOrderNumber: 14,
    customerName: "Dina",
    orderType: "Dine In",
    paymentMethodTitle: "Tunai",
    cashReceived: 50000,
    createdAt: "2026-11-22T04:30:00.000Z",
    order_items: [
      {
        id: 21,
        product_name: "Americano",
        order_item_refunds: [{
          id: 31,
          quantity: 1,
          amount: 18000,
          reason: "Pesanan salah",
          created_at: "2026-11-22T04:45:00.000Z"
        }]
      },
      {
        id: 22,
        product_name: "Kopi Susu",
        order_item_refunds: [{
          id: 32,
          quantity: 1,
          amount: 12000,
          reason: "Pesanan salah",
          created_at: "2026-11-22T04:45:00.000Z"
        }]
      }
    ]
  }, { widthBytes: 48, height: 40, data: new Uint8Array(48 * 40).fill(0x80) });
  const text = printableText(receipt);

  assert.match(text, /REFUND/);
  assert.match(text, /Nomor Pesanan: #14/);
  assert.match(text, /Americano x 1/);
  assert.match(text, /Kopi Susu x 1/);
  assert.match(text, /@Rp 18\.000/);
  assert.match(text, /Alasan\s+Pesanan salah/);
  assert.equal(text.match(/Pesanan salah/g)?.length, 1);
  assert.match(text, /Total Refund\s+Rp 30\.000/);
  assert.doesNotMatch(text, /Metode|Uang diterima|Kembalian/);
  assert.match(text, /Kata sandi Wi-Fi: bugis510/);
  assert.match(text, /Instagram: kopinisijogja/);
  assert.ok(containsBytes(receipt, [0x1d, 0x76, 0x30, 0]));
  assert.equal(countByteSequence(receipt, [0x1d, 0x76, 0x30, 0]), 5);
  assert.ok(containsBytes(receipt, [
    0x1b, 0x61, 1, 0x1b, 0x4d, 0, 0x1b, 0x45, 1, 0x1d, 0x21, 0x11
  ]));
});

test("customer, refund, crew, and shift receipts leave one tear-off feed line", () => {
  const customerText = printableText(formatCustomerReceiptEscPos({
    displayOrderNumber: 1,
    total: 0,
    items: []
  }));
  const refundText = printableText(formatRefundReceiptEscPos({
    displayOrderNumber: 1,
    order_items: []
  }));
  const crewText = printableText(formatCrewTicketEscPos({
    displayOrderNumber: 1,
    items: []
  }));
  const shiftText = printableText(formatShiftReceiptEscPos({}));

  for (const text of [customerText, refundText, crewText, shiftText]) {
    assert.equal(text.match(/\n+$/)?.[0].length, 2);
  }
});

test("refund preview allocates each refunded item's taxes from the order charges", () => {
  const items = getRefundReceiptItems({
    subtotal: 38000,
    tax: 3800,
    additional_fee: 1900,
    order_charges: [
      { charge_type: "tax", charge_title: "PPN", percentage: 10, amount: 3800 },
      { charge_type: "additional_fee", charge_title: "Tax Service", percentage: 5, amount: 1900 }
    ],
    order_items: [
      {
        id: 21,
        product_name: "Kopi Susu",
        price: 18000,
        order_item_refunds: [{ quantity: 1, amount: 20700 }]
      },
      {
        id: 22,
        product_name: "Americano",
        price: 20000,
        order_item_refunds: [{ quantity: 1, amount: 23000 }]
      }
    ]
  });

  assert.deepEqual(items[0].refundCharges, [
    { title: "PPN", percentage: 10, amount: 1800 },
    { title: "Tax Service", percentage: 5, amount: 900 }
  ]);
  assert.equal(items[0].baseAmount, 18000);
  assert.equal(items[0].unitPrice, 18000);
  assert.deepEqual(items[1].refundCharges, [
    { title: "PPN", percentage: 10, amount: 2000 },
    { title: "Tax Service", percentage: 5, amount: 1000 }
  ]);
  assert.equal(items[1].baseAmount, 20000);
});

test("refund preview uses the discounted net item value as its refund base", () => {
  const [item] = getRefundReceiptItems({
    subtotal: 10000,
    discount_amount: 1000,
    tax: 900,
    total: 9900,
    order_charges: [
      { charge_type: "tax", charge_title: "PPN", percentage: 10, amount: 900 }
    ],
    order_items: [{
      id: 31,
      product_name: "Kopi",
      quantity: 2,
      price: 5000,
      subtotal: 9000,
      order_item_refunds: [{ quantity: 1, amount: 4950 }]
    }]
  });

  assert.equal(item.baseAmount, 4500);
  assert.deepEqual(item.refundCharges, [
    { title: "PPN", percentage: 10, amount: 450 }
  ]);
});

test("refund receipt charge percentages omit fractional digits", () => {
  assert.equal(formatReceiptChargePercentage(10.5), "10%");
  assert.equal(formatReceiptChargePercentage(5), "5%");
  assert.equal(formatReceiptChargePercentage(null), "");
});

test("refund ESC/POS receipt prints each refunded item's tax breakdown", () => {
  const receipt = formatRefundReceiptEscPos({
    displayOrderNumber: 123,
    subtotal: 38000,
    tax: 3800,
    additional_fee: 1900,
    order_charges: [
      { charge_type: "tax", charge_title: "PPN", percentage: 10.5, amount: 3800 },
      { charge_type: "additional_fee", charge_title: "Tax Service", percentage: 5, amount: 1900 }
    ],
    order_items: [
      {
        id: 21,
        product_name: "Kopi Susu",
        price: 18000,
        order_item_refunds: [{
          quantity: 1,
          amount: 20700,
          created_at: "2026-11-22T04:45:00.000Z"
        }]
      },
      {
        id: 22,
        product_name: "Americano",
        price: 20000,
        order_item_refunds: [{
          quantity: 1,
          amount: 23000,
          created_at: "2026-11-22T04:45:00.000Z"
        }]
      }
    ]
  }, { widthBytes: 48, height: 40, data: new Uint8Array(48 * 40).fill(0x80) });
  const text = printableText(receipt);

  assert.ok(text.indexOf("PPN (10%)") > text.indexOf("Kopi Susu x 1"));
  assert.match(text, /Kopi Susu x 1\s+Rp 18\.000/);
  assert.match(text, /Americano x 1\s+Rp 20\.000/);
  assert.doesNotMatch(text, /Kopi Susu x 1\s+Rp 20\.700/);
  assert.match(text, /PPN \(10%\)\s+Rp 1\.800/);
  assert.doesNotMatch(text, /PPN \(10,5%\)/);
  assert.match(text, /Tax Service \(5%\)\s+Rp 900/);
  assert.ok(text.indexOf("Americano x 1") > text.indexOf("Tax Service (5%)"));
  assert.match(text, /Total Refund\s+Rp 43\.700/);
});

test("customer QRIS receipt omits cash received and change fields in preview and print", () => {
  const order = {
    displayOrderNumber: 10,
    customerName: "Dina",
    orderType: "Dine In",
    paymentMethodTitle: "QRIS",
    subtotal: 18000,
    total: 18000,
    cashReceived: 0,
    changeDue: 0,
    items: [{ name: "Americano", quantity: 1, subtotal: 18000 }]
  };
  const preview = formatCustomerReceipt(order);
  const printed = printableText(formatCustomerReceiptEscPos(order, {
    widthBytes: 48,
    height: 40,
    data: new Uint8Array(48 * 40).fill(0x80)
  }));

  assert.match(preview, /Metode\s+QRIS/);
  assert.match(printed, /Metode\s+QRIS/);
  assert.doesNotMatch(preview, /Uang diterima|Kembalian/);
  assert.doesNotMatch(printed, /Uang diterima|Kembalian/);
});

test("crew ESC/POS ticket keeps its order layout and does not print prices or a logo", () => {
  const ticket = formatCrewTicketEscPos({
    displayOrderNumber: 8,
    createdAt: "2026-11-22T04:30:00.000Z",
    customerName: "Rina",
    orderType: "Take Away",
    items: [{ name: "Kopi Susu", quantity: 1, price: 18000, notes: "Catatan: Less ice" }]
  });
  const text = printableText(ticket);

  const orderNumberLine = text.split("\n")[0];
  assert.equal(orderNumberLine.trim(), "#8");
  assert.match(text, /^ *#8\n *Take Away\n *Rina\n *22\/11\/26 11\.30\.00\n/);
  assert.ok(containsBytes(ticket, [0x1d, 0x21, 0x11]));
  assert.match(text, /\nRina\n/);
  assert.doesNotMatch(text, /Nomor Pesanan|Tanggal|Waktu|Pelanggan|Jenis pesanan/);
  assert.match(text, /Minuman:/);
  assert.match(text, /Kopi Susu\s+x 1/);
  assert.match(text, /Catatan: Less ice/);
  assert.match(text, /Catatan: Less ice\n\n\n\n\*\*INI BUKAN STRUK\*\*/);
  assert.match(text, /\*\*INI BUKAN STRUK\*\*/);
  assert.ok(text.endsWith("**INI BUKAN STRUK**\n\n"));
  assert.doesNotMatch(text, /Catatan: Catatan:|Rp18\.000|KoPinisi Coffee|ORDER UNTUK CREW/);
  assert.ok(!containsBytes(ticket, [0x1d, 0x76, 0x30, 0]));
});

test("crew ESC/POS ticket prints only the outlet logo slot and name from branding", () => {
  const text = printableText(formatCrewTicketEscPos(
    { items: [] },
    58,
    {
      name: "Outlet Cawang",
      address: "Jl. Raya Cawang 12",
      wifi: "cawang-wifi",
      instagram: "cawangcoffee",
      footer: "Sampai jumpa"
    }
  ));

  assert.match(text, /Outlet Cawang/);
  assert.doesNotMatch(text, /Jl\. Raya Cawang|cawang-wifi|cawangcoffee|Sampai jumpa/);
});

test("crew tickets group drinks before food regardless of cart order", () => {
  const order = {
    items: [
      { name: "Sop Ubi", quantity: 1, menu_group: "Makanan" },
      { name: "Ice Chocolate", quantity: 1, menu_group: "Minuman" }
    ]
  };
  const ticketFormats = [
    formatCrewTicket(order),
    printableText(formatCrewTicketEscPos(order))
  ];

  for (const ticket of ticketFormats) {
    const drinksHeading = ticket.indexOf("Minuman:");
    const drinkItem = ticket.indexOf("Ice Chocolate");
    const foodHeading = ticket.indexOf("Makanan:");
    const foodItem = ticket.indexOf("Sop Ubi");

    assert.ok(drinksHeading >= 0);
    assert.ok(drinksHeading < drinkItem);
    assert.ok(drinkItem < foodHeading);
    assert.ok(foodHeading < foodItem);
    assert.match(ticket, /Ice Chocolate +x 1\n\nMakanan:/);
  }
});

test("crew tickets preserve and filter dynamically configured menu groups", () => {
  const order = {
    items: [
      { name: "Brownies", quantity: 1, menu_group: "Dessert" },
      { name: "Roti Bakar", quantity: 1, menu_group: "Makanan" },
      { name: "Americano", quantity: 1, menu_group: "Minuman" }
    ]
  };
  const ticketFormats = [
    formatCrewTicket(order),
    printableText(formatCrewTicketEscPos(order))
  ];

  for (const ticket of ticketFormats) {
    assert.ok(ticket.indexOf("Minuman:") < ticket.indexOf("Makanan:"));
    assert.ok(ticket.indexOf("Makanan:") < ticket.indexOf("Dessert:"));
  }
  assert.deepEqual(
    getCrewTicketItemsForGroups(order.items, ["Dessert"]).map(item => item.name),
    ["Brownies"]
  );
});

test("crew receipt copies can independently select food, drinks, or both", () => {
  const items = [
    { name: "Roti Bakar", quantity: 1, menu_group: "Makanan" },
    { name: "Americano", quantity: 1, menu_group: "Minuman" }
  ];

  assert.deepEqual(
    getCrewTicketItemsForGroups(items, ["Makanan"]).map(item => item.name),
    ["Roti Bakar"]
  );
  assert.deepEqual(
    getCrewTicketItemsForGroups(items, ["Minuman"]).map(item => item.name),
    ["Americano"]
  );
  assert.deepEqual(
    getCrewTicketItemsForGroups(items, ["Makanan", "Minuman"]).map(item => item.name),
    ["Americano", "Roti Bakar"]
  );
});

test("shift receipt separates pre-tax sales, tax, payment details, and final total", () => {
  const shift = {
    employeeName: "Dina",
    startedAt: "2026-11-22T04:30:00.000Z",
    endedAt: "2026-11-22T08:30:00.000Z",
    openingCash: 700000,
    closingCash: 718480,
    endShiftReport: {
      expectedClosingCash: 718480,
      cashVariance: 0,
      refundTotal: 0,
      paymentTotals: [
        { title: "Tunai", grossAmount: 18480, refundAmount: 0, amount: 18480 },
        { title: "QRIS", grossAmount: 16170, refundAmount: 0, amount: 16170 }
      ],
      itemSales: [{
        name: "Americano",
        quantity: 2,
        unitPrice: 15000,
        amount: 30000,
        refundedQuantity: 0,
        refundedAmount: 0,
        netAmount: 30000
      }],
      chargeTotals: [
        { title: "Tax Service", percentage: 5, amount: 1500, refundAmount: 0 },
        { title: "PPN", percentage: 10.5, amount: 3150, refundAmount: 0 }
      ]
    }
  };
  for (const paperWidth of [58, 75, 80]) {
    const text = printableText(formatShiftReceiptEscPos(shift, paperWidth));
    const { columns } = getThermalPaperFormat(paperWidth);

    assert.match(text, /REKAP END SHIFT/);
    for (const heading of [
      "KAS MANAJEMEN",
      "DETAIL TRANSAKSI",
      "ITEM TERJUAL PER PRODUK",
      "RINCIAN DISKON/PROMO",
      "RINCIAN PAJAK & ADDITIONAL FEE",
      "DETAIL PEMBAYARAN",
      "TOTAL TRANSAKSI"
    ]) {
      assert.match(text, new RegExp(`-+\\n\\s*${heading}\\s*\\n-+`));
    }
    assert.match(text, /Tax Service \(5%\)\s+Rp 1\.500/);
    assert.match(text, /PPN \(10%\)\s+Rp 3\.150/);
    assert.match(text, /Total Pajak & Additional Fee\s+Rp 4\.650/);
    assert.match(text, /Total Transaksi Bersih\s+Rp 30\.000/);
    assert.ok(text.indexOf("DETAIL PEMBAYARAN") < text.indexOf("TOTAL TRANSAKSI"));
    assert.ok(text.indexOf("TOTAL TRANSAKSI") < text.indexOf("Total Setelah Pajak"));
    assert.doesNotMatch(
      text.slice(text.indexOf("RINCIAN PAJAK"), text.indexOf("DETAIL PEMBAYARAN")),
      /Total Setelah Pajak/
    );
    assert.match(text, /Tunai\nPenjualan\s+Rp 18\.480\nRefund\s+Rp 0\nTotal\s+Rp 18\.480\n\n/);
    assert.match(text, /Americano.*x 2/);
    assert.ok(text.split("\n").every(line => line.length <= columns));
  }
});

test("shift ESC/POS receipt can omit its logo while keeping outlet identity", () => {
  const receipt = formatShiftReceiptEscPos(
    {},
    58,
    { name: "Outlet Tes", receiptLayouts: { shift: { logoEnabled: false } } },
    { widthBytes: 48, height: 8, data: new Uint8Array(48 * 8).fill(0x80) }
  );

  assert.equal(countByteSequence(receipt, [0x1d, 0x76, 0x30, 0]), 0);
  assert.match(printableText(receipt), /Outlet Tes/);
  assert.match(printableText(receipt), /REKAP END SHIFT/);
});

test("shift receipt prints the discount total below sold items and promotion details", () => {
  const text = printableText(formatShiftReceiptEscPos({
    endShiftReport: {
      discountTotal: 3500,
      promotionTotals: [
        { code: "DISKON10", title: "Diskon 10%", amount: 2500, orderCount: 2 },
        { code: "BUY2GET1", title: "Beli 2 Dapat 1", amount: 1000, orderCount: 1 }
      ],
      itemSales: [{ name: "Kopi", quantity: 2, amount: 20000 }],
      paymentTotals: [],
      chargeTotals: []
    }
  }));
  const soldItemsIndex = text.indexOf("ITEM TERJUAL PER PRODUK");
  const soldQuantityIndex = text.indexOf("Item Terjual");
  const discountSummaryIndex = text.indexOf("Diskon/Promo");
  const promotionDetailsIndex = text.indexOf("RINCIAN DISKON/PROMO");
  const taxDetailsIndex = text.indexOf("RINCIAN PAJAK");

  assert.ok(soldQuantityIndex < discountSummaryIndex);
  assert.ok(discountSummaryIndex < soldItemsIndex);
  assert.match(text, /Diskon\/Promo\s+Rp 3\.500/);
  assert.match(text, /DISKON10 - Diskon 10%/);
  assert.match(text, /Diskon\s+Rp 2\.500/);
  assert.match(text, /Transaksi\s+2/);
  assert.match(text, /BUY2GET1 - Beli 2 Dapat 1/);
  assert.match(text, /Total Diskon\/Promo\s+Rp 3\.500/);
  assert.ok(soldItemsIndex < promotionDetailsIndex);
  assert.ok(promotionDetailsIndex < taxDetailsIndex);
});

test("shift receipt separates sold items, adds spacing, and omits the total for a single item", () => {
  const text = printableText(formatShiftReceiptEscPos({
    endShiftReport: {
      paymentTotals: [],
      itemSales: [
        {
          name: "Ice Americano",
          quantity: 1,
          unitPrice: 25000,
          amount: 25000,
          refundedQuantity: 1,
          refundedAmount: 28875,
          refundCharges: [
            { title: "PPN", percentage: 10.5, amount: 2625 },
            { title: "Tax Service", percentage: 5, amount: 1250 }
          ],
          netAmount: -3875
        },
        {
          name: "Banana Coffee Frappe",
          quantity: 1,
          unitPrice: 35000,
          amount: 35000,
          refundedQuantity: 0,
          refundedAmount: 0,
          netAmount: 35000
        }
      ],
      chargeTotals: []
    }
  }));
  const americanoIndex = text.indexOf("Ice Americano x 1");
  const bananaIndex = text.indexOf("Banana Coffee Frappe x 1");

  assert.ok(americanoIndex >= 0);
  assert.ok(bananaIndex > americanoIndex);
  assert.match(text, /Ice Americano x 1\n@Rp 25\.000\nRefund 1 item\nPPN:\s+Rp 2\.625\nTax Service:\s+Rp 1\.250\nTotal Refund:\s+Rp 28\.875\n\nBanana Coffee Frappe x 1\n@Rp 35\.000/);
  const itemSection = text.slice(
    text.indexOf("ITEM TERJUAL PER PRODUK"),
    text.indexOf("RINCIAN PAJAK")
  );
  assert.doesNotMatch(itemSection, /Bersih/);
  assert.doesNotMatch(text, /Banana Coffee Frappe x 1\n@Rp 35\.000\nTotal/);
});

test("shift receipt right-aligns amounts and leaves unit prices on the left", () => {
  for (const paperWidth of [58, 75, 80]) {
    const receipt = formatShiftReceiptEscPos({
      endShiftReport: {
        itemSales: [{
          name: "Americano",
          quantity: 2,
          unitPrice: 18000,
          amount: 36000,
          refundedQuantity: 1,
          refundedAmount: 20700,
          refundCharges: [{ title: "PPN", amount: 2700 }]
        }],
        promotionTotals: [{ code: "DISKON10", title: "Diskon 10%", amount: 5000 }],
        paymentTotals: [],
        chargeTotals: []
      }
    }, paperWidth);
    const { columns } = getThermalPaperFormat(paperWidth);
    const text = printableText(receipt);
    const discountLine = text.split("\n").find(line =>
      line.startsWith("Diskon") && line.includes("Rp 5.000")
    );
    const itemTotalLine = text.split("\n").find(line =>
      line.startsWith("Total") && line.includes("Rp 36.000")
    );
    const refundLine = text.split("\n").find(line =>
      line.startsWith("Total Refund:") && line.includes("Rp 20.700")
    );

    assert.ok(textHasAlignment(receipt, "@Rp 18.000", 0));
    assert.equal(discountLine.length, columns);
    assert.ok(discountLine.endsWith("Rp 5.000"));
    assert.equal(itemTotalLine.length, columns);
    assert.ok(itemTotalLine.endsWith("Rp 36.000"));
    assert.equal(refundLine.length, columns);
    assert.ok(refundLine.endsWith("Rp 20.700"));
  }
});

test("receipt templates reorder and hide sections independently without changing transaction values", () => {
  const receiptLayouts = {
    customer: {
      sectionOrder: ["totals", "items", "message", "branding", "orderInfo", "footer", "feedback", "status"],
      hiddenSections: ["branding", "orderInfo", "footer", "feedback", "status"],
      customText: "Pesan customer"
    },
    crew: {
      sectionOrder: ["message", "items", "orderInfo", "branding", "notice"],
      hiddenSections: ["notice"],
      customText: "Catatan barista"
    },
    shift: {
      sectionOrder: ["total", "items", "branding", "shiftInfo", "cashManagement", "transactionSummary", "promotions", "charges", "payments", "footer", "message"],
      hiddenSections: ["transactionSummary", "promotions", "charges", "payments", "footer"],
      customText: "Catatan shift"
    },
    refund: {
      sectionOrder: ["message", "total", "items", "orderInfo", "branding", "footer"],
      hiddenSections: ["branding", "footer"],
      customText: "Catatan refund"
    }
  };
  const branding = { name: "Outlet Tes", receiptLayouts };
  const customerOrder = {
    id: "order-1",
    displayOrderNumber: "001",
    createdAt: "2026-11-22T04:30:00.000Z",
    customerName: "Dina",
    orderType: "Dine In",
    paymentMethodTitle: "Tunai",
    subtotal: 12000,
    total: 12000,
    items: [{ name: "Americano", quantity: 1, price: 12000, subtotal: 12000 }]
  };
  const customerReceipt = formatCustomerReceipt(customerOrder, 58, branding);
  assert.ok(customerReceipt.indexOf("TOTAL") < customerReceipt.indexOf("Americano"));
  assert.ok(customerReceipt.includes("Pesan customer"));
  assert.ok(!customerReceipt.includes("Outlet Tes"));
  assert.ok(!customerReceipt.includes("Saran & Kritik"));
  const customerEscPos = printableText(formatCustomerReceiptEscPos(
    customerOrder,
    null,
    58,
    null,
    false,
    branding
  ));
  assert.ok(customerEscPos.indexOf("Total") < customerEscPos.indexOf("Americano"));
  assert.ok(customerEscPos.includes("Pesan customer"));
  assert.ok(!customerEscPos.includes("Outlet Tes"));

  const crewReceipt = formatCrewTicket({
    ...customerOrder,
    items: [{ name: "Americano", quantity: 1, notes: "Less sugar" }]
  }, 58, branding);
  assert.ok(crewReceipt.indexOf("Catatan barista") < crewReceipt.indexOf("Americano"));
  assert.ok(!crewReceipt.includes("INI BUKAN STRUK"));
  assert.ok(crewReceipt.includes("Less sugar"));
  const crewEscPos = printableText(formatCrewTicketEscPos({
    ...customerOrder,
    items: [{ name: "Americano", quantity: 1, notes: "Less sugar" }]
  }, 58, branding));
  assert.ok(crewEscPos.indexOf("Catatan barista") < crewEscPos.indexOf("Americano"));
  assert.ok(!crewEscPos.includes("INI BUKAN STRUK"));

  const shiftReceipt = printableText(formatShiftReceiptEscPos({
    employeeName: "Dina",
    startedAt: "2026-11-22T01:00:00.000Z",
    endedAt: "2026-11-22T09:00:00.000Z",
    endShiftReport: {
      itemSales: [{ name: "Americano", quantity: 1, amount: 12000, unitPrice: 12000 }],
      paymentTotals: [{ title: "Tunai", amount: 12000 }],
      chargeTotals: []
    }
  }, 58, branding));
  assert.ok(shiftReceipt.indexOf("TOTAL TRANSAKSI") < shiftReceipt.indexOf("Americano"));
  assert.ok(shiftReceipt.includes("Catatan shift"));
  assert.ok(!shiftReceipt.includes("DETAIL TRANSAKSI"));

  const refundReceipt = printableText(formatRefundReceiptEscPos({
    id: "order-2",
    displayOrderNumber: "002",
    customer_name: "Dina",
    order_type: "Dine In",
    created_at: "2026-11-22T04:30:00.000Z",
    order_items: [{
      id: "item-1",
      product_name: "Americano",
      quantity: 1,
      price: 12000,
      subtotal: 12000,
      order_item_refunds: [{
        id: "refund-1",
        quantity: 1,
        amount: 12000,
        reason: "Pesanan tidak sesuai",
        created_at: "2026-11-22T04:35:00.000Z"
      }]
    }]
  }, null, 58, branding));
  assert.ok(refundReceipt.indexOf("Catatan refund") < refundReceipt.indexOf("Total Refund"));
  assert.ok(!refundReceipt.includes("Outlet Tes"));
});

test("customer and crew order identity fields can be hidden independently", () => {
  const branding = {
    name: "Outlet Tes",
    receiptLayouts: {
      customer: { hiddenSections: ["date", "customer"] },
      crew: { hiddenSections: ["orderType"] }
    }
  };
  const order = {
    displayOrderNumber: "007",
    createdAt: "2026-11-22T04:30:00.000Z",
    customerName: "Dina",
    orderType: "Dine In",
    items: [{ name: "Americano", quantity: 1 }]
  };

  const customerReceipt = formatCustomerReceipt(order, 58, branding);
  assert.ok(customerReceipt.includes("Nomor Pesanan: #007"));
  assert.doesNotMatch(customerReceipt, /Tanggal\s+22\/11\/26/);
  assert.ok(!customerReceipt.includes("Pelanggan"));
  assert.match(customerReceipt, /Jenis\s+Dine In/);

  const crewReceipt = formatCrewTicket(order, 58, branding);
  assert.equal(crewReceipt.split("\n")[0].trim(), "#007");
  assert.match(crewReceipt, /\n\s+Dina\n/);
  assert.match(crewReceipt, /\n\s+22\/11\/26 11\.30\.00\n/);
  assert.ok(!crewReceipt.includes("Jenis pesanan"));
});

test("receipt layouts adapt to the selected paper width", () => {
  const expectedFormats = [
    [58, 32, 384],
    [75, 42, 512],
    [80, 48, 576]
  ];

  for (const [paperWidth, columns, widthDots] of expectedFormats) {
    assert.deepEqual(getThermalPaperFormat(paperWidth), { columns, widthDots });
    const text = printableText(formatCrewTicketEscPos({
      displayOrderNumber: 8,
      createdAt: "2026-11-22T04:30:00.000Z",
      customerName: "Rina",
      orderType: "Take Away",
      items: [{ name: "Kopi Susu", quantity: 2 }]
    }, paperWidth));
    const itemLine = text.split("\n").find(line => line.startsWith("Kopi Susu"));

    assert.equal(text.split("\n")[0].trim(), "#8");
    assert.equal(itemLine.length, columns);
  }
});
