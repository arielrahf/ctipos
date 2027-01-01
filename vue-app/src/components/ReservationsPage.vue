<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { formatRupiah, getOutletCurrencySymbol } from "../domain/currency.js";
import { parseCashInput } from "../domain/cashInput.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { getReservationProgress } from "../domain/reservations.js";

const props = defineProps({
  shiftId: { type: String, default: "" }
});
const emit = defineEmits(["select", "cancelled"]);

const reservations = ref([]);
const paymentMethods = ref([]);
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref("");
const successMessage = ref("");
const formOpen = ref(false);
const editingReservationId = ref("");
const depositTargetId = ref("");
const depositAmountInput = ref("");
const depositPaymentMethodId = ref("");
const reservationForm = ref(createEmptyForm());
let reservationLoadRequestId = 0;

const activeReservations = computed(() =>
  reservations.value.filter(reservation =>
    ["booked", "in_progress"].includes(reservation.status)
  )
);
const pastReservations = computed(() =>
  reservations.value.filter(reservation =>
    ["completed", "cancelled"].includes(reservation.status)
  )
);
const depositPaymentMethods = computed(() =>
  paymentMethods.value.filter(method => method.is_active)
);

function createEmptyForm() {
  return {
    customerName: "",
    customerPhone: "",
    reservedAt: toLocalDateTimeInput(new Date()),
    partySize: "2",
    roomName: "",
    minimumOrder: "",
    billMode: "close_bill",
    depositAmount: "",
    depositPaymentMethodId: "",
    notes: ""
  };
}

function toLocalDateTimeInput(date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 16);
}

function formatReservationDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return translate("Waktu tidak valid");
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function reservationProgress(reservation) {
  return getReservationProgress(
    reservation,
    reservation.orders || [],
    reservation.kasir_reservation_pending_orders || []
  );
}

function statusTitle(status) {
  const label = {
    booked: "Terjadwal",
    in_progress: "Berlangsung",
    completed: "Selesai",
    cancelled: "Dibatalkan"
  }[status];
  return label ? translate(label) : status;
}

function clearMessages() {
  errorMessage.value = "";
  successMessage.value = "";
}

async function loadReservations() {
  if (!supabase) {
    errorMessage.value = "Layanan aplikasi belum tersedia.";
    return;
  }
  const requestId = ++reservationLoadRequestId;
  loading.value = true;
  try {
    const reservationResult = await supabase
      .from("kasir_reservations")
      .select("id, customer_name, customer_phone, reserved_at, party_size, room_name, minimum_order, deposit_received_total, deposit_balance, status, bill_mode, notes, created_at, orders(id, total, deposit_applied, order_items(order_item_refunds(amount, reservation_deposit_refund))), kasir_reservation_pending_orders(id, items, total, created_at)")
      .order("reserved_at", { ascending: true });
    if (reservationResult.error) throw reservationResult.error;
    if (requestId !== reservationLoadRequestId) return false;
    reservations.value = reservationResult.data || [];

    const methodResult = await supabase
      .from("payment_methods")
      .select("id, title, is_active, sort_order")
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (methodResult.error) throw methodResult.error;
    if (requestId !== reservationLoadRequestId) return false;
    paymentMethods.value = methodResult.data || [];
    return true;
  } catch (error) {
    if (requestId !== reservationLoadRequestId) return false;
    console.error("Gagal memuat reservasi:", error);
    errorMessage.value = `Reservasi gagal dimuat: ${error.message}`;
    return false;
  } finally {
    if (requestId === reservationLoadRequestId) loading.value = false;
  }
}

function onSharedDataUpdated(event) {
  if (
    [
      "kasir_reservations",
      "kasir_reservation_pending_orders",
      "reservation_deposits",
      "orders",
      "order_item_refunds",
      "payment_methods"
    ]
      .includes(event.detail?.table)
  ) {
    void loadReservations();
  }
}

function openCreateForm() {
  clearMessages();
  editingReservationId.value = "";
  reservationForm.value = createEmptyForm();
  formOpen.value = true;
}

