<script setup>
import { computed } from "vue";
import { translate } from "../domain/language.js";
import {
  getShiftChargeDisplayPercentage,
  getShiftPromotionDisplayLabel
} from "../domain/thermalReceipt.js";
import defaultReceiptLogoUrl from "../../../logo nota.webp";
import {
  LEGACY_OUTLET_BRANDING,
  normalizeOutletBranding
} from "../domain/outletBranding.js";

const props = defineProps({
  receipt: { type: Object, required: true },
  maxWidth: { type: Number, required: true },
  formatRupiah: { type: Function, required: true },
  formatTimestamp: { type: Function, required: true },
  shiftPaymentSalesTotal: { type: Function, required: true },
  outletBranding: { type: Object, default: () => ({}) }
});
const resolvedOutletBranding = computed(() =>
  normalizeOutletBranding(props.outletBranding, LEGACY_OUTLET_BRANDING.name)
);
const receiptLayout = computed(() => resolvedOutletBranding.value.receiptLayouts.shift);

function sectionVisible(sectionId) {
  return !receiptLayout.value.hiddenSections.includes(sectionId);
}

function sectionStyle(sectionId) {
  return { order: receiptLayout.value.sectionOrder.indexOf(sectionId) };
}
</script>

<template>
  <article
    class="kasir-shift-receipt-preview"
    :style="{ maxWidth: `${props.maxWidth}px` }"
  >
    <header
      v-if="sectionVisible('branding')"
      :style="sectionStyle('branding')"
    >
      <img
        v-if="receiptLayout.logoEnabled"
        :src="receiptLayout.logoUrl || defaultReceiptLogoUrl"
        :alt="resolvedOutletBranding.name"
      />
      <strong>{{ resolvedOutletBranding.name }}</strong>
      <span v-if="resolvedOutletBranding.tagline">{{ resolvedOutletBranding.tagline }}</span>
      <span v-if="resolvedOutletBranding.address">{{ resolvedOutletBranding.address }}</span>
      <span v-if="resolvedOutletBranding.phone">{{ resolvedOutletBranding.phone }}</span>
    </header>
    <section
      v-if="sectionVisible('shiftInfo')"
      class="kasir-shift-receipt-details"
      :style="sectionStyle('shiftInfo')"
    >
      <b class="kasir-shift-receipt-title">{{ translate("REKAP END SHIFT") }}</b>
      <div><span>{{ translate("Nama") }}</span><strong>{{ props.receipt.employeeName }}</strong></div>
      <div><span>{{ translate("Mulai Shift") }}</span><strong>{{ props.receipt.startedAt ? props.formatTimestamp(props.receipt.startedAt) : "—" }}</strong></div>
      <div><span>{{ translate("Selesai Shift") }}</span><strong>{{ props.receipt.endedAt ? props.formatTimestamp(props.receipt.endedAt) : "—" }}</strong></div>
    </section>
    <section
      v-if="sectionVisible('cashManagement')"
      class="kasir-shift-receipt-list"
      :style="sectionStyle('cashManagement')"
    >
      <h5 class="kasir-shift-receipt-section-title">{{ translate("KAS MANAJEMEN") }}</h5>
      <div><span>{{ translate("Kas Awal") }}</span><strong>{{ props.receipt.shift ? props.formatRupiah(props.receipt.shift.openingCash) : "—" }}</strong></div>
      <div><span>{{ translate("Total Transaksi Bersih") }}</span><strong>{{ props.receipt.netTransactionTotal === null ? "—" : props.formatRupiah(props.receipt.netTransactionTotal) }}</strong></div>
      <div><span>{{ translate("Pembayaran Tunai") }}</span><strong>{{ props.formatRupiah(props.receipt.cashPayment) }}</strong></div>
      <div><span>{{ translate("Kas Akhir Seharusnya") }}</span><strong>{{ props.receipt.expectedCash === null ? "—" : props.formatRupiah(props.receipt.expectedCash) }}</strong></div>
      <div><span>{{ translate("Kas Akhir Aktual") }}</span><strong>{{ props.receipt.actualCash === null ? "—" : props.formatRupiah(props.receipt.actualCash) }}</strong></div>
      <div><span>{{ translate("Selisih Kas") }}</span><strong>{{ props.receipt.cashVariance === null ? "—" : props.formatRupiah(props.receipt.cashVariance) }}</strong></div>
    </section>
    <section
      v-if="sectionVisible('transactionSummary')"
      class="kasir-shift-receipt-list"
      :style="sectionStyle('transactionSummary')"
    >
      <h5 class="kasir-shift-receipt-section-title">{{ translate("DETAIL TRANSAKSI") }}</h5>
      <div><span>{{ translate("Item Terjual") }}</span><strong>{{ props.receipt.loading ? translate("Memuat...") : props.receipt.soldQuantity }}</strong></div>
      <div><span>{{ translate("Diskon/Promo") }}</span><strong>{{ props.formatRupiah(props.receipt.discountTotal) }}</strong></div>
      <div><span>{{ translate("Item Refund") }}</span><strong>{{ props.receipt.loading ? translate("Memuat...") : props.receipt.refundedQuantity }}</strong></div>
      <div><span>{{ translate("Nominal Refund") }}</span><strong>{{ props.formatRupiah(props.receipt.refundTotal) }}</strong></div>
    </section>
    <section
      v-if="sectionVisible('items')"
      class="kasir-shift-receipt-list"
      :style="sectionStyle('items')"
    >
      <h5 class="kasir-shift-receipt-section-title">{{ translate("ITEM TERJUAL PER PRODUK") }}</h5>
      <p v-if="props.receipt.loading">{{ translate("Memuat transaksi shift...") }}</p>
      <p v-else-if="!props.receipt.itemSales.length">{{ translate("Kosong") }}</p>
      <div
        v-for="item in props.receipt.itemSales"
        v-else
        :key="item.name"
        class="kasir-shift-receipt-item"
      >
        <strong>{{ item.name }} x {{ item.quantity }}</strong>
        <small class="kasir-shift-receipt-amount">{{ item.unitPrice === null || item.unitPrice === undefined ? "—" : `@${props.formatRupiah(item.unitPrice)}` }}</small>
        <div v-if="item.quantity > 1 && item.amount !== undefined" class="kasir-shift-receipt-pair">
          <span>Total</span>
          <strong>{{ props.formatRupiah(item.amount) }}</strong>
        </div>
        <template v-if="item.refundedQuantity || item.refundedAmount">
          <small>{{ translate("refund") }} {{ Number(item.refundedQuantity) || 0 }} {{ Number(item.refundedQuantity) === 1 ? "item" : translate("item") }}</small>
          <div
            v-for="charge in item.refundCharges || []"
            :key="`${charge.title}-${charge.percentage}`"
            class="kasir-shift-receipt-pair"
          >
            <span>{{ charge.title }}:</span>
            <strong>{{ props.formatRupiah(charge.amount) }}</strong>
          </div>
          <div class="kasir-shift-receipt-pair">
            <span class="kasir-shift-receipt-pair-label">{{ translate("Total Refund") }}:</span>
            <strong>{{ props.formatRupiah(item.refundedAmount) }}</strong>
          </div>
        </template>
      </div>
    </section>
    <section
      v-if="sectionVisible('promotions')"
      class="kasir-shift-receipt-list"
      :style="sectionStyle('promotions')"
    >
      <h5 class="kasir-shift-receipt-section-title">{{ translate("RINCIAN DISKON/PROMO") }}</h5>
      <p v-if="!props.receipt.promotionTotals.length">{{ translate("Tidak ada Diskon/Promo tercatat.") }}</p>
      <div
        v-for="promotion in props.receipt.promotionTotals"
        v-else
        :key="`${promotion.code}-${promotion.title}`"
        class="kasir-shift-promotion"
      >
        <strong>{{ getShiftPromotionDisplayLabel(promotion) }}</strong>
        <div><span>{{ translate("Diskon") }}</span><strong>{{ props.formatRupiah(promotion.amount) }}</strong></div>
        <small v-if="promotion.orderCount">{{ promotion.orderCount }} {{ translate("transaksi") }}</small>
      </div>
      <div class="kasir-shift-receipt-total">
        <span>{{ translate("Total Diskon/Promo") }}</span>
        <strong>{{ props.formatRupiah(props.receipt.discountTotal) }}</strong>
      </div>
    </section>
    <section
      v-if="sectionVisible('charges')"
      class="kasir-shift-receipt-list"
      :style="sectionStyle('charges')"
    >
      <h5 class="kasir-shift-receipt-section-title">{{ translate("RINCIAN PAJAK & ADDITIONAL FEE") }}</h5>
      <p v-if="!props.receipt.chargeTotals.length">{{ translate("Tidak ada pajak atau additional fee tercatat.") }}</p>
      <div
        v-for="charge in props.receipt.chargeTotals"
        v-else
        :key="`${charge.title}-${charge.percentage}`"
        class="kasir-shift-payment-method"
      >
        <div>
          <span>{{ charge.title }}<small v-if="getShiftChargeDisplayPercentage(charge) !== null"> ({{ getShiftChargeDisplayPercentage(charge).toLocaleString("id-ID", { maximumFractionDigits: 2 }) }}%)</small></span>
          <strong>{{ props.formatRupiah(charge.amount) }}</strong>
        </div>
        <small v-if="charge.refundAmount">{{ translate("Refund pajak/fee") }} {{ props.formatRupiah(charge.refundAmount) }}</small>
      </div>
      <div class="kasir-shift-receipt-total">
        <span>{{ translate("Total Pajak & Additional Fee") }}</span>
        <strong>{{ props.formatRupiah(props.receipt.totalTax) }}</strong>
      </div>
    </section>
    <section
      v-if="sectionVisible('payments')"
      class="kasir-shift-receipt-list"
      :style="sectionStyle('payments')"
    >
      <h5 class="kasir-shift-receipt-section-title">{{ translate("DETAIL PEMBAYARAN") }}</h5>
      <p v-if="!props.receipt.paymentTotals.length">{{ translate("Kosong") }}</p>
      <div
        v-for="payment in props.receipt.paymentTotals"
        v-else
        :key="payment.title"
        class="kasir-shift-payment-method"
      >
        <strong>{{ payment.title }}</strong>
        <div><span>{{ translate("Penjualan") }}</span><strong>{{ props.formatRupiah(props.shiftPaymentSalesTotal(payment)) }}</strong></div>
        <div><span>Refund</span><strong>{{ props.formatRupiah(payment.refundAmount) }}</strong></div>
        <div><span>Total</span><strong>{{ props.formatRupiah(payment.amount) }}</strong></div>
      </div>
    </section>
    <section
      v-if="sectionVisible('total')"
      class="kasir-shift-receipt-list"
      :style="sectionStyle('total')"
    >
      <h5 class="kasir-shift-receipt-section-title">{{ translate("TOTAL TRANSAKSI") }}</h5>
      <div class="kasir-shift-receipt-total">
        <span>{{ translate("Total Setelah Pajak") }}</span>
        <strong>{{ props.formatRupiah(props.receipt.transactionTotal) }}</strong>
      </div>
    </section>
    <footer
      v-if="sectionVisible('footer') && (resolvedOutletBranding.footer || resolvedOutletBranding.wifi || resolvedOutletBranding.instagram)"
      class="kasir-shift-receipt-footer"
      :style="sectionStyle('footer')"
    >
      <span v-if="resolvedOutletBranding.footer">{{ resolvedOutletBranding.footer }}</span>
      <span v-if="resolvedOutletBranding.wifi">{{ translate("Kata sandi Wi-Fi:") }} {{ resolvedOutletBranding.wifi }}</span>
      <span v-if="resolvedOutletBranding.instagram">Instagram: {{ resolvedOutletBranding.instagram }}</span>
    </footer>
    <p
      v-if="sectionVisible('message') && receiptLayout.customText"
      class="kasir-shift-receipt-custom-text"
      :style="sectionStyle('message')"
    >{{ receiptLayout.customText }}</p>
  </article>
