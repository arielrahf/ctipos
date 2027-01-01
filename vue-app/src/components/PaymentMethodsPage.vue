<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { supabase } from "../supabase";
import { translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";
import {
  isCashPaymentMethod,
  normalizeCashQuickAmounts,
  PAYMENT_METHOD_ICON_OPTIONS,
  PAYMENT_METHOD_TYPES,
  resolvePaymentMethodIcon,
  resolvePaymentMethodType
} from "../domain/paymentMethods.js";
import { getPaymentMethodIconComponent } from "./paymentMethodIcon.js";

const paymentMethodQrBucket = "cti-payment-methods";
const allowedQrImageTypes = ["image/png", "image/jpeg", "image/webp"];
const maxQrImageBytes = 1024 * 1024;

const methods = ref([]);
const newTitle = ref("");
const drafts = ref({});
const loading = ref(false);
const saving = ref(false);
const deletingId = ref(null);
const errorMessage = ref("");
watchForToast(errorMessage);
const statusMessage = ref("");

async function describeError(error) {
  const response = error && typeof error === "object" ? error.context : null;
  if (response instanceof Response) {
    const body = await response.clone().text();
    if (body) {
      try {
        const payload = JSON.parse(body);
        if (typeof payload?.error === "string") return payload.error;
        if (typeof payload?.message === "string") return payload.message;
      } catch {
        return body;
      }
    }
  }
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const details = [error.message, error.details, error.hint]
      .filter(value => typeof value === "string" && value);
    if (error.code) details.push(`Kode: ${error.code}`);
    return details.join(" — ") || JSON.stringify(error);
  }
  return String(error);
}

function validateTitle(value) {
  const title = String(value || "").trim();
  if (!title || title.length > 80) {
    return { error: "Judul metode pembayaran wajib diisi dan maksimal 80 karakter." };
  }
  return { title };
}

function getQrImageUrl(path) {
  return path
    ? supabase.storage.from(paymentMethodQrBucket).getPublicUrl(path).data.publicUrl
    : "";
}

function createDraft(method) {
  return {
    title: method.title,
    is_active: Boolean(method.is_active),
    icon_key: resolvePaymentMethodIcon(method),
    payment_type: resolvePaymentMethodType(method),
    include_in_cash_closing: typeof method.include_in_cash_closing === "boolean"
      ? method.include_in_cash_closing
      : isCashPaymentMethod(method),
    cash_quick_amounts: normalizeCashQuickAmounts(method.cash_quick_amounts),
    qr_image_path: method.qr_image_path || "",
    qr_image_url: method.qr_image_url || getQrImageUrl(method.qr_image_path),
    qr_data_url: "",
    remove_qr_image: false
  };
}

async function loadMethods() {
  if (!supabase) {
    errorMessage.value = "Layanan aplikasi belum tersedia.";
    return;
  }

  loading.value = true;
  errorMessage.value = "";
  try {
    const { data, error } = await supabase
      .from("payment_methods")
      .select("id, title, is_active, sort_order, payment_type, include_in_cash_closing, cash_quick_amounts, icon_key, qr_image_path")
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    methods.value = data || [];
    drafts.value = Object.fromEntries(methods.value.map(method => [
      String(method.id),
      createDraft(method)
    ]));
  } catch (error) {
    console.error("Gagal memuat metode pembayaran:", error);
    errorMessage.value = `Metode pembayaran gagal dimuat: ${await describeError(error)}`;
  } finally {
    loading.value = false;
  }
}

