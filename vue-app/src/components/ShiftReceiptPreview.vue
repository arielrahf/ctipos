<script setup>
import { translate } from "../domain/language.js";
import {
  CUSTOMER_RECEIPT_ADDRESS,
  getShiftChargeDisplayPercentage,
  getShiftPromotionDisplayLabel
} from "../domain/thermalReceipt.js";

const props = defineProps({
  receipt: { type: Object, required: true },
  maxWidth: { type: Number, required: true },
  formatRupiah: { type: Function, required: true },
  formatTimestamp: { type: Function, required: true },
  shiftPaymentSalesTotal: { type: Function, required: true }
});
</script>

<template>
  <article
    class="kasir-shift-receipt-preview"
    :style="{ maxWidth: `${props.maxWidth}px` }"
  >
    <header>
      <strong>KoPinisi Coffee &amp; Eatery</strong>
      <span>{{ CUSTOMER_RECEIPT_ADDRESS }}</span>
      <span>+62 815-1842-000</span>
      <b>{{ translate("REKAP END SHIFT") }}</b>
    </header>
    <section class="kasir-shift-receipt-details">
      <div><span>{{ translate("Nama") }}</span><strong>{{ props.receipt.employeeName }}</strong></div>
      <div><span>{{ translate("Mulai Shift") }}</span><strong>{{ props.receipt.startedAt ? props.formatTimestamp(props.receipt.startedAt) : "—" }}</strong></div>
      <div><span>{{ translate("Selesai Shift") }}</span><strong>{{ props.receipt.endedAt ? props.formatTimestamp(props.receipt.endedAt) : "—" }}</strong></div>
    </section>
    <section class="kasir-shift-receipt-list">
      <h5 class="kasir-shift-receipt-section-title">{{ translate("KAS MANAJEMEN") }}</h5>
      <div><span>{{ translate("Kas Awal") }}</span><strong>{{ props.receipt.shift ? props.formatRupiah(props.receipt.shift.openingCash) : "—" }}</strong></div>
      <div><span>{{ translate("Total Transaksi Bersih") }}</span><strong>{{ props.receipt.netTransactionTotal === null ? "—" : props.formatRupiah(props.receipt.netTransactionTotal) }}</strong></div>
      <div><span>{{ translate("Pembayaran Tunai") }}</span><strong>{{ props.formatRupiah(props.receipt.cashPayment) }}</strong></div>
      <div><span>{{ translate("Kas Akhir Seharusnya") }}</span><strong>{{ props.receipt.expectedCash === null ? "—" : props.formatRupiah(props.receipt.expectedCash) }}</strong></div>
      <div><span>{{ translate("Kas Akhir Aktual") }}</span><strong>{{ props.receipt.actualCash === null ? "—" : props.formatRupiah(props.receipt.actualCash) }}</strong></div>
      <div><span>{{ translate("Selisih Kas") }}</span><strong>{{ props.receipt.cashVariance === null ? "—" : props.formatRupiah(props.receipt.cashVariance) }}</strong></div>
    </section>
    <section class="kasir-shift-receipt-list">
      <h5 class="kasir-shift-receipt-section-title">{{ translate("DETAIL TRANSAKSI") }}</h5>
      <div><span>{{ translate("Item Terjual") }}</span><strong>{{ props.receipt.loading ? translate("Memuat...") : props.receipt.soldQuantity }}</strong></div>
      <div><span>{{ translate("Diskon/Promo") }}</span><strong>{{ props.formatRupiah(props.receipt.discountTotal) }}</strong></div>
      <div><span>{{ translate("Item Refund") }}</span><strong>{{ props.receipt.loading ? translate("Memuat...") : props.receipt.refundedQuantity }}</strong></div>
      <div><span>{{ translate("Nominal Refund") }}</span><strong>{{ props.formatRupiah(props.receipt.refundTotal) }}</strong></div>
    </section>
    <section class="kasir-shift-receipt-list">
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
        <small>{{ item.unitPrice === null || item.unitPrice === undefined ? "—" : props.formatRupiah(item.unitPrice) }} / item</small>
        <small v-if="item.quantity > 1 && item.amount !== undefined">Total {{ props.formatRupiah(item.amount) }}</small>
        <template v-if="item.refundedQuantity || item.refundedAmount">
          <small>{{ translate("refund") }} {{ Number(item.refundedQuantity) || 0 }} {{ Number(item.refundedQuantity) === 1 ? "item" : translate("item") }}</small>
          <small v-for="charge in item.refundCharges || []" :key="`${charge.title}-${charge.percentage}`">
            {{ charge.title }}: {{ props.formatRupiah(charge.amount) }}
          </small>
          <small><strong>{{ translate("Total Refund") }}: {{ props.formatRupiah(item.refundedAmount) }}</strong></small>
        </template>
      </div>
    </section>
    <section class="kasir-shift-receipt-list">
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
    <section class="kasir-shift-receipt-list">
      <h5 class="kasir-shift-receipt-section-title">{{ translate("RINCIAN PAJAK") }}</h5>
      <p v-if="!props.receipt.chargeTotals.length">{{ translate("Tidak ada pajak tercatat.") }}</p>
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
        <small v-if="charge.refundAmount">{{ translate("Refund pajak") }} {{ props.formatRupiah(charge.refundAmount) }}</small>
      </div>
      <div class="kasir-shift-receipt-total">
        <span>{{ translate("Total Pajak") }}</span>
        <strong>{{ props.formatRupiah(props.receipt.totalTax) }}</strong>
      </div>
    </section>
    <section class="kasir-shift-receipt-list">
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
    <section class="kasir-shift-receipt-list">
      <h5 class="kasir-shift-receipt-section-title">{{ translate("TOTAL TRANSAKSI") }}</h5>
      <div class="kasir-shift-receipt-total">
        <span>{{ translate("Total Setelah Pajak") }}</span>
        <strong>{{ props.formatRupiah(props.receipt.transactionTotal) }}</strong>
      </div>
    </section>
    <footer class="kasir-shift-receipt-footer">{{ translate("Terima kasih") }}</footer>
  </article>
