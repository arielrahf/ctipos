const receiptTypes = {
  customer: {
    label: "Customer",
    sections: [
      { id: "branding", label: "Identitas outlet" },
      { id: "orderNumber", label: "Nomor pesanan" },
      { id: "date", label: "Tanggal" },
      { id: "time", label: "Waktu" },
      { id: "customer", label: "Pelanggan" },
      { id: "orderType", label: "Jenis pesanan" },
      { id: "items", label: "Daftar item" },
      { id: "totals", label: "Rincian pembayaran" },
      { id: "footer", label: "Informasi penutup" },
      { id: "feedback", label: "QR saran & kritik" },
      { id: "status", label: "Status transaksi" },
      { id: "message", label: "Teks tambahan" }
    ]
  },
  crew: {
    label: "Karyawan",
    sections: [
      { id: "branding", label: "Identitas outlet" },
      { id: "orderNumber", label: "Nomor pesanan" },
      { id: "date", label: "Tanggal" },
      { id: "time", label: "Waktu" },
      { id: "customer", label: "Pelanggan" },
      { id: "orderType", label: "Jenis pesanan" },
      { id: "items", label: "Daftar item" },
      { id: "notice", label: "Penanda struk karyawan" },
      { id: "message", label: "Teks tambahan" }
    ]
  },
  shift: {
    label: "Rekap End Shift",
    sections: [
      { id: "branding", label: "Identitas outlet" },
      { id: "shiftInfo", label: "Informasi shift" },
      { id: "cashManagement", label: "Kas manajemen" },
      { id: "transactionSummary", label: "Ringkasan transaksi" },
      { id: "items", label: "Item terjual" },
      { id: "promotions", label: "Rincian diskon/promo" },
      { id: "charges", label: "Rincian pajak" },
      { id: "payments", label: "Rincian pembayaran" },
      { id: "total", label: "Total transaksi" },
      { id: "footer", label: "Informasi penutup" },
      { id: "message", label: "Teks tambahan" }
    ]
  },
  refund: {
    label: "Refund",
    sections: [
      { id: "branding", label: "Identitas outlet" },
      { id: "orderInfo", label: "Informasi refund" },
      { id: "items", label: "Item refund" },
      { id: "total", label: "Total refund" },
      { id: "footer", label: "Informasi penutup" },
      { id: "message", label: "Teks tambahan" }
    ]
  }
};

const defaultSectionOrders = {
  customer: [
    "branding", "orderNumber", "date", "time", "customer", "orderType",
    "items", "totals", "footer", "feedback", "status", "message"
  ],
  crew: [
    "branding", "orderNumber", "date", "time", "customer", "orderType",
    "items", "notice", "message"
  ],
  shift: [
    "branding", "shiftInfo", "cashManagement", "transactionSummary", "items",
    "promotions", "charges", "payments", "total", "footer", "message"
  ],
  refund: ["branding", "orderInfo", "items", "total", "footer", "message"]
};

export const RECEIPT_LAYOUT_DEFINITIONS = Object.freeze(receiptTypes);

const legacyOrderInfoSections = ["orderNumber", "date", "time", "customer", "orderType"];

function normalizeReceiptLayout(type, value, legacyLogoUrl = "") {
  const definition = receiptTypes[type];
  const input = value && typeof value === "object" ? value : {};
  const knownSections = new Set(definition.sections.map(section => section.id));
  const requestedOrder = Array.isArray(input.sectionOrder)
    ? input.sectionOrder.flatMap(section =>
      section === "orderInfo" && ["customer", "crew"].includes(type)
        ? legacyOrderInfoSections
        : [section]
    ).filter(section => typeof section === "string" && knownSections.has(section))
    : [];
  const sectionOrder = [...new Set(requestedOrder)];
  for (const section of defaultSectionOrders[type]) {
    if (!sectionOrder.includes(section)) sectionOrder.push(section);
  }
  const hiddenSections = Array.isArray(input.hiddenSections)
    ? [...new Set(input.hiddenSections.flatMap(section =>
      section === "orderInfo" && ["customer", "crew"].includes(type)
        ? legacyOrderInfoSections
        : [section]
    ).filter(section =>
      typeof section === "string" && knownSections.has(section)
    ))]
    : [];
  const customText = typeof input.customText === "string"
    ? input.customText.slice(0, 240)
    : "";
  const logoUrl = Object.hasOwn(input, "logoUrl") && typeof input.logoUrl === "string"
    ? input.logoUrl.trim()
    : legacyLogoUrl;

  return {
    sectionOrder,
    hiddenSections,
    customText,
    logoUrl,
    logoEnabled: typeof input.logoEnabled === "boolean" ? input.logoEnabled : true
  };
}

export function createDefaultReceiptLayouts() {
  return Object.fromEntries(
    Object.keys(receiptTypes).map(type => [
      type,
      normalizeReceiptLayout(type, {})
    ])
  );
}

export function normalizeReceiptLayouts(value, legacyLogoUrl = "") {
  const input = value && typeof value === "object" ? value : {};
  return Object.fromEntries(
    Object.keys(receiptTypes).map(type => [
      type,
      normalizeReceiptLayout(type, input[type], legacyLogoUrl)
    ])
  );
}

export function isReceiptSectionVisible(layout, sectionId) {
  return !layout?.hiddenSections?.includes(sectionId);
}