async function addMethod() {
  if (saving.value) return;
  const validated = validateTitle(newTitle.value);
  if (validated.error) {
    errorMessage.value = validated.error;
    return;
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const nextSortOrder = methods.value.reduce(
      (maximum, method) => Math.max(maximum, Number(method.sort_order) || 0),
      -1
    ) + 1;
    const paymentType = resolvePaymentMethodType({ title: validated.title });
    const { data: inserted, error } = await supabase
      .from("payment_methods")
      .insert({
        title: validated.title,
        is_active: true,
        sort_order: nextSortOrder,
        payment_type: paymentType,
        include_in_cash_closing: paymentType === PAYMENT_METHOD_TYPES.CASH,
        icon_key: resolvePaymentMethodIcon({ title: validated.title })
      })
      .select("id, title, is_active, sort_order, payment_type, include_in_cash_closing, cash_quick_amounts, icon_key, qr_image_path")
      .single();
    if (error) throw error;
    methods.value = [...methods.value, inserted];
    drafts.value = {
      ...drafts.value,
      [String(inserted.id)]: createDraft(inserted)
    };
    newTitle.value = "";
    statusMessage.value = `Metode pembayaran "${validated.title}" berhasil ditambahkan.`;
  } catch (error) {
    console.error("Gagal menambahkan metode pembayaran:", error);
    errorMessage.value = `Metode pembayaran gagal ditambahkan: ${await describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

async function saveMethod(method) {
  if (saving.value) return;
  const draft = drafts.value[String(method.id)];
  if (!draft) return;
  const validated = validateTitle(draft.title);
  if (validated.error) {
    errorMessage.value = validated.error;
    return;
  }
  if (
    draft.payment_type === PAYMENT_METHOD_TYPES.QR_STATIC &&
    !draft.qr_data_url &&
    (!draft.qr_image_path || draft.remove_qr_image)
  ) {
    errorMessage.value = "Upload gambar QR sebelum menyimpan metode QR statis.";
    return;
  }

  let cashQuickAmounts = null;
  if (draft.payment_type === PAYMENT_METHOD_TYPES.CASH) {
    try {
      cashQuickAmounts = normalizeCashQuickAmounts(draft.cash_quick_amounts);
    } catch (error) {
      errorMessage.value = error instanceof Error
        ? error.message
        : "Nominal cepat tidak valid.";
      return;
    }
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: {
        action: "save_payment_method_config",
        paymentMethodId: method.id,
        title: validated.title,
        isActive: Boolean(draft.is_active),
        iconKey: draft.icon_key,
        paymentType: draft.payment_type,
        includeInCashClosing: Boolean(draft.include_in_cash_closing),
        cashQuickAmounts,
        qrDataUrl: draft.qr_data_url || null,
        removeQrImage: Boolean(draft.remove_qr_image)
      }
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    const updated = {
      ...data.method,
      qr_image_url: data.method.qr_image_url || ""
    };
    methods.value = methods.value.map(item => item.id === updated.id ? updated : item);
    drafts.value = {
      ...drafts.value,
      [String(updated.id)]: createDraft(updated)
    };
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    statusMessage.value = [
      `Metode pembayaran "${validated.title}" berhasil diperbarui.`,
      ...warnings
    ].join(" ");
  } catch (error) {
    console.error("Gagal memperbarui metode pembayaran:", error);
    errorMessage.value = `Metode pembayaran gagal diperbarui: ${await describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

async function deleteMethod(method) {
  if (saving.value) return;
  const confirmed = await requestConfirmation(
    `${translate("Hapus metode pembayaran")} "${method.title}"? ${translate("Nota pesanan lama tetap menyimpan nama metode yang dipakai.")}`,
    { confirmLabel: translate("Hapus metode"), tone: "danger" }
  );
  if (!confirmed) return;

  saving.value = true;
  deletingId.value = method.id;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: { action: "delete_payment_method", paymentMethodId: method.id }
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    methods.value = methods.value.filter(item => item.id !== method.id);
    const nextDrafts = { ...drafts.value };
    delete nextDrafts[String(method.id)];
    drafts.value = nextDrafts;
    const warnings = Array.isArray(data.warnings) ? data.warnings : [];
    statusMessage.value = [
      `Metode pembayaran "${method.title}" berhasil dihapus.`,
      ...warnings
    ].join(" ");
  } catch (error) {
    console.error("Gagal menghapus metode pembayaran:", error);
    errorMessage.value = `Metode pembayaran gagal dihapus: ${await describeError(error)}`;
  } finally {
    deletingId.value = null;
    saving.value = false;
  }
}

function chooseQrImage(method, event) {
  const file = event.target.files?.[0];
  const draft = drafts.value[String(method.id)];
  if (!file || !draft) return;
  if (!allowedQrImageTypes.includes(file.type)) {
    errorMessage.value = "Gunakan file QR berformat PNG, JPG, atau WebP.";
    event.target.value = "";
    return;
  }
  if (file.size > maxQrImageBytes) {
    errorMessage.value = "Ukuran gambar QR maksimal 1 MB.";
    event.target.value = "";
    return;
  }

  errorMessage.value = "";
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result !== "string") {
      errorMessage.value = "File QR gagal dibaca.";
      return;
    }
    draft.qr_data_url = reader.result;
    draft.remove_qr_image = false;
    draft.payment_type = PAYMENT_METHOD_TYPES.QR_STATIC;
  };
  reader.onerror = () => {
    errorMessage.value = "File QR gagal dibaca.";
  };
  reader.readAsDataURL(file);
}

