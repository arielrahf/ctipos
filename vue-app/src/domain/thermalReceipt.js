import {
  LEGACY_OUTLET_BRANDING,
  normalizeOutletBranding
} from "./outletBranding.js";
import { normalizeReceiptLayouts } from "./receiptLayouts.js";
import { language, translate } from "./language.js";
import { formatRupiah } from "./currency.js";

function getReceiptLayout(outletBranding, type) {
  return normalizeReceiptLayouts(
    outletBranding?.receiptLayouts,
    typeof outletBranding?.logoUrl === "string" ? outletBranding.logoUrl : ""
  )[type];
}

function forEachReceiptSection(layout, sections) {
  for (const sectionId of layout.sectionOrder) {
    if (layout.hiddenSections.includes(sectionId)) continue;
    sections[sectionId]?.();
  }
}

function forEachReceiptHeaderSection(layout, sections) {
  const headerSections = new Set(["orderNumber", "orderType", "customer", "date", "time"]);
  for (const sectionId of ["orderNumber", "orderType", "customer"]) {
    if (!layout.hiddenSections.includes(sectionId)) sections[sectionId]?.();
  }
  sections.dateTime?.();
  for (const sectionId of layout.sectionOrder) {
    if (headerSections.has(sectionId) || layout.hiddenSections.includes(sectionId)) continue;
    sections[sectionId]?.();
  }
}

function formatReceiptDateTime(order, layout) {
  const values = [];
  if (!layout.hiddenSections.includes("date")) {
    values.push(formatReceiptDate(field(order, "createdAt", "created_at")));
  }
  if (!layout.hiddenSections.includes("time")) {
    values.push(formatReceiptTime(field(order, "createdAt", "created_at")));
  }
  return values.join(" ");
}

const PAPER_COLUMNS = 32;
export const CUSTOMER_RECEIPT_ADDRESS = LEGACY_OUTLET_BRANDING.address;
const PAPER_FORMATS = {
  58: { columns: 32, widthDots: 384 },
  75: { columns: 42, widthDots: 512 },
  80: { columns: 48, widthDots: 576 }
};

export function getThermalPaperFormat(paperWidthMm = 58) {
  return PAPER_FORMATS[Number(paperWidthMm)] || PAPER_FORMATS[58];
}

export function normalizeOrderItemNote(note) {
  return String(note ?? "").trim().replace(/^(?:catatan:\s*)+/i, "").trim();
}

export function formatOrderItemNote(note) {
  const text = normalizeOrderItemNote(note);
  return text ? `Catatan: ${text}` : "";
}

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

function centerText(value, width = PAPER_COLUMNS) {
  const text = String(value ?? "");
  if (text.length >= width) return text;
  const leftPadding = Math.floor((width - text.length) / 2);
  return `${" ".repeat(leftPadding)}${text}`;
}

function chargeLabel(charge) {
  const title = charge?.charge_title || charge?.title || "Biaya";
  if (charge?.percentage == null || charge.percentage === "") return title;
  const percentage = Number(charge.percentage);
  return Number.isFinite(percentage) ? `${title} (${Math.trunc(percentage)}%)` : title;
}

export function formatReceiptChargePercentage(value) {
  const percentage = Number(value);
  return value == null || value === "" || !Number.isFinite(percentage)
    ? ""
    : `${Math.trunc(percentage)}%`;
}

function refundChargeLabel(charge) {
  const percentage = formatReceiptChargePercentage(charge.percentage);
  const suffix = percentage ? ` (${percentage})` : "";
  return `${charge.title}${suffix}`;
}

function formatCurrency(value) {
  return formatRupiah(value).replace(/Rp\s+/, "Rp");
}

function formatPreviewCurrency(value) {
  return formatRupiah(value);
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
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
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit"
  }).format(date).replace(/\./g, "/");
}

