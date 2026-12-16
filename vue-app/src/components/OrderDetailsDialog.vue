<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  getRefundReceiptItems,
  getRefundReceiptReason,
  formatOrderItemNote,
  formatReceiptDate,
  formatReceiptTime
} from "../domain/thermalReceipt.js";
import { language, translate } from "../domain/language.js";
import {
  LEGACY_OUTLET_BRANDING,
  getOutletReceiptQrUrl,
  normalizeOutletBranding
} from "../domain/outletBranding.js";

const props = defineProps({
  order: { type: Object, default: null },
  printCopies: { type: Number, default: 1 },
  nativePrinting: { type: Boolean, default: false },
  refunding: { type: Boolean, default: false },
  canRefund: { type: Boolean, default: true },
  outletBranding: { type: Object, default: () => ({}) }
});
const emit = defineEmits(["close", "refund-items", "print-order", "print-refund"]);
const refundQuantities = ref({});
const refundReason = ref("");
const refundPrintSelection = ref({});
const showRefundPrintSelection = ref(false);
const isPrinting = ref(false);
const isRefundPrinting = ref(false);
const refundOrderForPrint = ref(null);
const resolvedOutletBranding = computed(() =>
  normalizeOutletBranding(props.outletBranding, LEGACY_OUTLET_BRANDING.name)
);
const receiptQrUrl = computed(() => getOutletReceiptQrUrl(resolvedOutletBranding.value));
const receiptLayouts = computed(() => resolvedOutletBranding.value.receiptLayouts);

const items = computed(() =>
  Array.isArray(props.order?.order_items) ? props.order.order_items : []
);
const charges = computed(() =>
  Array.isArray(props.order?.order_charges) ? props.order.order_charges : []
);
const itemSubtotal = computed(() =>
  items.value.reduce((sum, item) => sum + Number(item.subtotal || 0), 0)
);
const subtotal = computed(() => Number(props.order?.subtotal) || itemSubtotal.value);
const totalRefunded = computed(() => items.value.reduce(
  (total, item) => total + (item.order_item_refunds || []).reduce(
    (itemTotal, refund) => itemTotal + Number(refund.amount || 0),
    0
  ),
  0
));
const refundableItems = computed(() => items.value.filter(item => refundedQuantity(item) > 0));
const selectedRefundPrintItems = computed(() =>
  refundableItems.value.filter(item => refundPrintSelection.value[item.id] === true)
);
const refundReceiptItems = computed(() =>
  getRefundReceiptItems(refundOrderForPrint.value || props.order)
);
const refundReceiptReason = computed(() =>
  getRefundReceiptReason(refundOrderForPrint.value || props.order)
);
const orderRefundReason = computed(() => getRefundReceiptReason(props.order));
const hasRefunds = computed(() => refundableItems.value.length > 0);
const refundReceiptTotal = computed(() => refundReceiptItems.value.reduce(
  (total, item) => total + item.amount,
  0
));
const refundReceiptCreatedAt = computed(() => refundReceiptItems.value
  .map(item => item.createdAt)
  .filter(value => !Number.isNaN(Date.parse(value)))
  .sort((left, right) => Date.parse(right) - Date.parse(left))[0] || props.order?.created_at
);
const isCashOrder = computed(() =>
  String(props.order?.payment_method_title || "").trim().toLocaleLowerCase("id-ID") === "tunai"
);
const selectedRefundItems = computed(() => items.value
  .map(item => ({
    item_id: item.id,
    quantity: Number(refundQuantities.value[item.id]) || 0
  }))
  .filter(item => item.quantity > 0)
);
const copies = computed(() =>
  Number.isInteger(props.printCopies) && props.printCopies >= 1 && props.printCopies <= 5
    ? props.printCopies
    : 1
);

function printSectionVisible(type, sectionId) {
  const isTargetPrint = type === "refund"
    ? isRefundPrinting.value
    : isPrinting.value && !isRefundPrinting.value;
  return !isTargetPrint || !receiptLayouts.value[type].hiddenSections.includes(sectionId);
}

function printSectionStyle(type, sectionId) {
  return { order: receiptLayouts.value[type].sectionOrder.indexOf(sectionId) };
}

