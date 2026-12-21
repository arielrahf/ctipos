<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import { translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";

const props = defineProps({
  chargeType: { type: String, required: true },
  pageTitle: { type: String, required: true },
  editable: { type: Boolean, default: false }
});

const charges = ref([]);
const drafts = ref({});
const newCharge = ref({ title: "", percentage: "" });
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

function validateCharge(titleValue, percentageValue) {
  const title = String(titleValue || "").trim();
  const rawPercentage = String(percentageValue ?? "").trim();
  if (!rawPercentage) {
    return { error: "Persentase wajib diisi." };
  }
  const percentage = Number(percentageValue);
  if (!title || title.length > 80) {
    return { error: "Judul wajib diisi dan maksimal 80 karakter." };
  }
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    return { error: "Persentase harus berupa angka antara 0 dan 100." };
  }
  return { title, percentage };
}

async function loadCharges() {
  if (!supabase) {
    errorMessage.value = "Layanan aplikasi belum tersedia.";
    return;
  }

  loading.value = true;
  errorMessage.value = "";
  try {
    const { data, error } = await supabase
      .from("kasir_charges")
      .select("id, charge_type, title, percentage, is_active, sort_order")
      .eq("charge_type", props.chargeType)
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    charges.value = data || [];
    drafts.value = Object.fromEntries(charges.value.map(charge => [
      String(charge.id),
      {
        title: charge.title,
        percentage: String(charge.percentage),
        is_active: Boolean(charge.is_active)
      }
    ]));
  } catch (error) {
    console.error(`Gagal memuat pengaturan ${props.pageTitle}:`, error);
    errorMessage.value = `${props.pageTitle} gagal dimuat: ${describeError(error)}`;
  } finally {
    loading.value = false;
  }
}

async function addCharge() {
  if (!props.editable || saving.value) return;
  const validated = validateCharge(newCharge.value.title, newCharge.value.percentage);
  if (validated.error) {
    errorMessage.value = validated.error;
    return;
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const nextSortOrder = charges.value.reduce(
      (maximum, charge) => Math.max(maximum, Number(charge.sort_order) || 0),
      -1
    ) + 1;
    const { data: inserted, error } = await supabase
      .from("kasir_charges")
      .insert({
        charge_type: props.chargeType,
        title: validated.title,
        percentage: validated.percentage,
        is_active: true,
        sort_order: nextSortOrder
      })
      .select("id, charge_type, title, percentage, is_active, sort_order")
      .single();
    if (error) throw error;
    charges.value = [...charges.value, inserted];
    drafts.value = {
      ...drafts.value,
      [String(inserted.id)]: {
        title: inserted.title,
        percentage: String(inserted.percentage),
        is_active: Boolean(inserted.is_active)
      }
    };
    newCharge.value = { title: "", percentage: "" };
    statusMessage.value = `${props.pageTitle} "${validated.title}" berhasil ditambahkan.`;
  } catch (error) {
    console.error(`Gagal menambahkan ${props.pageTitle}:`, error);
    errorMessage.value = `${props.pageTitle} gagal ditambahkan: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

async function saveCharge(charge) {
  if (!props.editable || saving.value) return;
  const draft = drafts.value[String(charge.id)];
  if (!draft) return;
  const validated = validateCharge(draft.title, draft.percentage);
  if (validated.error) {
    errorMessage.value = validated.error;
    return;
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { data: updated, error } = await supabase
      .from("kasir_charges")
      .update({
        title: validated.title,
        percentage: validated.percentage,
        is_active: Boolean(draft.is_active)
      })
      .eq("id", charge.id)
      .eq("charge_type", props.chargeType)
      .select("id, charge_type, title, percentage, is_active, sort_order")
      .single();
    if (error) throw error;
    charges.value = charges.value.map(item => item.id === updated.id ? updated : item);
    drafts.value = {
      ...drafts.value,
      [String(updated.id)]: {
        title: updated.title,
        percentage: String(updated.percentage),
        is_active: Boolean(updated.is_active)
      }
    };
    statusMessage.value = `${props.pageTitle} "${validated.title}" berhasil diperbarui.`;
  } catch (error) {
    console.error(`Gagal memperbarui ${props.pageTitle}:`, error);
    errorMessage.value = `${props.pageTitle} gagal diperbarui: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

async function deleteCharge(charge) {
  if (!props.editable || saving.value) return;
  const confirmed = await requestConfirmation(`${translate("Hapus")} ${props.pageTitle} "${charge.title}"?`, {
    confirmLabel: translate("Hapus"),
    tone: "danger"
  });
  if (!confirmed) return;

  saving.value = true;
  deletingId.value = charge.id;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { error } = await supabase
      .from("kasir_charges")
      .delete()
      .eq("id", charge.id)
      .eq("charge_type", props.chargeType)
      .select("id")
      .single();
    if (error) throw error;
    charges.value = charges.value.filter(item => item.id !== charge.id);
    const nextDrafts = { ...drafts.value };
    delete nextDrafts[String(charge.id)];
    drafts.value = nextDrafts;
    statusMessage.value = `${props.pageTitle} "${charge.title}" berhasil dihapus.`;
  } catch (error) {
    console.error(`Gagal menghapus ${props.pageTitle}:`, error);
    errorMessage.value = `${props.pageTitle} gagal dihapus: ${describeError(error)}`;
  } finally {
    deletingId.value = null;
    saving.value = false;
  }
}

function onSharedDataUpdated(event) {
  if (event.detail?.table === "kasir_charges" && !saving.value) void loadCharges();
}

watch(() => props.chargeType, () => {
  newCharge.value = { title: "", percentage: "" };
  statusMessage.value = "";
  void loadCharges();
});

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadCharges();
});

