<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";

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

const testingCatalogKey = "diw_v02_testing_catalog";
const catalog = ref([]);
const quantities = ref([]);
const loading = ref(false);
const loadError = ref("");
const statusMessage = ref("Isi jumlah untuk barang yang perlu dipesan.");
const statusKind = ref("muted");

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
  isSunday.value && props.role !== "admin" && !props.isTester
);
const description = computed(() => sundayReadOnly.value
  ? "Hari Minggu OFF. Request Order hanya dapat dilihat."
  : `Pilih jumlah item yang perlu dipesan · ${areaLabel.value}`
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

function localSourceCatalog(areaName) {
  const sourceCatalog = window.inventoryCatalog || {};
  return normalizeCatalogItems((sourceCatalog[areaName] || []).map((name, index) => ({
    id: `testing-${areaName}-${index}`,
    name,
    unit: "",
    sort_order: index
  })));
}

function loadTestingCatalogOverride(areaName) {
  const saved = localStorage.getItem(testingCatalogKey);
  if (saved === null) return null;

  const parsed = JSON.parse(saved);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Data katalog lokal Testing tidak valid.");
  }
  const items = parsed[areaName];
  if (!Array.isArray(items)) {
    throw new Error(`Data katalog lokal Testing untuk ${areaLabel.value} tidak valid.`);
  }
  return items.map((item, index) => {
    if (!item || typeof item.name !== "string" || !item.name.trim()) {
      throw new Error(`Nama barang katalog Testing pada baris ${index + 1} tidak valid.`);
    }
    const sortOrder = Number(item.sort_order);
    return {
      id: String(item.id || `testing-${areaName}-${index}`),
      name: item.name.trim(),
      unit: String(item.unit || "").trim(),
      sort_order: Number.isFinite(sortOrder) ? sortOrder : index
    };
  });
}

async function loadCatalog() {
  loading.value = true;
  loadError.value = "";
  try {
    if (props.isTester) {
      const localCatalog = loadTestingCatalogOverride(area.value);
      if (localCatalog !== null) {
        catalog.value = localCatalog;
        quantities.value = catalog.value.map(() => "");
        return;
      }
    }

    if (!supabase) {
      if (props.isTester) {
        catalog.value = localSourceCatalog(area.value);
        quantities.value = catalog.value.map(() => "");
        return;
      }
      throw new Error("Supabase belum dikonfigurasi.");
    }

    const { data, error } = await supabase
      .from("inventory_catalog_items")
      .select("id, area, name, unit, sort_order")
      .eq("area", area.value)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    if (error) throw error;
    catalog.value = normalizeCatalogItems(data);
    if (props.isTester && catalog.value.length === 0) {
      catalog.value = localSourceCatalog(area.value);
    }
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
  const message =
    `REQUEST ORDER TANGGAL ${day}/${month}/${year} (${areaLabel.value}) :\n` +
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
        <p class="eyebrow">PERMINTAAN BARANG</p>
        <h1>Request Order</h1>
        <p class="muted">{{ description }}</p>
      </div>
    </header>

    <section class="request-card" aria-label="Form Request Order">
      <div v-if="canSelectArea" class="controls">
        <label for="request-order-area">Area inventory</label>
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

      <p v-if="loadError" class="message error" role="alert">{{ loadError }}</p>
      <p v-else-if="sundayReadOnly" class="message warning" role="status">
        Hari Minggu OFF. Request Order dalam mode read-only.
      </p>
      <p v-else-if="loading" class="message muted" role="status">Memuat katalog barang...</p>

      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Nama Barang</th>
              <th scope="col">Satuan</th>
              <th scope="col">Jumlah Item</th>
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
                  :aria-label="`Jumlah item ${item.name}`"
                  :data-request-index="index"
                  :disabled="sundayReadOnly || loading"
                />
              </td>
            </tr>
            <tr v-if="!loading && !loadError && catalog.length === 0">
              <td colspan="3" class="empty-row">Belum ada barang di katalog area ini.</td>
            </tr>
          </tbody>
        </table>
      </div>

      <footer class="form-footer">
        <p
          class="status"
          :class="statusKind"
          role="status"
          aria-live="polite"
        >
          {{ statusMessage }}
        </p>
        <button
          type="button"
          class="submit-button"
          :disabled="sundayReadOnly || loading || catalog.length === 0"
          @click="submitRequest"
        >
          Submit Request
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