function formatRupiah(value) {
  return new Intl.NumberFormat(language.value === "en" ? "en-US" : "id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function refundedQuantity(item) {
  return (item.order_item_refunds || []).reduce(
    (total, refund) => total + Number(refund.quantity || 0),
    0
  );
}

function refundedItemAmount(item) {
  return (item.order_item_refunds || []).reduce(
    (total, refund) => total + Number(refund.amount || 0),
    0
  );
}

function setRefundQuantity(item, value) {
  if (!props.canRefund) return;
  const remaining = Math.max(0, Number(item.quantity) - refundedQuantity(item));
  const requested = Number(value);
  refundQuantities.value = {
    ...refundQuantities.value,
    [item.id]: Number.isInteger(requested) ? Math.min(remaining, Math.max(0, requested)) : 0
  };
}

function selectAllRefundableItems() {
  if (!props.canRefund) return;
  refundQuantities.value = Object.fromEntries(items.value.map(item => [
    item.id,
    Math.max(0, Number(item.quantity) - refundedQuantity(item))
  ]));
}

function submitRefund() {
  if (!props.canRefund) return;
  const reason = refundReason.value.trim();
  if (selectedRefundItems.value.length && reason) {
    emit("refund-items", { items: selectedRefundItems.value, reason });
  }
}

function beginRefundPrintSelection() {
  if (!hasRefunds.value) return;
  refundPrintSelection.value = {};
  showRefundPrintSelection.value = true;
}

function setRefundPrintSelection(item, selected) {
  refundPrintSelection.value = {
    ...refundPrintSelection.value,
    [item.id]: selected
  };
}

async function submitRefundPrint() {
  if (!selectedRefundPrintItems.value.length) return;
  const order = {
    ...props.order,
    order_items: selectedRefundPrintItems.value
  };
  showRefundPrintSelection.value = false;
  if (props.nativePrinting) {
    emit("print-refund", order);
    return;
  }
  refundOrderForPrint.value = order;
  isPrinting.value = true;
  isRefundPrinting.value = true;
  await nextTick();
  document.body.classList.add("kasir-receipt-printing");
  window.print();
}

async function printOrder() {
  if (props.nativePrinting) {
    emit("print-order", props.order);
    return;
  }
  isPrinting.value = true;
  isRefundPrinting.value = false;
  await nextTick();
  document.body.classList.add("kasir-receipt-printing");
  window.print();
}

function finishPrint() {
  document.body.classList.remove("kasir-receipt-printing");
  isPrinting.value = false;
  isRefundPrinting.value = false;
  refundOrderForPrint.value = null;
}

watch(() => props.order, () => {
  refundQuantities.value = {};
  refundReason.value = "";
  refundPrintSelection.value = {};
  showRefundPrintSelection.value = false;
});

onMounted(() => window.addEventListener("afterprint", finishPrint));
onUnmounted(() => window.removeEventListener("afterprint", finishPrint));
</script>

<template>
  <Teleport to="body">
    <Transition name="receipt-popup">
      <div
        v-if="order"
        class="receipt-overlay"
        @click.self="emit('close')"
      >
        <section
          v-for="copy in (isPrinting ? copies : 1)"
          :key="`${order.id}-${copy}`"
          class="receipt-dialog"
          :class="{
            'receipt-print-copy': isPrinting,
            'receipt-refund-printing': isRefundPrinting
          }"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="`receipt-title-${copy}`"
        >
          <template v-if="showRefundPrintSelection">
            <header class="receipt-header">
              <div>
                <p class="receipt-eyebrow">{{ translate("CETAK REFUND") }}</p>
                <h2 :id="`receipt-title-${copy}`">{{ translate("Pilih item refund") }}</h2>
              </div>
              <button type="button" class="receipt-print" @click="showRefundPrintSelection = false">{{ translate("Batal") }}</button>
            </header>
            <p class="receipt-refund-note">{{ translate("Pilih satu atau beberapa item yang sudah direfund untuk dicetak.") }}</p>
            <div class="receipt-items">
              <label
                v-for="item in refundableItems"
                :key="item.id"
                class="receipt-refund-print-choice"
              >
                <input
                  type="checkbox"
                  :checked="refundPrintSelection[item.id] === true"
                  @change="setRefundPrintSelection(item, $event.target.checked)"
                />
                <span>
                  <strong>{{ item.product_name }}</strong>
                  <small>{{ translate("refund") }} {{ refundedQuantity(item) }} · {{ formatRupiah(refundedItemAmount(item)) }}</small>
                </span>
              </label>
            </div>
            <div class="receipt-refund-actions">
              <button type="button" @click="showRefundPrintSelection = false">{{ translate("Batal") }}</button>
              <button
                type="button"
                :disabled="!selectedRefundPrintItems.length"
                @click="submitRefundPrint"
              >
                {{ translate("Cetak item terpilih") }}
              </button>
            </div>
          </template>
          <template v-else-if="isRefundPrinting">
            <header class="receipt-header">
              <div>
                <p class="receipt-eyebrow">{{ translate("CETAK REFUND") }}</p>
                <h2 :id="`receipt-title-${copy}`">{{ translate("Refund Pesanan") }} #{{ order.displayOrderNumber ?? order.id }}</h2>
              </div>
            </header>

            <div
              v-if="printSectionVisible('refund', 'branding')"
              class="receipt-print-brand"
              :style="printSectionStyle('refund', 'branding')"
            >
              <img
                v-if="receiptLayouts.refund.logoEnabled && receiptLayouts.refund.logoUrl"
                :src="receiptLayouts.refund.logoUrl"
                :alt="resolvedOutletBranding.name"
              />
              <strong>{{ resolvedOutletBranding.name }}</strong>
              <span v-if="resolvedOutletBranding.tagline">{{ resolvedOutletBranding.tagline }}</span>
              <span v-if="resolvedOutletBranding.address" class="receipt-print-address">{{ resolvedOutletBranding.address }}</span>
              <span v-if="resolvedOutletBranding.phone">{{ resolvedOutletBranding.phone }}</span>
            </div>

            <section
              v-if="printSectionVisible('refund', 'orderInfo')"
              class="receipt-print-order-info"
              :style="printSectionStyle('refund', 'orderInfo')"
            >
              <span class="receipt-refund-print-title">{{ translate("REFUND") }}</span>
              <span>{{ translate("Nomor Pesanan:") }} #{{ order.displayOrderNumber ?? order.id }}</span>
              <dl class="receipt-meta">
                <div><dt>{{ translate("Tanggal") }}</dt><dd>{{ formatReceiptDate(refundReceiptCreatedAt) }}</dd></div>
                <div><dt>{{ translate("Waktu") }}</dt><dd>{{ formatReceiptTime(refundReceiptCreatedAt) }}</dd></div>
                <div><dt>{{ translate("Pelanggan") }}</dt><dd>{{ order.customer_name || "—" }}</dd></div>
                <div><dt>{{ translate("Jenis pesanan") }}</dt><dd>{{ order.order_type || "—" }}</dd></div>
                <div v-if="refundReceiptReason"><dt>{{ translate("Alasan") }}</dt><dd>{{ refundReceiptReason }}</dd></div>
              </dl>
            </section>

            <div
              v-if="printSectionVisible('refund', 'items')"
              class="receipt-items"
              :style="printSectionStyle('refund', 'items')"
            >
              <article v-for="refund in refundReceiptItems" :key="refund.id" class="receipt-item">
                <div class="receipt-item-line">
                  <strong>{{ refund.productName }} × {{ refund.quantity }}</strong>
                  <strong>{{ formatRupiah(refund.amount) }}</strong>
                </div>
              </article>
            </div>

            <div
              v-if="printSectionVisible('refund', 'total')"
              class="receipt-totals"
              :style="printSectionStyle('refund', 'total')"
            >
              <div class="receipt-grand-total">
                <span>{{ translate("Total Refund") }}</span>
                <strong>{{ formatRupiah(refundReceiptTotal) }}</strong>
              </div>
            </div>
            <div
              v-if="printSectionVisible('refund', 'footer')"
              class="receipt-branding-footer"
              :style="printSectionStyle('refund', 'footer')"
            >
              <span v-if="resolvedOutletBranding.footer">{{ resolvedOutletBranding.footer }}</span>
              <span v-if="resolvedOutletBranding.wifi">{{ translate("Kata sandi Wi-Fi:") }} {{ resolvedOutletBranding.wifi }}</span>
              <span v-if="resolvedOutletBranding.instagram">Instagram: {{ resolvedOutletBranding.instagram }}</span>
            </div>
            <p
              v-if="printSectionVisible('refund', 'message') && receiptLayouts.refund.customText"
              class="receipt-custom-message"
              :style="printSectionStyle('refund', 'message')"
            >{{ receiptLayouts.refund.customText }}</p>
          </template>
          <template v-else>
            <header class="receipt-header">
              <div>
                <p class="receipt-eyebrow">{{ translate("DETAIL NOTA") }}</p>
                <h2 :id="`receipt-title-${copy}`">{{ translate("Order") }} #{{ order.displayOrderNumber ?? order.id }}</h2>
              </div>
              <div class="receipt-header-actions">
                <button type="button" class="receipt-print" @click="printOrder">{{ translate("Cetak ulang") }}</button>
                <button
                  v-if="hasRefunds"
                  type="button"
                  class="receipt-print"
                  :disabled="refunding"
                  @click="beginRefundPrintSelection"
                >
                  {{ translate("Cetak Refund") }}
                </button>
                <button type="button" class="receipt-close" :aria-label="translate('Tutup detail nota')" @click="emit('close')">×</button>
              </div>
            </header>

            <div
              v-if="printSectionVisible('customer', 'branding')"
              class="receipt-print-brand"
              :style="printSectionStyle('customer', 'branding')"
            >
              <img
                v-if="receiptLayouts.customer.logoEnabled && receiptLayouts.customer.logoUrl"
                :src="receiptLayouts.customer.logoUrl"
                :alt="resolvedOutletBranding.name"
              />
              <strong>{{ resolvedOutletBranding.name }}</strong>
              <span v-if="resolvedOutletBranding.tagline">{{ resolvedOutletBranding.tagline }}</span>
              <span v-if="resolvedOutletBranding.address" class="receipt-print-address">{{ resolvedOutletBranding.address }}</span>
              <span v-if="resolvedOutletBranding.phone">{{ resolvedOutletBranding.phone }}</span>
            </div>

            <section
              v-if="printSectionVisible('customer', 'orderNumber')"
              class="receipt-print-order-number"
              :style="printSectionStyle('customer', 'orderNumber')"
            >
              <span>{{ translate("NOTA PEMBAYARAN") }}</span>
              <span>{{ translate("Nomor Pesanan:") }} #{{ order.displayOrderNumber ?? order.id }}</span>
            </section>
            <div
              v-if="printSectionVisible('customer', 'date')"
              class="receipt-print-order-field"
              :style="printSectionStyle('customer', 'date')"
            ><span>{{ translate("Tanggal") }}</span><strong>{{ formatReceiptDate(order.created_at) }}</strong></div>
            <div
              v-if="printSectionVisible('customer', 'time')"
              class="receipt-print-order-field"
              :style="printSectionStyle('customer', 'time')"
            ><span>{{ translate("Waktu") }}</span><strong>{{ formatReceiptTime(order.created_at) }}</strong></div>
            <div
              v-if="printSectionVisible('customer', 'customer')"
              class="receipt-print-order-field"
              :style="printSectionStyle('customer', 'customer')"
            ><span>{{ translate("Pelanggan") }}</span><strong>{{ order.customer_name || "—" }}</strong></div>
            <section
              v-if="printSectionVisible('customer', 'orderType')"
              class="receipt-print-order-type"
              :style="printSectionStyle('customer', 'orderType')"
            >
              <div><span>{{ translate("Jenis pesanan") }}</span><strong>{{ order.order_type || "—" }}</strong></div>
              <div v-if="orderRefundReason"><span>{{ translate("Alasan refund") }}</span><strong>{{ orderRefundReason }}</strong></div>
              <div><span>{{ translate("Metode pembayaran") }}</span><strong>{{ order.payment_method_title || "—" }}</strong></div>
            </section>

            <div
              v-if="printSectionVisible('customer', 'items')"
              class="receipt-items"
              :style="printSectionStyle('customer', 'items')"
            >
              <article v-for="item in items" :key="item.id" class="receipt-item">
                <div class="receipt-item-line">
                  <div>
                    <strong>{{ item.product_name }}</strong>
                    <p>{{ item.quantity }} × {{ formatRupiah(item.price) }}</p>
                    <p v-if="item.promo_free_quantity">
                      {{ item.promo_free_quantity }} {{ translate("item gratis") }}
                    </p>
                    <p v-if="refundedQuantity(item)" class="receipt-refunded">
                      {{ translate("Sudah refund") }} {{ refundedQuantity(item) }} · {{ translate("sisa") }} {{ Math.max(0, item.quantity - refundedQuantity(item)) }}
                    </p>
                  </div>
                  <strong>{{ formatRupiah(item.subtotal) }}</strong>
                </div>
                <p v-if="formatOrderItemNote(item.notes)" class="receipt-item-notes">
                  {{ formatOrderItemNote(item.notes) }}
                </p>
                <p v-if="item.bundle_components?.length" class="receipt-item-notes">
                  {{ translate("Isi paket:") }}
                  {{ item.bundle_components.map(component => `${component.quantity || 1}× ${component.name}`).join(" + ") }}
                </p>
                <div
                  v-if="canRefund && Math.max(0, item.quantity - refundedQuantity(item))"
                  class="receipt-refund-controls"
                >
                  <label>
                    {{ translate("Jumlah refund") }}
                    <input
                      type="number"
                      min="0"
                      :max="Math.max(0, item.quantity - refundedQuantity(item))"
                      step="1"
                      :value="refundQuantities[item.id] || 0"
                      @input="setRefundQuantity(item, $event.target.value)"
                    />
                  </label>
                  <button type="button" @click="setRefundQuantity(item, item.quantity - refundedQuantity(item))">
                    {{ translate("Pilih sisa") }}
                  </button>
                </div>
              </article>
              <p v-if="!items.length" class="receipt-empty">{{ translate("Rincian item tidak tersedia.") }}</p>
            </div>

            <div
              v-if="printSectionVisible('customer', 'totals')"
              class="receipt-totals"
              :style="printSectionStyle('customer', 'totals')"
            >
              <div><span>{{ translate("Subtotal") }}</span><strong>{{ formatRupiah(subtotal) }}</strong></div>
              <div v-if="Number(order.discount_amount) > 0">
                <span>
                  {{ translate("Diskon/Promo") }}
                  <small v-if="order.order_promotions?.[0]?.code">
                    {{ order.order_promotions[0].code }}
                  </small>
                </span>
                <strong>−{{ formatRupiah(order.discount_amount) }}</strong>
              </div>
              <template v-if="charges.length">
                <div v-for="charge in charges" :key="charge.id">
                  <span>{{ charge.charge_title }} ({{ Math.trunc(charge.percentage) }}%)</span>
                  <strong>{{ formatRupiah(charge.amount) }}</strong>
                </div>
              </template>
              <template v-else>
                <div v-if="Number(order.tax)"><span>{{ translate("Pajak") }}</span><strong>{{ formatRupiah(order.tax) }}</strong></div>
                <div v-if="Number(order.additional_fee)">
                  <span>{{ translate("Biaya tambahan") }}</span><strong>{{ formatRupiah(order.additional_fee) }}</strong>
                </div>
              </template>
              <div class="receipt-grand-total">
                <span>{{ translate("Total") }}</span>
                <strong>{{ formatRupiah(order.total) }}</strong>
              </div>
              <div v-if="totalRefunded">
                <span>{{ translate("Sudah direfund") }}</span>
                <strong>{{ formatRupiah(totalRefunded) }}</strong>
              </div>
              <div v-if="totalRefunded">
                <span>{{ translate("Sisa setelah refund") }}</span>
                <strong>{{ formatRupiah(Math.max(0, Number(order.total) - totalRefunded)) }}</strong>
              </div>
              <div v-if="isCashOrder">
                <span>{{ translate("Uang diterima") }}</span>
                <strong>{{ formatRupiah(order.cash_received) }}</strong>
              </div>
              <div v-if="isCashOrder">
                <span>{{ translate("Kembalian") }}</span>
                <strong>{{ formatRupiah(order.change_due) }}</strong>
              </div>
            </div>
            <div
              v-if="printSectionVisible('customer', 'footer')"
              class="receipt-branding-footer"
              :style="printSectionStyle('customer', 'footer')"
            >
              <span v-if="resolvedOutletBranding.footer">{{ resolvedOutletBranding.footer }}</span>
              <span v-if="resolvedOutletBranding.wifi">{{ translate("Kata sandi Wi-Fi:") }} {{ resolvedOutletBranding.wifi }}</span>
              <span v-if="resolvedOutletBranding.instagram">Instagram: {{ resolvedOutletBranding.instagram }}</span>
            </div>
            <div
              v-if="isPrinting && printSectionVisible('customer', 'feedback')"
              class="receipt-feedback-qr"
              :style="printSectionStyle('customer', 'feedback')"
            >
              <img
                v-if="receiptQrUrl"
                :src="receiptQrUrl"
                :alt="translate('QR code Saran & Kritik')"
              />
              <strong>{{ translate("Saran & Kritik") }}</strong>
              <span>{{ translate("Pendapat anda sangat berarti bagi kami ^_^") }}</span>
            </div>
            <strong
              v-if="isPrinting && printSectionVisible('customer', 'status')"
              class="receipt-print-status"
              :style="printSectionStyle('customer', 'status')"
            >**SUCCESS**</strong>
            <p
              v-if="isPrinting && printSectionVisible('customer', 'message') && receiptLayouts.customer.customText"
              class="receipt-custom-message"
              :style="printSectionStyle('customer', 'message')"
            >{{ receiptLayouts.customer.customText }}</p>
            <div
              v-if="canRefund"
              class="receipt-refund-actions"
              :style="{ order: receiptLayouts.customer.sectionOrder.length }"
            >
              <p class="receipt-refund-note dependency-warning" role="note">
                {{ translate("Refund memerlukan pergerakan inventory pada tanggal transaksi. Pastikan riwayat inventory tidak dihapus sebelum seluruh refund selesai. Jika riwayat sudah terhapus, pemulihan pergerakannya diperlukan sebelum refund dapat diproses.") }}
              </p>
              <label class="receipt-refund-reason">
                {{ translate("Alasan refund") }}
                <textarea
                  v-model.trim="refundReason"
                  rows="2"
                  maxlength="500"
                  :placeholder="translate('Tulis alasan refund')"
                ></textarea>
              </label>
              <button
                type="button"
                :disabled="refunding || !selectedRefundItems.length || !refundReason.trim()"
                @click="submitRefund"
              >
                {{ translate(refunding ? "Mencatat refund..." : "Refund pilihan") }}
              </button>
              <button type="button" @click="selectAllRefundableItems">{{ translate("Pilih semua sisa") }}</button>
            </div>
          </template>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.receipt-overlay {
  position: fixed;
  z-index: 1200;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: rgb(18 31 25 / 52%);
}

