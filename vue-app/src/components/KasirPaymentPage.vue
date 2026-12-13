<script setup>
import { computed } from "vue";
import { translate } from "../domain/language.js";
import { formatRupiah } from "../domain/currency.js";
import { isCashPaymentMethod, PAYMENT_METHOD_TYPES } from "../domain/paymentMethods.js";
import {
  formatReceiptCustomerName,
  formatReceiptDate,
  formatReceiptTime,
  formatOrderItemNote
} from "../domain/thermalReceipt.js";
import {
  LEGACY_OUTLET_BRANDING,
  getOutletReceiptQrUrl,
  normalizeOutletBranding
} from "../domain/outletBranding.js";

const props = defineProps({
  receipt: { type: Object, required: true },
  paymentMethods: { type: Array, required: true },
  selectedPaymentMethodId: { type: [Number, String], default: null },
  cashReceived: { type: String, default: "" },
  amountDue: { type: Number, default: 0 },
  depositApplied: { type: Number, default: 0 },
  methodsLoading: { type: Boolean, default: false },
  methodsError: { type: String, default: "" },
  processing: { type: Boolean, default: false },
  canCheckout: { type: Boolean, default: true },
  completed: { type: Boolean, default: false },
  nativePrinting: { type: Boolean, default: false },
  printing: { type: Boolean, default: false },
  outletBranding: { type: Object, default: () => ({}) }
});

const emit = defineEmits(["select-method", "confirm", "back", "finish", "print", "retry", "cash-digit", "cash-backspace", "cash-clear"]);
const selectedMethod = computed(() => props.paymentMethods.find(
  method => String(method.id) === String(props.selectedPaymentMethodId)
) || null);
const isCashMethod = computed(() => {
  const paymentType = String(props.receipt.paymentMethodType || "");
  return props.completed
    ? paymentType
      ? paymentType === PAYMENT_METHOD_TYPES.CASH
      : ["tunai", "cash"].includes(String(props.receipt.paymentMethodTitle || "").trim().toLocaleLowerCase("id-ID"))
    : isCashPaymentMethod(selectedMethod.value);
});
const isStaticQrMethod = computed(() =>
  !props.completed && selectedMethod.value?.payment_type === PAYMENT_METHOD_TYPES.QR_STATIC
);
const cashReceivedAmount = computed(() => {
  const amount = props.completed
    ? Number(props.receipt.cashReceived)
    : Number(props.cashReceived);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
});
const cashChangeDue = computed(() => props.completed
  ? Number(props.receipt.changeDue) || 0
  : Math.max(0, cashReceivedAmount.value - props.amountDue)
);
const cashShortfall = computed(() =>
  Math.max(0, props.amountDue - cashReceivedAmount.value)
);
const resolvedOutletBranding = computed(() =>
  normalizeOutletBranding(props.outletBranding, LEGACY_OUTLET_BRANDING.name)
);
const receiptLayout = computed(() => resolvedOutletBranding.value.receiptLayouts.customer);
const receiptQrUrl = computed(() => getOutletReceiptQrUrl(resolvedOutletBranding.value));

function receiptSectionVisible(sectionId) {
  return !receiptLayout.value.hiddenSections.includes(sectionId);
}

function receiptSectionStyle(sectionId) {
  return { order: receiptLayout.value.sectionOrder.indexOf(sectionId) };
}

</script>

