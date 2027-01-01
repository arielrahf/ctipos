<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { isOutletClosedDate } from "../domain/scheduleSettings.js";
import { showToast, watchForToast } from "../domain/toast.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  scheduleSettings: { type: Object, required: true },
  selectedArea: { type: String, required: true },
  areas: { type: Array, required: true },
  areaLabels: { type: Object, required: true },
  canSelectArea: { type: Boolean, required: true },
  isTester: { type: Boolean, required: true }
});
const emit = defineEmits(["area-change"]);

const catalog = ref([]);
const itemDetails = ref([]);
const searchTerm = ref("");
const loading = ref(false);
const loadError = ref("");
const statusMessage = ref("Isi keterangan untuk barang yang perlu dipesan.");
const statusKind = ref("muted");

watchForToast(loadError);
watch([statusMessage, statusKind], ([message, kind]) => {
  if (message && kind === "error") showToast(message);
});

const area = computed(() => {
  if (props.canSelectArea && props.areas.includes(props.selectedArea)) {
    return props.selectedArea;
  }
  return props.areas.includes(props.role) ? props.role : "waiter";
});
const areaLabel = computed(() => props.areaLabels[area.value] || "Waiter");
const filteredCatalog = computed(() => {
  const query = searchTerm.value.trim().toLocaleLowerCase("id-ID");
  return catalog.value
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !query || item.name.toLocaleLowerCase("id-ID").includes(query));
});
const selectedRequestCount = computed(() =>
  itemDetails.value.filter(detail => String(detail ?? "").trim()).length
);
const closedDayReadOnly = computed(() =>
  isOutletClosedDate(jakartaDate(), props.scheduleSettings) &&
  !["admin", "superadmin"].includes(props.role) &&
  !props.isTester
);
const description = computed(() => closedDayReadOnly.value
  ? translate("Outlet libur. Request Order hanya dapat dilihat.")
  : translate("Isi keterangan item yang perlu dipesan untuk restock outlet.")
);

function normalizeCatalogItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter(item => item && typeof item.name === "string" && item.name.trim())
    .map(item => ({
      id: item.id ?? null,
      name: item.name.trim()
    }))
    .sort((left, right) => left.name.localeCompare(right.name, "id-ID", { sensitivity: "base" }));
}

async function loadCatalog() {
  loading.value = true;
  loadError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");

    const { data, error } = await supabase
      .from("inventory_catalog_items")
      .select("id, area, name")
      .eq("area", area.value)
      .order("name", { ascending: true });

    if (error) throw error;
    catalog.value = normalizeCatalogItems(data);
    itemDetails.value = catalog.value.map(() => "");
  } catch (error) {
    console.error("Gagal memuat katalog Request Order:", error);
    catalog.value = [];
    itemDetails.value = [];
    loadError.value = `Katalog gagal dimuat: ${error.message}`;
  } finally {
    loading.value = false;
  }
}

function jakartaDate() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function submitRequest() {
  if (closedDayReadOnly.value) {
    statusMessage.value = "Outlet libur. Request Order hanya dapat dilihat.";
    statusKind.value = "warning";
    return;
  }
  const requests = [];
  for (let index = 0; index < itemDetails.value.length; index += 1) {
    const detail = String(itemDetails.value[index] ?? "").trim();
    if (!detail) continue;

    const item = catalog.value[index];
    if (!item) {
      statusMessage.value = "Daftar barang berubah. Muat ulang menu Request Order lalu coba lagi.";
      statusKind.value = "error";
      return;
    }
    requests.push(`- ${item.name}: ${detail}`);
  }

  if (!requests.length) {
    statusMessage.value = "Isi keterangan untuk minimal satu barang sebelum mengirim request.";
    statusKind.value = "error";
    return;
  }

  const [year, month, day] = jakartaDate().split("-");
  const requestDateLabel = language.value === "en" ? "REQUEST ORDER DATE" : "REQUEST ORDER TANGGAL";
  const message =
    `${requestDateLabel} ${day}/${month}/${year} (${areaLabel.value}) :\n` +
    requests.join("\n");
  const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
  window.open(url, "_blank", "noopener,noreferrer");
  statusMessage.value = "Template terbuka di WhatsApp. Pilih grup lalu tekan kirim.";
  statusKind.value = "success";
}

function changeArea(nextArea) {
  if (!props.canSelectArea || !props.areas.includes(nextArea)) return;
  emit("area-change", nextArea);
}

function onSharedDataUpdated(event) {
  if (event.detail?.table === "inventory_catalog_items") void loadCatalog();
}

watch(area, () => {
  statusMessage.value = closedDayReadOnly.value
    ? "Outlet libur. Request Order dalam mode read-only."
    : "Isi keterangan untuk barang yang perlu dipesan.";
  statusKind.value = closedDayReadOnly.value ? "warning" : "muted";
  void loadCatalog();
});

