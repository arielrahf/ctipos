<script setup>
import { computed, ref, watch } from "vue";
import { formatRupiah } from "../domain/currency.js";
import { translate } from "../domain/language.js";
import { normalizeOutletBranding } from "../domain/outletBranding.js";
import { generateReceiptQrDataUrl, isValidReceiptQrUrl } from "../domain/receiptQr.js";
import {
  isReceiptSectionVisible,
  RECEIPT_LAYOUT_DEFINITIONS
} from "../domain/receiptLayouts.js";
import {
  formatOrderItemNote,
  formatReceiptDate,
  formatReceiptTime,
  getCrewTicketItemGroups
} from "../domain/thermalReceipt.js";
import RefundReceiptPreview from "./RefundReceiptPreview.vue";
import ShiftReceiptPreview from "./ShiftReceiptPreview.vue";

const props = defineProps({
  outletName: { type: String, default: "" },
  branding: { type: Object, default: () => ({}) },
  loading: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  error: { type: String, default: "" }
});
const emit = defineEmits(["save"]);

const receiptPreviewTypes = [
  { id: "customer", label: "Customer" },
  { id: "crew", label: "Karyawan" },
  { id: "shift", label: "Rekap End Shift" },
  { id: "refund", label: "Refund" }
];
const activePreviewType = ref("customer");
const draft = ref(normalizeOutletBranding(props.branding, props.outletName));
const activeReceiptDefinition = computed(() => RECEIPT_LAYOUT_DEFINITIONS[activePreviewType.value]);
const activeReceiptLayout = computed(() => draft.value.receiptLayouts[activePreviewType.value]);
const activeReceiptSections = computed(() => activeReceiptLayout.value.sectionOrder
  .map(id => activeReceiptDefinition.value.sections.find(section => section.id === id))
  .filter(Boolean));
const selectedReceiptLogoData = ref({});
const removedReceiptLogos = ref({});
const fileError = ref("");
const selectedQrData = ref("");
const qrFileError = ref("");
const generatedQrPreview = ref("");
let qrPreviewRequest = 0;
const activeReceiptLogoPreview = computed(() => {
  if (!activeReceiptLayout.value.logoEnabled) return "";
  return selectedReceiptLogoData.value[activePreviewType.value] || activeReceiptLayout.value.logoUrl;
});
const previewBranding = computed(() => {
  const selectedLogo = selectedReceiptLogoData.value[activePreviewType.value];
  return {
    ...draft.value,
    receiptLayouts: {
      ...draft.value.receiptLayouts,
      [activePreviewType.value]: {
        ...activeReceiptLayout.value,
        logoUrl: selectedLogo || activeReceiptLayout.value.logoUrl,
        logoEnabled: Boolean(selectedLogo) || activeReceiptLayout.value.logoEnabled
      }
    }
  };
});
const qrPreview = computed(() => {
  if (draft.value.qrMode === "none") return "";
  if (draft.value.qrMode === "image") {
    return selectedQrData.value || draft.value.qrImageUrl;
  }
  return generatedQrPreview.value;
});
const previewOrderCreatedAt = new Date().toISOString();
const employeePreviewOrder = {
  displayOrderNumber: "001",
  createdAt: previewOrderCreatedAt,
  customerName: "Contoh Pelanggan",
  orderType: "Dine In",
  items: [
    { name: "Kopi Susu Gula Aren", quantity: 2, notes: "Less sugar", menu_group: "Minuman" },
    { name: "Americano", quantity: 1, notes: "", menu_group: "Minuman" },
    { name: "Roti Bakar", quantity: 1, notes: "", menu_group: "Makanan" }
  ]
};
const customerReceiptPreview = {
  subtotal: 58000,
  discountAmount: 0,
  charges: [
    { id: "ppn", title: "PPN", percentage: 10, amount: 5800 },
    { id: "tax-service", title: "Tax Service", percentage: 5, amount: 2900 }
  ],
  total: 66700
};
const shiftReceiptPreview = {
  employeeName: "Contoh Kasir",
  startedAt: "2026-12-12T08:00:00+07:00",
  endedAt: "2026-12-12T16:00:00+07:00",
  shift: { openingCash: 500000 },
  netTransactionTotal: 109000,
  cashPayment: 46000,
  expectedCash: 546000,
  actualCash: 546000,
  cashVariance: 0,
  soldQuantity: 3,
  refundedQuantity: 1,
  refundTotal: 20700,
  discountTotal: 5000,
  itemSales: [
    { name: "Kopi Susu Gula Aren", quantity: 2, unitPrice: 20000, amount: 40000 },
    {
      name: "Americano",
      quantity: 1,
      unitPrice: 18000,
      amount: 18000,
      refundedQuantity: 1,
      refundedAmount: 20700
    }
  ],
  promotionTotals: [
    { code: "DISKON10", title: "Diskon 10%", amount: 5000, orderCount: 1 }
  ],
  chargeTotals: [
    { title: "PPN", percentage: 10, grossAmount: 11800, refundAmount: 1800, amount: 10000 },
    { title: "Tax Service", percentage: 5, grossAmount: 5900, refundAmount: 900, amount: 5000 }
  ],
  paymentTotals: [
    { title: "Tunai", grossAmount: 66700, refundAmount: 20700, amount: 46000 },
    { title: "QRIS", grossAmount: 69000, refundAmount: 0, amount: 69000 }
  ],
  transactionTotal: 119000,
  totalTax: 15000,
  loading: false
};
const refundReceiptPreviewOrder = {
  id: 1,
  displayOrderNumber: "001",
  customer_name: "Contoh Pelanggan",
  order_type: "Dine In",
  created_at: previewOrderCreatedAt,
  subtotal: 18000,
  tax: 1800,
  additional_fee: 900,
  order_charges: [
    { charge_type: "tax", charge_title: "PPN", percentage: 10, amount: 1800 },
    { charge_type: "additional_fee", charge_title: "Tax Service", percentage: 5, amount: 900 }
  ],
  order_items: [
    {
      id: "refund-preview-1",
      product_name: "Kopi Susu Gula Aren",
      price: 18000,
      subtotal: 18000,
      order_item_refunds: [
        {
          id: "refund-preview-1a",
          quantity: 1,
          amount: 20700,
          reason: "Pesanan tidak sesuai",
          created_at: previewOrderCreatedAt
        }
      ]
    }
  ]
};