<template>
  <section class="kasir-payment-layout">
    <div class="kasir-payment-receipt-column">
      <article class="kasir-payment-receipt">
        <header
          v-if="receiptSectionVisible('branding')"
          class="kasir-payment-receipt-header"
          :style="receiptSectionStyle('branding')"
        >
          <img
            v-if="receiptLayout.logoEnabled && receiptLayout.logoUrl"
            class="kasir-payment-receipt-logo"
            :src="receiptLayout.logoUrl"
            :alt="resolvedOutletBranding.name"
          />
          <strong>{{ resolvedOutletBranding.name }}</strong>
          <span v-if="resolvedOutletBranding.tagline">{{ resolvedOutletBranding.tagline }}</span>
          <span v-if="resolvedOutletBranding.address" class="kasir-payment-receipt-address">{{ resolvedOutletBranding.address }}</span>
          <span v-if="resolvedOutletBranding.phone">{{ resolvedOutletBranding.phone }}</span>
        </header>

        <section
          v-if="receiptSectionVisible('orderNumber')"
          class="kasir-payment-order-number"
          :style="receiptSectionStyle('orderNumber')"
        >
          <span>{{ translate("NOTA PEMBAYARAN") }}</span>
          <b v-if="receipt.displayOrderNumber != null || receipt.orderId">
            {{ translate("Nomor Pesanan:") }} #{{ receipt.displayOrderNumber ?? receipt.orderId }}
          </b>
        </section>
        <div
          v-if="receiptSectionVisible('date')"
          class="kasir-payment-order-field"
          :style="receiptSectionStyle('date')"
        ><span>{{ translate("Tanggal") }}</span><strong>{{ formatReceiptDate(receipt.createdAt) }}</strong></div>
        <div
          v-if="receiptSectionVisible('time')"
          class="kasir-payment-order-field"
          :style="receiptSectionStyle('time')"
        ><span>{{ translate("Waktu") }}</span><strong>{{ formatReceiptTime(receipt.createdAt) }}</strong></div>
        <div
          v-if="receiptSectionVisible('customer')"
          class="kasir-payment-order-field"
          :style="receiptSectionStyle('customer')"
        ><span>{{ translate("Pelanggan") }}</span><strong>{{ formatReceiptCustomerName(receipt) || "—" }}</strong></div>
        <div
          v-if="receiptSectionVisible('orderType')"
          class="kasir-payment-order-field kasir-payment-order-type"
          :style="receiptSectionStyle('orderType')"
        ><span>{{ translate("Jenis pesanan") }}</span><strong>{{ receipt.orderType || "—" }}</strong></div>

        <div
          v-if="receiptSectionVisible('items')"
          class="kasir-payment-receipt-items"
          :style="receiptSectionStyle('items')"
        >
          <article v-for="item in receipt.items" :key="item.id" class="kasir-payment-receipt-item">
            <div class="kasir-payment-line">
              <span>{{ item.name }} × {{ item.quantity }}</span>
              <strong>{{ formatRupiah(item.subtotal) }}</strong>
            </div>
            <small>@{{ formatRupiah(item.price) }}</small>
            <small v-if="item.promoFreeQuantity" class="kasir-payment-item-promo">
              {{ item.promoFreeQuantity }} {{ translate("item gratis") }}
            </small>
            <small v-if="formatOrderItemNote(item.notes)" class="kasir-payment-item-notes">
              {{ formatOrderItemNote(item.notes) }}
            </small>
          </article>
        </div>

        <div
          v-if="receiptSectionVisible('totals')"
          class="kasir-payment-receipt-totals"
          :style="receiptSectionStyle('totals')"
        >
          <div><span>{{ translate("Subtotal") }}</span><strong>{{ formatRupiah(receipt.subtotal) }}</strong></div>
          <div v-if="receipt.discountAmount > 0">
            <span>{{ translate("Diskon/Promo") }}</span>
            <strong>−{{ formatRupiah(receipt.discountAmount) }}</strong>
          </div>
          <div v-for="charge in receipt.charges" :key="charge.id">
            <span>{{ charge.title }} ({{ Math.trunc(Number(charge.percentage)) }}%)</span>
            <strong>{{ formatRupiah(charge.amount) }}</strong>
          </div>
          <div class="kasir-payment-grand-total">
            <span>Total</span>
            <strong>{{ formatRupiah(receipt.total) }}</strong>
          </div>
          <div v-if="receipt.depositApplied > 0">
            <span>{{ translate("DP reservasi dipakai") }}</span>
            <strong>−{{ formatRupiah(receipt.depositApplied) }}</strong>
          </div>
          <div v-if="receipt.depositApplied > 0">
            <span>{{ translate("Perlu dibayar") }}</span>
            <strong>{{ formatRupiah(receipt.amountDue) }}</strong>
          </div>
          <div class="kasir-payment-selected-method">
            <span>{{ translate("Metode") }}</span>
            <strong>{{ receipt.paymentMethodTitle || translate("Pilih metode") }}</strong>
          </div>
          <div v-if="isCashMethod">
            <span>{{ translate("Uang diterima") }}</span>
            <strong>{{ formatRupiah(cashReceivedAmount) }}</strong>
          </div>
          <div v-if="isCashMethod && (completed || (cashReceivedAmount > 0 && cashShortfall === 0))">
            <span>{{ translate("Kembalian") }}</span>
            <strong>{{ formatRupiah(cashChangeDue) }}</strong>
          </div>
        </div>
        <footer
          v-if="receiptSectionVisible('footer') && (resolvedOutletBranding.footer || resolvedOutletBranding.wifi || resolvedOutletBranding.instagram)"
          class="kasir-payment-receipt-footer"
          :style="receiptSectionStyle('footer')"
        >
          <span v-if="resolvedOutletBranding.footer">{{ resolvedOutletBranding.footer }}</span>
          <span v-if="resolvedOutletBranding.wifi">{{ translate("Kata sandi Wi-Fi:") }} {{ resolvedOutletBranding.wifi }}</span>
          <span v-if="resolvedOutletBranding.instagram">Instagram: {{ resolvedOutletBranding.instagram }}</span>
        </footer>
        <section
          v-if="receiptSectionVisible('feedback')"
          class="kasir-payment-receipt-feedback"
          :style="receiptSectionStyle('feedback')"
        >
          <img
            v-if="receiptQrUrl"
            class="kasir-payment-receipt-qr"
            :src="receiptQrUrl"
            :alt="translate('QR code Saran & Kritik')"
          />
          <strong class="kasir-payment-receipt-feedback-title">{{ translate("Saran & Kritik") }}</strong>
          <p class="kasir-payment-receipt-feedback-copy">
            {{ translate("Pendapat anda sangat berarti bagi kami ^_^") }}
          </p>
        </section>
        <strong
          v-if="receiptSectionVisible('status')"
          class="kasir-payment-receipt-status"
          :style="receiptSectionStyle('status')"
        >**SUCCESS**</strong>
        <p
          v-if="receiptSectionVisible('message') && receiptLayout.customText"
          class="kasir-payment-receipt-custom-text"
          :style="receiptSectionStyle('message')"
        >{{ receiptLayout.customText }}</p>
      </article>
    </div>

    <section class="kasir-payment-panel" aria-labelledby="kasir-payment-title">
      <template v-if="completed">
        <div class="kasir-payment-complete">
          <span class="kasir-payment-check" aria-hidden="true">✓</span>
          <p class="kasir-payment-eyebrow">{{ translate("TRANSAKSI TERSIMPAN") }}</p>
          <h1 id="kasir-payment-title">{{ translate("Pembayaran berhasil") }}</h1>
          <p>{{ translate("Pesanan") }} #{{ receipt.displayOrderNumber ?? receipt.orderId }} {{ translate("dicatat dengan metode") }} {{ receipt.paymentMethodTitle }}.</p>
          <p v-if="receipt.depositApplied > 0">
            {{ translate("Total") }} {{ formatRupiah(receipt.total) }} · {{ translate("DP dipakai") }} {{ formatRupiah(receipt.depositApplied) }}
          </p>
          <strong class="kasir-payment-due">{{ formatRupiah(receipt.amountDue) }}</strong>
          <button
            v-if="nativePrinting"
            class="kasir-checkout"
            type="button"
            :disabled="printing"
            @click="emit('print')"
          >
            {{ printing ? translate("Mencetak nota...") : translate("Cetak nota") }}
          </button>
          <button class="kasir-checkout" type="button" @click="emit('finish')">{{ translate("Kembali ke menu Kasir") }}</button>
        </div>
      </template>
      <template v-else>
        <div>
          <p class="kasir-payment-eyebrow">{{ translate("LANGKAH PEMBAYARAN") }}</p>
          <h1 id="kasir-payment-title">{{ translate("Pilih metode pembayaran") }}</h1>
          <p class="kasir-payment-hint">
            {{ depositApplied > 0
              ? `${translate("DP reservasi")} ${formatRupiah(depositApplied)} ${translate("otomatis dipakai. Pilih metode untuk sisa pembayaran.")}`
              : translate("Pilih metode yang digunakan pelanggan, lalu konfirmasi pembayaran.") }}
          </p>
        </div>

        <p v-if="methodsLoading" class="kasir-payment-state" role="status">{{ translate("Memuat metode pembayaran...") }}</p>
        <div v-else-if="methodsError" class="kasir-payment-error">
          <button type="button" :disabled="processing" @click="emit('retry')">{{ translate("Coba lagi") }}</button>
        </div>
        <div v-else-if="amountDue <= 0" class="kasir-payment-state">
          {{ depositApplied > 0
            ? translate("Saldo DP reservasi menutup seluruh pembayaran. Konfirmasi untuk menyimpan pesanan.")
            : translate("Diskon/Promo menutup seluruh transaksi. Konfirmasi untuk menyimpan pesanan.") }}
        </div>
        <div v-else-if="!paymentMethods.length" class="kasir-payment-state">
          {{ translate("Belum ada metode pembayaran aktif. Pengaturan metode pembayaran perlu dilengkapi sebelum transaksi dapat diproses.") }}
        </div>
        <div v-else class="kasir-payment-methods" role="group" :aria-label="translate('Metode pembayaran')">
          <button
            v-for="method in paymentMethods"
            :key="method.id"
            type="button"
            class="kasir-payment-method"
            :class="{ active: String(selectedPaymentMethodId) === String(method.id) }"
            :aria-pressed="String(selectedPaymentMethodId) === String(method.id)"
            :disabled="processing"
            @click="emit('select-method', method.id)"
          >
            <span class="kasir-payment-radio" aria-hidden="true">
              {{ String(selectedPaymentMethodId) === String(method.id) ? "✓" : "" }}
            </span>
            <strong>{{ method.title }}</strong>
          </button>
        </div>

        <section v-if="isCashMethod" class="kasir-cash-entry" :aria-label="translate('Masukkan nominal tunai')">
          <div class="kasir-cash-display">
            <span>{{ translate("Nominal untuk sisa pembayaran") }}</span>
            <output>{{ formatRupiah(cashReceivedAmount) }}</output>
          </div>
          <div class="kasir-cash-keypad" role="group" :aria-label="translate('Numpad tunai')">
            <button
              v-for="digit in ['1', '2', '3', '4', '5', '6', '7', '8', '9']"
              :key="digit"
              type="button"
              :disabled="processing"
              @click="emit('cash-digit', digit)"
            >
              {{ digit }}
            </button>
            <button class="kasir-cash-clear" type="button" :disabled="processing" @click="emit('cash-clear')">
              C
            </button>
            <button type="button" :disabled="processing" @click="emit('cash-digit', '0')">0</button>
            <button
              class="kasir-cash-backspace"
              type="button"
              :aria-label="translate('Hapus digit terakhir')"
              :disabled="processing"
              @click="emit('cash-backspace')"
            >
              ⌫
            </button>
          </div>
          <p
            class="kasir-cash-change"
            :class="{ insufficient: cashShortfall > 0 }"
            role="status"
          >
            {{ cashShortfall > 0
              ? `${translate("Uang kurang")} ${formatRupiah(cashShortfall)}`
              : `${translate("Kembalian")} ${formatRupiah(cashChangeDue)}` }}
          </p>
        </section>
        <section v-else-if="isStaticQrMethod" class="kasir-static-qr" :aria-label="translate('Pembayaran dengan QR statis')">
          <template v-if="selectedMethod?.qr_image_url">
            <img :src="selectedMethod.qr_image_url" :alt="translate('QR pembayaran')" />
            <strong>{{ formatRupiah(amountDue) }}</strong>
            <p>{{ translate("Minta pelanggan memindai QR ini, lalu pastikan pembayaran berhasil sebelum mengonfirmasi pesanan.") }}</p>
          </template>
          <p v-else class="kasir-payment-error" role="alert">
            {{ translate("Gambar QR untuk metode ini belum tersedia. Pilih metode lain atau perbarui gambar QR sebelum checkout.") }}
          </p>
        </section>

        <div class="kasir-payment-actions">
          <button class="kasir-payment-back" type="button" :disabled="processing" @click="emit('back')">
            {{ translate("Kembali") }}
          </button>
          <button
            class="kasir-checkout"
            type="button"
            :disabled="!canCheckout || (amountDue > 0 && (!paymentMethods.length || !selectedPaymentMethodId || methodsLoading || Boolean(methodsError))) || processing || (isCashMethod && cashShortfall > 0) || (isStaticQrMethod && !selectedMethod?.qr_image_url)"
            @click="emit('confirm')"
          >
            {{ processing ? translate("Menyimpan pesanan...") : `${translate("Konfirmasi")} · ${formatRupiah(amountDue)}` }}
          </button>
        </div>
      </template>
    </section>
  </section>