function removeQrImage(method) {
  const draft = drafts.value[String(method.id)];
  if (!draft) return;
  draft.qr_data_url = "";
  draft.qr_image_url = "";
  draft.remove_qr_image = true;
}

function addCashQuickAmount(method) {
  const draft = drafts.value[String(method.id)];
  if (!draft) return;
  draft.cash_quick_amounts = [...draft.cash_quick_amounts, ""];
}

function removeCashQuickAmount(method, index) {
  const draft = drafts.value[String(method.id)];
  if (!draft) return;
  draft.cash_quick_amounts = draft.cash_quick_amounts.filter((_, amountIndex) =>
    amountIndex !== index
  );
}

function handlePaymentTypeChange(method) {
  const draft = drafts.value[String(method.id)];
  if (draft && draft.payment_type !== PAYMENT_METHOD_TYPES.QR_STATIC) {
    draft.qr_data_url = "";
  }
}

function onSharedDataUpdated(event) {
  if (event.detail?.table === "payment_methods" && !saving.value) void loadMethods();
}

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadMethods();
});

onBeforeUnmount(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="page-section payment-methods-page">
    <header class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("PENGATURAN KASIR") }}</p>
        <h1>{{ translate("Metode Pembayaran") }}</h1>
        <p class="muted">{{ translate("Atur pilihan metode pembayaran yang tampil saat Kasir menyelesaikan checkout.") }}</p>
      </div>
      <button class="secondary-button" type="button" :disabled="loading || saving" @click="loadMethods">
        {{ loading ? translate("Memuat...") : translate("Muat ulang") }}
      </button>
    </header>

    <p v-if="statusMessage" class="notice" role="status">{{ translate(statusMessage) }}</p>

    <section class="card payment-method-create">
      <div>
        <p class="payment-method-kicker">{{ translate("PENGATURAN KASIR") }}</p>
        <h2>{{ translate("Tambah Metode Pembayaran") }}</h2>
      </div>
      <form class="payment-method-create-form" @submit.prevent="addMethod">
        <label>
          {{ translate("Judul metode pembayaran") }}
          <input
            v-model="newTitle"
            maxlength="80"
            :placeholder="translate('Contoh: Tunai, QRIS, Transfer Bank')"
            :disabled="saving"
            required
          />
        </label>
        <button class="primary-button" type="submit" :disabled="saving">
          {{ saving ? translate("Menyimpan...") : translate("Tambah metode") }}
        </button>
      </form>
    </section>

    <section class="payment-method-list-section">
      <div class="payment-method-list-heading">
        <div>
          <p class="payment-method-kicker">{{ translate("PENGATURAN KASIR") }}</p>
          <h2>{{ translate("Daftar Metode Pembayaran") }}</h2>
        </div>
        <span>{{ methods.length }} {{ translate("metode") }}</span>
      </div>
      <p v-if="loading && !methods.length" class="card payment-method-empty muted">{{ translate("Memuat daftar metode...") }}</p>
      <p v-else-if="!methods.length" class="card payment-method-empty muted">{{ translate("Belum ada metode pembayaran.") }}</p>
      <div v-else class="payment-method-list">
        <article v-for="method in methods" :key="method.id" class="payment-method-entry">
          <div class="payment-method-entry-heading">
            <div class="payment-method-title">
              <span class="payment-method-icon" aria-hidden="true">
                <component :is="getPaymentMethodIconComponent(drafts[String(method.id)])" />
              </span>
              <div>
                <h3>{{ drafts[String(method.id)].title }}</h3>
                <span class="payment-method-type">
                  {{ translate(drafts[String(method.id)].payment_type === PAYMENT_METHOD_TYPES.QR_STATIC ? "QR statis — tampilkan gambar QR" : drafts[String(method.id)].payment_type === PAYMENT_METHOD_TYPES.CASH ? "Tunai — numpad dan kembalian" : "Tidak pakai perilaku pembayaran") }}
                </span>
              </div>
            </div>
            <label class="payment-method-active" :aria-label="translate('Aktif di Kasir')">
              <input
                v-model="drafts[String(method.id)].is_active"
                type="checkbox"
                :disabled="saving"
              />
              <span class="payment-method-switch" aria-hidden="true"></span>
              <span>{{ translate(drafts[String(method.id)].is_active ? "Aktif" : "Nonaktif") }}</span>
            </label>
          </div>
          <div class="payment-method-fields">
            <label>
              {{ translate("Judul") }}
              <input v-model="drafts[String(method.id)].title" maxlength="80" :disabled="saving" />
            </label>
            <label>
              {{ translate("Perilaku pembayaran") }}
              <select
                v-model="drafts[String(method.id)].payment_type"
                :disabled="saving"
                @change="handlePaymentTypeChange(method)"
              >
                <option :value="PAYMENT_METHOD_TYPES.CASH">{{ translate("Tunai — numpad dan kembalian") }}</option>
                <option :value="PAYMENT_METHOD_TYPES.QR_STATIC">{{ translate("QR statis — tampilkan gambar QR") }}</option>
                <option :value="PAYMENT_METHOD_TYPES.MANUAL">{{ translate("Tidak pakai perilaku pembayaran") }}</option>
              </select>
            </label>
            <label class="payment-method-cash-closing payment-method-wide">
              <input
                v-model="drafts[String(method.id)].include_in_cash_closing"
                type="checkbox"
                :disabled="saving"
              />
              <span class="payment-method-switch" aria-hidden="true"></span>
              <span>
                <strong>{{ translate("Masuk kas akhir seharusnya") }}</strong>
                <small>{{ translate("Nominal bersih metode ini dihitung ke kas akhir yang diharapkan. Kas akhir aktual tetap dihitung dan diinput kasir.") }}</small>
              </span>
            </label>
            <section
              v-if="drafts[String(method.id)].payment_type === PAYMENT_METHOD_TYPES.CASH"
              class="payment-method-cash-quick-amounts payment-method-wide"
              :aria-label="translate('Nominal cepat di numpad')"
            >
              <div class="payment-method-quick-amounts-heading">
                <strong>{{ translate("Nominal cepat di numpad") }}</strong>
                <small>{{ translate("Atur tombol nominal tambahan yang tampil di kasir.") }}</small>
              </div>
              <div v-if="drafts[String(method.id)].cash_quick_amounts.length" class="payment-method-quick-amount-list">
                <label
                  v-for="(amount, index) in drafts[String(method.id)].cash_quick_amounts"
                  :key="index"
                  class="payment-method-quick-amount"
                >
                  <span>{{ translate("Nominal") }} {{ index + 1 }}</span>
                  <div>
                    <span>Rp</span>
                    <input
                      v-model.number="drafts[String(method.id)].cash_quick_amounts[index]"
                      type="number"
                      min="1"
                      max="999999999999"
                      step="1"
                      :aria-label="`${translate('Nominal cepat')} ${index + 1}`"
                      :disabled="saving"
                    />
                    <button
                      type="button"
                      class="payment-method-remove-quick-amount"
                      :aria-label="`${translate('Hapus nominal cepat')} ${index + 1}`"
                      :disabled="saving"
                      @click="removeCashQuickAmount(method, index)"
                    >
                      ×
                    </button>
                  </div>
                </label>
              </div>
              <small v-else>{{ translate("Belum ada nominal tambahan; tombol Uang Pas dan numpad tetap tersedia.") }}</small>
              <button
                type="button"
                class="payment-method-add-quick-amount"
                :disabled="saving"
                @click="addCashQuickAmount(method)"
              >
                + {{ translate("Tambah nominal cepat") }}
              </button>
            </section>
            <label class="payment-method-wide">
              {{ translate("Ikon checkout") }}
              <select v-model="drafts[String(method.id)].icon_key" :disabled="saving">
                <option v-for="icon in PAYMENT_METHOD_ICON_OPTIONS" :key="icon.value" :value="icon.value">
                  {{ translate(icon.label) }}
                </option>
              </select>
            </label>
            <div v-if="drafts[String(method.id)].payment_type === PAYMENT_METHOD_TYPES.QR_STATIC" class="payment-method-qr payment-method-wide">
              <label>
                {{ translate("Gambar QRIS/QR") }}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  :disabled="saving"
                  @change="chooseQrImage(method, $event)"
                />
              </label>
              <img
                v-if="drafts[String(method.id)].qr_data_url || drafts[String(method.id)].qr_image_url"
                :src="drafts[String(method.id)].qr_data_url || drafts[String(method.id)].qr_image_url"
                :alt="translate('Pratinjau gambar QR')"
              />
              <button
                v-if="drafts[String(method.id)].qr_data_url || drafts[String(method.id)].qr_image_path"
                class="payment-method-remove-qr"
                type="button"
                :disabled="saving"
                @click="removeQrImage(method)"
              >
                {{ translate("Hapus gambar QR") }}
              </button>
              <small>{{ translate("PNG, JPG, atau WebP. Maksimal 1 MB.") }}</small>
            </div>
          </div>
          <div class="payment-method-actions">
            <button class="primary-button" type="button" :disabled="saving" @click="saveMethod(method)">
              {{ saving ? translate("Menyimpan...") : translate("Simpan") }}
            </button>
            <button
              class="payment-method-delete"
              type="button"
              :disabled="saving"
              @click="deleteMethod(method)"
            >
              {{ deletingId === method.id ? translate("Menghapus...") : translate("Hapus") }}
            </button>
          </div>
        </article>
      </div>
    </section>
  </section>