function receiptSectionVisible(sectionId) {
  return isReceiptSectionVisible(activeReceiptLayout.value, sectionId);
}

function receiptSectionStyle(sectionId) {
  if (activePreviewType.value !== "crew") {
    return { order: activeReceiptLayout.value.sectionOrder.indexOf(sectionId) };
  }
  const headerOrder = {
    orderNumber: -4,
    orderType: -3,
    customer: -2,
    dateTime: -1
  };
  return {
    order: headerOrder[sectionId] ?? activeReceiptLayout.value.sectionOrder.indexOf(sectionId)
  };
}

function receiptDateTime(order) {
  return [
    receiptSectionVisible("date") ? formatReceiptDate(order.createdAt) : "",
    receiptSectionVisible("time") ? formatReceiptTime(order.createdAt) : ""
  ].filter(Boolean).join(" ");
}

function toggleReceiptSection(sectionId, visible) {
  const layout = activeReceiptLayout.value;
  layout.hiddenSections = visible
    ? layout.hiddenSections.filter(id => id !== sectionId)
    : [...layout.hiddenSections, sectionId];
}

function moveReceiptSection(sectionId, offset) {
  const layout = activeReceiptLayout.value;
  const currentIndex = layout.sectionOrder.indexOf(sectionId);
  const nextIndex = currentIndex + offset;
  if (currentIndex < 0 || nextIndex < 0 || nextIndex >= layout.sectionOrder.length) return;
  const nextOrder = [...layout.sectionOrder];
  [nextOrder[currentIndex], nextOrder[nextIndex]] = [nextOrder[nextIndex], nextOrder[currentIndex]];
  layout.sectionOrder = nextOrder;
}

function formatPreviewTimestamp(value) {
  return `${formatReceiptDate(value)} ${formatReceiptTime(value)}`;
}

function shiftPaymentSalesTotal(payment) {
  return Number(payment.grossAmount) || Number(payment.amount) + Number(payment.refundAmount);
}

watch(
  () => [props.branding, props.outletName],
  () => {
    draft.value = normalizeOutletBranding(props.branding, props.outletName);
    selectedReceiptLogoData.value = {};
    removedReceiptLogos.value = {};
    selectedQrData.value = "";
    qrFileError.value = "";
  },
  { deep: true }
);

watch(activePreviewType, () => {
  fileError.value = "";
});