export function formatReceiptTime(value) {
  const date = parseReceiptDate(value);
  if (!date) return "—";
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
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

export function formatReceiptCustomerName(order) {
  const reservationName = String(
    field(order, "reservationName", "reservation_name") || ""
  ).trim();
  const customerName = String(
    field(order, "customerName", "customer_name") || ""
  ).trim();
  if (reservationName && customerName &&
    reservationName.toLocaleLowerCase("id-ID") === customerName.toLocaleLowerCase("id-ID")) {
    return reservationName;
  }
  if (reservationName) return `${reservationName} - ${customerName || "—"}`;
  return customerName;
}

function isCashPayment(order) {
  return String(field(order, "paymentMethodTitle", "payment_method_title") || "")
    .trim()
    .toLocaleLowerCase("id-ID") === "tunai";
}

function receiptDepositSummary(order) {
  const total = Math.max(0, Number(order?.total) || 0);
  const depositApplied = Math.min(
    total,
    Math.max(0, Number(field(order, "depositApplied", "deposit_applied")) || 0)
  );
  const savedAmountDue = field(order, "amountDue", "amount_due");
  return {
    depositApplied,
    amountDue: savedAmountDue === null || savedAmountDue === undefined
      ? total - depositApplied
      : Math.max(0, Number(savedAmountDue) || 0)
  };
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

function refundItemBaseAmount(item, refund, refundAmount) {
  const quantity = Number(refund.quantity) || 0;
  const itemQuantity = Number(item.quantity) || 0;
  const subtotal = Number(item.subtotal);
  if (item.subtotal !== null && item.subtotal !== undefined && Number.isFinite(subtotal) && itemQuantity > 0) {
    return Math.max(0, subtotal) * quantity / itemQuantity;
  }
  const price = Number(item.price);
  if (item.price !== null && item.price !== undefined && item.price !== "" && Number.isFinite(price)) {
    return Math.max(0, price) * quantity;
  }
  return Math.max(0, Number(refundAmount) || 0);
}

function refundChargeBreakdown(order, refundAmount, refundedBaseAmount) {
  const savedCharges = Array.isArray(order?.order_charges) ? order.order_charges : [];
  const charges = savedCharges.length
    ? savedCharges.map(charge => ({
      title: String(charge.charge_title || charge.title || "").trim() || "Pajak",
      percentage: Number.isFinite(Number(charge.percentage)) ? Number(charge.percentage) : null,
      amount: Math.max(0, Number(charge.amount) || 0)
    }))
    : [
      { title: "Pajak", percentage: null, amount: Math.max(0, Number(order?.tax) || 0) },
      { title: "Biaya tambahan", percentage: null, amount: Math.max(0, Number(order?.additional_fee) || 0) }
    ].filter(charge => charge.amount > 0);
  const totalChargeAmount = charges.reduce((total, charge) => total + charge.amount, 0);
  if (!charges.length || totalChargeAmount <= 0) return [];

  const refundedChargeCents = Math.min(
    Math.round(totalChargeAmount * 100),
    Math.round(Math.max(0, Number(refundAmount) - refundedBaseAmount) * 100)
  );
  const parts = charges.map(charge => {
    const exactCents = refundedChargeCents * charge.amount / totalChargeAmount;
    const cents = Math.floor(exactCents);
    return { ...charge, cents, remainder: exactCents - cents };
  });
  let remainingCents = refundedChargeCents - parts.reduce((total, charge) => total + charge.cents, 0);
  const allocationOrder = parts
    .map((charge, index) => ({ index, remainder: charge.remainder }))
    .sort((left, right) => right.remainder - left.remainder);
  for (let index = 0; index < remainingCents; index += 1) {
    parts[allocationOrder[index].index].cents += 1;
  }
  return parts
    .map(({ title, percentage, cents }) => ({ title, percentage, amount: cents / 100 }))
    .filter(charge => charge.amount > 0);
}

export function getRefundReceiptItems(order) {
  const items = Array.isArray(order?.order_items) ? order.order_items : [];
  return items.flatMap(item =>
    (Array.isArray(item?.order_item_refunds) ? item.order_item_refunds : [])
      .map((refund, index) => {
        const amount = Number(refund.amount) || 0;
        const baseAmount = refundItemBaseAmount(item, refund, amount);
        return {
          id: refund.id ?? `${item.id ?? itemName(item)}-${refund.created_at ?? index}`,
          itemId: item.id,
          productName: itemName(item),
          quantity: Number(refund.quantity) || 0,
          amount,
          baseAmount,
          unitPrice: Number(refund.quantity) > 0
            ? baseAmount / Number(refund.quantity)
            : null,
          refundCharges: refundChargeBreakdown(order, amount, baseAmount),
          reason: String(refund.reason || "").trim(),
          createdAt: refund.created_at || ""
        };
      })
      .filter(refund => refund.quantity > 0 && refund.amount >= 0)
  );
}

export function getRefundReceiptReason(order) {
  return [...new Set(
    getRefundReceiptItems(order)
      .map(item => item.reason)
      .filter(Boolean)
  )].join("; ");
}

function addWrapped(lines, value, width = PAPER_COLUMNS) {
  lines.push(...wrapText(value, width));
}

function addAmount(lines, label, amount, width = PAPER_COLUMNS) {
  lines.push(...pairLines(label, formatCurrency(amount), width));
}

function pairLines(label, value, width = PAPER_COLUMNS) {
  const left = String(translate(label ?? ""));
  const right = String(value ?? "");
  if (left.length + right.length + 1 <= width) {
    return [`${left}${" ".repeat(width - left.length - right.length)}${right}`];
  }
  return [...wrapText(left, width), ...wrapText(right, width).map(line => line.padStart(width))];
}

function crewNote(note) {
  return formatOrderItemNote(note);
}

export function formatCustomerReceipt(order, paperWidthMm = 58, outletBranding = {}) {
  const columns = getThermalPaperFormat(paperWidthMm).columns;
  const branding = normalizeOutletBranding(
    outletBranding,
    outletBranding?.name || LEGACY_OUTLET_BRANDING.name
  );
  const items = Array.isArray(order?.order_items)
    ? order.order_items
    : Array.isArray(order?.items) ? order.items : [];
  const charges = Array.isArray(order?.order_charges)
    ? order.order_charges
    : Array.isArray(order?.charges) ? order.charges : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const totalRefunded = items.reduce((total, item) => total + refundedAmount(item), 0);
  const { depositApplied, amountDue } = receiptDepositSummary(order);
  const discountAmount = Math.max(0, Number(field(order, "discountAmount", "discount_amount")) || 0);
  const layout = getReceiptLayout(outletBranding, "customer");
  const lines = [];
  forEachReceiptSection(layout, {
    branding: () => {
      lines.push(...wrapText(branding.name, columns).map(line => centerText(line, columns)));
      if (branding.tagline) lines.push(...wrapText(branding.tagline, columns).map(line => centerText(line, columns)));
      if (branding.address) lines.push(...wrapText(branding.address, columns).map(line => centerText(line, columns)));
      if (branding.phone) lines.push(...wrapText(branding.phone, columns).map(line => centerText(line, columns)));
    },
    orderNumber: () => {
      lines.push(centerText(translate("NOTA PEMBAYARAN"), columns));
      lines.push(...wrapText(`${translate("Nomor Pesanan")}: #${orderNumber}`, columns));
    },
    date: () => {
      lines.push(...pairLines("Tanggal", formatReceiptDate(field(order, "createdAt", "created_at")), columns));
    },
    time: () => {
      lines.push(...pairLines("Waktu", formatReceiptTime(field(order, "createdAt", "created_at")), columns));
      lines.push("-".repeat(columns));
    },
    customer: () => {
      lines.push(...pairLines("Pelanggan", formatReceiptCustomerName(order) || "—", columns));
    },
    orderType: () => {
      lines.push(...pairLines("Jenis", field(order, "orderType", "order_type") || "—", columns));
      lines.push(...pairLines("Metode", field(order, "paymentMethodTitle", "payment_method_title") || "—", columns));
      lines.push("-".repeat(columns));
    },
    items: () => {
      for (const item of items) {
        const quantity = Number(item.quantity) || 0;
        lines.push(...pairLines(`${quantity} x ${itemName(item)}`, formatCurrency(itemSubtotal(item)), columns));
        const unitPrice = item.price ?? (quantity ? itemSubtotal(item) / quantity : 0);
        addWrapped(lines, `  @${formatCurrency(unitPrice)}`, columns);
        const freeQuantity = Number(item.promoFreeQuantity ?? item.promo_free_quantity) || 0;
        if (freeQuantity > 0) addWrapped(lines, `  ${translate(`${freeQuantity} item gratis`)}`, columns);
        const note = formatOrderItemNote(item.notes);
        if (note) addWrapped(lines, `  ${note}`, columns);
        const refunded = refundedQuantity(item);
        if (refunded) addWrapped(lines, `  ${translate(`Refund ${refunded} item`)}`, columns);
      }
      lines.push("-".repeat(columns));
    },
    totals: () => {
      addAmount(lines, "Subtotal", order.subtotal ?? items.reduce((sum, item) => sum + itemSubtotal(item), 0), columns);
      if (discountAmount > 0) {
        lines.push(...pairLines(
          "Diskon/Promo",
          `-${formatCurrency(discountAmount)}`,
          columns
        ));
      }
      if (charges.length) {
        for (const charge of charges) addAmount(lines, chargeLabel(charge), charge.amount, columns);
      } else {
        if (Number(order.tax)) addAmount(lines, "Tax", order.tax, columns);
        if (Number(order.additional_fee)) addAmount(lines, "Biaya tambahan", order.additional_fee, columns);
      }
      addAmount(lines, "TOTAL", order.total, columns);
      if (depositApplied > 0) {
        addAmount(lines, "DP reservasi dipakai", depositApplied, columns);
        addAmount(lines, "Perlu dibayar", amountDue, columns);
      }
      if (totalRefunded) {
        addAmount(lines, "Sudah direfund", totalRefunded, columns);
        addAmount(lines, "Sisa setelah refund", Math.max(0, Number(order.total) - totalRefunded), columns);
      }
      if (isCashPayment(order)) {
        addAmount(lines, "Uang diterima", field(order, "cashReceived", "cash_received"), columns);
        addAmount(lines, "Kembalian", field(order, "changeDue", "change_due"), columns);
      }
      lines.push("-".repeat(columns));
    },
    footer: () => {
      if (branding.footer) lines.push(centerText(branding.footer, columns));
      if (branding.wifi) addWrapped(lines, `Kata sandi Wi-Fi: ${branding.wifi}`, columns);
      if (branding.instagram) addWrapped(lines, `Instagram: ${branding.instagram}`, columns);
    },
    feedback: () => {
      lines.push(centerText(translate("Saran & Kritik"), columns));
      lines.push(...wrapText(translate("Pendapat anda sangat berarti bagi kami ^_^"), columns)
        .map(line => centerText(line, columns)));
    },
    status: () => lines.push(centerText("**SUCCESS**", columns)),
    message: () => {
      if (layout.customText) addWrapped(lines, layout.customText, columns);
    }
  });
  return lines.join("\n");
}

export function getCrewTicketItemGroups(items) {
  const groups = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const rawTitle = String(item.menuGroup ?? item.menu_group ?? "").trim() || "Minuman";
    const normalizedTitle = rawTitle.toLocaleLowerCase("id-ID");
    const title = normalizedTitle === "makanan"
      ? "Makanan"
      : normalizedTitle === "minuman" ? "Minuman" : rawTitle;
    if (!groups.has(title)) groups.set(title, { title, items: [] });
    const group = groups.get(title);
    group.items.push(item);
  }
  const defaultOrder = new Map([["Minuman", 0], ["Makanan", 1]]);
  return [...groups.values()].sort((left, right) =>
    (defaultOrder.get(left.title) ?? 2) - (defaultOrder.get(right.title) ?? 2)
  );
}

export function getCrewBundleContents(item) {
  const bundleQuantity = Math.max(0, Number(item?.quantity) || 0);
  return (Array.isArray(item?.bundle_components) ? item.bundle_components : [])
    .map(component => ({
      name: String(component?.name || "Menu"),
      quantity: Math.max(0, Number(component?.quantity) || 1) * bundleQuantity
    }))
    .filter(component => component.quantity > 0);
}

export function getCrewTicketItemsForGroups(items, menuGroups) {
  const allowedGroups = new Set(
    Array.isArray(menuGroups) ? menuGroups : []
  );
  return getCrewTicketItemGroups(items)
    .filter(group => allowedGroups.has(group.title))
    .flatMap(group => group.items);
}

export function formatCrewTicket(order, paperWidthMm = 58, outletBranding = {}) {
  const columns = getThermalPaperFormat(paperWidthMm).columns;
  const items = Array.isArray(order?.items) ? order.items : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const layout = getReceiptLayout(outletBranding, "crew");
  const lines = [];
  forEachReceiptHeaderSection(layout, {
    branding: () => {},
    orderNumber: () => {
      lines.push(centerText(`#${orderNumber}`, columns));
    },
    customer: () => {
      lines.push(...wrapText(formatReceiptCustomerName(order) || "Pelanggan", columns)
        .map(line => centerText(line, columns)));
    },
    orderType: () => {
      lines.push(...wrapText(field(order, "orderType", "order_type") || "—", columns)
        .map(line => centerText(line, columns)));
    },
    dateTime: () => {
      const dateTime = formatReceiptDateTime(order, layout);
      if (dateTime) {
        lines.push(...wrapText(dateTime, columns).map(line => centerText(line, columns)));
      }
      lines.push("-".repeat(columns));
    },
    items: () => {
      for (const [index, group] of getCrewTicketItemGroups(items).entries()) {
        if (index > 0) lines.push("");
        lines.push(`${group.title}:`);
        for (const item of group.items) {
          lines.push(...crewItemLines(item, wrapText, columns));
          const bundleContents = getCrewBundleContents(item);
          if (bundleContents.length) {
            addWrapped(lines, `  ${translate("Isi paket:")} ${bundleContents
              .map(component => `${component.quantity}× ${component.name}`)
              .join(" + ")}`, columns);
          }
          if (item.notes) addWrapped(lines, crewNote(item.notes), columns);
        }
      }
    },
    notice: () => {
      lines.push("", "");
      lines.push(centerText(translate("**INI BUKAN STRUK**"), columns));
    },
    message: () => {
      if (layout.customText) addWrapped(lines, layout.customText, columns);
    }
  });
  lines.push("", "", "", "");
  return lines.join("\n");
}

const ESC = 0x1b;
const GS = 0x1d;
const thermalEncoder = new TextEncoder();

function thermalText(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[×]/g, "x")
    .replace(/[—–]/g, "-")
    .replace(/[^\x20-\x7e]/g, "?");
}

