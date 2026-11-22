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

const ESC = 0x1b;
const GS = 0x1d;
const THERMAL_COLUMNS = PAPER_COLUMNS;
const THERMAL_PRINT_WIDTH_DOTS = 384;
const thermalEncoder = new TextEncoder();

function thermalText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[×]/g, "x")
    .replace(/[—–]/g, "-")
    .replace(/[^\x20-\x7e]/g, "?");
}

function wrapThermalText(value, width = THERMAL_COLUMNS) {
  const text = thermalText(value).replace(/\s+/g, " ").trim();
  if (!text) return [""];

  const lines = [];
  let line = "";
  for (const word of text.split(" ")) {
    let remaining = word;
    while (remaining.length > width) {
      if (line) {
        lines.push(line);
        line = "";
      }
      lines.push(remaining.slice(0, width));
      remaining = remaining.slice(width);
    }
    if (!remaining) continue;
    if (!line) line = remaining;
    else if (line.length + remaining.length + 1 <= width) line += ` ${remaining}`;
    else {
      lines.push(line);
      line = remaining;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function formatThermalPair(label, value, width = THERMAL_COLUMNS) {
  const left = thermalText(label);
  const right = thermalText(value);
  if (left.length + right.length + 1 <= width) {
    return [`${left}${" ".repeat(width - left.length - right.length)}${right}`];
  }
  return [...wrapThermalText(left, width), right.padStart(width)];
}

class EscPosReceiptBuilder {
  constructor() {
    this.bytes = [ESC, 0x40];
  }

  command(...bytes) {
    this.bytes.push(...bytes);
  }

  append(bytes) {
    for (const byte of bytes) this.bytes.push(byte);
  }

  line(value = "", { align = 0, bold = false, size = 0 } = {}) {
    this.command(ESC, 0x61, align, ESC, 0x45, bold ? 1 : 0, GS, 0x21, size);
    this.append(thermalEncoder.encode(thermalText(value)));
    this.command(0x0a);
  }

  lines(values, options) {
    for (const value of values) this.line(value, options);
  }

  pair(label, value, options) {
    this.lines(formatThermalPair(label, value), options);
  }

  divider() {
    this.line("-".repeat(THERMAL_COLUMNS));
  }

  raster(image) {
    if (!image || !image.widthBytes || !image.height || !image.data?.length) return;
    const bandHeight = 8;
    for (let offset = 0; offset < image.height; offset += bandHeight) {
      const height = Math.min(bandHeight, image.height - offset);
      this.command(
        GS, 0x76, 0x30, 0,
        image.widthBytes & 0xff, (image.widthBytes >> 8) & 0xff,
        height & 0xff, (height >> 8) & 0xff
      );
      const start = offset * image.widthBytes;
      this.append(image.data.subarray(start, start + height * image.widthBytes));
    }
    this.command(0x0a);
  }

  finish() {
    this.command(ESC, 0x45, 0, GS, 0x21, 0, ESC, 0x61, 0);
    return Uint8Array.from(this.bytes);
  }
}

function appendThermalItem(builder, item, { withPrice }) {
  const quantityAndName = `${Number(item.quantity) || 0} x ${itemName(item)}`;
  if (withPrice) {
    const amount = formatCurrency(itemSubtotal(item));
    const line = formatThermalPair(quantityAndName, amount);
    if (line.length === 1) builder.line(line[0], { bold: true });
    else {
      builder.lines(wrapThermalText(quantityAndName), { bold: true });
      builder.lines(formatThermalPair("", amount));
    }
  } else {
    builder.lines(wrapThermalText(quantityAndName), { bold: true });
  }
  if (item.notes) builder.lines(wrapThermalText(`Catatan: ${item.notes}`));
  if (withPrice) {
    const refunded = refundedQuantity(item);
    if (refunded) builder.lines(wrapThermalText(`Refund ${refunded} item`));
  }
}

export async function rasterizeReceiptLogo(
  url,
  maxWidth = 184,
  printWidth = THERMAL_PRINT_WIDTH_DOTS
) {
  const image = new Image();
  image.src = url;
  await image.decode();

  const logoWidth = Math.min(maxWidth, image.naturalWidth);
  const height = Math.max(1, Math.round(image.naturalHeight * logoWidth / image.naturalWidth));
  const width = Math.max(logoWidth, printWidth);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Logo nota tidak dapat disiapkan untuk printer.");

  context.fillStyle = "#fff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, Math.floor((width - logoWidth) / 2), 0, logoWidth, height);
  const pixels = context.getImageData(0, 0, width, height).data;
  const widthBytes = Math.ceil(width / 8);
  const data = new Uint8Array(widthBytes * height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = (y * width + x) * 4;
      const luminance = pixels[pixel] * 0.299 + pixels[pixel + 1] * 0.587 + pixels[pixel + 2] * 0.114;
      if (luminance < 170) {
        data[y * widthBytes + Math.floor(x / 8)] |= 0x80 >> (x % 8);
      }
    }
  }
  return { widthBytes, height, data };
}

export function formatCustomerReceiptEscPos(order, logoRaster) {
  const items = Array.isArray(order?.order_items)
    ? order.order_items
    : Array.isArray(order?.items) ? order.items : [];
  const charges = Array.isArray(order?.order_charges)
    ? order.order_charges
    : Array.isArray(order?.charges) ? order.charges : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const totalRefunded = items.reduce((total, item) => total + refundedAmount(item), 0);
  const builder = new EscPosReceiptBuilder();

  builder.raster(logoRaster);
  builder.line("KoPinisi Coffee & Eatery", { align: 1, bold: true });
  builder.line("+62 815-1842-000", { align: 1 });
  builder.line("NOTA PEMBAYARAN", { align: 1, bold: true, size: 1 });
  builder.line(`Nomor Pesanan: #${orderNumber}`, { align: 1, bold: true });
  builder.pair("Tanggal:", formatReceiptDate(field(order, "createdAt", "created_at")));
  builder.pair("Waktu:", formatReceiptTime(field(order, "createdAt", "created_at")));
  builder.divider();
  builder.pair("Pelanggan:", field(order, "customerName", "customer_name") || "—");
  builder.pair("Jenis:", field(order, "orderType", "order_type") || "—");
  builder.pair("Metode:", field(order, "paymentMethodTitle", "payment_method_title") || "—");
  builder.divider();

  for (const item of items) appendThermalItem(builder, item, { withPrice: true });

  builder.divider();
  builder.pair("Subtotal:", formatCurrency(
    order.subtotal ?? items.reduce((sum, item) => sum + itemSubtotal(item), 0)
  ));
  if (charges.length) {
    for (const charge of charges) {
      builder.pair(`${charge.charge_title || charge.title || "Biaya"}:`, formatCurrency(charge.amount));
    }
  } else {
    if (Number(order.tax)) builder.pair("Tax:", formatCurrency(order.tax));
    if (Number(order.additional_fee)) builder.pair("Biaya tambahan:", formatCurrency(order.additional_fee));
  }
  builder.lines(formatThermalPair("TOTAL", formatCurrency(order.total)), { bold: true, size: 1 });
  if (totalRefunded) {
    builder.pair("Sudah direfund:", formatCurrency(totalRefunded));
    builder.pair("Sisa setelah refund:", formatCurrency(Math.max(0, Number(order.total) - totalRefunded)));
  }
  if (String(field(order, "paymentMethodTitle", "payment_method_title") || "").trim().toLocaleLowerCase("id-ID") === "tunai") {
    builder.pair("Uang diterima:", formatCurrency(field(order, "cashReceived", "cash_received")));
    builder.pair("Kembalian:", formatCurrency(field(order, "changeDue", "change_due")));
  }
  builder.divider();
  builder.line("Terima kasih", { align: 1, bold: true });
  builder.line("Wifi Password: bugis510", { align: 1 });
  builder.line("Instagram: kopinisijogja", { align: 1 });
  builder.line("**SUCCESS**", { align: 1, bold: true, size: 1 });
  return builder.finish();
}

export function formatCrewTicketEscPos(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const builder = new EscPosReceiptBuilder();

  builder.line(`Nomor Pesanan: #${orderNumber}`, { bold: true, size: 1 });
  builder.pair("Tanggal:", formatReceiptDate(field(order, "createdAt", "created_at")));
  builder.pair("Waktu:", formatReceiptTime(field(order, "createdAt", "created_at")));
  builder.pair("Pelanggan:", field(order, "customerName", "customer_name") || "Pelanggan");
  builder.pair("Jenis pesanan:", field(order, "orderType", "order_type") || "—");
  builder.divider();

  for (const item of items) appendThermalItem(builder, item, { withPrice: false });

  builder.line();
  builder.line();
  builder.line();
  builder.line();
  builder.line("**INI BUKAN STRUK**", { align: 1, bold: true });
  return builder.finish();
}