watch(
  () => [draft.value.qrMode, draft.value.qrTargetUrl],
  async ([mode, targetUrl]) => {
    const request = ++qrPreviewRequest;
    generatedQrPreview.value = "";
    if (mode !== "url" || !isValidReceiptQrUrl(targetUrl)) return;
    qrFileError.value = "";
    try {
      const generated = await generateReceiptQrDataUrl(targetUrl);
      if (request === qrPreviewRequest) generatedQrPreview.value = generated;
    } catch (error) {
      if (request === qrPreviewRequest) {
        qrFileError.value = error.message || "QR dari URL gagal dibuat.";
      }
    }
  }
);

function chooseLogo(event) {
  const file = event.target.files?.[0];
  const receiptType = activePreviewType.value;
  fileError.value = "";
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    fileError.value = "Gunakan file PNG, JPG, atau WebP.";
    event.target.value = "";
    return;
  }
  if (file.size > 1024 * 1024) {
    fileError.value = "Ukuran logo maksimal 1 MB.";
    event.target.value = "";
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result !== "string") {
      fileError.value = "File logo gagal dibaca.";
      return;
    }
    selectedReceiptLogoData.value = {
      ...selectedReceiptLogoData.value,
      [receiptType]: reader.result
    };
    removedReceiptLogos.value = {
      ...removedReceiptLogos.value,
      [receiptType]: false
    };
    draft.value.receiptLayouts[receiptType].logoEnabled = true;
  };
  reader.onerror = () => {
    fileError.value = "File logo gagal dibaca.";
  };
  reader.readAsDataURL(file);
}

function chooseQrImage(event) {
  const file = event.target.files?.[0];
  qrFileError.value = "";
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    qrFileError.value = "Gunakan file PNG, JPG, atau WebP.";
    event.target.value = "";
    return;
  }
  if (file.size > 1024 * 1024) {
    qrFileError.value = "Ukuran gambar QR maksimal 1 MB.";
    event.target.value = "";
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result !== "string") {
      qrFileError.value = "File QR gagal dibaca.";
      return;
    }
    selectedQrData.value = reader.result;
    draft.value.qrMode = "image";
  };
  reader.onerror = () => {
    qrFileError.value = "File QR gagal dibaca.";
  };
  reader.readAsDataURL(file);
}

function clearLogo() {
  selectedReceiptLogoData.value = {
    ...selectedReceiptLogoData.value,
    [activePreviewType.value]: ""
  };
  removedReceiptLogos.value = {
    ...removedReceiptLogos.value,
    [activePreviewType.value]: true
  };
  activeReceiptLayout.value.logoUrl = "";
  activeReceiptLayout.value.logoEnabled = false;
  fileError.value = "";
}

function disableQr() {
  selectedQrData.value = "";
  draft.value.qrMode = "none";
  draft.value.qrTargetUrl = "";
  draft.value.qrImageUrl = "";
  qrFileError.value = "";
}

function saveSettings() {
  if (draft.value.qrMode === "url" && !isValidReceiptQrUrl(draft.value.qrTargetUrl)) {
    qrFileError.value = "Masukkan URL HTTP atau HTTPS yang valid.";
    return;
  }
  if (
    draft.value.qrMode === "image" &&
    !selectedQrData.value &&
    !draft.value.qrImageUrl
  ) {
    qrFileError.value = "Upload gambar QR sebelum menyimpan pengaturan.";
    return;
  }
  emit("save", {
    ...draft.value,
    receiptLogoDataUrls: Object.fromEntries(
      Object.entries(selectedReceiptLogoData.value)
        .filter(([, dataUrl]) => typeof dataUrl === "string" && dataUrl.length > 0)
    ),
    removeReceiptLogos: Object.entries(removedReceiptLogos.value)
      .filter(([, removed]) => removed)
      .map(([type]) => type),
    qrDataUrl: draft.value.qrMode === "image" ? selectedQrData.value || null : null
  });
}
</script>