onBeforeUnmount(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="page-section charges-page" :class="{ 'charges-page-readonly': !editable }">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("PENGATURAN KASIR") }}</p>
        <h1>{{ pageTitle }}</h1>
        <p v-if="editable" class="muted">
          {{ translate("Tambahkan beberapa tarif. Setiap persentase dihitung dari subtotal menu dan tarif nonaktif tidak diterapkan.") }}
        </p>
        <p v-else class="muted">
          {{ translate("Pratinjau tarif outlet. Tarif nonaktif tidak diterapkan di Kasir.") }}
        </p>
      </div>
      <button class="secondary-button" type="button" :disabled="loading || saving" @click="loadCharges">
        {{ loading ? translate("Memuat...") : translate("Muat ulang") }}
      </button>
    </div>

    <p v-if="statusMessage" class="notice" role="status">{{ translate(statusMessage) }}</p>
    <p v-if="!editable" class="notice charge-readonly-notice" role="status">
      {{ translate("Mode pratinjau. Pengaturan tidak tersedia untuk diubah dari akun ini.") }}
    </p>

    <section v-if="editable" class="card charge-create-card">
      <div class="charge-create-heading">
        <div>
          <p class="charge-card-kicker">{{ translate("PENGATURAN KASIR") }}</p>
          <h2>{{ translate("Tambah") }} {{ pageTitle }}</h2>
        </div>
      </div>
      <form class="charge-create-form" @submit.prevent="addCharge">
        <label>
          {{ translate("Judul") }}
          <input
            v-model="newCharge.title"
            maxlength="80"
            :placeholder="translate('Contoh: Pajak Restoran')"
            :disabled="saving || !editable"
            required
          />
        </label>
        <label>
          {{ translate("Persentase (%)") }}
          <input
            v-model="newCharge.percentage"
            type="number"
            min="0"
            max="100"
            step="0.01"
            :placeholder="translate('Contoh: 10')"
            :disabled="saving || !editable"
            required
          />
        </label>
        <button class="primary-button" type="submit" :disabled="saving || !editable">
          {{ saving ? translate("Menyimpan...") : `${translate("Tambah")} ${pageTitle}` }}
        </button>
      </form>
    </section>

    <section class="charge-list-section">
      <div class="charge-list-heading">
        <div>
          <p class="charge-card-kicker">{{ translate("PENGATURAN KASIR") }}</p>
          <h2>{{ translate("Daftar") }} {{ pageTitle }}</h2>
        </div>
        <span class="charge-count">{{ charges.length }} {{ translate("tarif") }}</span>
      </div>
      <p v-if="loading && !charges.length" class="muted charge-empty">{{ translate("Memuat daftar tarif...") }}</p>
      <p v-else-if="!charges.length" class="muted charge-empty">{{ translate("Belum ada tarif") }} {{ pageTitle }}.</p>
      <div v-else class="charge-grid">
        <article v-for="charge in charges" :key="charge.id" class="card charge-entry">
          <div class="charge-entry-heading">
            <div class="charge-entry-title">
              <span class="charge-icon" aria-hidden="true">%</span>
              <div>
                <h3>{{ drafts[String(charge.id)].title }}</h3>
                <p>{{ translate("Persentase (%)") }}</p>
              </div>
            </div>
            <label class="charge-toggle" :aria-label="translate('Aktif di Kasir')">
              <input
                v-model="drafts[String(charge.id)].is_active"
                type="checkbox"
                :disabled="saving || !editable"
              />
              <span class="charge-switch" aria-hidden="true"></span>
              <span>{{ translate(drafts[String(charge.id)].is_active ? "Aktif" : "Nonaktif") }}</span>
            </label>
          </div>
          <div class="charge-fields">
            <label>
              {{ translate("Judul") }}
              <input
                v-model="drafts[String(charge.id)].title"
                maxlength="80"
                :disabled="saving || !editable"
              />
            </label>
            <label>
              {{ translate("Persentase (%)") }}
              <input
                v-model="drafts[String(charge.id)].percentage"
                type="number"
                min="0"
                max="100"
                step="0.01"
                :disabled="saving || !editable"
              />
            </label>
          </div>
          <div v-if="editable" class="charge-actions">
            <button class="primary-button" type="button" :disabled="saving" @click="saveCharge(charge)">
              {{ saving ? translate("Menyimpan...") : translate("Simpan") }}
            </button>
            <button
              class="charge-delete-button"
              type="button"
              :disabled="saving"
              @click="deleteCharge(charge)"
            >
              {{ deletingId === charge.id ? translate("Menghapus...") : translate("Hapus") }}
            </button>
          </div>
        </article>
      </div>
    </section>
  </section>
