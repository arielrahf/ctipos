const PAPER_COLUMNS = 32;

function wrapText(value) {
  const words = String(value ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [""];

  const lines = [];
  let line = "";
  for (const word of words) {
    let remaining = word;
    while (remaining.length > PAPER_COLUMNS) {
      if (line) {
        lines.push(line);
        line = "";
      }
      lines.push(remaining.slice(0, PAPER_COLUMNS));
      remaining = remaining.slice(PAPER_COLUMNS);
    }
    if (!remaining) continue;
    if (!line) {
      line = remaining;
    } else if (line.length + remaining.length + 1 <= PAPER_COLUMNS) {
      line += ` ${remaining}`;
    } else {
      lines.push(line);
      line = remaining;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function centerText(value) {
  const text = String(value ?? "");
  if (text.length >= PAPER_COLUMNS) return text;
  const leftPadding = Math.floor((PAPER_COLUMNS - text.length) / 2);
  return `${" ".repeat(leftPadding)}${text}`;
}

function formatCurrency(value) {
  return `Rp${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(value) || 0)}`;
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

function parseReceiptDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatReceiptDate(value) {
  const date = parseReceiptDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit"
  }).format(date).replace(/\./g, "/");
}

export function formatReceiptTime(value) {
  const date = parseReceiptDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).format(date).replace(/:/g, ".");
}

function field(order, camelCase, snakeCase) {
  return order?.[camelCase] ?? order?.[snakeCase];
}

function itemName(item) {
  return item?.name || item?.product_name || "Item";
}

function itemSubtotal(item) {
  const storedSubtotal = Number(item?.subtotal);
  if (Number.isFinite(storedSubtotal)) return storedSubtotal;
  return (Number(item?.price) || 0) * (Number(item?.quantity) || 0);
}

function refundedQuantity(item) {
  return (item?.order_item_refunds || []).reduce(
    (total, refund) => total + (Number(refund.quantity) || 0),
    0
  );
}

function refundedAmount(item) {
  return (item?.order_item_refunds || []).reduce(
    (total, refund) => total + (Number(refund.amount) || 0),
    0
  );
}

function addWrapped(lines, value) {
  lines.push(...wrapText(value));
}

function addAmount(lines, label, amount) {
  const value = `${label}: ${formatCurrency(amount)}`;
  lines.push(...wrapText(value));
}

export function formatCustomerReceipt(order) {
  const items = Array.isArray(order?.order_items)
    ? order.order_items
    : Array.isArray(order?.items) ? order.items : [];
  const charges = Array.isArray(order?.order_charges)
    ? order.order_charges
    : Array.isArray(order?.charges) ? order.charges : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const totalRefunded = items.reduce((total, item) => total + refundedAmount(item), 0);
  const lines = [
    centerText("KoPinisi Coffee & Eatery"),
    centerText("+62 815-1842-000"),
    centerText("NOTA PEMBAYARAN"),
    ...wrapText(`Nomor Pesanan: #${orderNumber}`),
    ...wrapText(`Tanggal: ${formatReceiptDate(field(order, "createdAt", "created_at"))}`),
    ...wrapText(`Waktu: ${formatReceiptTime(field(order, "createdAt", "created_at"))}`),
    "-".repeat(PAPER_COLUMNS)
  ];

  addWrapped(lines, `Pelanggan: ${field(order, "customerName", "customer_name") || "—"}`);
  addWrapped(lines, `Jenis: ${field(order, "orderType", "order_type") || "—"}`);
  addWrapped(lines, `Metode: ${field(order, "paymentMethodTitle", "payment_method_title") || "—"}`);
  lines.push("-".repeat(PAPER_COLUMNS));

  for (const item of items) {
    addWrapped(lines, `${Number(item.quantity) || 0} x ${itemName(item)}`);
    addWrapped(lines, `  ${formatCurrency(itemSubtotal(item))}`);
    if (item.notes) addWrapped(lines, `  Catatan: ${item.notes}`);
    const refunded = refundedQuantity(item);
    if (refunded) addWrapped(lines, `  Refund ${refunded} item`);
  }

  lines.push("-".repeat(PAPER_COLUMNS));
  addAmount(lines, "Subtotal", order.subtotal ?? items.reduce((sum, item) => sum + itemSubtotal(item), 0));
  if (charges.length) {
    for (const charge of charges) {
      addAmount(lines, charge.charge_title || charge.title || "Biaya", charge.amount);
    }
  } else {
    if (Number(order.tax)) addAmount(lines, "Tax", order.tax);
    if (Number(order.additional_fee)) addAmount(lines, "Biaya tambahan", order.additional_fee);
  }
  addAmount(lines, "TOTAL", order.total);
  if (totalRefunded) {
    addAmount(lines, "Sudah direfund", totalRefunded);
    addAmount(lines, "Sisa setelah refund", Math.max(0, Number(order.total) - totalRefunded));
  }
  if (String(field(order, "paymentMethodTitle", "payment_method_title") || "").trim().toLocaleLowerCase("id-ID") === "tunai") {
    addAmount(lines, "Uang diterima", field(order, "cashReceived", "cash_received"));
    addAmount(lines, "Kembalian", field(order, "changeDue", "change_due"));
  }
  lines.push("-".repeat(PAPER_COLUMNS));
  lines.push(centerText("Terima kasih"));
  addWrapped(lines, "Wifi Password: bugis510");
  addWrapped(lines, "Instagram: kopinisijogja");
  lines.push(centerText("**SUCCESS**"));
  return lines.join("\n");
}

export function formatCrewTicket(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const lines = [
    ...wrapText(`Nomor Pesanan: #${orderNumber}`),
    ...wrapText(`Tanggal: ${formatReceiptDate(field(order, "createdAt", "created_at"))}`),
    ...wrapText(`Waktu: ${formatReceiptTime(field(order, "createdAt", "created_at"))}`),
    ...wrapText(`Pelanggan: ${field(order, "customerName", "customer_name") || "Pelanggan"}`),
    ...wrapText(`Jenis pesanan: ${field(order, "orderType", "order_type") || "—"}`),
    "-".repeat(PAPER_COLUMNS)
  ];

  for (const item of items) {
    addWrapped(lines, `${Number(item.quantity) || 0} x ${itemName(item)}`);
    if (item.notes) addWrapped(lines, `  Catatan: ${item.notes}`);
  }
  lines.push("", "", "");
  lines.push(centerText("**INI BUKAN STRUK**"));
  return lines.join("\n");
}