<template>
  <section class="page-section outlet-branding-page">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("PENGATURAN CETAKAN") }}</p>
        <h1>{{ translate("Pengaturan Struk") }}</h1>
        <p class="muted">{{ translate("Atur logo dan konten secara terpisah untuk setiap jenis struk.") }}</p>
      </div>
      <strong class="outlet-branding-current">{{ props.outletName }}</strong>
    </div>

    <p v-if="props.loading" class="muted" role="status">{{ translate("Memuat pengaturan branding...") }}</p>
    <template v-else>
      <p v-if="props.error" class="notice warning" role="alert">{{ translate(props.error) }}</p>
      <form class="outlet-branding-layout" @submit.prevent="saveSettings">
        <section class="card outlet-branding-form">
          <h2>{{ translate("Identitas pada Struk") }}</h2>
          <label>
            {{ translate("Nama pada struk") }}
            <input v-model="draft.name" type="text" maxlength="100" required :disabled="props.saving" />
          </label>
          <label>
            {{ translate("Tagline pada struk") }}
            <input v-model="draft.tagline" type="text" maxlength="120" :disabled="props.saving" />
          </label>
          <h2>{{ translate("Informasi Struk") }}</h2>
          <label>
            {{ translate("Alamat") }}
            <input v-model="draft.address" type="text" maxlength="200" :disabled="props.saving" />
          </label>
          <label>
            {{ translate("Nomor telepon") }}
            <input v-model="draft.phone" type="text" maxlength="40" :disabled="props.saving" />
          </label>
          <label>
            {{ translate("Informasi Wi-Fi") }}
            <input v-model="draft.wifi" type="text" maxlength="100" :disabled="props.saving" />
          </label>
          <label>
            {{ translate("Instagram") }}
            <input v-model="draft.instagram" type="text" maxlength="100" :disabled="props.saving" />
          </label>
          <label>
            {{ translate("Pesan penutup") }}
            <input v-model="draft.footer" type="text" maxlength="160" :disabled="props.saving" />
          </label>
          <section class="receipt-layout-editor" :aria-label="`${translate('Pengaturan struk')} ${activeReceiptDefinition.label}`">
            <h2>{{ translate("Konten") }} {{ activeReceiptDefinition.label }}</h2>
            <p class="muted">{{ translate("Urutan dan visibilitas berlaku khusus untuk jenis struk ini. Nilai transaksi tetap otomatis.") }}</p>
            <label>
              {{ translate("Logo") }} {{ activeReceiptDefinition.label }}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                :disabled="props.saving"
                @change="chooseLogo"
              />
              <small>{{ translate("Logo ini hanya untuk struk") }} {{ activeReceiptDefinition.label }}. {{ translate("PNG, JPG, atau WebP, maksimal 1 MB.") }}</small>
            </label>
            <div v-if="activeReceiptLogoPreview" class="outlet-branding-logo-preview">
              <img :src="activeReceiptLogoPreview" :alt="`${translate('Preview logo')} ${activeReceiptDefinition.label}`" />
              <button type="button" class="secondary-button" :disabled="props.saving" @click="clearLogo">
                {{ translate("Hapus logo struk ini") }}
              </button>
            </div>
            <button
              v-else
              type="button"
              class="secondary-button"
              :disabled="props.saving"
              @click="clearLogo"
            >{{ translate("Tanpa logo") }}</button>
            <p v-if="fileError" class="notice warning" role="alert">{{ translate(fileError) }}</p>
            <ol>
              <li v-for="(section, index) in activeReceiptSections" :key="section.id">
                <label>
                  <input
                    type="checkbox"
                    :checked="receiptSectionVisible(section.id)"
                    :disabled="props.saving"
                    @change="toggleReceiptSection(section.id, $event.target.checked)"
                  />
                  <span>{{ section.label }}</span>
                </label>
                <div class="receipt-layout-order-controls">
                  <button
                    type="button"
                    :disabled="props.saving || index === 0"
                    :aria-label="`${translate('Naikkan')} ${translate(section.label)}`"
                    @click="moveReceiptSection(section.id, -1)"
                  >↑</button>
                  <button
                    type="button"
                    :disabled="props.saving || index === activeReceiptSections.length - 1"
                    :aria-label="`${translate('Turunkan')} ${translate(section.label)}`"
                    @click="moveReceiptSection(section.id, 1)"
                  >↓</button>
                </div>
              </li>
            </ol>
            <label>
              {{ translate("Teks tambahan untuk") }} {{ activeReceiptDefinition.label }}
              <textarea
                v-model="activeReceiptLayout.customText"
                rows="3"
                maxlength="240"
                :placeholder="translate('Opsional')"
                :disabled="props.saving"
              ></textarea>
              <small>{{ translate("Maksimal 240 karakter. Bagian teks tambahan dapat dipindah atau disembunyikan.") }}</small>
            </label>
          </section>
          <h2>{{ translate("QR pada struk") }}</h2>
          <label>
            {{ translate("Sumber QR") }}
            <select v-model="draft.qrMode" :disabled="props.saving">
              <option value="none">{{ translate("Tidak menggunakan QR") }}</option>
              <option value="image">{{ translate("Upload gambar QR") }}</option>
              <option value="url">{{ translate("Buat QR dari URL") }}</option>
            </select>
          </label>
          <label v-if="draft.qrMode === 'image'">
            {{ translate("Gambar QR") }}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              :disabled="props.saving"
              @change="chooseQrImage"
            />
            <small>{{ translate("PNG, JPG, atau WebP. Maksimal 1 MB.") }}</small>
          </label>
          <label v-else-if="draft.qrMode === 'url'">
            {{ translate("URL tujuan QR") }}
            <input
              v-model.trim="draft.qrTargetUrl"
              type="url"
              maxlength="2048"
              :placeholder="translate('https://contoh.com/feedback')"
              :disabled="props.saving"
            />
            <small>{{ translate("QR dibuat otomatis dari tautan HTTP atau HTTPS.") }}</small>
          </label>
          <div v-if="qrPreview" class="outlet-branding-qr-preview">
            <img :src="qrPreview" :alt="translate('Preview QR pada struk')" />
            <button
              v-if="draft.qrMode !== 'none'"
              type="button"
              class="secondary-button"
              :disabled="props.saving"
              @click="disableQr"
            >
              {{ translate("Hapus QR") }}
            </button>
          </div>
          <p v-if="qrFileError" class="notice warning" role="alert">{{ translate(qrFileError) }}</p>
          <div class="outlet-branding-actions">
            <button class="primary-button" type="submit" :disabled="props.saving || !draft.name.trim()">
              {{ props.saving ? "Menyimpan..." : "Simpan pengaturan" }}
            </button>
          </div>
        </section>

        <section class="card outlet-branding-preview">
          <h2>{{ translate("Preview Struk") }}</h2>
          <p class="muted">{{ translate("Preview menggunakan branding outlet ini; pengaturan printer dan jumlah salinan tetap di halaman Kasir.") }}</p>
          <div class="outlet-branding-preview-tabs" :aria-label="translate('Jenis preview struk')">
            <button
              v-for="preview in receiptPreviewTypes"
              :key="preview.id"
              type="button"
              :class="{ active: activePreviewType === preview.id }"
              :aria-pressed="activePreviewType === preview.id"
              @click="activePreviewType = preview.id"
            >
              {{ preview.label }}
            </button>
          </div>
          <article v-if="activePreviewType === 'customer'" class="outlet-branding-receipt-preview">
            <div v-if="receiptSectionVisible('branding')" class="receipt-preview-section" :style="receiptSectionStyle('branding')">
              <img v-if="activeReceiptLogoPreview" :src="activeReceiptLogoPreview" :alt="draft.name" />
              <strong>{{ draft.name || props.outletName }}</strong>
              <span v-if="draft.tagline">{{ draft.tagline }}</span>
              <span v-if="draft.address">{{ draft.address }}</span>
              <span v-if="draft.phone">{{ draft.phone }}</span>
            </div>
            <div v-if="receiptSectionVisible('orderNumber')" class="receipt-preview-section" :style="receiptSectionStyle('orderNumber')">
              <hr />
              <strong>{{ translate("NOTA PEMBAYARAN") }}</strong>
              <span>{{ translate("Nomor Pesanan:") }} #001</span>
            </div>
            <div v-if="receiptSectionVisible('date')" class="receipt-preview-section receipt-preview-field" :style="receiptSectionStyle('date')">
              <span>{{ translate("Tanggal") }}</span><strong>{{ formatReceiptDate(employeePreviewOrder.createdAt) }}</strong>
            </div>
            <div v-if="receiptSectionVisible('time')" class="receipt-preview-section receipt-preview-field" :style="receiptSectionStyle('time')">
              <span>{{ translate("Waktu") }}</span><strong>{{ formatReceiptTime(employeePreviewOrder.createdAt) }}</strong>
            </div>
            <div v-if="receiptSectionVisible('customer')" class="receipt-preview-section receipt-preview-field" :style="receiptSectionStyle('customer')">
              <span>{{ translate("Pelanggan") }}</span><strong>{{ employeePreviewOrder.customerName }}</strong>
            </div>
            <div v-if="receiptSectionVisible('orderType')" class="receipt-preview-section receipt-preview-field" :style="receiptSectionStyle('orderType')">
              <span>{{ translate("Jenis pesanan") }}</span><strong>{{ translate(employeePreviewOrder.orderType) }}</strong>
            </div>
            <div v-if="receiptSectionVisible('items')" class="receipt-preview-section" :style="receiptSectionStyle('items')">
              <hr />
              <div class="receipt-preview-items">
                <div class="receipt-preview-item">
                  <div class="receipt-preview-item-line">
                    <strong>2 x Kopi Susu Gula Aren</strong><strong>{{ formatRupiah(40000) }}</strong>
                  </div>
                  <small>@{{ formatRupiah(20000) }}</small>
                </div>
                <div class="receipt-preview-item">
                  <div class="receipt-preview-item-line">
                    <strong>1 x Americano</strong><strong>{{ formatRupiah(18000) }}</strong>
                  </div>
                  <small>@{{ formatRupiah(18000) }}</small>
                </div>
              </div>
            </div>
            <div v-if="receiptSectionVisible('totals')" class="receipt-preview-section" :style="receiptSectionStyle('totals')">
              <div class="receipt-preview-totals">
                <div class="receipt-preview-field">
                  <span>Subtotal</span><strong>{{ formatRupiah(customerReceiptPreview.subtotal) }}</strong>
                </div>
                <div v-if="customerReceiptPreview.discountAmount > 0" class="receipt-preview-field">
                  <span>{{ translate("Diskon/Promo") }}</span><strong>−{{ formatRupiah(customerReceiptPreview.discountAmount) }}</strong>
                </div>
                <div v-for="charge in customerReceiptPreview.charges" :key="charge.id" class="receipt-preview-field">
                  <span>{{ translate(charge.title) }} ({{ Math.trunc(Number(charge.percentage)) }}%)</span>
                  <strong>{{ formatRupiah(charge.amount) }}</strong>
                </div>
                <div class="receipt-preview-field receipt-preview-total">
                  <span>Total</span><strong>{{ formatRupiah(customerReceiptPreview.total) }}</strong>
                </div>
              </div>
            </div>
            <div v-if="receiptSectionVisible('footer')" class="receipt-preview-section" :style="receiptSectionStyle('footer')">
              <span v-if="draft.wifi">Wi-Fi: {{ draft.wifi }}</span>
              <span v-if="draft.instagram">Instagram: {{ draft.instagram }}</span>
              <strong v-if="draft.footer">{{ draft.footer }}</strong>
            </div>
            <div v-if="receiptSectionVisible('feedback')" class="receipt-preview-section" :style="receiptSectionStyle('feedback')">
              <img v-if="qrPreview" class="outlet-branding-receipt-qr" :src="qrPreview" :alt="translate('QR pada struk')" />
              <strong>{{ translate("Saran & Kritik") }}</strong>
            </div>
            <strong v-if="receiptSectionVisible('status')" :style="receiptSectionStyle('status')">**SUCCESS**</strong>
            <p v-if="receiptSectionVisible('message') && activeReceiptLayout.customText" class="receipt-preview-section" :style="receiptSectionStyle('message')">
              {{ activeReceiptLayout.customText }}
            </p>
          </article>
          <article v-else-if="activePreviewType === 'crew'" class="outlet-branding-receipt-preview outlet-branding-crew-preview">
            <div v-if="receiptSectionVisible('branding')" class="receipt-preview-section" :style="receiptSectionStyle('branding')">
              <img v-if="activeReceiptLogoPreview" :src="activeReceiptLogoPreview" :alt="draft.name" />
              <strong>{{ draft.name || props.outletName }}</strong>
            </div>
            <div v-if="receiptSectionVisible('orderNumber')" class="receipt-preview-section" :style="receiptSectionStyle('orderNumber')">
              <strong class="receipt-preview-order-number">#{{ employeePreviewOrder.displayOrderNumber }}</strong>
            </div>
            <div v-if="receiptSectionVisible('orderType')" class="receipt-preview-section receipt-preview-receipt-meta" :style="receiptSectionStyle('orderType')">
              <strong>{{ translate(employeePreviewOrder.orderType) }}</strong>
            </div>
            <div v-if="receiptSectionVisible('customer')" class="receipt-preview-section receipt-preview-receipt-meta" :style="receiptSectionStyle('customer')">
              <strong>{{ employeePreviewOrder.customerName }}</strong>
            </div>
            <div v-if="receiptSectionVisible('date') || receiptSectionVisible('time')" class="receipt-preview-section receipt-preview-receipt-meta receipt-preview-receipt-meta-row" :style="receiptSectionStyle('dateTime')">
              <strong>{{ receiptDateTime(employeePreviewOrder) }}</strong>
            </div>
            <div v-if="receiptSectionVisible('items')" class="receipt-preview-section" :style="receiptSectionStyle('items')">
              <hr />
              <div
                v-for="group in getCrewTicketItemGroups(employeePreviewOrder.items)"
                :key="group.title"
                class="outlet-branding-crew-group"
              >
                <strong>{{ group.title }}:</strong>
                <div v-for="item in group.items" :key="item.name" class="outlet-branding-crew-item">
                  <strong>{{ item.name }}</strong>
                  <strong>x {{ item.quantity }}</strong>
                  <small v-if="formatOrderItemNote(item.notes)">{{ formatOrderItemNote(item.notes) }}</small>
                </div>
              </div>
            </div>
            <div v-if="receiptSectionVisible('notice')" class="receipt-preview-section" :style="receiptSectionStyle('notice')">
              <hr />
              <strong>{{ translate("**INI BUKAN STRUK**") }}</strong>
            </div>
            <p v-if="receiptSectionVisible('message') && activeReceiptLayout.customText" class="receipt-preview-section" :style="receiptSectionStyle('message')">
              {{ activeReceiptLayout.customText }}
            </p>
          </article>
          <ShiftReceiptPreview
            v-else-if="activePreviewType === 'shift'"
            :outlet-branding="previewBranding"
            :receipt="shiftReceiptPreview"
            :max-width="330"
            :format-rupiah="formatRupiah"
            :format-timestamp="formatPreviewTimestamp"
            :shift-payment-sales-total="shiftPaymentSalesTotal"
          />
          <RefundReceiptPreview
            v-else
            :outlet-branding="previewBranding"
            :order="refundReceiptPreviewOrder"
            :max-width="330"
            :format-rupiah="formatRupiah"
            :show-item-charges="true"
          />
        </section>
      </form>
    </template>
  </section>
