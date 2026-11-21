<script setup>
import { computed } from "vue";

const props = defineProps({
  order: { type: Object, default: null }
});
const emit = defineEmits(["close"]);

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
const isCashOrder = computed(() =>
  String(props.order?.payment_method_title || "").trim().toLocaleLowerCase("id-ID") === "tunai"
);

function formatRupiah(value) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("id-ID");
}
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
          class="receipt-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-title"
        >
          <header class="receipt-header">
            <div>
              <p class="receipt-eyebrow">DETAIL NOTA</p>
              <h2 id="receipt-title">Pesanan #{{ order.id }}</h2>
            </div>
            <button type="button" class="receipt-close" aria-label="Tutup detail nota" @click="emit('close')">
              ×
            </button>
          </header>

          <dl class="receipt-meta">
            <div><dt>Pelanggan</dt><dd>{{ order.customer_name || "—" }}</dd></div>
            <div><dt>Jenis pesanan</dt><dd>{{ order.order_type || "—" }}</dd></div>
            <div><dt>Waktu</dt><dd>{{ formatTimestamp(order.created_at) }}</dd></div>
            <div><dt>Metode pembayaran</dt><dd>{{ order.payment_method_title || "—" }}</dd></div>
          </dl>

          <div class="receipt-items">
            <article v-for="item in items" :key="item.id" class="receipt-item">
              <div class="receipt-item-line">
                <div>
                  <strong>{{ item.product_name }}</strong>
                  <p>{{ item.quantity }} × {{ formatRupiah(item.price) }}</p>
                </div>
                <strong>{{ formatRupiah(item.subtotal) }}</strong>
              </div>
              <p v-if="item.notes" class="receipt-item-notes">Catatan: {{ item.notes }}</p>
            </article>
            <p v-if="!items.length" class="receipt-empty">Rincian item tidak tersedia.</p>
          </div>

          <div class="receipt-totals">
            <div><span>Subtotal</span><strong>{{ formatRupiah(subtotal) }}</strong></div>
            <template v-if="charges.length">
              <div v-for="charge in charges" :key="charge.id">
                <span>{{ charge.charge_title }} ({{ Math.trunc(charge.percentage) }}%)</span>
                <strong>{{ formatRupiah(charge.amount) }}</strong>
              </div>
            </template>
            <template v-else>
              <div v-if="Number(order.tax)"><span>Tax</span><strong>{{ formatRupiah(order.tax) }}</strong></div>
              <div v-if="Number(order.additional_fee)">
                <span>Additional Fee</span><strong>{{ formatRupiah(order.additional_fee) }}</strong>
              </div>
            </template>
            <div class="receipt-grand-total">
              <span>Total</span>
              <strong>{{ formatRupiah(order.total) }}</strong>
            </div>
            <div v-if="isCashOrder">
              <span>Uang diterima</span>
              <strong>{{ formatRupiah(order.cash_received) }}</strong>
            </div>
            <div v-if="isCashOrder">
              <span>Kembalian</span>
              <strong>{{ formatRupiah(order.change_due) }}</strong>
            </div>
          </div>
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
  display: grid;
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
</style>