function openEditForm(reservation) {
  clearMessages();
  editingReservationId.value = reservation.id;
  reservationForm.value = {
    customerName: reservation.customer_name || "",
    customerPhone: reservation.customer_phone || "",
    reservedAt: toLocalDateTimeInput(new Date(reservation.reserved_at)),
    partySize: String(reservation.party_size || 1),
    roomName: reservation.room_name || "",
    minimumOrder: String(reservation.minimum_order || 0),
    billMode: reservation.bill_mode || "close_bill",
    depositAmount: "",
    depositPaymentMethodId: "",
    notes: reservation.notes || ""
  };
  formOpen.value = true;
}

function closeForm() {
  if (saving.value) return;
  formOpen.value = false;
  editingReservationId.value = "";
}

function validateForm() {
  const name = reservationForm.value.customerName.trim();
  const room = reservationForm.value.roomName.trim();
  const reservedAt = new Date(reservationForm.value.reservedAt);
  const partySize = Number(reservationForm.value.partySize);
  const minimumOrder = parseCashInput(reservationForm.value.minimumOrder);
  const billMode = reservationForm.value.billMode;
  const depositAmount = editingReservationId.value
    ? 0
    : parseCashInput(reservationForm.value.depositAmount || "0");

  if (!name || name.length > 100) return "Nama wajib diisi dan maksimal 100 karakter.";
  if (!room || room.length > 100) return "Tempat/ruangan wajib diisi dan maksimal 100 karakter.";
  if (Number.isNaN(reservedAt.getTime())) return "Tanggal dan waktu reservasi tidak valid.";
  if (!Number.isSafeInteger(partySize) || partySize < 1 || partySize > 1000) {
    return "Jumlah orang harus berupa angka antara 1 sampai 1000.";
  }
  if (minimumOrder === null || !Number.isSafeInteger(minimumOrder) || minimumOrder < 0) {
    return "Minimal order harus berupa angka nol atau lebih.";
  }
  if (!["open_bill", "close_bill"].includes(billMode)) {
    return "Pilih mode tagihan reservasi.";
  }
  if (depositAmount === null || !Number.isSafeInteger(depositAmount) || depositAmount < 0) {
    return "DP harus berupa angka nol atau lebih.";
  }
  if (depositAmount > 0 && !reservationForm.value.depositPaymentMethodId) {
    return "Pilih metode pembayaran untuk DP yang diterima.";
  }
  if (!props.shiftId && depositAmount > 0) {
    return "DP hanya dapat dicatat saat shift kasir aktif.";
  }
  if (reservationForm.value.customerPhone.trim().length > 40) {
    return "Nomor kontak maksimal 40 karakter.";
  }
  if (reservationForm.value.notes.trim().length > 1000) {
    return "Catatan maksimal 1000 karakter.";
  }
  return "";
}

async function saveReservation() {
  if (saving.value) return;
  clearMessages();
  const validationError = validateForm();
  if (validationError) {
    errorMessage.value = validationError;
    return;
  }

  const form = reservationForm.value;
  const commonArguments = {
    p_customer_name: form.customerName.trim(),
    p_customer_phone: form.customerPhone.trim(),
    p_reserved_at: new Date(form.reservedAt).toISOString(),
    p_party_size: Number(form.partySize),
    p_room_name: form.roomName.trim(),
    p_minimum_order: parseCashInput(form.minimumOrder),
    p_bill_mode: form.billMode,
    p_notes: form.notes.trim()
  };

  const wasEditing = Boolean(editingReservationId.value);
  saving.value = true;
  try {
    const { error } = editingReservationId.value
      ? await supabase.rpc("update_kasir_reservation", {
        ...commonArguments,
        p_reservation_id: editingReservationId.value
      })
      : await supabase.rpc("create_kasir_reservation", {
        ...commonArguments,
        p_deposit_amount: parseCashInput(form.depositAmount || "0"),
        p_deposit_payment_method_id: parseCashInput(form.depositAmount || "0") > 0
          ? Number(form.depositPaymentMethodId)
          : null
      });
    if (error) throw error;
    formOpen.value = false;
    editingReservationId.value = "";
    if (await loadReservations()) {
      successMessage.value = wasEditing
        ? "Reservasi berhasil diperbarui."
        : "Reservasi berhasil disimpan.";
    }
  } catch (error) {
    console.error("Gagal menyimpan reservasi:", error);
    errorMessage.value = `Reservasi gagal disimpan: ${error.message}`;
  } finally {
    saving.value = false;
  }
}

