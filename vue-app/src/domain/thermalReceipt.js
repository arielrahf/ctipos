const PAPER_COLUMNS = 32;
export const CUSTOMER_RECEIPT_ADDRESS = "Jl. Bonjotan 2, Sardonoharjo, Ngaglik, Kab. Sleman";

function wrapText(value, width = PAPER_COLUMNS) {
  const words = String(value ?? "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [""];

  const lines = [];
  let line = "";
  for (const word of words) {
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
    if (!line) {
      line = remaining;
    } else if (line.length + remaining.length + 1 <= width) {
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

function chargeLabel(charge) {
  const title = charge?.charge_title || charge?.title || "Biaya";
  if (charge?.percentage == null || charge.percentage === "") return title;
  const percentage = Number(charge.percentage);
  return Number.isFinite(percentage) ? `${title} (${Math.trunc(percentage)}%)` : title;
}

function formatCurrency(value) {
  return `Rp${new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 }).format(Number(value) || 0)}`;
}

function formatPreviewCurrency(value) {
  return formatCurrency(value).replace(/^Rp/, "Rp ");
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

function pairLines(label, value) {
  const left = String(label ?? "");
  const right = String(value ?? "");
  if (left.length + right.length + 1 <= PAPER_COLUMNS) {
    return [`${left}${" ".repeat(PAPER_COLUMNS - left.length - right.length)}${right}`];
  }
  return [...wrapText(left), ...wrapText(right).map(line => line.padStart(PAPER_COLUMNS))];
}

function crewNote(note) {
  const text = String(note ?? "").trim();
  if (!text) return "";
  return /^catatan:\s*/i.test(text) ? text : `Catatan: ${text}`;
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
    ...wrapText(CUSTOMER_RECEIPT_ADDRESS).map(centerText),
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
      addAmount(lines, chargeLabel(charge), charge.amount);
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
    ...pairLines("Nomor Pesanan", `#${orderNumber}`),
    ...pairLines("Tanggal", formatReceiptDate(field(order, "createdAt", "created_at"))),
    ...pairLines("Waktu", formatReceiptTime(field(order, "createdAt", "created_at"))),
    ...pairLines("Pelanggan", field(order, "customerName", "customer_name") || "Pelanggan"),
    ...pairLines("Jenis pesanan", field(order, "orderType", "order_type") || "—"),
    "-".repeat(PAPER_COLUMNS)
  ];

  for (const item of items) {
    lines.push(...crewItemLines(item));
    if (item.notes) addWrapped(lines, crewNote(item.notes));
  }
  lines.push("", "");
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

function crewItemLines(item, wrap = wrapText) {
  const quantity = `x ${Number(item.quantity) || 0}`;
  const nameWidth = Math.max(1, PAPER_COLUMNS - quantity.length - 1);
  const nameLines = wrap(itemName(item), nameWidth);
  const lastNameLine = nameLines.pop() || "";
  const padding = " ".repeat(Math.max(1, PAPER_COLUMNS - lastNameLine.length - quantity.length));
  return [...nameLines, `${lastNameLine}${padding}${quantity}`];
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

  line(value = "", { align = 0, bold = false, size = 0, font = 0 } = {}) {
    this.command(ESC, 0x61, align, ESC, 0x4d, font, ESC, 0x45, bold ? 1 : 0, GS, 0x21, size);
    this.append(thermalEncoder.encode(thermalText(value)));
    this.command(0x0a);
  }

  lines(values, options) {
    for (const value of values) this.line(value, options);
  }

  pair(label, value, { labelBold = false, valueBold = true, size = 0, font = 0 } = {}) {
    const left = thermalText(label);
    const right = thermalText(value);
    if (left.length + right.length + 1 <= THERMAL_COLUMNS) {
      this.command(ESC, 0x61, 0, ESC, 0x4d, font, ESC, 0x45, labelBold ? 1 : 0, GS, 0x21, size);
      this.append(thermalEncoder.encode(left));
      this.command(ESC, 0x45, valueBold ? 1 : 0);
      this.append(thermalEncoder.encode(
        `${" ".repeat(THERMAL_COLUMNS - left.length - right.length)}${right}`
      ));
      this.command(0x0a);
      return;
    }

    this.lines(wrapThermalText(left), { bold: labelBold, size, font });
    this.lines(wrapThermalText(right).map(line => line.padStart(THERMAL_COLUMNS)), {
      bold: valueBold,
      size,
      font
    });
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
  const quantity = Number(item.quantity) || 0;
  const quantityAndName = withPrice
    ? `${itemName(item)} x ${quantity}`
    : `${quantity} x ${itemName(item)}`;
  if (withPrice) {
    builder.pair(quantityAndName, formatPreviewCurrency(itemSubtotal(item)));
    const unitPrice = item.price ?? (quantity ? itemSubtotal(item) / quantity : 0);
    builder.line(`${formatPreviewCurrency(unitPrice)} / item`, { font: 1 });
  } else {
    builder.lines(wrapThermalText(quantityAndName), { bold: true });
  }
  if (item.notes) builder.lines(wrapThermalText(`Catatan: ${item.notes}`), { font: withPrice ? 1 : 0 });
  if (withPrice) {
    const refunded = refundedQuantity(item);
    if (refunded) builder.lines(wrapThermalText(`Refund ${refunded} item`), { font: 1 });
    builder.line("", { font: 1 });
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
  builder.lines(wrapThermalText(CUSTOMER_RECEIPT_ADDRESS), { align: 1, font: 1 });
  builder.line("+62 815-1842-000", { align: 1, font: 1 });
  builder.line("NOTA PEMBAYARAN", { align: 1, font: 1 });
  builder.line(`Nomor Pesanan: #${orderNumber}`, { align: 1, bold: true, font: 1 });
  builder.divider();
  builder.line("", { font: 1 });
  builder.pair("Tanggal", formatReceiptDate(field(order, "createdAt", "created_at")));
  builder.pair("Waktu", formatReceiptTime(field(order, "createdAt", "created_at")));
  builder.pair("Pelanggan", field(order, "customerName", "customer_name") || "—");
  builder.pair("Jenis pesanan", field(order, "orderType", "order_type") || "—");
  builder.divider();
  builder.line("", { font: 1 });

  for (const item of items) appendThermalItem(builder, item, { withPrice: true });

  builder.divider();
  builder.line("", { font: 1 });
  builder.pair("Subtotal", formatPreviewCurrency(
    order.subtotal ?? items.reduce((sum, item) => sum + itemSubtotal(item), 0)
  ));
  if (charges.length) {
    for (const charge of charges) {
      builder.pair(chargeLabel(charge), formatPreviewCurrency(charge.amount));
    }
  } else {
    if (Number(order.tax)) builder.pair("Tax", formatPreviewCurrency(order.tax));
    if (Number(order.additional_fee)) builder.pair("Biaya tambahan", formatPreviewCurrency(order.additional_fee));
  }
  builder.line("_".repeat(THERMAL_COLUMNS));
  builder.line("", { font: 1 });
  builder.pair("Total", formatPreviewCurrency(order.total), { labelBold: true, valueBold: true });
  if (totalRefunded) {
    builder.pair("Sudah direfund", formatPreviewCurrency(totalRefunded));
    builder.pair("Sisa setelah refund", formatPreviewCurrency(Math.max(0, Number(order.total) - totalRefunded)));
  }
  builder.pair("Metode", field(order, "paymentMethodTitle", "payment_method_title") || "—");
  builder.pair("Uang diterima", formatPreviewCurrency(field(order, "cashReceived", "cash_received")));
  builder.pair("Kembalian", formatPreviewCurrency(field(order, "changeDue", "change_due")));
  builder.divider();
  builder.line("", { font: 1 });
  builder.line("Wifi Password: bugis510", { align: 1, font: 1 });
  builder.line("Instagram: kopinisijogja", { align: 1, font: 1 });
  builder.line("**SUCCESS**", { align: 1, bold: true });
  return builder.finish();
}

export function formatCrewTicketEscPos(order) {
  const items = Array.isArray(order?.items) ? order.items : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const builder = new EscPosReceiptBuilder();

  builder.pair("Nomor Pesanan", `#${orderNumber}`);
  builder.pair("Tanggal", formatReceiptDate(field(order, "createdAt", "created_at")));
  builder.pair("Waktu", formatReceiptTime(field(order, "createdAt", "created_at")));
  builder.pair("Pelanggan", field(order, "customerName", "customer_name") || "Pelanggan");
  builder.pair("Jenis pesanan", field(order, "orderType", "order_type") || "—");
  builder.divider();

  for (const item of items) {
    builder.lines(crewItemLines(item, wrapThermalText), { bold: true });
    if (item.notes) builder.lines(wrapThermalText(crewNote(item.notes)));
  }

  builder.line();
  builder.line();
  builder.line();
  builder.line("**INI BUKAN STRUK**", { align: 1, bold: true });
  return builder.finish();
}