function wrapThermalText(value, width = PAPER_COLUMNS) {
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

function crewItemLines(item, wrap = wrapText, width = PAPER_COLUMNS) {
  const quantity = `x ${Number(item.quantity) || 0}`;
  const nameWidth = Math.max(1, width - quantity.length - 1);
  const nameLines = wrap(itemName(item), nameWidth);
  const lastNameLine = nameLines.pop() || "";
  const padding = " ".repeat(Math.max(1, width - lastNameLine.length - quantity.length));
  return [...nameLines, `${lastNameLine}${padding}${quantity}`];
}

class EscPosReceiptBuilder {
  constructor(columns = PAPER_COLUMNS) {
    this.columns = columns;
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
    const left = thermalText(translate(label));
    const right = thermalText(value);
    if (left.length + right.length + 1 <= this.columns) {
      this.command(ESC, 0x61, 0, ESC, 0x4d, font, ESC, 0x45, labelBold ? 1 : 0, GS, 0x21, size);
      this.append(thermalEncoder.encode(left));
      this.command(ESC, 0x45, valueBold ? 1 : 0);
      this.append(thermalEncoder.encode(
        `${" ".repeat(this.columns - left.length - right.length)}${right}`
      ));
      this.command(0x0a);
      return;
    }

    this.lines(wrapThermalText(left, this.columns), { bold: labelBold, size, font });
    this.lines(wrapThermalText(right, this.columns).map(line => line.padStart(this.columns)), {
      bold: valueBold,
      size,
      font
    });
  }

  divider() {
    this.line("-".repeat(this.columns));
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

function addReceiptTearOffFeed(builder) {
  for (let line = 0; line < 4; line += 1) builder.line();
}

function appendThermalItem(builder, item, { withPrice, columns = builder.columns }) {
  const quantity = Number(item.quantity) || 0;
  const quantityAndName = withPrice
    ? `${itemName(item)} x ${quantity}`
    : `${quantity} x ${itemName(item)}`;
  if (withPrice) {
    builder.pair(quantityAndName, formatPreviewCurrency(itemSubtotal(item)));
    const unitPrice = item.price ?? (quantity ? itemSubtotal(item) / quantity : 0);
    builder.line(`@${formatPreviewCurrency(unitPrice)}`, { font: 1 });
    const freeQuantity = Number(item.promoFreeQuantity ?? item.promo_free_quantity) || 0;
    if (freeQuantity > 0) builder.line(translate(`${freeQuantity} item gratis`), { font: 1 });
  } else {
    builder.lines(wrapThermalText(quantityAndName, columns), { bold: true });
  }
  const note = formatOrderItemNote(item.notes);
  if (note) builder.lines(wrapThermalText(note, columns), { font: withPrice ? 1 : 0 });
  if (Array.isArray(item.bundle_components) && item.bundle_components.length) {
    const bundleContents = item.bundle_components
      .map(component => `${Number(component.quantity) || 1}× ${component.name || "Menu"}`)
      .join(" + ");
    builder.lines(
      wrapThermalText(`${translate("Isi paket:")} ${bundleContents}`, columns),
      { font: 1 }
    );
  }
  if (withPrice) {
    const refunded = refundedQuantity(item);
    if (refunded) builder.lines(wrapThermalText(translate(`Refund ${refunded} item`), columns), { font: 1 });
    builder.line("", { font: 1 });
  }
}

export async function rasterizeReceiptImage(
  url,
  maxWidth = 184,
  printWidth = getThermalPaperFormat().widthDots
) {
  const image = new Image();
  image.crossOrigin = "anonymous";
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

export const rasterizeReceiptLogo = rasterizeReceiptImage;

export function formatCustomerReceiptEscPos(
  order,
  logoRaster,
  paperWidthMm = 58,
  qrRaster = null,
  includeFeedback = true,
  outletBranding = {}
) {
  const { columns } = getThermalPaperFormat(paperWidthMm);
  const branding = normalizeOutletBranding(
    outletBranding,
    outletBranding?.name || LEGACY_OUTLET_BRANDING.name
  );
  const items = Array.isArray(order?.order_items)
    ? order.order_items
    : Array.isArray(order?.items) ? order.items : [];
  const charges = Array.isArray(order?.order_charges)
    ? order.order_charges
    : Array.isArray(order?.charges) ? order.charges : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const totalRefunded = items.reduce((total, item) => total + refundedAmount(item), 0);
  const { depositApplied, amountDue } = receiptDepositSummary(order);
  const discountAmount = Math.max(0, Number(field(order, "discountAmount", "discount_amount")) || 0);
  const builder = new EscPosReceiptBuilder(columns);
  const layout = getReceiptLayout(outletBranding, "customer");
  forEachReceiptSection(layout, {
    branding: () => {
      if (layout.logoEnabled) builder.raster(logoRaster);
      builder.lines(wrapThermalText(branding.name, columns), { align: 1, bold: true });
      if (branding.tagline) builder.lines(wrapThermalText(branding.tagline, columns), { align: 1, font: 1 });
      if (branding.address) builder.lines(wrapThermalText(branding.address, columns), { align: 1, font: 1 });
      if (branding.phone) builder.lines(wrapThermalText(branding.phone, columns), { align: 1, font: 1 });
    },
    orderNumber: () => {
      builder.line(translate("NOTA PEMBAYARAN"), { align: 1, font: 1 });
      builder.line(`${translate("Nomor Pesanan")}: #${orderNumber}`, { align: 1, bold: true, font: 1 });
      builder.divider();
      builder.line("", { font: 1 });
    },
    date: () => {
      builder.pair("Tanggal", formatReceiptDate(field(order, "createdAt", "created_at")));
    },
    time: () => {
      builder.pair("Waktu", formatReceiptTime(field(order, "createdAt", "created_at")));
    },
    customer: () => {
      builder.pair("Pelanggan", formatReceiptCustomerName(order) || "—");
    },
    orderType: () => {
      builder.pair("Jenis pesanan", field(order, "orderType", "order_type") || "—");
      builder.divider();
      builder.line("", { font: 1 });
    },
    items: () => {
      for (const item of items) appendThermalItem(builder, item, { withPrice: true, columns });
      builder.divider();
      builder.line("", { font: 1 });
    },
    totals: () => {
      builder.pair("Subtotal", formatPreviewCurrency(
        order.subtotal ?? items.reduce((sum, item) => sum + itemSubtotal(item), 0)
      ));
      if (discountAmount > 0) {
        builder.pair(
          "Diskon/Promo",
          `-${formatPreviewCurrency(discountAmount)}`
        );
      }
      if (charges.length) {
        for (const charge of charges) builder.pair(chargeLabel(charge), formatPreviewCurrency(charge.amount));
      } else {
        if (Number(order.tax)) builder.pair("Tax", formatPreviewCurrency(order.tax));
        if (Number(order.additional_fee)) builder.pair("Biaya tambahan", formatPreviewCurrency(order.additional_fee));
      }
      builder.line("_".repeat(columns));
      builder.line("", { font: 1 });
      builder.pair("Total", formatPreviewCurrency(order.total), { labelBold: true, valueBold: true });
      if (depositApplied > 0) {
        builder.pair("DP reservasi dipakai", formatPreviewCurrency(depositApplied));
        builder.pair("Perlu dibayar", formatPreviewCurrency(amountDue));
      }
      if (totalRefunded) {
        builder.pair("Sudah direfund", formatPreviewCurrency(totalRefunded));
        builder.pair("Sisa setelah refund", formatPreviewCurrency(Math.max(0, Number(order.total) - totalRefunded)));
      }
      builder.pair("Metode", field(order, "paymentMethodTitle", "payment_method_title") || "—");
      if (isCashPayment(order)) {
        builder.pair("Uang diterima", formatPreviewCurrency(field(order, "cashReceived", "cash_received")));
        builder.pair("Kembalian", formatPreviewCurrency(field(order, "changeDue", "change_due")));
      }
      builder.divider();
      builder.line("", { font: 1 });
    },
    footer: () => {
      if (Object.hasOwn(outletBranding, "footer") && branding.footer) {
        builder.line(branding.footer, { align: 1, font: 1 });
      }
      if (branding.wifi) {
        builder.lines(wrapThermalText(`${translate("Kata sandi Wi-Fi:")} ${branding.wifi}`, columns), { align: 1, font: 1 });
      }
      if (branding.instagram) builder.lines(wrapThermalText(`Instagram: ${branding.instagram}`, columns), { align: 1, font: 1 });
    },
    feedback: () => {
      if (!includeFeedback) return;
      builder.raster(qrRaster);
      builder.line(translate("Saran & Kritik"), { align: 1, bold: true, font: 1 });
      builder.lines(
        wrapThermalText(translate("Pendapat anda sangat berarti bagi kami ^_^"), columns),
        { align: 1, font: 1 }
      );
    },
    status: () => builder.line("**SUCCESS**", { align: 1, bold: true }),
    message: () => {
      if (layout.customText) builder.lines(wrapThermalText(layout.customText, columns), { align: 1, font: 1 });
    }
  });
  addReceiptTearOffFeed(builder);
  return builder.finish();
}

export function formatRefundReceiptEscPos(order, logoRaster, paperWidthMm = 58, outletBranding = {}) {
  const { columns } = getThermalPaperFormat(paperWidthMm);
  const branding = normalizeOutletBranding(
    outletBranding,
    outletBranding?.name || LEGACY_OUTLET_BRANDING.name
  );
  const items = getRefundReceiptItems(order);
  const totalRefund = items.reduce((total, item) => total + item.amount, 0);
  const depositCreditRestored = (Array.isArray(order?.order_items) ? order.order_items : [])
    .reduce((total, item) => total + (
      Array.isArray(item?.order_item_refunds)
        ? item.order_item_refunds.reduce(
          (itemTotal, refund) => itemTotal + (Number(refund.reservation_deposit_refund) || 0),
          0
        )
        : 0
    ), 0);
  const latestRefundAt = items
    .map(item => item.createdAt)
    .filter(value => !Number.isNaN(Date.parse(value)))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ||
    field(order, "createdAt", "created_at");
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const builder = new EscPosReceiptBuilder(columns);
  const reason = getRefundReceiptReason(order);
  const layout = getReceiptLayout(outletBranding, "refund");
  forEachReceiptSection(layout, {
    branding: () => {
      if (layout.logoEnabled) builder.raster(logoRaster);
      builder.lines(wrapThermalText(branding.name, columns), { align: 1, bold: true });
      if (branding.tagline) builder.lines(wrapThermalText(branding.tagline, columns), { align: 1, font: 1 });
      if (branding.address) builder.lines(wrapThermalText(branding.address, columns), { align: 1, font: 1 });
      if (branding.phone) builder.lines(wrapThermalText(branding.phone, columns), { align: 1, font: 1 });
    },
    orderInfo: () => {
      builder.line("REFUND", { align: 1, bold: true, size: 0x11 });
      builder.line(`${translate("Nomor Pesanan")}: #${orderNumber}`, { align: 1, bold: true, font: 1 });
      builder.divider();
      builder.pair("Tanggal", formatReceiptDate(latestRefundAt));
      builder.pair("Waktu", formatReceiptTime(latestRefundAt));
      builder.pair("Pelanggan", formatReceiptCustomerName(order) || "—");
      builder.pair("Jenis pesanan", field(order, "orderType", "order_type") || "—");
      if (reason) builder.pair("Alasan", reason);
      builder.divider();
    },
    items: () => {
      for (const item of items) {
        builder.pair(
          `${item.productName} x ${item.quantity}`,
          formatPreviewCurrency(item.baseAmount)
        );
        if (item.unitPrice !== null) {
          builder.line(`@${formatPreviewCurrency(item.unitPrice)}`, { font: 1 });
        }
        for (const charge of item.refundCharges) {
          builder.pair(
            refundChargeLabel(charge),
            formatPreviewCurrency(charge.amount),
            { font: 1, valueBold: false }
          );
        }
        builder.line("", { font: 1 });
      }
    },
    total: () => {
      builder.divider();
      builder.pair("Total Refund", formatPreviewCurrency(totalRefund), {
        labelBold: true,
        valueBold: true
      });
    },
    footer: () => {
      if (depositCreditRestored > 0) {
        builder.lines(wrapThermalText(
          `DP kembali ke saldo reservasi: ${formatPreviewCurrency(depositCreditRestored)}`,
          columns
        ), { align: 1, font: 1 });
      }
      if (branding.footer) builder.lines(wrapThermalText(branding.footer, columns), { align: 1, font: 1 });
      if (branding.wifi) {
        builder.lines(wrapThermalText(`Kata sandi Wi-Fi: ${branding.wifi}`, columns), { align: 1, font: 1 });
      }
      if (branding.instagram) {
        builder.lines(wrapThermalText(`Instagram: ${branding.instagram}`, columns), { align: 1, font: 1 });
      }
    },
    message: () => {
      if (layout.customText) builder.lines(wrapThermalText(layout.customText, columns), { align: 1, font: 1 });
    }
  });
  addReceiptTearOffFeed(builder);
  return builder.finish();
}

export function formatCrewTicketEscPos(
  order,
  paperWidthMm = 58,
  outletBranding = null,
  logoRaster = null
) {
  const { columns } = getThermalPaperFormat(paperWidthMm);
  const items = Array.isArray(order?.items) ? order.items : [];
  const orderNumber = field(order, "displayOrderNumber", "display_order_number") ??
    field(order, "orderId", "id") ?? "—";
  const builder = new EscPosReceiptBuilder(columns);
  const layout = getReceiptLayout(outletBranding, "crew");
  let branding = null;
  if (outletBranding && Object.keys(outletBranding).length) {
    branding = normalizeOutletBranding(
      outletBranding,
      outletBranding?.name || LEGACY_OUTLET_BRANDING.name
    );
  }
  forEachReceiptHeaderSection(layout, {
    branding: () => {
      if (!branding) return;
      if (layout.logoEnabled && logoRaster) builder.raster(logoRaster);
      builder.lines(wrapThermalText(branding.name, columns), { align: 1, bold: true });
      builder.line();
    },
    orderNumber: () => {
      builder.line(`#${orderNumber}`, { align: 1, bold: true, size: 0x11 });
    },
    customer: () => {
      builder.line(formatReceiptCustomerName(order) || "Pelanggan", { align: 1, bold: true });
    },
    orderType: () => {
      builder.line(field(order, "orderType", "order_type") || "—", { align: 1, bold: true });
    },
    dateTime: () => {
      const dateTime = formatReceiptDateTime(order, layout);
      if (dateTime) builder.line(dateTime, { align: 1, bold: true });
      builder.divider();
    },
    items: () => {
      for (const [index, group] of getCrewTicketItemGroups(items).entries()) {
        if (index > 0) builder.line();
        builder.lines(wrapThermalText(`${group.title}:`, columns), { bold: true });
        for (const item of group.items) {
          builder.lines(crewItemLines(item, wrapThermalText, columns), { bold: true });
          const bundleContents = getCrewBundleContents(item);
          if (bundleContents.length) {
            builder.lines(wrapThermalText(
              `  ${translate("Isi paket:")} ${bundleContents
                .map(component => `${component.quantity}× ${component.name}`)
                .join(" + ")}`,
              columns
            ));
          }
          if (item.notes) builder.lines(wrapThermalText(crewNote(item.notes), columns));
        }
      }
    },
    notice: () => {
      builder.line();
      builder.line();
      builder.line();
      builder.line(translate("**INI BUKAN STRUK**"), { align: 1, bold: true });
    },
    message: () => {
      if (layout.customText) builder.lines(wrapThermalText(layout.customText, columns), { align: 1, font: 1 });
    }
  });
  addReceiptTearOffFeed(builder);
  return builder.finish();
}

export function formatShiftReceiptEscPos(
  shift,
  paperWidthMm = 58,
  outletBranding = {},
  logoRaster = null
) {
  const { columns } = getThermalPaperFormat(paperWidthMm);
  const branding = normalizeOutletBranding(
    outletBranding,
    outletBranding?.name || LEGACY_OUTLET_BRANDING.name
  );
  const report = shift?.endShiftReport || {};
  const itemSales = Array.isArray(report.itemSales) ? report.itemSales : [];
  const paymentTotals = Array.isArray(report.paymentTotals) ? report.paymentTotals : [];
  const chargeTotals = Array.isArray(report.chargeTotals) ? report.chargeTotals : [];
  const refundTotal = Number(report.refundTotal) || 0;
  const activePayments = paymentTotals.filter(payment =>
    Number(payment.amount) !== 0 || Number(payment.refundAmount) > 0
  );
  const totalTax = chargeTotals.reduce(
    (total, charge) => total + (Number(charge.amount) || 0),
    0
  );
  const totalAfterTax = paymentTotals.reduce(
    (total, payment) => total + (Number(payment.amount) || 0),
    0
  );
  const totalBeforeTax = totalAfterTax - totalTax;
  const builder = new EscPosReceiptBuilder(columns);
  const layout = getReceiptLayout(outletBranding, "shift");
  const addSectionHeading = title => {
    builder.divider();
    builder.line(title, { align: 1, bold: true });
    builder.divider();
  };
  const promotionTotals = Array.isArray(report.promotionTotals)
    ? report.promotionTotals
    : [];
  const cashPayment = paymentTotals.find(payment =>
    normalizedText(payment.title) === "tunai"
  );
  forEachReceiptSection(layout, {
    branding: () => {
      if (layout.logoEnabled && logoRaster) builder.raster(logoRaster);
      builder.lines(wrapThermalText(branding.name, columns), { align: 1, bold: true });
      if (branding.tagline) builder.lines(wrapThermalText(branding.tagline, columns), { align: 1, font: 1 });
      if (branding.address) builder.lines(wrapThermalText(branding.address, columns), { align: 1, font: 1 });
      if (branding.phone) builder.lines(wrapThermalText(branding.phone, columns), { align: 1, font: 1 });
    },
    shiftInfo: () => {
      builder.line("REKAP END SHIFT", { align: 1, bold: true });
      builder.divider();
      builder.pair("Nama", shift?.employeeName || "Kasir");
      builder.pair("Mulai Shift", formatTimestamp(shift?.startedAt));
      builder.pair("Selesai Shift", formatTimestamp(shift?.endedAt));
    },
    cashManagement: () => {
      addSectionHeading("KAS MANAJEMEN");
      builder.pair("Kas Awal", formatPreviewCurrency(shift?.openingCash));
      builder.pair("Total Transaksi Bersih", formatPreviewCurrency(totalBeforeTax), {
        labelBold: true
      });
      builder.pair("Pembayaran Tunai", formatPreviewCurrency(cashPayment?.amount));
      builder.pair("Kas Akhir Seharusnya", formatPreviewCurrency(report.expectedClosingCash));
      builder.pair("Kas Akhir Aktual", formatPreviewCurrency(shift?.closingCash));
      builder.pair("Selisih Kas", formatPreviewCurrency(report.cashVariance));
    },
    transactionSummary: () => {
      addSectionHeading("DETAIL TRANSAKSI");
      builder.pair("Item Terjual", String(itemSales.reduce(
        (total, item) => total + (Number(item.quantity) || 0),
        0
      )));
      builder.pair("Diskon/Promo", formatPreviewCurrency(report.discountTotal));
      builder.pair("Item Refund", String(itemSales.reduce(
        (total, item) => total + (Number(item.refundedQuantity) || 0),
        0
      )));
      builder.pair("Nominal Refund", formatPreviewCurrency(refundTotal));
    },
    items: () => {
      addSectionHeading("ITEM TERJUAL PER PRODUK");
      if (itemSales.length) {
        for (const item of itemSales) {
          const quantity = Number(item.quantity) || 0;
          const amount = Number(item.amount);
          const unitPrice = item.unitPrice === null || item.unitPrice === undefined
            ? quantity > 0 && Number.isFinite(amount) ? amount / quantity : null
            : Number(item.unitPrice);
          builder.lines(wrapThermalText(`${item.name} x ${quantity}`, columns), { bold: true });
          if (unitPrice !== null && Number.isFinite(unitPrice)) {
            builder.lines(wrapThermalText(`@${formatPreviewCurrency(unitPrice)}`, columns));
          }
          if (quantity > 1 && Number.isFinite(amount)) {
            builder.pair("Total", formatPreviewCurrency(amount));
          }
          if (item.refundedQuantity || item.refundedAmount) {
            builder.lines(wrapThermalText(
              translate(`Refund ${Number(item.refundedQuantity) || 0} item`),
              columns
            ));
            for (const charge of item.refundCharges || []) {
              builder.pair(
                `${charge.title}:`,
                formatPreviewCurrency(charge.amount)
              );
            }
            builder.pair("Total Refund:", formatPreviewCurrency(item.refundedAmount), {
              labelBold: true,
              valueBold: true
            });
          }
          builder.line();
        }
      } else {
        builder.line("Tidak ada item terjual.");
      }
    },
    promotions: () => {
      addSectionHeading("RINCIAN DISKON/PROMO");
      if (promotionTotals.length) {
        for (const promotion of promotionTotals) {
          builder.lines(
            wrapThermalText(getShiftPromotionDisplayLabel(promotion), columns),
            { bold: true }
          );
          builder.pair("Diskon", formatPreviewCurrency(promotion.amount));
          if (promotion.orderCount) builder.pair("Transaksi", String(promotion.orderCount));
          builder.line();
        }
      } else {
        builder.line("Tidak ada Diskon/Promo tercatat.");
      }
      builder.pair("Total Diskon/Promo", formatPreviewCurrency(report.discountTotal), {
        labelBold: true,
        valueBold: true
      });
    },
    charges: () => {
      addSectionHeading("RINCIAN PAJAK & ADDITIONAL FEE");
      if (chargeTotals.length) {
        for (const charge of chargeTotals) {
          const percentage = getShiftChargeDisplayPercentage(charge);
          const label = percentage !== null
            ? `${charge.title} (${percentage.toLocaleString("id-ID", { maximumFractionDigits: 2 })}%)`
            : charge.title;
          builder.pair(label, formatPreviewCurrency(charge.amount));
          if (charge.refundAmount) {
            builder.line(`Refund pajak/fee ${formatPreviewCurrency(charge.refundAmount)}`);
          }
        }
      } else {
        builder.line("Tidak ada pajak atau additional fee tercatat.");
      }
      builder.pair("Total Pajak & Additional Fee", formatPreviewCurrency(totalTax), { labelBold: true });
    },
    payments: () => {
      addSectionHeading("DETAIL PEMBAYARAN");
      if (activePayments.length) {
        for (const payment of activePayments) {
          const refundAmount = Number(payment.refundAmount) || 0;
          const totalAmount = Number(payment.amount) || 0;
          const salesAmount = payment.grossAmount === undefined
            ? totalAmount + refundAmount
            : Number(payment.grossAmount) || 0;
          builder.line(payment.title, { bold: true });
          builder.pair("Penjualan", formatPreviewCurrency(salesAmount));
          builder.pair("Refund", formatPreviewCurrency(refundAmount));
          builder.pair("Total", formatPreviewCurrency(totalAmount), { labelBold: true });
          builder.line();
        }
      } else {
        builder.line("Tidak ada transaksi pembayaran.");
      }
    },
    total: () => {
      addSectionHeading("TOTAL TRANSAKSI");
      builder.pair("Total Setelah Pajak", formatPreviewCurrency(totalAfterTax), {
        labelBold: true,
        valueBold: true
      });
      builder.divider();
    },
    footer: () => {
      if (branding.footer) builder.line(branding.footer, { align: 1, font: 1 });
      if (branding.wifi) {
        builder.lines(wrapThermalText(`Kata sandi Wi-Fi: ${branding.wifi}`, columns), { align: 1, font: 1 });
      }
      if (branding.instagram) {
        builder.lines(wrapThermalText(`Instagram: ${branding.instagram}`, columns), { align: 1, font: 1 });
      }
    },
    message: () => {
      if (layout.customText) builder.lines(wrapThermalText(layout.customText, columns), { align: 1, font: 1 });
    }
  });
  addReceiptTearOffFeed(builder);
  return builder.finish();
}

export function getShiftChargeDisplayPercentage(charge) {
  if (charge?.percentage === null || charge?.percentage === undefined || charge.percentage === "") {
    return null;
  }
  const percentage = Number(charge.percentage);
  if (!Number.isFinite(percentage)) return null;
  return normalizedText(charge.title) === "ppn" ? 10 : percentage;
}

export function getShiftPromotionDisplayLabel(promotion) {
  const code = String(promotion?.code || "").trim();
  const title = String(promotion?.title || "").trim();
  if (code && title && normalizedText(code) !== normalizedText(title)) {
    return `${code} - ${title}`;
  }
  return code || title || "Diskon/Promo";
}

function normalizedText(value) {
  return String(value || "").trim().toLocaleLowerCase("id-ID");
}
