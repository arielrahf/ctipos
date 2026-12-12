<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { supabase } from "../supabase";
import { translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";
import {
  PAYMENT_METHOD_TYPES,
  resolvePaymentMethodType
} from "../domain/paymentMethods.js";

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
    payment_type: resolvePaymentMethodType(method),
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
      .select("id, title, is_active, sort_order, payment_type, qr_image_path")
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
    const { data: inserted, error } = await supabase
      .from("payment_methods")
      .insert({
        title: validated.title,
        is_active: true,
        sort_order: nextSortOrder,
        payment_type: resolvePaymentMethodType({ title: validated.title })
      })
      .select("id, title, is_active, sort_order, payment_type, qr_image_path")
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
        paymentType: draft.payment_type,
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
      <h2>{{ translate("Tambah Metode Pembayaran") }}</h2>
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

    <section class="card">
      <div class="payment-method-list-heading">
        <h2>{{ translate("Daftar Metode Pembayaran") }}</h2>
        <span>{{ methods.length }} {{ translate("metode") }}</span>
      </div>
      <p v-if="loading && !methods.length" class="muted">{{ translate("Memuat daftar metode...") }}</p>
      <p v-else-if="!methods.length" class="muted">{{ translate("Belum ada metode pembayaran.") }}</p>
      <div v-else class="payment-method-list">
        <article v-for="method in methods" :key="method.id" class="payment-method-entry">
          <div class="payment-method-fields">
            <label>
              {{ translate("Judul") }}
              <input v-model="drafts[String(method.id)].title" maxlength="80" :disabled="saving" />
            </label>
            <label class="payment-method-active">
              <input
                v-model="drafts[String(method.id)].is_active"
                type="checkbox"
                :disabled="saving"
              />
              {{ translate("Aktif di Kasir") }}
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
            <div v-if="drafts[String(method.id)].payment_type === PAYMENT_METHOD_TYPES.QR_STATIC" class="payment-method-qr">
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
.payment-method-create { margin-bottom: 14px; }
.payment-method-create h2,
.payment-method-list-heading h2 { margin: 0; font-size: 17px; }
.payment-method-create-form,
.payment-method-fields {
  display: grid;
  grid-template-columns: minmax(200px, 1fr) auto;
  align-items: end;
  gap: 10px;
}
.payment-method-create-form { margin-top: 14px; }
.payment-method-create-form label,
.payment-method-fields label {
  display: grid;
  gap: 6px;
  color: #53656c;
  font-size: 12px;
  font-weight: 650;
}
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
.payment-method-qr { display: grid; grid-column: 1 / -1; gap: 8px; }
.payment-method-qr img { width: min(100%, 180px); max-height: 180px; object-fit: contain; border: 1px solid #e2e9e6; border-radius: 8px; background: #fff; }
.payment-method-qr small { color: #6b7b82; font-size: 11px; }
.payment-method-remove-qr { justify-self: start; min-height: 34px; padding: 6px 10px; border: 1px solid #f1c7c4; border-radius: 8px; background: #fff; color: #a43535; }
.payment-method-create-form button,
.payment-method-actions button { min-height: 42px; }
.payment-method-list-heading,
.payment-method-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.payment-method-list-heading { margin-bottom: 12px; }
.payment-method-list-heading span { color: #6b7b82; font-size: 12px; }
.payment-method-entry {
  flex-wrap: wrap;
  padding: 14px 0;
  border-top: 1px solid #edf1f0;
}
.payment-method-fields { flex: 1 1 350px; }
.payment-method-active {
  grid-template-columns: auto 1fr !important;
  align-items: center;
  min-height: 42px;
}
.payment-method-active input {
  width: 18px;
  height: 18px;
  accent-color: #16735f;
}
.payment-method-actions { display: flex; flex-wrap: wrap; gap: 7px; }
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
  .payment-method-actions { width: 100%; }
  .payment-method-actions button { flex: 1; }
}
</style>