</template>

<style scoped>
.outlet-branding-page { display: grid; gap: 16px; }
.outlet-branding-current { align-self: center; color: #075b4c; }
.outlet-branding-layout { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(280px, 0.9fr); gap: 16px; align-items: start; }
.outlet-branding-form, .outlet-branding-preview { display: grid; gap: 14px; }
.outlet-branding-form h2, .outlet-branding-preview h2 { margin: 0; font-size: 16px; }
.outlet-branding-form > label { display: grid; gap: 6px; color: #42545b; font-size: 13px; font-weight: 650; }
.outlet-branding-form input:not([type="file"]), .outlet-branding-form select { width: 100%; min-height: 40px; padding: 9px 11px; border: 1px solid #d7e3e1; border-radius: 9px; color: #172a33; }
.outlet-branding-form textarea { width: 100%; min-height: 72px; padding: 9px 11px; border: 1px solid #d7e3e1; border-radius: 9px; color: #172a33; resize: vertical; }
.outlet-branding-form input[type="file"] { width: 100%; padding: 8px; border: 1px dashed #b6cbc5; border-radius: 9px; background: #f7fbf9; }
.outlet-branding-form input[type="checkbox"] { width: 16px; min-height: 16px; margin: 0; accent-color: #16866f; }
.outlet-branding-form small { color: #6b7b82; font-size: 12px; font-weight: 400; }
.receipt-layout-editor { display: grid; gap: 8px; padding-top: 12px; border-top: 1px solid #e3ebe8; }
.receipt-layout-editor > p { margin: 0; font-size: 12px; }
.receipt-layout-editor ol { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.receipt-layout-editor li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 7px 9px; border: 1px solid #e0e9e5; border-radius: 8px; }
.receipt-layout-editor li > label { display: flex; align-items: center; gap: 8px; color: #42545b; font-size: 13px; font-weight: 550; }
.receipt-layout-editor > label { display: grid; gap: 6px; color: #42545b; font-size: 13px; font-weight: 650; }
.receipt-layout-order-controls { display: flex; gap: 4px; }
.receipt-layout-order-controls button { width: 30px; height: 30px; border: 1px solid #d7e3e1; border-radius: 6px; background: #fff; color: #075b4c; cursor: pointer; }
.receipt-layout-order-controls button:disabled { opacity: 0.4; cursor: not-allowed; }
.receipt-preview-section { display: grid; justify-items: center; gap: 7px; width: 100%; }
.receipt-preview-order-number { font-size: 22px; font-weight: 900; letter-spacing: .08em; }
.receipt-preview-receipt-meta { text-align: center; }
.receipt-preview-receipt-meta > strong { max-width: 100%; overflow-wrap: anywhere; }
.receipt-preview-receipt-meta-row { white-space: nowrap; }
.receipt-preview-section.receipt-preview-field { display: flex; justify-content: space-between; gap: 8px; text-align: left; }
.receipt-preview-totals > .receipt-preview-field { display: flex; justify-content: space-between; gap: 10px; text-align: left; }
.receipt-preview-field > span { color: #64746d; }
.receipt-preview-field > strong { max-width: 62%; text-align: right; overflow-wrap: anywhere; }
.receipt-preview-items, .receipt-preview-totals { display: grid; width: 100%; gap: 6px; text-align: left; }
.receipt-preview-totals { gap: 8px; padding-top: 11px; border-top: 1px dashed #b8c5bd; }
.receipt-preview-totals > .receipt-preview-field > span { min-width: 0; overflow-wrap: anywhere; }
.receipt-preview-totals > .receipt-preview-field > strong { flex: 0 0 auto; text-align: right; }
.receipt-preview-item { display: grid; gap: 3px; padding-bottom: 6px; border-bottom: 1px dashed #cbd5e1; }
.receipt-preview-item-line { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; text-align: left; }
.receipt-preview-item-line strong:first-child { overflow-wrap: anywhere; }
.receipt-preview-item-line strong:last-child { flex: 0 0 auto; text-align: right; }
.receipt-preview-item small { color: #64746d; text-align: left; }
.receipt-preview-total { padding-top: 9px; border-top: 1px solid #dfe7e2; font-size: 14px; font-weight: 700; }
.outlet-branding-receipt-preview > .receipt-preview-section > hr { margin: 0; }
.receipt-preview-section > p { margin: 0; }
.outlet-branding-crew-group { display: grid; width: 100%; gap: 5px; padding-top: 5px; text-align: left; }
.outlet-branding-crew-group + .outlet-branding-crew-group { margin-top: 12px; }
.outlet-branding-crew-group > strong { text-align: left; }
.outlet-branding-logo-preview { display: flex; align-items: center; gap: 12px; }
.outlet-branding-logo-preview img { width: 92px; height: 72px; padding: 6px; border: 1px solid #e1e9e9; border-radius: 10px; object-fit: contain; }
.outlet-branding-qr-preview { display: flex; align-items: center; gap: 12px; }
.outlet-branding-qr-preview img { width: 120px; height: 120px; object-fit: contain; }
.outlet-branding-actions { display: flex; justify-content: flex-end; padding-top: 4px; }
.outlet-branding-preview { position: sticky; top: 16px; }
.outlet-branding-preview > .muted { margin: 0; font-size: 12px; }
.outlet-branding-preview-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.outlet-branding-preview-tabs button { min-height: 34px; padding: 6px 10px; border: 1px solid #d7e3e1; border-radius: 8px; background: #fff; color: #42545b; font-size: 12px; }
.outlet-branding-preview-tabs button.active { border-color: #16866f; background: #eaf6f1; color: #075b4c; font-weight: 700; }
.outlet-branding-receipt-preview { display: flex; flex-direction: column; align-items: center; gap: 7px; width: min(100%, 300px); margin: 0 auto; padding: 18px; border: 1px dashed #c5d3cf; background: #fff; color: #263832; font: 12px/1.35 "Courier New", monospace; text-align: center; }
.outlet-branding-receipt-preview img { width: min(100%, 120px); max-height: 60px; object-fit: contain; }
.outlet-branding-receipt-preview img.outlet-branding-receipt-qr { width: 100px; height: 100px; max-height: none; }
.outlet-branding-receipt-preview hr { width: 100%; border: 0; border-top: 1px dashed #a9b8b2; }
.outlet-branding-crew-preview { text-align: left; }
.outlet-branding-crew-preview > img, .outlet-branding-crew-preview > strong:first-of-type { align-self: center; text-align: center; }
.outlet-branding-crew-item { display: grid; grid-template-columns: minmax(0, 1fr) max-content; width: 100%; gap: 3px 8px; }
.outlet-branding-crew-item small { grid-column: 1 / -1; }
@media (max-width: 760px) {
  .outlet-branding-layout { grid-template-columns: minmax(0, 1fr); }
  .outlet-branding-preview { position: static; }
}
</style>