function openDepositForm(reservation) {
  clearMessages();
  depositTargetId.value = reservation.id;
  depositAmountInput.value = "";
  depositPaymentMethodId.value = "";
}

function closeDepositForm() {
  if (saving.value) return;
  depositTargetId.value = "";
}

async function saveAdditionalDeposit(reservation) {
  const amount = parseCashInput(depositAmountInput.value);
  if (amount === null || !Number.isSafeInteger(amount) || amount <= 0) {
    errorMessage.value = "DP tambahan harus berupa angka lebih dari nol.";
    return;
  }
  if (!depositPaymentMethodId.value) {
    errorMessage.value = "Pilih metode pembayaran untuk DP.";
    return;
  }
  if (!props.shiftId) {
    errorMessage.value = "DP hanya dapat dicatat saat shift kasir aktif.";
    return;
  }
  saving.value = true;
  clearMessages();
  try {
    const { error } = await supabase.rpc("record_kasir_reservation_deposit", {
      p_reservation_id: reservation.id,
      p_amount: amount,
      p_payment_method_id: Number(depositPaymentMethodId.value)
    });
    if (error) throw error;
    depositTargetId.value = "";
    if (await loadReservations()) successMessage.value = "DP berhasil dicatat.";
  } catch (error) {
    console.error("Gagal mencatat DP reservasi:", error);
    errorMessage.value = `DP gagal dicatat: ${error.message}`;
  } finally {
    saving.value = false;
  }
}

async function changeStatus(reservation, status) {
  clearMessages();
  const progress = reservationProgress(reservation);
  const details = [];
  if (status === "completed" && progress.remaining > 0) {
    details.push(`Minimal order masih kurang ${formatRupiah(progress.remaining)}.`);
  }
  if (Number(reservation.deposit_balance) > 0) {
    details.push(`DP tersisa ${formatRupiah(reservation.deposit_balance)} dan perlu diselesaikan manual.`);
  }
  const message = details.length
    ? `${details.join(" ")} Tetap ${status === "completed" ? "selesaikan" : "batalkan"} reservasi?`
    : `Tandai reservasi ${reservation.customer_name} sebagai ${statusTitle(status).toLowerCase()}?`;
  const confirmed = await requestConfirmation(message, {
    confirmLabel: status === "cancelled" ? "Batalkan reservasi" : "Selesaikan reservasi",
    tone: status === "cancelled" ? "danger" : "default"
  });
  if (!confirmed) return;

  saving.value = true;
  try {
    const { error } = await supabase.rpc("set_kasir_reservation_status", {
      p_reservation_id: reservation.id,
      p_status: status
    });
    if (error) throw error;
    if (status === "cancelled") emit("cancelled", reservation.id);
    if (await loadReservations()) {
      successMessage.value = `Reservasi ${statusTitle(status).toLowerCase()}.`;
    }
  } catch (error) {
    console.error("Gagal mengubah status reservasi:", error);
    errorMessage.value = `Status reservasi gagal diubah: ${error.message}`;
  } finally {
    saving.value = false;
  }
}

