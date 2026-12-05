<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { supabase } from "../supabase";
import { translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";

const methods = ref([]);
const newTitle = ref("");
const drafts = ref({});
const loading = ref(false);
const saving = ref(false);
const deletingId = ref(null);
const errorMessage = ref("");
watchForToast(errorMessage);
const statusMessage = ref("");

function describeError(error) {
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
      .select("id, title, is_active, sort_order")
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    methods.value = data || [];
    drafts.value = Object.fromEntries(methods.value.map(method => [
      String(method.id),
      { title: method.title, is_active: Boolean(method.is_active) }
    ]));
  } catch (error) {
    console.error("Gagal memuat metode pembayaran:", error);
    errorMessage.value = `Metode pembayaran gagal dimuat: ${describeError(error)}`;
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
        sort_order: nextSortOrder
      })
      .select("id, title, is_active, sort_order")
      .single();
    if (error) throw error;
    methods.value = [...methods.value, inserted];
    drafts.value = {
      ...drafts.value,
      [String(inserted.id)]: {
        title: inserted.title,
        is_active: Boolean(inserted.is_active)
      }
    };
    newTitle.value = "";
    statusMessage.value = `Metode pembayaran "${validated.title}" berhasil ditambahkan.`;
  } catch (error) {
    console.error("Gagal menambahkan metode pembayaran:", error);
    errorMessage.value = `Metode pembayaran gagal ditambahkan: ${describeError(error)}`;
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

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { data: updated, error } = await supabase
      .from("payment_methods")
      .update({
        title: validated.title,
        is_active: Boolean(draft.is_active)
      })
      .eq("id", method.id)
      .select("id, title, is_active, sort_order")
      .single();
    if (error) throw error;
    methods.value = methods.value.map(item => item.id === updated.id ? updated : item);
    drafts.value = {
      ...drafts.value,
      [String(updated.id)]: {
        title: updated.title,
        is_active: Boolean(updated.is_active)
      }
    };
    statusMessage.value = `Metode pembayaran "${validated.title}" berhasil diperbarui.`;
  } catch (error) {
    console.error("Gagal memperbarui metode pembayaran:", error);
    errorMessage.value = `Metode pembayaran gagal diperbarui: ${describeError(error)}`;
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
    const { error } = await supabase
      .from("payment_methods")
      .delete()
      .eq("id", method.id)
      .select("id")
      .single();
    if (error) throw error;
    methods.value = methods.value.filter(item => item.id !== method.id);
    const nextDrafts = { ...drafts.value };
    delete nextDrafts[String(method.id)];
    drafts.value = nextDrafts;
    statusMessage.value = `Metode pembayaran "${method.title}" berhasil dihapus.`;
  } catch (error) {
    console.error("Gagal menghapus metode pembayaran:", error);
    errorMessage.value = `Metode pembayaran gagal dihapus: ${describeError(error)}`;
  } finally {
    deletingId.value = null;
    saving.value = false;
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

    <p v-if="statusMessage" class="notice" role="status">{{ statusMessage }}</p>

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
