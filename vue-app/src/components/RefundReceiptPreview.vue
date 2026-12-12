<script setup>
import { computed } from "vue";
import logoUrl from "../../../logo nota.webp";
import { translate } from "../domain/language.js";
import {
  formatReceiptCustomerName,
  formatReceiptChargePercentage,
  formatReceiptDate,
  formatReceiptTime,
  getRefundReceiptItems,
  getRefundReceiptReason
} from "../domain/thermalReceipt.js";
import {
  LEGACY_OUTLET_BRANDING,
  normalizeOutletBranding
} from "../domain/outletBranding.js";

const props = defineProps({
  order: { type: Object, required: true },
  maxWidth: { type: Number, required: true },
  formatRupiah: { type: Function, required: true },
  showItemCharges: { type: Boolean, default: false },
  outletBranding: { type: Object, default: () => ({}) }
});

const resolvedOutletBranding = computed(() =>
  normalizeOutletBranding(props.outletBranding, LEGACY_OUTLET_BRANDING.name)
);
const receiptLayout = computed(() => resolvedOutletBranding.value.receiptLayouts.refund);
const items = computed(() => getRefundReceiptItems(props.order));
const totalRefund = computed(() => items.value.reduce(
  (total, item) => total + item.amount,
  0
));
const depositCreditRestored = computed(() =>
  (Array.isArray(props.order.order_items) ? props.order.order_items : [])
    .reduce((total, item) => total + (
      Array.isArray(item.order_item_refunds)
        ? item.order_item_refunds.reduce(
          (itemTotal, refund) => itemTotal + (Number(refund.reservation_deposit_refund) || 0),
          0
        )
        : 0
    ), 0)
);
const reason = computed(() => getRefundReceiptReason(props.order));
const refundDate = computed(() => items.value
  .map(item => item.createdAt)
  .filter(value => !Number.isNaN(Date.parse(value)))
  .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ||
  props.order.created_at
);

function sectionVisible(sectionId) {
  return !receiptLayout.value.hiddenSections.includes(sectionId);
}

function sectionStyle(sectionId) {
  return { order: receiptLayout.value.sectionOrder.indexOf(sectionId) };
}
</script>

<template>
  <article class="kasir-refund-receipt-preview" :style="{ maxWidth: `${props.maxWidth}px` }">
    <header
      v-if="sectionVisible('branding')"
      :style="sectionStyle('branding')"
    >
      <img
        v-if="receiptLayout.logoEnabled"
        :src="receiptLayout.logoUrl || logoUrl"
        :alt="resolvedOutletBranding.name"
      />
      <strong>{{ resolvedOutletBranding.name }}</strong>
      <span v-if="resolvedOutletBranding.tagline">{{ resolvedOutletBranding.tagline }}</span>
      <span v-if="resolvedOutletBranding.address">{{ resolvedOutletBranding.address }}</span>
      <span v-if="resolvedOutletBranding.phone">{{ resolvedOutletBranding.phone }}</span>
    </header>
    <section
      v-if="sectionVisible('orderInfo')"
      class="kasir-refund-receipt-meta"
      :style="sectionStyle('orderInfo')"
    >
      <b class="kasir-refund-receipt-title">REFUND</b>
      <strong>{{ translate("Nomor Pesanan:") }} #{{ props.order.displayOrderNumber ?? props.order.id }}</strong>
      <div><span>{{ translate("Tanggal") }}</span><strong>{{ formatReceiptDate(refundDate) }}</strong></div>
      <div><span>{{ translate("Waktu") }}</span><strong>{{ formatReceiptTime(refundDate) }}</strong></div>
      <div><span>{{ translate("Pelanggan") }}</span><strong>{{ formatReceiptCustomerName(props.order) || "—" }}</strong></div>
      <div><span>{{ translate("Jenis pesanan") }}</span><strong>{{ props.order.order_type || "—" }}</strong></div>
      <div v-if="reason" class="kasir-refund-receipt-reason">
        <span>{{ translate("Alasan") }}</span>
        <strong>{{ reason }}</strong>
      </div>
    </section>
    <section
      v-if="sectionVisible('items')"
      class="kasir-refund-receipt-items"
      :style="sectionStyle('items')"
    >
      <div v-for="item in items" :key="item.id">
        <div class="kasir-refund-receipt-item-line">
          <strong>{{ item.productName }} × {{ item.quantity }}</strong>
          <strong>{{ props.formatRupiah(item.baseAmount) }}</strong>
        </div>
        <small v-if="item.unitPrice !== null">@{{ props.formatRupiah(item.unitPrice) }}</small>
        <div v-if="props.showItemCharges && item.refundCharges.length" class="kasir-refund-receipt-item-charges">
          <small v-for="charge in item.refundCharges" :key="`${charge.title}-${charge.percentage}`">
            {{ charge.title }}<template v-if="formatReceiptChargePercentage(charge.percentage)"> ({{ formatReceiptChargePercentage(charge.percentage) }})</template>:
            {{ props.formatRupiah(charge.amount) }}
          </small>
        </div>
      </div>
    </section>
    <footer
      v-if="sectionVisible('total')"
      :style="sectionStyle('total')"
    >
      <strong>{{ translate("Total Refund") }}</strong>
      <strong>{{ props.formatRupiah(totalRefund) }}</strong>
    </footer>
    <section
      v-if="sectionVisible('footer') && (resolvedOutletBranding.footer || resolvedOutletBranding.wifi || resolvedOutletBranding.instagram || depositCreditRestored > 0)"
      class="kasir-refund-receipt-footer"
      :style="sectionStyle('footer')"
    >
      <div class="kasir-refund-receipt-branding-footer">
        <span v-if="resolvedOutletBranding.footer">{{ resolvedOutletBranding.footer }}</span>
        <span v-if="resolvedOutletBranding.wifi">{{ translate("Kata sandi Wi-Fi:") }} {{ resolvedOutletBranding.wifi }}</span>
        <span v-if="resolvedOutletBranding.instagram">Instagram: {{ resolvedOutletBranding.instagram }}</span>
      </div>
      <p v-if="depositCreditRestored > 0" class="kasir-refund-deposit-credit">
        {{ translate("DP kembali ke saldo reservasi:") }} {{ props.formatRupiah(depositCreditRestored) }}
      </p>
    </section>
    <p
      v-if="sectionVisible('message') && receiptLayout.customText"
      class="kasir-refund-receipt-custom-text"
      :style="sectionStyle('message')"
    >{{ receiptLayout.customText }}</p>
  </article>
