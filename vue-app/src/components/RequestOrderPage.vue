<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { showToast, watchForToast } from "../domain/toast.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  selectedArea: { type: String, required: true },
  areas: { type: Array, required: true },
  areaLabels: { type: Object, required: true },
  canSelectArea: { type: Boolean, required: true },
  isTester: { type: Boolean, required: true }
});
const emit = defineEmits(["area-change"]);

const catalog = ref([]);
const quantities = ref([]);
const loading = ref(false);
const loadError = ref("");
const statusMessage = ref("Isi jumlah untuk barang yang perlu dipesan.");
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
const isSunday = computed(() => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Jakarta",
    weekday: "short"
  }).format(new Date());
  return parts === "Sun";
});
const sundayReadOnly = computed(() =>
  isSunday.value && !["admin", "superadmin"].includes(props.role) && !props.isTester
);
const description = computed(() => sundayReadOnly.value
  ? translate("Hari Minggu OFF. Request Order hanya dapat dilihat.")
  : `${translate("Pilih jumlah item yang perlu dipesan")} · ${areaLabel.value}`
);

function normalizeCatalogItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter(item => item && typeof item.name === "string" && item.name.trim())
    .map((item, index) => ({
      id: item.id ?? null,
      name: item.name.trim(),
      unit: String(item.unit || "").trim(),
      sort_order: Number.isFinite(Number(item.sort_order)) ? Number(item.sort_order) : index
    }));
}

async function loadCatalog() {
  loading.value = true;
  loadError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");

    const { data, error } = await supabase
      .from("inventory_catalog_items")
      .select("id, area, name, unit, sort_order")
      .eq("area", area.value)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    if (error) throw error;
    catalog.value = normalizeCatalogItems(data);
    quantities.value = catalog.value.map(() => "");
  } catch (error) {
    console.error("Gagal memuat katalog Request Order:", error);
    catalog.value = [];
    quantities.value = [];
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
  if (sundayReadOnly.value) {
    statusMessage.value = "Hari Minggu OFF. Request Order hanya dapat dilihat.";
    statusKind.value = "warning";
    return;
  }
  const requests = [];
  for (let index = 0; index < quantities.value.length; index += 1) {
    const rawQuantity = String(quantities.value[index] ?? "").trim();
    if (rawQuantity === "") continue;

    const quantity = Number(rawQuantity);
    if (!Number.isFinite(quantity) || quantity < 0) {
      statusMessage.value = "Jumlah item harus berupa angka nol atau lebih.";
      statusKind.value = "error";
      document.querySelector(`[data-request-index="${index}"]`)?.focus();
      return;
    }
    if (quantity === 0) continue;

    const item = catalog.value[index];
    if (!item) {
      statusMessage.value = "Daftar barang berubah. Muat ulang menu Request Order lalu coba lagi.";
      statusKind.value = "error";
      return;
    }
    requests.push(`- ${item.name}: ${quantity}${item.unit ? ` ${item.unit}` : ""}`);
  }

  if (!requests.length) {
    statusMessage.value = "Isi jumlah untuk minimal satu barang sebelum mengirim request.";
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
  statusMessage.value = sundayReadOnly.value
    ? "Hari Minggu OFF. Request Order dalam mode read-only."
    : "Isi jumlah untuk barang yang perlu dipesan.";
  statusKind.value = sundayReadOnly.value ? "warning" : "muted";
  void loadCatalog();
});