</template>

<style scoped>
.payment-methods-page { display: grid; gap: 18px; }
.payment-method-create { display: grid; gap: 14px; margin: 0; }
.payment-method-kicker {
  margin: 0 0 4px;
  color: #16735f;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: .12em;
  text-transform: uppercase;
}
.payment-method-create h2,
.payment-method-list-heading h2 { margin: 0; font-size: 17px; }
.payment-method-create-form {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) auto;
  align-items: end;
  gap: 12px;
}
.payment-method-create-form label,
.payment-method-fields label {
  display: grid;
  gap: 6px;
  color: #53656c;
  font-size: 12px;
  font-weight: 650;
}
.payment-method-create-form input,
.payment-method-fields input:not([type="checkbox"]),
.payment-method-fields select {
  width: 100%;
  min-height: 40px;
  padding: 8px 10px;
  border: 1px solid #d5dfdc;
  border-radius: 9px;
  background: #fff;
  color: #23332d;
  font: inherit;
}
.payment-method-list-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.payment-method-list-heading span { color: #6b7b82; font-size: 12px; }
.payment-method-empty { margin: 0; padding: 18px 20px; }
.payment-method-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: stretch;
  gap: 14px;
}
.payment-method-entry {
  display: flex;
  min-width: 0;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  padding: 18px;
  border: 1px solid #e8e1d8;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 1px 3px rgb(34 31 28 / 5%);
}
.payment-method-entry-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.payment-method-title { display: flex; min-width: 0; align-items: center; gap: 12px; }
.payment-method-icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 12px;
  background: #f3eee8;
  color: #49382d;
  font-size: 13px;
  font-weight: 800;
}
.payment-method-icon svg { width: 19px; height: 19px; stroke-width: 1.8; }
.payment-method-title h3 {
  overflow-wrap: anywhere;
  margin: 0;
  color: #23332d;
  font-size: 14px;
  font-weight: 750;
}
.payment-method-type { display: inline-block; margin-top: 3px; color: #16735f; font-size: 10px; font-weight: 700; }
.payment-method-active {
  position: relative;
  display: grid;
  flex: 0 0 auto;
  justify-items: end;
  gap: 4px;
  color: #6b7b82;
  font-size: 10px;
  font-weight: 700;
}
.payment-method-active input,
.payment-method-cash-closing input {
  position: absolute;
  z-index: 1;
  width: 48px;
  height: 26px;
  flex: 0 0 48px;
  margin: 0;
  opacity: 0;
  appearance: none;
  cursor: pointer;
}
.payment-method-active input { top: 0; right: 0; }
.payment-method-cash-closing input { top: 11px; left: 12px; }
.payment-method-switch {
  position: relative;
  display: block;
  width: 48px;
  height: 26px;
  flex: 0 0 48px;
  border-radius: 999px;
  background: #d3dcd8;
  pointer-events: none;
  transition: background-color .18s ease;
}
.payment-method-switch::after {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgb(22 45 37 / 22%);
  content: "";
  transition: transform .18s ease;
}
.payment-method-active input:checked + .payment-method-switch,
.payment-method-cash-closing input:checked + .payment-method-switch { background: #00bf63; }
.payment-method-active input:checked + .payment-method-switch::after,
.payment-method-cash-closing input:checked + .payment-method-switch::after { transform: translateX(22px); }
.payment-method-active input:focus-visible,
.payment-method-cash-closing input:focus-visible {
  outline: none;
}
.payment-method-active input:focus-visible + .payment-method-switch,
.payment-method-cash-closing input:focus-visible + .payment-method-switch {
  outline: 3px solid rgb(0 191 99 / 28%);
  outline-offset: 2px;
}
.payment-method-active input:disabled,
.payment-method-cash-closing input:disabled { cursor: not-allowed; }
.payment-method-active input:disabled + .payment-method-switch,
.payment-method-cash-closing input:disabled + .payment-method-switch { opacity: .6; }
.payment-method-fields .payment-method-cash-closing {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 11px 12px;
  border: 1px solid #dfe9e5;
  border-radius: 10px;
  background: #f7faf9;
}
.payment-method-cash-closing span { display: grid; gap: 3px; }
.payment-method-cash-closing strong { color: #23332d; font-size: 11px; }
.payment-method-cash-closing small { color: #6b7b82; font-size: 10px; font-weight: 500; line-height: 1.4; }
.payment-method-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  align-items: end;
  gap: 12px;
  padding-top: 14px;
  border-top: 1px solid #edf1f0;
}
.payment-method-cash-quick-amounts {
  display: grid;
  gap: 10px;
  padding: 12px;
  border: 1px solid #dfe9e5;
  border-radius: 12px;
  background: #f7faf9;
}
.payment-method-quick-amounts-heading { display: grid; gap: 3px; }
.payment-method-quick-amounts-heading strong { color: #23332d; font-size: 12px; }
.payment-method-quick-amounts-heading small,
.payment-method-cash-quick-amounts > small { color: #6b7b82; font-size: 10px; font-weight: 500; line-height: 1.4; }
.payment-method-quick-amount-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr));
  gap: 10px;
}
.payment-method-fields .payment-method-quick-amount {
  display: grid;
  gap: 5px;
}
.payment-method-quick-amount > span { color: #53656c; font-size: 10px; }
.payment-method-quick-amount > div {
  display: flex;
  align-items: center;
  gap: 7px;
}
.payment-method-quick-amount > div > span { color: #6b7b82; font-size: 11px; font-weight: 700; }
.payment-method-quick-amount > div input { min-width: 0; flex: 1; }
.payment-method-remove-quick-amount {
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  border: 1px solid #f1c7c4;
  border-radius: 8px;
  background: #fff;
  color: #a43535;
  font-size: 18px;
}
.payment-method-add-quick-amount {
  justify-self: start;
  min-height: 34px;
  padding: 6px 10px;
  border: 1px solid #cfe0da;
  border-radius: 8px;
  background: #fff;
  color: #176b58;
  font-size: 11px;
  font-weight: 700;
}
.payment-method-qr { display: grid; gap: 8px; }
.payment-method-wide { grid-column: 1 / -1; }
.payment-method-qr img { width: min(100%, 180px); max-height: 180px; object-fit: contain; border: 1px solid #e2e9e6; border-radius: 8px; background: #fff; }
.payment-method-qr small { color: #6b7b82; font-size: 11px; }
.payment-method-remove-qr { justify-self: start; min-height: 34px; padding: 6px 10px; border: 1px solid #f1c7c4; border-radius: 8px; background: #fff; color: #a43535; }
.payment-method-create-form button { min-height: 42px; }
.payment-method-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 14px;
  border-top: 1px solid #edf1f0;
}
.payment-method-actions button { min-height: 40px; }
.payment-method-delete {
  min-height: 40px;
  padding: 9px 13px;
  border: 1px solid #f1c7c4;
  border-radius: 10px;
  background: #fff;
  color: #a43535;
  font-weight: 700;
}
@media (max-width: 720px) {
  .payment-method-create-form,
  .payment-method-fields { grid-template-columns: 1fr; }
  .payment-method-create-form > button { width: 100%; }
  .payment-method-wide { grid-column: auto; }
}
@media (max-width: 420px) {
  .payment-method-entry { padding: 14px; }
  .payment-method-actions { flex-direction: column; align-items: stretch; }
}
</style>