</template>

<style scoped>
.kasir-shift-receipt-preview { box-sizing: border-box; display: grid; width: min(100%, 330px); justify-self: center; gap: 7px; padding: 16px; background: #fff; color: #23332d; box-shadow: 0 8px 26px rgb(26 55 42 / 10%); font: 12px/1.35 "Courier New", monospace; }
.kasir-shift-receipt-preview > header { display: grid; justify-items: center; gap: 3px; padding-bottom: 8px; border-bottom: 1px dashed #7b8982; text-align: center; }
.kasir-shift-receipt-preview > header strong { font-size: 14px; }
.kasir-shift-receipt-preview > header span { font-size: 10px; }
.kasir-shift-receipt-preview > header b { margin-top: 5px; font-size: 13px; }
.kasir-shift-receipt-details, .kasir-shift-receipt-list { display: grid; gap: 3px; }
.kasir-shift-receipt-details > div, .kasir-shift-receipt-list > div, .kasir-shift-receipt-total { display: flex; justify-content: space-between; gap: 8px; }
.kasir-shift-receipt-details span, .kasir-shift-receipt-list span { min-width: 0; overflow-wrap: anywhere; }
.kasir-shift-receipt-details strong, .kasir-shift-receipt-list strong { flex: 0 0 auto; text-align: right; }
.kasir-shift-receipt-details h5, .kasir-shift-receipt-list h5, .kasir-shift-receipt-list p { margin: 0; }
.kasir-shift-receipt-details h5 { font-size: 12px; }
.kasir-shift-receipt-section-title { box-sizing: border-box; display: block; width: 100%; padding: 3px 0; border-top: 1px dashed #7b8982; border-bottom: 1px dashed #7b8982; text-align: center; font-size: 12px; }
.kasir-shift-receipt-list small { display: block; color: inherit; font-size: inherit; }
.kasir-shift-receipt-list p { text-align: center; }
.kasir-shift-receipt-item, .kasir-shift-payment-method { box-sizing: border-box; width: 100%; padding-bottom: 7px; border-bottom: 1px dashed #cbd5e1; }
.kasir-shift-promotion { box-sizing: border-box; display: grid; width: 100%; gap: 3px; padding-bottom: 7px; border-bottom: 1px dashed #cbd5e1; }
.kasir-shift-promotion > strong { overflow-wrap: anywhere; }
.kasir-shift-promotion > div { display: flex; justify-content: space-between; gap: 8px; }
.kasir-shift-promotion > div > strong { text-align: right; }
.kasir-shift-receipt-item { display: grid !important; gap: 2px; }
.kasir-shift-receipt-item > strong { justify-self: stretch; text-align: left; }
.kasir-shift-payment-method { display: block !important; }
.kasir-shift-payment-method > strong { display: block; text-align: left; }
.kasir-shift-payment-method > div { display: grid !important; grid-template-columns: minmax(0, 1fr) max-content; align-items: baseline; box-sizing: border-box; width: 100%; gap: 8px; }
.kasir-shift-payment-method > div > strong { justify-self: end; text-align: right; }
.kasir-shift-receipt-total { padding-top: 5px; border-top: 1px solid #7b8982; font-weight: 700; }
.kasir-shift-receipt-footer { padding-top: 6px; border-top: 1px dashed #7b8982; color: #64746d; text-align: center; }
</style>