watch(sundayReadOnly, readOnly => {
  statusMessage.value = readOnly
    ? "Hari Minggu OFF. Request Order dalam mode read-only."
    : "Isi jumlah untuk barang yang perlu dipesan.";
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
    <header class="page-heading">
      <div>
        <p class="eyebrow">{{ translate("PERMINTAAN BARANG") }}</p>
        <h1>Request Order</h1>
        <p class="muted">{{ description }}</p>
      </div>
    </header>

    <section class="request-card" :aria-label="translate('Form Request Order')">
      <div v-if="canSelectArea" class="controls">
        <label for="request-order-area">{{ translate("Area inventory") }}</label>
        <select
          id="request-order-area"
          :value="area"
          @change="changeArea($event.target.value)"
        >
          <option v-for="areaOption in areas" :key="areaOption" :value="areaOption">
            {{ areaLabels[areaOption] || areaOption }}
          </option>
        </select>
      </div>

      <div v-if="loadError" class="message error">
        <button type="button" class="secondary" :disabled="loading" @click="loadCatalog">{{ translate("Coba lagi") }}</button>
      </div>
      <p v-else-if="sundayReadOnly" class="message warning" role="status">
        {{ translate("Hari Minggu OFF. Request Order dalam mode read-only.") }}
      </p>
      <p v-else-if="loading" class="message muted" role="status">{{ translate("Memuat katalog barang...") }}</p>

      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{{ translate("Nama Barang") }}</th>
              <th scope="col">{{ translate("Satuan") }}</th>
              <th scope="col">{{ translate("Jumlah Item") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, index) in catalog" :key="item.id || `${item.name}-${index}`">
              <td>{{ item.name }}</td>
              <td>{{ item.unit }}</td>
              <td>
                <input
                  v-model="quantities[index]"
                  type="number"
                  inputmode="decimal"
                  min="0"
                  step="any"
                  :aria-label="`${translate('Jumlah item')} ${item.name}`"
                  :data-request-index="index"
                  :disabled="sundayReadOnly || loading"
                />
              </td>
            </tr>
            <tr v-if="!loading && !loadError && catalog.length === 0">
              <td colspan="3" class="empty-row">{{ translate("Belum ada barang di katalog area ini.") }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="form-footer">
        <p
          v-if="statusKind !== 'error'"
          class="status"
          :class="statusKind"
          role="status"
          aria-live="polite"
        >
          {{ translate(statusMessage) }}
        </p>
        <button
          type="button"
          class="submit-button"
          :disabled="sundayReadOnly || loading || catalog.length === 0"
          @click="submitRequest"
        >
          {{ translate("Submit Request") }}
        </button>
      </footer>
    </section>
  </section>
</template>

<style scoped>
.request-order-page { min-width: 0; }
.page-heading { margin: 4px 0 18px; }
.page-heading h1 { margin: 0; font-size: 26px; letter-spacing: -0.04em; }
.page-heading p:last-child { margin: 6px 0 0; }
.eyebrow { margin: 0 0 7px; color: #16735f; font-size: 11px; font-weight: 750; letter-spacing: 0.14em; }
.muted { color: #6b7b82; }
.request-card { padding: 18px; border: 1px solid rgba(215, 227, 225, 0.9); border-radius: 17px; background: rgba(255, 255, 255, 0.94); box-shadow: 0 10px 28px rgba(30, 65, 66, 0.06); }
.controls { display: grid; width: min(250px, 100%); gap: 6px; margin-bottom: 14px; color: #53656c; font-size: 12px; font-weight: 650; }
.controls select, td input { width: 100%; min-height: 42px; padding: 9px 12px; border: 1px solid #dfe7e6; border-radius: 9px; background: #fff; color: #172a33; font: inherit; }
.message { margin: 0 0 12px; padding: 12px 14px; border-radius: 10px; font-size: 13px; line-height: 1.5; }
.message.warning, .status.warning { background: #fff8e9; color: #7d5b19; }
.message.error, .status.error { background: #fff0ef; color: #9f3430; }
.table-scroll { overflow: auto; border: 1px solid #e1e9e9; border-radius: 10px; }
table { width: 100%; min-width: 520px; border-collapse: collapse; }
th, td { padding: 9px; border-bottom: 1px solid #e7eeed; text-align: left; }
th { background: #f7faf9; color: #53656c; font-size: 12px; }
td:first-child { font-weight: 650; }
td input { min-width: 100px; }
.empty-row { color: #6b7b82; text-align: center; }
.form-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 14px; }
.status { margin: 0; padding: 0; color: #6b7b82; font-size: 13px; }
.submit-button { min-height: 40px; padding: 10px 14px; border: 0; border-radius: 10px; background: #16735f; color: #fff; font: inherit; font-weight: 700; }
.submit-button:hover:not(:disabled) { background: #105d4d; }
.submit-button:disabled { cursor: not-allowed; opacity: 0.65; }
@media (max-width: 560px) {
  .request-card { padding: 12px; }
  .form-footer { align-items: stretch; flex-direction: column; }
  .submit-button { width: 100%; }
}
</style>