</template>

<style scoped>
.charges-page { display: grid; gap: 18px; }
.charge-create-card { margin: 0; }
.charge-create-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.charge-card-kicker {
  margin: 0 0 4px;
  color: #16735f;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: .12em;
  text-transform: uppercase;
}
.charge-create-card h2, .charge-list-heading h2 { margin: 0; font-size: 17px; }
.charge-create-form, .charge-fields {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(140px, .55fr) auto;
  align-items: end;
  gap: 12px;
}
.charge-create-form { margin-top: 16px; }
.charge-create-form label, .charge-fields label {
  display: grid;
  gap: 6px;
  color: #53656c;
  font-size: 12px;
  font-weight: 650;
}
.charge-create-form button, .charge-actions button { min-height: 42px; }
.charge-list-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}
.charge-count { color: #6b7b82; font-size: 12px; }
.charge-empty { padding: 18px 20px; }
.charge-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr));
  gap: 14px;
}
.charge-entry {
  display: flex;
  min-width: 0;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  margin: 0;
  padding: 18px;
}
.charges-page-readonly .charge-entry { background: #f3f5f4; }
.charges-page-readonly .charge-fields input:disabled {
  border-color: #d7ddda;
  background: #e9edeb;
  color: #53615c;
  opacity: 1;
  cursor: not-allowed;
}
.charge-readonly-notice { color: #59645f; background: #eef1ef; border-color: #dce2df; }
.charge-entry-heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: flex-start;
  gap: 12px;
}
.charge-entry-title { display: flex; min-width: 0; align-items: center; gap: 12px; }
.charge-icon {
  display: grid;
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 12px;
  background: #eef7f2;
  color: #16735f;
  font-size: 20px;
  font-weight: 800;
}
.charge-entry-title h3 {
  overflow-wrap: anywhere;
  margin: 0;
  color: #23332d;
  font-size: 14px;
  font-weight: 750;
}
.charge-entry-title p { margin: 3px 0 0; color: #6b7b82; font-size: 11px; }
.charge-toggle {
  position: relative;
  display: grid;
  justify-items: end;
  gap: 3px;
  color: #6b7b82;
  font-size: 10px;
  font-weight: 700;
}
.charge-toggle input {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 1;
  width: 48px;
  height: 26px;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}
.charge-switch {
  position: relative;
  display: block;
  width: 48px;
  height: 26px;
  border-radius: 999px;
  background: #d3dcd8;
  pointer-events: none;
  transition: background-color .18s ease;
}
.charge-switch::after {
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
.charge-toggle input:checked + .charge-switch { background: #00bf63; }
.charge-toggle input:checked + .charge-switch::after { transform: translateX(22px); }
.charge-toggle input:focus-visible { outline: none; }
.charge-toggle input:focus-visible + .charge-switch {
  outline: 3px solid rgb(0 191 99 / 28%);
  outline-offset: 2px;
}
.charge-toggle input:disabled { cursor: not-allowed; opacity: 0; }
.charge-toggle input:disabled + .charge-switch { cursor: not-allowed; opacity: .6; }
.charge-fields {
  grid-template-columns: minmax(0, 1fr) minmax(100px, .55fr);
  padding-top: 14px;
  border-top: 1px solid #edf1f0;
}
.charge-fields input { min-width: 0; width: 100%; }
.charge-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 14px;
  border-top: 1px solid #edf1f0;
}
.charge-delete-button {
  min-height: 40px;
  padding: 9px 13px;
  border: 1px solid #f1c7c4;
  border-radius: 10px;
  background: #fff;
  color: #a43535;
  font-weight: 700;
}
@media (max-width: 720px) {
  .charge-create-form, .charge-fields { grid-template-columns: 1fr; }
  .charge-create-form > button { width: 100%; }
}
@media (max-width: 420px) {
  .charge-entry { padding: 14px; }
  .charge-actions { flex-direction: column; align-items: stretch; }
}
</style>