</template>

<style scoped>
.kasir-payment-layout {
  display: grid;
  min-height: 0;
  flex: 1;
  grid-template-columns: minmax(240px, 0.65fr) minmax(0, 1.35fr);
  gap: 20px;
  align-items: stretch;
}

.kasir-payment-receipt-column,
.kasir-payment-panel {
  min-width: 0;
  display: grid;
  align-content: start;
  justify-items: center;
  gap: 14px;
  overflow: auto;
  padding: 18px;
  border: 1px solid var(--kasir-border);
  border-radius: 14px;
  background: #f3f8f6;
}

.kasir-payment-receipt {
  display: flex;
  flex-direction: column;
  width: min(100%, 310px);
  padding: 20px 17px;
  background: white;
  color: #23332d;
  box-shadow: 0 8px 26px rgb(26 55 42 / 10%);
  font-size: 12px;
}

.kasir-payment-receipt-header {
  display: grid;
  justify-items: center;
  gap: 4px;
  padding-bottom: 12px;
  border-bottom: 1px dashed #b8c5bd;
  text-align: center;
}

.kasir-payment-receipt-logo { display: block; width: min(100%, 150px); max-height: 76px; object-fit: contain; }
.kasir-payment-receipt-header strong { font-size: 15px; letter-spacing: 0.08em; }
.kasir-payment-receipt-header span { color: #64746d; font-size: 10px; letter-spacing: 0.1em; }
.kasir-payment-receipt-header .kasir-payment-receipt-address { max-width: 100%; font-size: 9px; letter-spacing: normal; line-height: 1.35; }
.kasir-payment-receipt-header time { color: #64746d; font-size: 10px; }
.kasir-payment-order-number { display: grid; justify-items: center; gap: 5px; padding: 10px 0; text-align: center; }
.kasir-payment-order-number > span { color: #64746d; font-size: 10px; letter-spacing: 0.1em; }
.kasir-payment-order-number > b { font-size: 11px; }
.kasir-payment-order-field,
.kasir-payment-receipt-totals > div {
  display: flex;
  justify-content: space-between;
  gap: 10px;
}

.kasir-payment-order-field { padding: 3px 0; font-size: 11px; }
.kasir-payment-order-field > span { color: #64746d; }
.kasir-payment-order-field > strong { text-align: right; }
.kasir-payment-order-type { padding-bottom: 11px; border-bottom: 1px dashed #b8c5bd; }
.kasir-payment-receipt-items { display: grid; gap: 10px; padding: 12px 0; }
.kasir-payment-receipt-item { display: grid; gap: 3px; }
.kasir-payment-line { display: flex; justify-content: space-between; gap: 10px; }
.kasir-payment-line span { overflow-wrap: anywhere; }
.kasir-payment-receipt-item small { color: #64746d; }
.kasir-payment-item-notes { white-space: pre-wrap; }
.kasir-payment-receipt-totals { display: grid; gap: 8px; padding-top: 11px; border-top: 1px dashed #b8c5bd; }
.kasir-payment-receipt-totals > div > span { min-width: 0; overflow-wrap: anywhere; }
.kasir-payment-receipt-totals > div > strong { flex: 0 0 auto; text-align: right; }
.kasir-payment-grand-total { padding-top: 9px; border-top: 1px solid #dfe7e2; font-size: 14px; }
.kasir-payment-selected-method { color: #52635b; }
.kasir-payment-receipt-footer { display: grid; justify-items: center; gap: 4px; margin-top: 12px; padding-top: 10px; border-top: 1px dashed #b8c5bd; color: #64746d; font-size: 10px; font-weight: 700; text-align: center; }
.kasir-payment-receipt-footer strong { margin-top: 16px; color: #23332d; font-size: 12px; letter-spacing: 0.08em; }
.kasir-payment-receipt-feedback { display: grid; justify-items: center; gap: 4px; padding-top: 10px; border-top: 1px dashed #b8c5bd; text-align: center; }
.kasir-payment-receipt-status { margin-top: 12px; font-size: 12px; letter-spacing: 0.08em; text-align: center; }
.kasir-payment-receipt-custom-text { margin: 0; padding-top: 8px; border-top: 1px dashed #b8c5bd; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; }
.kasir-payment-receipt-qr { display: block; width: min(100%, 148px); aspect-ratio: 1; margin: 4px 0 0; object-fit: contain; }
.kasir-payment-receipt-feedback strong.kasir-payment-receipt-feedback-title { margin-top: 0; font-size: 11px; letter-spacing: normal; }
.kasir-payment-receipt-feedback-copy { margin: 0; color: #64746d; line-height: 1.4; }
.kasir-payment-warning { width: min(100%, 310px); margin: 0; color: #9f3430; font-size: 12px; }

.kasir-payment-panel {
  justify-items: stretch;
  align-content: start;
  gap: 18px;
  padding: clamp(20px, 4vw, 42px);
  background: #fff;
}

.kasir-payment-panel h1 { margin: 0; color: var(--kasir-ink); font-size: clamp(22px, 3vw, 30px); }
.kasir-payment-eyebrow { margin: 0 0 6px; color: var(--kasir-primary); font-size: 11px; font-weight: 800; letter-spacing: 0.12em; }
.kasir-payment-hint { margin: 8px 0 0; color: var(--kasir-muted); }
.kasir-payment-methods { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
.kasir-payment-method {
  display: flex;
  min-height: 62px;
  align-items: center;
  gap: 11px;
  padding: 12px;
  border: 1px solid var(--kasir-border);
  border-radius: 11px;
  background: #fff;
  color: var(--kasir-ink);
  cursor: pointer;
  font: inherit;
  text-align: left;
}
.kasir-payment-method.active { border-color: var(--kasir-primary); background: #eff8f4; }
.kasir-payment-method:disabled { cursor: not-allowed; opacity: .65; }
.kasir-payment-radio { display: grid; width: 22px; height: 22px; flex: 0 0 auto; place-items: center; border: 1px solid #b9c9c1; border-radius: 50%; color: var(--kasir-primary); font-size: 13px; font-weight: 800; }
.kasir-payment-method.active .kasir-payment-radio { border-color: var(--kasir-primary); }
.kasir-cash-entry { display: grid; max-width: 430px; gap: 10px; padding: 14px; border: 1px solid var(--kasir-border); border-radius: 12px; background: #f7faf8; }
.kasir-cash-display { display: grid; gap: 5px; }
.kasir-cash-display span { color: var(--kasir-muted); font-size: 13px; }
.kasir-cash-display output { min-height: 48px; padding: 10px 12px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); font-size: 20px; font-weight: 750; text-align: right; }
.kasir-cash-keypad { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }
.kasir-cash-keypad button { min-height: 48px; border: 1px solid var(--kasir-border); border-radius: 9px; background: #fff; color: var(--kasir-ink); cursor: pointer; font: inherit; font-size: 18px; font-weight: 750; }
.kasir-cash-keypad button:hover:not(:disabled) { border-color: var(--kasir-primary); background: #eff8f4; }
.kasir-cash-keypad button:disabled { cursor: not-allowed; opacity: .6; }
.kasir-cash-keypad .kasir-cash-clear { color: #a43535; }
.kasir-cash-change { margin: 0; color: var(--kasir-primary-dark); font-size: 14px; font-weight: 750; }
.kasir-cash-change.insufficient { color: #a43535; }
.kasir-static-qr { display: grid; width: min(100%, 360px); justify-items: center; gap: 10px; padding: 16px; border: 1px solid var(--kasir-border); border-radius: 12px; background: #f7faf8; text-align: center; }
.kasir-static-qr img { width: min(100%, 280px); max-height: 280px; object-fit: contain; border-radius: 8px; background: #fff; }
.kasir-static-qr strong { color: var(--kasir-primary-dark); font-size: 24px; }
.kasir-static-qr p { margin: 0; color: var(--kasir-muted); font-size: 13px; }
.kasir-payment-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 9px; margin-top: auto; }
.kasir-payment-actions button { min-height: 42px; padding: 9px 15px; border-radius: 22px; font-weight: 700; }
.kasir-payment-back { border: 1px solid var(--kasir-border); background: white; color: var(--kasir-ink); }
.kasir-payment-panel .kasir-checkout { min-height: 42px; padding: 9px 15px; border: 0; border-radius: 22px; background: var(--kasir-primary); color: #fff; cursor: pointer; font-weight: 700; }
.kasir-payment-panel .kasir-checkout:hover:not(:disabled) { background: var(--kasir-primary-dark); }
.kasir-payment-panel .kasir-checkout:disabled { cursor: not-allowed; opacity: .55; }
.kasir-payment-state { margin: 0; padding: 16px; border-radius: 10px; background: #f3f8f6; color: var(--kasir-muted); }
.kasir-payment-error { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px; border: 1px solid #f1c2bc; border-radius: 10px; background: #fff4f2; color: #9c3025; }
.kasir-payment-error button { border: 1px solid currentColor; border-radius: 8px; padding: 7px 10px; background: white; color: inherit; font: inherit; font-weight: 700; }
.kasir-payment-error button:disabled { opacity: 0.55; }
.kasir-payment-complete { display: grid; justify-items: center; gap: 12px; align-content: center; min-height: 100%; text-align: center; }
.kasir-payment-complete h1,
.kasir-payment-complete p { margin: 0; }
.kasir-payment-complete p:not(.kasir-payment-eyebrow) { color: var(--kasir-muted); }
.kasir-payment-check { display: grid; width: 58px; height: 58px; place-items: center; border-radius: 50%; background: #e4f5ec; color: var(--kasir-primary); font-size: 30px; font-weight: 800; }
.kasir-payment-due { color: var(--kasir-primary-dark); font-size: 25px; }
.kasir-payment-complete .kasir-checkout { min-width: 150px; }

@media (max-width: 760px) {
  .kasir-payment-layout { grid-template-columns: minmax(0, 1fr); }
  .kasir-payment-receipt-column { overflow: visible; }
  .kasir-payment-panel { min-height: 360px; }
}
</style>