watch(closedDayReadOnly, readOnly => {
  statusMessage.value = readOnly
    ? "Outlet libur. Request Order dalam mode read-only."
    : "Isi keterangan untuk barang yang perlu dipesan.";
  statusKind.value = readOnly ? "warning" : "muted";
});

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadCatalog();
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="request-order-page">
    <header class="request-heading">
      <div>
        <p class="request-eyebrow">{{ translate("PERMINTAAN BARANG") }}</p>
        <h1>Request Order</h1>
        <p class="request-description">{{ description }}</p>
      </div>
    </header>

    <section class="request-toolbar" :aria-label="translate('Filter Request Order')">
      <div class="request-toolbar-fields">
        <label v-if="canSelectArea" class="request-field" for="request-order-area">
          <span>{{ translate("Area inventory") }}</span>
          <select
            id="request-order-area"
            :value="area"
            @change="changeArea($event.target.value)"
          >
            <option v-for="areaOption in areas" :key="areaOption" :value="areaOption">
              {{ areaLabels[areaOption] || areaOption }}
            </option>
          </select>
        </label>
        <label class="request-field request-search-field" for="request-order-search">
          <span>{{ translate("Cari barang") }}</span>
          <span class="request-search-control">
            <Search aria-hidden="true" />
            <input
              id="request-order-search"
              v-model="searchTerm"
              type="search"
              :placeholder="translate('Cari nama barang...')"
              autocomplete="off"
            />
          </span>
        </label>
      </div>
      <div class="request-count-badge" aria-live="polite">
        <PackagePlus aria-hidden="true" />
        <span>{{ selectedRequestCount }} {{ translate("item dipilih") }}</span>
      </div>
    </section>

    <p
      v-if="loadError"
      class="request-notice request-error"
      role="alert"
      aria-live="assertive"
    >
      {{ translate(loadError) }}
      <button type="button" :disabled="loading" @click="loadCatalog">
        {{ translate("Coba lagi") }}
      </button>
    </p>
    <p
      v-else-if="closedDayReadOnly"
      class="request-notice request-warning"
      role="status"
    >
      {{ translate("Outlet libur. Request Order dalam mode read-only.") }}
    </p>
    <p v-else-if="loading" class="request-notice" role="status">
      {{ translate("Memuat katalog barang...") }}
    </p>
    <p
      v-else-if="statusKind === 'success'"
      class="request-status"
      :class="`is-${statusKind}`"
      role="status"
      aria-live="polite"
    >
      {{ translate(statusMessage) }}
    </p>
    <p
      v-else-if="statusKind === 'error'"
      class="request-notice request-error"
      role="alert"
    >
      {{ translate(statusMessage) }}
    </p>

    <section class="request-table-card" :aria-label="translate('Form Request Order')">
      <div class="request-table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{{ translate("Nama Barang") }}</th>
              <th scope="col">{{ translate("Keterangan / Jumlah Pesan") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="{ item, index } in filteredCatalog"
              :key="item.id || `${item.name}-${index}`"
            >
              <td>{{ item.name }}</td>
              <td>
                <input
                  v-model="itemDetails[index]"
                  type="text"
                  maxlength="120"
                  :placeholder="translate('Contoh: 1 Karton')"
                  :aria-label="`${translate('Keterangan')} ${item.name}`"
                  :disabled="closedDayReadOnly || loading"
                />
              </td>
            </tr>
            <tr v-if="!loading && !loadError && filteredCatalog.length === 0">
              <td colspan="2" class="request-empty-row">
                {{
                  catalog.length
                    ? translate("Tidak ada barang yang cocok dengan pencarian.")
                    : translate("Belum ada barang di katalog area ini.")
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <footer class="request-submit-bar">
      <div class="request-submit-inner">
        <span class="request-total">
          {{ translate("Total item dipesan:") }}
          <strong>{{ selectedRequestCount }}</strong>
        </span>
        <button
          type="button"
          class="request-submit-button"
          :disabled="closedDayReadOnly || loading || catalog.length === 0"
          @click="submitRequest"
        >
          <Send aria-hidden="true" />
          {{ translate("Kirim Request Order") }}
        </button>
      </div>
    </footer>
  </section>
</template>

<style scoped>
.request-order-page {
  display: grid;
  min-width: 0;
  gap: 16px;
  padding-bottom: 76px;
}

.request-heading h1 {
  margin: 0;
  color: #0f172a;
  font-size: clamp(24px, 3vw, 30px);
  font-weight: 750;
  letter-spacing: -0.045em;
}

.request-eyebrow {
  margin: 0 0 5px;
  color: #047857;
  font-size: 11px;
  font-weight: 750;
  letter-spacing: 0.13em;
  text-transform: uppercase;
}

.request-description {
  margin: 6px 0 0;
  color: #64748b;
  font-size: 13px;
}

.request-toolbar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 14px;
  padding: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 6px 18px rgb(15 23 42 / 4%);
}

.request-toolbar-fields {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
}

.request-field {
  display: grid;
  min-width: 150px;
  gap: 6px;
  color: #64748b;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.request-field select,
.request-search-control {
  min-height: 40px;
  border: 1px solid #dbe4ea;
  border-radius: 9px;
  background: #f8fafc;
  color: #0f172a;
}

.request-field select {
  min-width: 150px;
  padding: 8px 11px;
  font: inherit;
  text-transform: none;
}

.request-search-field {
  width: min(100%, 340px);
}

.request-search-control {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 11px;
}

.request-search-control svg,
.request-count-badge svg {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
}

.request-search-control svg { color: #94a3b8; }

.request-search-control input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: #0f172a;
  font: inherit;
  font-size: 12px;
  text-transform: none;
}

.request-search-control:focus-within {
  border-color: #059669;
  box-shadow: 0 0 0 3px rgb(5 150 105 / 12%);
}

.request-count-badge {
  display: inline-flex;
  min-height: 34px;
  flex: 0 0 auto;
  align-items: center;
  gap: 7px;
  padding: 7px 12px;
  border: 1px solid #d1fae5;
  border-radius: 999px;
  background: #ecfdf5;
  color: #047857;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.request-notice,
.request-status {
  margin: -4px 0 0;
  padding: 10px 12px;
  border-radius: 10px;
  color: #64748b;
  font-size: 12px;
}

.request-notice button {
  margin-left: 8px;
  border: 0;
  background: transparent;
  color: #047857;
  font: inherit;
  font-weight: 750;
  text-decoration: underline;
}

.request-notice button:disabled { opacity: 0.5; }
.request-error { background: #fff1f2; color: #9f1239; }
.request-warning { background: #fffbeb; color: #92400e; }
.request-status.is-success { background: #ecfdf5; color: #047857; }

.request-table-card {
  min-width: 0;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 8px 22px rgb(15 23 42 / 4%);
}

.request-table-scroll { overflow-x: auto; }

.request-table-card table {
  width: 100%;
  min-width: 640px;
  border-collapse: collapse;
  text-align: left;
}

.request-table-card th {
  padding: 12px 20px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #64748b;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.request-table-card th:first-child { width: 40%; }

.request-table-card td {
  padding: 10px 20px;
  border-bottom: 1px solid #f1f5f9;
  color: #334155;
  font-size: 13px;
}

.request-table-card tbody tr:last-child td { border-bottom: 0; }
.request-table-card td:first-child { color: #0f172a; font-weight: 650; }

.request-table-card td input {
  width: 100%;
  min-height: 38px;
  padding: 8px 11px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
  color: #0f172a;
  font: inherit;
  font-size: 12px;
}

.request-table-card td input:focus {
  border-color: #059669;
  outline: 3px solid rgb(5 150 105 / 12%);
}

.request-table-card td input:disabled { opacity: 0.6; }
.request-empty-row { padding: 30px 16px !important; color: #64748b !important; text-align: center; }

.request-submit-bar {
  position: fixed;
  z-index: 30;
  right: 0;
  bottom: 0;
  left: 304px;
  border-top: 1px solid #e2e8f0;
  background: rgb(255 255 255 / 96%);
  box-shadow: 0 -4px 20px rgb(15 23 42 / 6%);
  backdrop-filter: blur(8px);
}

.request-submit-inner {
  display: flex;
  max-width: 1440px;
  min-height: 58px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0 auto;
  padding: 9px 24px;
}

.request-total { color: #64748b; font-size: 12px; }
.request-total strong { margin-left: 4px; color: #0f172a; font-variant-numeric: tabular-nums; }

.request-submit-button {
  display: inline-flex;
  min-height: 38px;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 8px 15px;
  border: 0;
  border-radius: 10px;
  background: #059669;
  color: #fff;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.request-submit-button svg { width: 15px; height: 15px; }
.request-submit-button:hover:not(:disabled) { background: #047857; }
.request-submit-button:disabled { cursor: not-allowed; opacity: 0.55; }

@media (max-width: 900px) {
  .request-submit-bar { left: 0; }
}

@media (max-width: 640px) {
  .request-toolbar { align-items: stretch; flex-direction: column; }
  .request-toolbar-fields { align-items: stretch; flex-direction: column; }
  .request-field, .request-field select, .request-search-field { width: 100%; }
  .request-count-badge { align-self: flex-start; }
  .request-submit-inner { padding: 8px 12px; }
  .request-submit-button { padding: 8px 11px; font-size: 11px; }
}
</style>