</template>

<style scoped>
.kasir-shift-receipt-preview { box-sizing: border-box; display: flex; flex-direction: column; width: min(100%, 330px); justify-self: center; gap: 7px; padding: 16px; background: #fff; color: #23332d; box-shadow: 0 8px 26px rgb(26 55 42 / 10%); font: 12px/1.35 "Courier New", monospace; }
.kasir-shift-receipt-preview > header { display: grid; justify-items: center; gap: 3px; padding-bottom: 8px; border-bottom: 1px dashed #7b8982; text-align: center; }
.kasir-shift-receipt-preview > header img { width: min(100%, 150px); max-height: 76px; object-fit: contain; }
.kasir-shift-receipt-preview > header strong { font-size: 14px; }
.kasir-shift-receipt-preview > header span { font-size: 10px; }
.kasir-shift-receipt-preview > header b { margin-top: 5px; font-size: 13px; }
.kasir-shift-receipt-details, .kasir-shift-receipt-list { display: grid; gap: 3px; }
.kasir-shift-receipt-details > div, .kasir-shift-receipt-list > div, .kasir-shift-receipt-total { display: flex; justify-content: space-between; gap: 8px; }
.kasir-shift-receipt-details span, .kasir-shift-receipt-list span { min-width: 0; overflow-wrap: anywhere; }
.kasir-shift-receipt-details strong, .kasir-shift-receipt-list strong { flex: 0 0 auto; text-align: right; }
.kasir-shift-receipt-details h5, .kasir-shift-receipt-list h5, .kasir-shift-receipt-list p { margin: 0; }
.kasir-shift-receipt-title { display: block; padding-bottom: 5px; border-bottom: 1px dashed #7b8982; text-align: center; }
.kasir-shift-receipt-details h5 { font-size: 12px; }
.kasir-shift-receipt-section-title { box-sizing: border-box; display: block; width: 100%; padding: 3px 0; border-top: 1px dashed #7b8982; border-bottom: 1px dashed #7b8982; text-align: center; font-size: 12px; }
.kasir-shift-receipt-list small { display: block; color: inherit; font-size: inherit; }
.kasir-shift-receipt-list p { text-align: center; }
.kasir-shift-receipt-item, .kasir-shift-payment-method { box-sizing: border-box; width: 100%; padding-bottom: 7px; border-bottom: 1px dashed #cbd5e1; }
.kasir-shift-promotion { box-sizing: border-box; display: grid; width: 100%; gap: 3px; padding-bottom: 7px; border-bottom: 1px dashed #cbd5e1; }
.kasir-shift-receipt-list > .kasir-shift-promotion { display: grid; }
.kasir-shift-promotion > strong { min-width: 0; justify-self: stretch; text-align: left; overflow-wrap: anywhere; }
.kasir-shift-promotion > div { box-sizing: border-box; display: flex; width: 100%; align-items: baseline; gap: 8px; }
.kasir-shift-promotion > div > span { min-width: 0; }
.kasir-shift-promotion > div > strong { flex: 0 0 auto; margin-left: auto; text-align: right; white-space: nowrap; }
.kasir-shift-receipt-item { display: grid !important; gap: 2px; }
.kasir-shift-receipt-item > strong { justify-self: stretch; text-align: left; }
.kasir-shift-receipt-item > .kasir-shift-receipt-amount { text-align: left; }
.kasir-shift-receipt-pair { box-sizing: border-box; display: flex !important; width: 100%; align-items: baseline; gap: 8px; }
.kasir-shift-receipt-pair > span { min-width: 0; overflow-wrap: anywhere; }
.kasir-shift-receipt-pair-label { font-weight: 700; }
.kasir-shift-receipt-pair > strong:last-child { flex: 0 0 auto; margin-left: auto; text-align: right; white-space: nowrap; }
.kasir-shift-payment-method { display: block !important; }
.kasir-shift-payment-method > strong { display: block; text-align: left; }
.kasir-shift-payment-method > div { display: grid !important; grid-template-columns: minmax(0, 1fr) max-content; align-items: baseline; box-sizing: border-box; width: 100%; gap: 8px; }
.kasir-shift-payment-method > div > strong { justify-self: end; text-align: right; }
.kasir-shift-receipt-total { padding-top: 5px; border-top: 1px solid #7b8982; font-weight: 700; }
.kasir-shift-receipt-footer { display: grid; gap: 3px; padding-top: 6px; border-top: 1px dashed #7b8982; color: #64746d; text-align: center; }
.kasir-shift-receipt-custom-text { margin: 0; padding-top: 6px; border-top: 1px dashed #7b8982; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