function selectReservation(reservation) {
  emit("select", reservation);
}

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadReservations();
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <main class="reservations-page">
    <header class="reservations-heading">
      <div>
        <p class="reservations-eyebrow">KOPINISI · POINT OF SALE</p>
        <h1>{{ translate("Reservasi") }}</h1>
        <p>{{ translate("Kelola booking, minimal order, dan DP pelanggan.") }}</p>
      </div>
      <button class="reservations-primary" type="button" @click="openCreateForm">
        + {{ translate("Buat reservasi") }}
      </button>
    </header>

    <p v-if="errorMessage" class="reservations-alert error" role="alert">{{ translate(errorMessage) }}</p>
    <p v-if="successMessage" class="reservations-alert success" role="status">{{ translate(successMessage) }}</p>
    <p v-if="loading && !reservations.length" class="reservations-empty">{{ translate("Memuat reservasi...") }}</p>

    <section v-if="activeReservations.length" class="reservations-section">
      <h2>{{ translate("Aktif dan akan datang") }}</h2>
      <article
        v-for="reservation in activeReservations"
        :key="reservation.id"
        class="reservation-card"
      >
        <header class="reservation-card-heading">
          <div>
            <h3>{{ reservation.customer_name }}</h3>
            <p>{{ formatReservationDate(reservation.reserved_at) }}</p>
          </div>
          <span class="reservation-status" :class="`status-${reservation.status}`">
            {{ statusTitle(reservation.status) }}
          </span>
        </header>

        <div class="reservation-details">
          <span>{{ reservation.party_size }} {{ translate("orang") }}</span>
          <span>{{ reservation.room_name }}</span>
          <span class="reservation-bill-mode">
            {{ reservation.bill_mode === "open_bill" ? "Open Bill" : "Close Bill" }}
          </span>
          <span v-if="reservation.customer_phone">{{ reservation.customer_phone }}</span>
        </div>
        <p v-if="reservation.notes" class="reservation-notes">{{ reservation.notes }}</p>

        <div class="reservation-progress">
          <div class="reservation-progress-label">
            <strong>{{ translate("Minimal order") }} {{ formatRupiah(reservationProgress(reservation).minimumOrder) }}</strong>
            <span>
              {{ formatRupiah(reservationProgress(reservation).orderValue) }} ·
              {{ reservationProgress(reservation).remaining > 0
                ? `${translate("kurang")} ${formatRupiah(reservationProgress(reservation).remaining)}`
                : translate("minimal order terpenuhi") }}
            </span>
          </div>
          <div
            class="reservation-progress-track"
            role="progressbar"
            :aria-valuenow="reservationProgress(reservation).percent"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-label="`${translate('Progres minimal order')} ${reservation.customer_name}`"
          >
            <span :style="{ width: `${reservationProgress(reservation).percent}%` }"></span>
          </div>
        </div>

        <div class="reservation-deposit">
          <span>{{ translate("DP diterima") }} <strong>{{ formatRupiah(reservation.deposit_received_total) }}</strong></span>
          <span>{{ translate("Saldo DP") }} <strong>{{ formatRupiah(reservation.deposit_balance) }}</strong></span>
          <span v-if="Number(reservation.deposit_balance) > 0 && reservation.status === 'in_progress'">
            {{ translate("DP akan otomatis dipakai saat checkout.") }}
          </span>
        </div>

        <div v-if="depositTargetId === reservation.id" class="reservation-inline-form">
          <label>
            {{ translate("DP tambahan") }}
            <input v-model="depositAmountInput" type="text" inputmode="numeric" :placeholder="translate('Contoh: 100000')" />
          </label>
          <label>
            {{ translate("Metode pembayaran") }}
            <select v-model="depositPaymentMethodId">
              <option value="" disabled>{{ translate("Pilih metode") }}</option>
              <option v-for="method in depositPaymentMethods" :key="method.id" :value="String(method.id)">
                {{ method.title }}
              </option>
            </select>
          </label>
          <div class="reservation-card-actions">
            <button type="button" :disabled="saving" @click="closeDepositForm">{{ translate("Batal") }}</button>
            <button type="button" class="reservations-primary" :disabled="saving" @click="saveAdditionalDeposit(reservation)">
              {{ saving ? translate("Menyimpan...") : translate("Simpan DP") }}
            </button>
          </div>
        </div>

        <footer class="reservation-card-actions">
          <button type="button" class="reservations-primary" @click="selectReservation(reservation)">
            {{ translate("Buat pesanan") }}
          </button>
          <button
            v-if="reservation.status === 'booked' && !reservation.orders?.length"
            type="button"
            @click="openEditForm(reservation)"
          >
            {{ translate("Edit") }}
          </button>
          <button type="button" @click="openDepositForm(reservation)">{{ translate("Tambah DP") }}</button>
          <button
            v-if="reservation.status === 'in_progress'"
            type="button"
            @click="changeStatus(reservation, 'completed')"
          >
            {{ translate("Selesaikan") }}
          </button>
          <button type="button" class="reservation-cancel" @click="changeStatus(reservation, 'cancelled')">
            {{ translate("Batalkan") }}
          </button>
        </footer>
      </article>
    </section>

    <p v-else-if="!loading" class="reservations-empty">{{ translate("Belum ada reservasi aktif.") }}</p>

    <section v-if="pastReservations.length" class="reservations-section">
      <h2>{{ translate("Riwayat") }}</h2>
      <article
        v-for="reservation in pastReservations"
        :key="reservation.id"
        class="reservation-card reservation-card-past"
      >
        <header class="reservation-card-heading">
          <div>
            <h3>{{ reservation.customer_name }}</h3>
            <p>{{ formatReservationDate(reservation.reserved_at) }} · {{ reservation.party_size }} {{ translate("orang") }} · {{ reservation.room_name }}</p>
          </div>
          <span class="reservation-status" :class="`status-${reservation.status}`">
            {{ statusTitle(reservation.status) }}
          </span>
        </header>
        <div class="reservation-deposit">
          <span class="reservation-summary-metric">
            <span>{{ translate("Minimal order") }}</span>
            <strong>{{ formatRupiah(reservation.minimum_order) }}</strong>
          </span>
          <span class="reservation-summary-metric">
            <span>{{ translate("Pesanan") }}</span>
            <strong>{{ formatRupiah(reservationProgress(reservation).orderValue) }}</strong>
          </span>
          <span v-if="Number(reservation.deposit_balance) > 0">
            {{ translate("DP belum terselesaikan") }} <strong>{{ formatRupiah(reservation.deposit_balance) }}</strong>
          </span>
        </div>
      </article>
    </section>

    <div v-if="formOpen" class="reservation-form-backdrop" @click.self="closeForm">
      <section class="reservation-form-panel" role="dialog" aria-modal="true" aria-labelledby="reservation-form-title">
        <header>
          <div>
            <p class="reservations-eyebrow">{{ translate("DETAIL BOOKING") }}</p>
            <h2 id="reservation-form-title">{{ translate(editingReservationId ? "Edit reservasi" : "Buat reservasi") }}</h2>
          </div>
          <button type="button" :aria-label="translate('Tutup form')" :disabled="saving" @click="closeForm">×</button>
        </header>
        <form @submit.prevent="saveReservation">
          <label>
            {{ translate("Nama") }}
            <input v-model="reservationForm.customerName" maxlength="100" required autocomplete="off" />
          </label>
          <label>
            {{ translate("Nomor kontak") }} <span>({{ translate("opsional") }})</span>
            <input v-model="reservationForm.customerPhone" maxlength="40" type="tel" autocomplete="tel" />
          </label>
          <div class="reservation-form-grid">
            <label>
              {{ translate("Tanggal dan waktu") }}
              <input v-model="reservationForm.reservedAt" type="datetime-local" required />
            </label>
            <label>
              {{ translate("Jumlah orang") }}
              <input v-model="reservationForm.partySize" type="number" min="1" max="1000" required />
            </label>
          </div>
          <label>
            {{ translate("Tempat / ruangan") }}
            <input v-model="reservationForm.roomName" maxlength="100" :placeholder="translate('Contoh: Ruang VIP')" required />
          </label>
          <label>
            {{ translate("Minimal order") }}
            <div class="reservation-currency">
              <span>{{ getOutletCurrencySymbol() }}</span>
              <input v-model="reservationForm.minimumOrder" type="text" inputmode="numeric" placeholder="0" required />
            </div>
          </label>
          <label>
            {{ translate("Mode tagihan") }}
            <select v-model="reservationForm.billMode" required>
              <option value="close_bill">{{ translate("Close Bill — bayar setiap checkout") }}</option>
              <option value="open_bill">{{ translate("Open Bill — simpan pesanan, bayar sekali di akhir") }}</option>
            </select>
          </label>
          <p v-if="reservationForm.billMode === 'open_bill'" class="reservation-form-hint">
            {{ translate("Pesanan yang disimpan akan menambah progres tanpa mencatat penjualan. Semua pesanan dibayar sekali saat checkout akhir.") }}
          </p>
          <template v-if="!editingReservationId">
            <label>
              {{ translate("DP diterima") }} <span>({{ translate("opsional") }})</span>
              <div class="reservation-currency">
                <span>{{ getOutletCurrencySymbol() }}</span>
                <input v-model="reservationForm.depositAmount" type="text" inputmode="numeric" placeholder="0" />
              </div>
            </label>
            <label v-if="Number(parseCashInput(reservationForm.depositAmount || '0')) > 0">
              {{ translate("Metode pembayaran DP") }}
              <select v-model="reservationForm.depositPaymentMethodId" required>
                <option value="" disabled>{{ translate("Pilih metode pembayaran") }}</option>
                <option v-for="method in depositPaymentMethods" :key="method.id" :value="String(method.id)">
                  {{ method.title }}
                </option>
              </select>
            </label>
          </template>
          <label>
            {{ translate("Catatan") }} <span>({{ translate("opsional") }})</span>
            <textarea v-model="reservationForm.notes" maxlength="1000" rows="3"></textarea>
          </label>
          <p v-if="reservationForm.depositAmount && !editingReservationId" class="reservation-form-hint">
            {{ translate("DP dicatat sebagai pembayaran masuk shift dan ikut dihitung untuk target minimal order. Saldo DP otomatis mengurangi tagihan checkout; sisanya dibayar dengan metode biasa.") }}
          </p>
          <footer>
            <button type="button" :disabled="saving" @click="closeForm">{{ translate("Batal") }}</button>
            <button class="reservations-primary" type="submit" :disabled="saving">
              {{ saving ? translate("Menyimpan...") : translate("Simpan reservasi") }}
            </button>
          </footer>
        </form>
      </section>
    </div>
  </main>