.receipt-dialog {
  display: flex;
  flex-direction: column;
  width: min(100%, 34rem);
  max-height: min(90vh, 48rem);
  gap: 1rem;
  overflow: auto;
  padding: 1.25rem;
  border: 1px solid #e0e7e2;
  border-radius: 1rem;
  background: #fff;
  box-shadow: 0 1.25rem 3rem rgb(0 0 0 / 20%);
}

.receipt-header,
.receipt-item-line,
.receipt-totals > div {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.receipt-header h2,
.receipt-item p {
  margin: 0;
}

.receipt-eyebrow {
  margin: 0 0 0.25rem;
  color: #64746d;
  font-size: 0.72rem;
  font-weight: 750;
  letter-spacing: 0.1em;
}

.receipt-close {
  width: 2.25rem;
  height: 2.25rem;
  border: 1px solid #ced8d2;
  border-radius: 50%;
  background: #fff;
  color: #23332d;
  cursor: pointer;
  font-size: 1.5rem;
  line-height: 1;
}

.receipt-header-actions,
.receipt-refund-controls,
.receipt-refund-actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.receipt-print-brand { display: none; }
.receipt-print-brand img { width: min(100%, 38mm); max-height: 18mm; object-fit: contain; }
.receipt-print-brand strong { font-size: 0.9rem; }
.receipt-print-brand span { color: #64746d; font-size: 0.7rem; letter-spacing: 0.1em; }
.receipt-print-brand .receipt-print-address { max-width: 100%; font-size: 0.65rem; letter-spacing: normal; line-height: 1.35; }
.receipt-print-brand .receipt-refund-print-title { color: #23332d; font-size: 1.35rem; font-weight: 900; letter-spacing: 0.12em; }
.receipt-print-order-info { display: grid; justify-items: center; gap: 0.35rem; text-align: center; }
.receipt-print-order-info > span:first-child { color: #64746d; font-size: 0.7rem; letter-spacing: 0.1em; }
.receipt-print-order-info > .receipt-meta { width: 100%; text-align: left; }
.receipt-print-order-number { display: grid; justify-items: center; gap: 0.3rem; text-align: center; }
.receipt-print-order-number > span:first-child { color: #64746d; font-size: 0.7rem; letter-spacing: 0.1em; }
.receipt-print-order-field,
.receipt-print-order-type > div { display: flex; justify-content: space-between; gap: 0.75rem; }
.receipt-print-order-field > span,
.receipt-print-order-type span { color: #64746d; }
.receipt-print-order-field > strong,
.receipt-print-order-type strong { text-align: right; overflow-wrap: anywhere; }
.receipt-print-order-type { display: grid; gap: 0.25rem; padding-bottom: 0.5rem; border-bottom: 1px dashed #7b8982; }
.receipt-print-status { margin-top: 0.5rem; text-align: center; }
.receipt-custom-message { margin: 0; padding-top: 0.5rem; border-top: 1px dashed #7b8982; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; }
.receipt-refund-note { flex: 1 1 100%; margin: 0; color: #64746d; font-size: 0.75rem; }
.receipt-refund-note.dependency-warning {
  padding: 0.65rem;
  border: 1px solid #f0c36d;
  border-radius: 0.5rem;
  background: #fff8e6;
  color: #6b4c00;
  line-height: 1.45;
}

.receipt-refund-print-choice {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.7rem;
  border: 1px solid #e0e7e2;
  border-radius: 0.6rem;
  cursor: pointer;
}

.receipt-refund-print-choice input {
  width: 1rem;
  height: 1rem;
  margin: 0;
  accent-color: #28634e;
}

.receipt-refund-print-choice span {
  display: grid;
  gap: 0.2rem;
}

.receipt-refund-print-choice small {
  color: #64746d;
}

.receipt-print,
.receipt-refund-controls button,
.receipt-refund-actions button {
  min-height: 2rem;
  padding: 0.4rem 0.65rem;
  border: 1px solid #ced8d2;
  border-radius: 0.5rem;
  background: #f5f8f6;
  color: #23332d;
  cursor: pointer;
  font: inherit;
  font-size: 0.78rem;
  font-weight: 700;
}

.receipt-refund-controls {
  justify-content: flex-end;
  margin-top: 0.6rem;
}

.receipt-refund-controls label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  color: #64746d;
  font-size: 0.75rem;
}

.receipt-refund-controls input {
  width: 4rem;
  min-height: 2rem;
  border: 1px solid #ced8d2;
  border-radius: 0.4rem;
  padding: 0.25rem;
  font: inherit;
}

.receipt-refund-actions {
  justify-content: flex-end;
  flex-wrap: wrap;
  padding-top: 0.75rem;
  border-top: 1px solid #e0e7e2;
}

.receipt-refund-reason {
  display: grid;
  flex: 1 1 100%;
  gap: 0.35rem;
  color: #64746d;
  font-size: 0.75rem;
  font-weight: 700;
}

.receipt-refund-reason textarea {
  width: 100%;
  min-height: 3.5rem;
  resize: vertical;
  border: 1px solid #ced8d2;
  border-radius: 0.4rem;
  padding: 0.4rem;
  font: inherit;
}

.receipt-refund-actions button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.receipt-refunded {
  margin-top: 0.2rem !important;
  color: #9a5c19 !important;
  font-size: 0.78rem;
}

.receipt-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
  margin: 0;
  padding: 0.9rem;
  border-radius: 0.7rem;
  background: #f5f8f6;
}

.receipt-meta div {
  min-width: 0;
}

.receipt-meta dt {
  color: #64746d;
  font-size: 0.75rem;
}

.receipt-meta dd {
  margin: 0.2rem 0 0;
  overflow-wrap: anywhere;
  font-weight: 650;
}

.receipt-items,
.receipt-totals {
  display: grid;
  gap: 0.65rem;
}

.receipt-item {
  padding-bottom: 0.65rem;
  border-bottom: 1px solid #e8edea;
}

.receipt-item-line p,
.receipt-item-notes,
.receipt-empty {
  margin: 0.2rem 0 0;
  color: #64746d;
  font-size: 0.84rem;
}

.receipt-item-notes {
  white-space: pre-wrap;
}

.receipt-totals {
  padding-top: 0.75rem;
  border-top: 1px solid #e0e7e2;
}

.receipt-branding-footer {
  display: grid;
  justify-items: center;
  gap: 0.2rem;
  padding-top: 0.5rem;
  border-top: 1px dashed #7b8982;
  text-align: center;
}
.receipt-feedback-qr {
  display: grid;
  justify-items: center;
  gap: 0.25rem;
  text-align: center;
}
.receipt-feedback-qr img { width: 32mm; height: 32mm; object-fit: contain; }
.receipt-feedback-qr span { color: #64746d; font-size: 0.75rem; }

.receipt-grand-total {
  padding-top: 0.7rem;
  border-top: 1px solid #e0e7e2;
  font-size: 1.05rem;
}

.receipt-popup-enter-active,
.receipt-popup-leave-active {
  transition: opacity 0.18s ease;
}

.receipt-popup-enter-active .receipt-dialog,
.receipt-popup-leave-active .receipt-dialog {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.receipt-popup-enter-from,
.receipt-popup-leave-to {
  opacity: 0;
}

.receipt-popup-enter-from .receipt-dialog,
.receipt-popup-leave-to .receipt-dialog {
  opacity: 0;
  transform: translateY(0.6rem) scale(0.98);
}

@media (max-width: 480px) {
  .receipt-meta {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (prefers-reduced-motion: reduce) {
  .receipt-popup-enter-active,
  .receipt-popup-leave-active,
  .receipt-popup-enter-active .receipt-dialog,
  .receipt-popup-leave-active .receipt-dialog {
    transition-duration: 0.01ms;
  }
}

@media print {
  @page { margin: 4mm; }

  :global(body.kasir-receipt-printing *) {
    visibility: hidden !important;
  }

  :global(body.kasir-receipt-printing .receipt-overlay),
  :global(body.kasir-receipt-printing .receipt-print-copy),
  :global(body.kasir-receipt-printing .receipt-print-copy *) {
    visibility: visible !important;
  }

  :global(body.kasir-receipt-printing .receipt-overlay) {
    position: static;
    display: block;
    padding: 0;
    background: transparent;
  }

  .receipt-dialog,
  .receipt-dialog.receipt-print-copy {
    width: 72mm;
    max-height: none;
    gap: 0.55rem;
    overflow: visible;
    padding: 0;
    border: 0;
    border-radius: 0;
    box-shadow: none;
  }

  .receipt-dialog.receipt-print-copy { display: flex; flex-direction: column; }

  .receipt-print-copy { page-break-after: always; }
  .receipt-print-copy:last-child { page-break-after: auto; }
  .receipt-print-copy:not(.receipt-refund-printing) > .receipt-header { display: none; }
  .receipt-refund-printing > .receipt-header { display: none; }
  .receipt-header-actions,
  .receipt-refund-controls,
  .receipt-refund-actions { display: none; }

  .receipt-print-brand { display: grid; justify-items: center; gap: 3px; padding-bottom: 0.5rem; border-bottom: 1px dashed #b8c5bd; text-align: center; }
  .receipt-eyebrow { display: none; }
}
</style>