</template>

<style scoped>
.kasir-refund-receipt-preview { box-sizing: border-box; display: flex; flex-direction: column; width: min(100%, 330px); justify-self: center; gap: 8px; padding: 16px; background: #fff; color: #23332d; box-shadow: 0 8px 26px rgb(26 55 42 / 10%); font: 12px/1.35 "Courier New", monospace; }
.kasir-refund-receipt-preview > header { display: grid; justify-items: center; gap: 4px; padding-bottom: 9px; border-bottom: 1px dashed #7b8982; text-align: center; }
.kasir-refund-receipt-preview > header img { width: min(100%, 150px); max-height: 76px; object-fit: contain; }
.kasir-refund-receipt-preview > header strong { font-size: 13px; }
.kasir-refund-receipt-preview > header span { font-size: 10px; }
.kasir-refund-receipt-preview > header b { margin-top: 5px; font-size: 22px; font-weight: 900; letter-spacing: 0.12em; }
.kasir-refund-receipt-meta, .kasir-refund-receipt-items { display: grid; gap: 6px; }
.kasir-refund-receipt-meta { padding: 8px 0; border-bottom: 1px dashed #7b8982; }
.kasir-refund-receipt-title { display: block; font-size: 22px; font-weight: 900; letter-spacing: 0.12em; text-align: center; }
.kasir-refund-receipt-meta > div, .kasir-refund-receipt-item-line, .kasir-refund-receipt-preview > footer { display: flex; justify-content: space-between; gap: 8px; }
.kasir-refund-receipt-meta span { color: #64746d; }
.kasir-refund-receipt-meta strong, .kasir-refund-receipt-item-line strong:last-child { flex: 0 0 auto; text-align: right; }
.kasir-refund-receipt-meta > .kasir-refund-receipt-reason { display: grid; grid-template-columns: minmax(0, 1fr); justify-content: stretch; gap: 2px; }
.kasir-refund-receipt-reason strong { min-width: 0; overflow-wrap: anywhere; text-align: left; }
.kasir-refund-receipt-items > div { display: grid; gap: 3px; padding-bottom: 7px; border-bottom: 1px dashed #cbd5e1; }
.kasir-refund-receipt-item-line strong:first-child { overflow-wrap: anywhere; }
.kasir-refund-receipt-item-charges { display: grid; gap: 2px; padding-left: 8px; }
.kasir-refund-receipt-items small { color: #64746d; overflow-wrap: anywhere; }
.kasir-refund-receipt-preview > footer { padding-top: 8px; border-top: 1px solid #7b8982; }
.kasir-refund-receipt-branding-footer { display: grid; gap: 3px; padding-top: 6px; border-top: 1px dashed #7b8982; text-align: center; }
.kasir-refund-deposit-credit { margin: 0; padding-top: 7px; border-top: 1px dashed #7b8982; text-align: center; }
.kasir-refund-receipt-footer { display: grid; gap: 6px; }
.kasir-refund-receipt-custom-text { margin: 0; padding-top: 6px; border-top: 1px dashed #7b8982; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