</template>

<style scoped>
.reservations-page {
  display: grid;
  gap: 20px;
  width: min(100%, 1100px);
  margin: 0 auto;
  padding: clamp(16px, 3vw, 30px);
  color: #23343a;
}

.reservations-heading,
.reservation-card-heading,
.reservation-form-panel > header,
.reservation-form-panel footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
}

.reservations-heading h1,
.reservation-form-panel h2 {
  margin: 0;
  font-size: clamp(22px, 3vw, 30px);
}

.reservations-heading p:not(.reservations-eyebrow),
.reservation-card-heading p {
  margin: 5px 0 0;
  color: #63747a;
}

.reservations-eyebrow {
  margin: 0 0 5px;
  color: #087e72;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.1em;
}

.reservations-primary {
  border: 0 !important;
  border-radius: 9px;
  padding: 10px 15px !important;
  background: #087e72 !important;
  color: #fff !important;
  font-weight: 750;
}

.reservations-section {
  display: grid;
  gap: 12px;
}

.reservations-section > h2 {
  margin: 0;
  font-size: 17px;
  border-bottom: 0;
  padding-bottom: 0;
}

.reservation-card {
  display: grid;
  gap: 15px;
  padding: 17px;
  border: 2px solid #cfe0dc;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 6px 20px rgb(22 57 51 / 5%);
}

.reservation-card-past {
  background: #f7faf9;
}

.reservation-card-heading h3 {
  margin: 0;
  font-size: 18px;
}

.reservation-status {
  padding: 6px 10px;
  border-radius: 999px;
  background: #eef4f2;
  color: #52635f;
  font-size: 12px;
  font-weight: 750;
  white-space: nowrap;
}

.status-in_progress {
  background: #e5f5ee;
  color: #126344;
}

.status-cancelled {
  background: #fff0ed;
  color: #a63e2e;
}

.status-completed {
  background: #edf0f7;
  color: #465477;
}

.reservation-details,
.reservation-deposit {
  display: flex;
  flex-wrap: wrap;
  gap: 9px 18px;
  color: #5b6d72;
  font-size: 13px;
}

.reservation-deposit strong {
  color: #263a40;
}

.reservation-notes {
  margin: -7px 0 0;
  color: #63747a;
  font-size: 13px;
}

.reservation-progress {
  display: grid;
  gap: 8px;
}

.reservation-progress-label {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
}

.reservation-progress-label span {
  color: #63747a;
  text-align: right;
}

.reservation-progress-track {
  height: 8px;
  overflow: hidden;
  border-radius: 99px;
  background: #e7efed;
}

.reservation-progress-track span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: #0c9a7f;
}

.reservation-card-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.reservation-card-actions button,
.reservation-form-panel footer button,
.reservation-form-panel > header button {
  min-height: 38px;
  border: 1px solid #d5e0dd;
  border-radius: 8px;
  padding: 8px 12px;
  background: #fff;
  color: #33464b;
  font: inherit;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}

.reservation-card-actions .reservation-cancel {
  margin-left: auto;
  color: #a63e2e;
}

.reservation-inline-form {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  align-items: end;
  gap: 10px;
  padding: 13px;
  border-radius: 10px;
  background: #f4f8f7;
}

.reservation-inline-form label,
.reservation-form-panel label {
  display: grid;
  gap: 6px;
  color: #4a5d62;
  font-size: 13px;
  font-weight: 700;
}

.reservation-inline-form input,
.reservation-inline-form select,
.reservation-form-panel input,
.reservation-form-panel select,
.reservation-form-panel textarea {
  width: 100%;
  min-height: 42px;
  border: 1px solid #d1deda;
  border-radius: 8px;
  padding: 9px 11px;
  background: #fff;
  color: #24383e;
  font: inherit;
  font-weight: 500;
}

.reservation-inline-form .reservation-card-actions {
  grid-column: 1 / -1;
  justify-content: flex-end;
}

.reservation-empty {
  margin: 0;
  padding: 24px;
  border: 1px dashed #cad8d4;
  border-radius: 12px;
  color: #687a7f;
  text-align: center;
}

.reservations-alert {
  margin: 0;
  padding: 12px 14px;
  border-radius: 9px;
  font-size: 13px;
}

.reservations-alert.error {
  background: #fff0ed;
  color: #9e3325;
}

.reservations-alert.success {
  background: #eaf7ef;
  color: #17613c;
}

.reservation-form-backdrop {
  position: fixed;
  z-index: 1200;
  inset: 0;
  display: grid;
  align-items: center;
  justify-items: center;
  overflow-y: auto;
  padding: 16px;
  background: rgb(16 34 31 / 55%);
}

.reservation-form-panel {
  width: min(100%, 620px);
  max-height: min(92vh, 900px);
  overflow-y: auto;
  padding: 20px;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 20px 70px rgb(0 0 0 / 22%);
}

.reservation-form-panel > header {
  margin-bottom: 17px;
}

.reservation-form-panel > header button {
  width: 40px;
  padding: 0;
  font-size: 23px;
}

.reservation-form-panel form {
  display: grid;
  gap: 13px;
}

.reservation-form-panel label span {
  color: #78878b;
  font-weight: 500;
}

.reservation-form-grid {
  display: grid;
  grid-template-columns: 1.2fr 0.8fr;
  gap: 10px;
}

.reservation-currency {
  display: flex;
  align-items: center;
  border: 1px solid #d1deda;
  border-radius: 8px;
  padding-left: 11px;
  background: #fff;
}

.reservation-currency span {
  color: #718084 !important;
  font-weight: 700 !important;
}

.reservation-currency input {
  border: 0;
}

.reservation-form-panel textarea {
  resize: vertical;
}

.reservation-form-hint {
  margin: 0;
  color: #63747a;
  font-size: 12px;
  line-height: 1.45;
}

.reservation-form-panel footer {
  justify-content: flex-end;
  margin-top: 3px;
}

@media (max-width: 600px) {
  .reservations-heading,
  .reservation-progress-label {
    align-items: flex-start;
    flex-direction: column;
  }

  .reservation-progress-label span {
    text-align: left;
  }

  .reservation-form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
