<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import {
  aggregateMonthlyInventoryItems,
  buildInventoryHistoryRecords,
  formatSignedVariance,
  inventoryMonthEnd,
  inventoryMonthStart,
  previousInventoryMonthStart,
  todayJakarta
} from "../domain/inventory.js";
import { language, translate } from "../domain/language.js";
import { watchForToast } from "../domain/toast.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  selectedArea: { type: String, required: true },
  areas: { type: Array, required: true },
  areaLabels: { type: Object, required: true },
  canSelectArea: { type: Boolean, required: true }
});
const emit = defineEmits(["area-change", "submitted"]);

const today = ref(todayJakarta());
const selectedMonth = ref(inventoryMonthStart(today.value));
const catalog = ref([]);
const movementRows = ref([]);
const openingItems = ref([]);
const openingSource = ref("");
const monthlyClosing = ref(null);
const movementDrafts = ref({});
const movementDraftsDirty = ref(false);
const stocktakeDrafts = ref({});
const pending = ref(false);
const savingMovement = ref(false);
const savingStocktake = ref(false);
const loadError = ref("");
const statusMessage = ref("");
let requestId = 0;
let todayTimer;

watchForToast(loadError);

const periodEnd = computed(() => inventoryMonthEnd(selectedMonth.value));
const isCurrentMonth = computed(() =>
  selectedMonth.value === inventoryMonthStart(today.value)
);
const isClosingDay = computed(() => isCurrentMonth.value && today.value === periodEnd.value);
const monthLabel = computed(() => {
  const date = new Date(`${selectedMonth.value}T00:00:00Z`);
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(date);
});
const movementRowsForPreview = computed(() => {
  if (!isCurrentMonth.value) return movementRows.value;
  const savedToday = movementRows.value.find(row => row.operational_date === today.value);
  const savedTodayItems = itemMap(savedToday?.items);
  const todayRow = {
    operational_date: today.value,
    items: catalog.value.map(item => ({
      ...(savedTodayItems.get(item.name) || {}),
      name: item.name,
      ...movementDrafts.value[item.name]
    }))
  };
  return [...movementRows.value.filter(row => row.operational_date !== today.value), todayRow];
});
const monthlyItems = computed(() =>
  aggregateMonthlyInventoryItems(catalog.value, movementRowsForPreview.value, openingItems.value)
);
const canSubmitMovement = computed(() =>
  isCurrentMonth.value &&
  !monthlyClosing.value &&
  !savingMovement.value &&
  !savingStocktake.value &&
  catalog.value.length > 0 &&
  (props.role === "admin" || props.role === "superadmin" || props.role === props.selectedArea)
);
const canSubmitStocktake = computed(() =>
  isClosingDay.value &&
  !monthlyClosing.value &&
  !savingStocktake.value &&
  !savingMovement.value &&
  catalog.value.length > 0 &&
  (props.role === "admin" || props.role === "superadmin" || props.role === props.selectedArea)
);

function itemMap(items) {
  return new Map((Array.isArray(items) ? items : []).filter(item => item?.name)
    .map(item => [item.name, item]));
}

function valueForEntry(item, key) {
  const value = movementDrafts.value[item.name]?.[key];
  return value === 0 || value === "0" ? "" : value ?? "";
}

function setMovementValue(name, key, value) {
  movementDraftsDirty.value = true;
  movementDrafts.value = {
    ...movementDrafts.value,
    [name]: {
      ...(movementDrafts.value[name] || {}),
      [key]: value
    }
  };
}

function setStocktakeValue(name, value) {
  stocktakeDrafts.value = { ...stocktakeDrafts.value, [name]: value };
}

function moveMonth(offset) {
  const date = new Date(`${selectedMonth.value}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  selectedMonth.value = date.toISOString().slice(0, 10);
}

function onSharedDataUpdated(event) {
  if (
    ["inventory_catalog_items", "inventory_daily_movements", "inventory_monthly_closings"]
      .includes(event.detail?.table) &&
    !savingMovement.value &&
    !savingStocktake.value
  ) {
    void loadMonthlyInventory();
  }
}

async function loadOpeningStock(periodStart, currentRequestId) {
  openingSource.value = "";
  const previousMonth = previousInventoryMonthStart(periodStart);
  if (!previousMonth) return [];
  const { data: previousMonthly, error: previousMonthlyError } = await supabase
    .from("inventory_monthly_closings")
    .select("period_start, items, submitted_by_name, submitted_at")
    .eq("area", props.selectedArea)
    .eq("period_start", previousMonth)
    .maybeSingle();
  if (previousMonthlyError) throw previousMonthlyError;
  if (currentRequestId !== requestId) return [];
  if (previousMonthly) {
    openingSource.value = `${translate("Closing")} ${previousMonth.slice(0, 7)}`;
    return previousMonthly.items || [];
  }

  const { data: previousAnchor, error: previousDailyError } = await supabase
    .from("inventory_sessions")
    .select("operational_date, area, shift, items, submitted_by_name, submitted_at, is_submitted")
    .eq("area", props.selectedArea)
    .eq("is_submitted", true)
    .in("shift", ["Opening", "Closing", "Daily"])
    .lt("operational_date", periodStart)
    .order("operational_date", { ascending: false })
    .order("submitted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (previousDailyError) throw previousDailyError;
  if (currentRequestId !== requestId) return [];
  if (!previousAnchor) return [];
  const [sessionsResult, movementsResult] = await Promise.all([
    supabase
      .from("inventory_sessions")
      .select("operational_date, area, shift, items, submitted_by_name, submitted_at, is_submitted")
      .eq("area", props.selectedArea)
      .eq("is_submitted", true)
      .in("shift", ["Opening", "Closing", "Daily"])
      .gte("operational_date", previousAnchor.operational_date)
      .lt("operational_date", periodStart)
      .order("operational_date", { ascending: true })
      .order("submitted_at", { ascending: true }),
    supabase
      .from("inventory_daily_movements")
      .select("operational_date, area, items, updated_at, updated_by_name")
      .eq("area", props.selectedArea)
      .gte("operational_date", previousAnchor.operational_date)
      .lt("operational_date", periodStart)
      .order("operational_date", { ascending: true })
  ]);
  if (sessionsResult.error) throw sessionsResult.error;
  if (movementsResult.error) throw movementsResult.error;
  if (currentRequestId !== requestId) return [];
  const history = buildInventoryHistoryRecords(
    sessionsResult.data || [],
    movementsResult.data || []
  );
  const carriedItems = history[history.length - 1]?.nextOpeningItems || [];
  openingSource.value = `${translate("Daily")} ${translate(previousAnchor.shift)} ${previousAnchor.operational_date}`;
  return carriedItems.length ? carriedItems : previousAnchor.items || [];
}

async function loadMonthlyInventory() {
  const currentRequestId = ++requestId;
  pending.value = true;
  loadError.value = "";
  statusMessage.value = "";
  try {
    const [catalogResult, movementResult, closingResult] = await Promise.all([
      supabase
        .from("inventory_catalog_items")
        .select("id, area, name, unit, sort_order")
        .eq("area", props.selectedArea)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
      supabase
        .from("inventory_daily_movements")
        .select("operational_date, area, items, updated_at, updated_by_name")
        .eq("area", props.selectedArea)
        .gte("operational_date", selectedMonth.value)
        .lte("operational_date", isCurrentMonth.value ? today.value : periodEnd.value)
        .order("operational_date", { ascending: true }),
      supabase
        .from("inventory_monthly_closings")
        .select("period_start, area, items, submitted_by_name, submitted_at")
        .eq("area", props.selectedArea)
        .eq("period_start", selectedMonth.value)
        .maybeSingle()
    ]);
    if (catalogResult.error) throw catalogResult.error;
    if (movementResult.error) throw movementResult.error;
    if (closingResult.error) throw closingResult.error;
    if (currentRequestId !== requestId) return;

    catalog.value = catalogResult.data || [];
    movementRows.value = movementResult.data || [];
    monthlyClosing.value = closingResult.data || null;
    openingItems.value = await loadOpeningStock(selectedMonth.value, currentRequestId);
    if (currentRequestId !== requestId) return;

    const todayRow = movementRows.value.find(row => row.operational_date === today.value);
    const todayItems = itemMap(todayRow?.items);
    if (!movementDraftsDirty.value) {
      movementDrafts.value = Object.fromEntries(catalog.value.map(item => {
        const saved = todayItems.get(item.name) || {};
        return [item.name, {
          in: saved.in ?? "",
          unpredicted_out: saved.unpredicted_out ?? "",
          waste: saved.waste ?? "",
          test_product: saved.test_product ?? ""
        }];
      }));
    }

    const closingByName = itemMap(monthlyClosing.value?.items);
    stocktakeDrafts.value = monthlyClosing.value
      ? Object.fromEntries(catalog.value.map(item => [
        item.name,
        closingByName.get(item.name)?.ending ?? ""
      ]))
      : {};
  } catch (error) {
    if (currentRequestId !== requestId) return;
    console.error("Gagal memuat Monthly Inventory:", error);
    loadError.value = `Monthly Inventory gagal dimuat: ${error.message}`;
  } finally {
    if (currentRequestId === requestId) pending.value = false;
  }
}

async function submitMovement() {
  if (!canSubmitMovement.value) return;
  const hasValues = Object.values(movementDrafts.value).some(draft =>
    ["in", "unpredicted_out", "waste", "test_product"].some(key =>
      Number(draft[key]) > 0
    )
  );
  if (!hasValues && !movementDraftsDirty.value) {
    loadError.value = "Isi minimal satu pergerakan stok sebelum Submit.";
    return;
  }

  savingMovement.value = true;
  loadError.value = "";
  statusMessage.value = "";
  try {
    const submittedItems = catalog.value.map(item => {
      const draft = movementDrafts.value[item.name] || {};
      return {
        name: item.name,
        in: draft.in ?? "",
        unpredicted_out: draft.unpredicted_out ?? "",
        waste: draft.waste ?? "",
        test_product: draft.test_product ?? ""
      };
    });
    const { data, error } = await supabase.rpc("submit_monthly_inventory_movement", {
      p_operational_date: today.value,
      p_area: props.selectedArea,
      p_items: submittedItems
    });
    if (error) throw error;
    if (!data || data.operational_date !== today.value || data.area !== props.selectedArea) {
      throw new Error("Respons pergerakan inventory bulanan tidak valid.");
    }
    movementDraftsDirty.value = false;
    emit("submitted");
    await loadMonthlyInventory();
    statusMessage.value = "Pergerakan stok berhasil disubmit.";
  } catch (error) {
    console.error("Gagal menyimpan pergerakan Monthly Inventory:", error);
    loadError.value = `Gagal Submit pergerakan stok: ${error.message}`;
  } finally {
    savingMovement.value = false;
  }
}

async function submitStocktake() {
  if (!canSubmitStocktake.value) return;
  const items = monthlyItems.value.map(item => {
    const ending = stocktakeDrafts.value[item.name] ?? item.ending;
    return { ...item, ending: ending === "" ? "" : Number(ending) };
  });
  if (items.some(item => item.ending === "" || !Number.isFinite(item.ending) || item.ending < 0)) {
    loadError.value = "Isi stok fisik dengan angka nol atau lebih untuk semua barang.";
    return;
  }

  savingStocktake.value = true;
  loadError.value = "";
  statusMessage.value = "";
  try {
    const { error } = await supabase
      .from("inventory_monthly_closings")
      .insert({
        period_start: selectedMonth.value,
        area: props.selectedArea,
        items,
        submitted_by: props.user.id,
        submitted_by_name: props.user.user_metadata?.full_name ||
          props.user.user_metadata?.name || props.user.email
      });
    if (error) throw error;
    emit("submitted");
    await loadMonthlyInventory();
    statusMessage.value = "Stok opname bulanan berhasil disubmit.";
  } catch (error) {
    console.error("Gagal menyimpan stok opname bulanan:", error);
    loadError.value = `Gagal Submit stok opname: ${error.message}`;
  } finally {
    savingStocktake.value = false;
  }
}

watch(() => props.selectedArea, () => {
  movementDraftsDirty.value = false;
  void loadMonthlyInventory();
});
watch(selectedMonth, () => {
  movementDraftsDirty.value = false;
  void loadMonthlyInventory();
});

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  todayTimer = window.setInterval(() => {
    const nextToday = todayJakarta();
    if (nextToday !== today.value) {
      today.value = nextToday;
      selectedMonth.value = inventoryMonthStart(nextToday);
      void loadMonthlyInventory();
    }
  }, 30_000);
  void loadMonthlyInventory();
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  if (todayTimer) window.clearInterval(todayTimer);
});
</script>

<template>
  <section class="page-section monthly-inventory-page">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("INVENTORY BULANAN") }}</p>
        <h1>{{ translate("Monthly Inventory") }} {{ translate(areaLabels[selectedArea]) }}</h1>
        <p class="muted">{{ monthLabel }} · {{ selectedMonth }} – {{ periodEnd }} · {{ translate("Asia/Jakarta") }}</p>
      </div>
      <button
        class="primary-button"
        type="button"
        :disabled="!canSubmitMovement"
        @click="submitMovement"
      >
        {{ savingMovement ? translate("Menyimpan...") : translate("Submit") }}
      </button>
    </div>

    <div v-if="canSelectArea" class="area-tabs" role="group" :aria-label="translate('Pilih area inventory')">
      <button
        v-for="area in areas"
        :key="area"
        type="button"
        :class="{ active: selectedArea === area }"
        @click="emit('area-change', area)"
      >
        {{ translate(areaLabels[area]) }}
      </button>
    </div>

    <section class="card monthly-inventory-toolbar">
      <strong>{{ monthLabel }}</strong>
      <div>
        <button class="secondary-button" type="button" :disabled="pending" @click="moveMonth(-1)">
          {{ translate("Bulan sebelumnya") }}
        </button>
        <button class="secondary-button" type="button" :disabled="pending || isCurrentMonth" @click="moveMonth(1)">
          {{ translate("Bulan berikutnya") }}
        </button>
      </div>
    </section>

    <p v-if="openingSource" class="notice">
      {{ translate("Opening otomatis dari") }} {{ openingSource }}.
    </p>
    <p v-else class="notice warning">
      {{ translate("Stok awal bulan belum memiliki closing sebelumnya; stok awal ditampilkan sebagai nol.") }}
    </p>
    <p v-if="!isCurrentMonth" class="notice">{{ translate("Bulan lampau hanya dapat dilihat.") }}</p>
    <p v-if="monthlyClosing" class="notice">
      {{ translate("Stok opname disubmit oleh") }} {{ monthlyClosing.submitted_by_name }}
      · {{ new Date(monthlyClosing.submitted_at).toLocaleString(language === "en" ? "en-US" : "id-ID") }}
    </p>
    <p v-if="statusMessage" class="notice">{{ translate(statusMessage) }}</p>
    <p v-if="loadError" class="notice warning" role="alert">{{ translate(loadError) }}</p>
    <p v-if="pending" class="muted">{{ translate("Memuat inventory...") }}</p>

    <section v-else class="card monthly-inventory-card">
      <div class="card-heading">
        <div>
          <h2>{{ translate("Ringkasan stok bulan ini") }}</h2>
          <p class="muted">{{ translate("Out resep terakumulasi otomatis dari seluruh transaksi pada bulan ini.") }}</p>
        </div>
        <span>{{ monthlyItems.length }} {{ translate("barang") }}</span>
      </div>
      <div class="table-scroll">
        <table class="inventory-table">
          <thead>
            <tr>
              <th>{{ translate("Nama Barang") }}</th>
              <th>{{ translate("Stock Awal") }}</th>
              <th>{{ translate("In Bulan Ini") }}</th>
              <th>{{ translate("Out Resep Bulan Ini") }}</th>
              <th>{{ translate("Out (Unpredicted)") }}</th>
              <th>{{ translate("Waste") }}</th>
              <th>{{ translate("Test Product") }}</th>
              <th>{{ translate("Perkiraan Stock Akhir") }}</th>
              <th v-if="monthlyClosing">{{ translate("Stock Fisik Closing") }}</th>
              <th v-if="monthlyClosing">{{ translate("Selisih") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in monthlyItems" :key="item.name">
              <td>{{ item.name }}<small v-if="item.unit" class="unit-label">{{ item.unit }}</small></td>
              <td>{{ item.opening }}</td>
              <td>{{ item.in }}</td>
              <td>{{ item.out }}</td>
              <td>{{ item.unpredicted_out }}</td>
              <td>{{ item.waste }}</td>
              <td>{{ item.test_product }}</td>
              <td>{{ item.ending }}</td>
              <td v-if="monthlyClosing">
                {{ itemMap(monthlyClosing.items).get(item.name)?.ending ?? "—" }}
              </td>
              <td v-if="monthlyClosing">
                {{
                  formatSignedVariance(
                    Number(itemMap(monthlyClosing.items).get(item.name)?.ending) - Number(item.ending)
                  ) || "0"
                }}
              </td>
            </tr>
            <tr v-if="!monthlyItems.length">
              <td :colspan="monthlyClosing ? 10 : 8" class="empty-cell">
                {{ translate("Katalog area ini belum memiliki barang.") }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="!monthlyClosing && isCurrentMonth" class="card monthly-inventory-card">
      <div class="card-heading">
        <div>
          <h2>{{ translate("Submit pergerakan stok hari ini") }}</h2>
          <p class="muted">{{ translate("Isi barang masuk, pemakaian tambahan, waste, atau test product. Out resep otomatis dari Kasir.") }}</p>
        </div>
        <button class="primary-button" type="button" :disabled="!canSubmitMovement" @click="submitMovement">
          {{ savingMovement ? translate("Menyimpan...") : translate("Submit") }}
        </button>
      </div>
      <div class="table-scroll">
        <table class="inventory-table">
          <thead>
            <tr>
              <th>{{ translate("Nama Barang") }}</th>
              <th>{{ translate("In hari ini") }}</th>
              <th>{{ translate("Out (Unpredicted)") }}</th>
              <th>{{ translate("Waste") }}</th>
              <th>{{ translate("Test Product") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in monthlyItems" :key="item.name">
              <td>{{ item.name }}<small v-if="item.unit" class="unit-label">{{ item.unit }}</small></td>
              <td v-for="key in ['in', 'unpredicted_out', 'waste', 'test_product']" :key="key">
                <input
                  type="number"
                  min="0"
                  step="any"
                  :aria-label="`${translate(key)} ${item.name}`"
                  :value="valueForEntry(item, key)"
                  :disabled="!canSubmitMovement"
                  @input="setMovementValue(item.name, key, $event.target.value)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="isCurrentMonth && !monthlyClosing" class="card monthly-inventory-card">
      <div class="card-heading">
        <div>
          <h2>{{ translate("Stok opname akhir bulan") }}</h2>
          <p class="muted">
            {{ isClosingDay
              ? translate("Auto-fill menggunakan perkiraan stock akhir. Koreksi sesuai stok fisik sebelum Submit.")
              : translate("Submit stok opname tersedia pada hari terakhir bulan.") }}
          </p>
        </div>
        <button class="primary-button" type="button" :disabled="!canSubmitStocktake" @click="submitStocktake">
          {{ savingStocktake ? translate("Menyimpan...") : translate("Submit") }}
        </button>
      </div>
      <div class="table-scroll">
        <table class="inventory-table">
          <thead>
            <tr>
              <th>{{ translate("Nama Barang") }}</th>
              <th>{{ translate("Perkiraan Stock Akhir") }}</th>
              <th>{{ translate("Stok Fisik") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in monthlyItems" :key="item.name">
              <td>{{ item.name }}<small v-if="item.unit" class="unit-label">{{ item.unit }}</small></td>
              <td>{{ item.ending }}</td>
              <td>
                <input
                  type="number"
                  min="0"
                  step="any"
                  :aria-label="`${translate('Stok Fisik')} ${item.name}`"
                  :value="stocktakeDrafts[item.name] ?? item.ending"
                  :disabled="!canSubmitStocktake"
                  @input="setStocktakeValue(item.name, $event.target.value)"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<style scoped>
.monthly-inventory-page { display: grid; gap: 16px; }
.monthly-inventory-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.monthly-inventory-toolbar > div { display: flex; gap: 8px; }
.monthly-inventory-card { display: grid; gap: 14px; }
.monthly-inventory-card .card-heading { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.monthly-inventory-card .card-heading h2 { margin: 0 0 5px; font-size: 16px; }
.monthly-inventory-card .card-heading p { margin: 0; }
.monthly-inventory-card input { width: 100%; min-width: 90px; min-height: 36px; padding: 6px 8px; border: 1px solid #d7e3e1; border-radius: 8px; }
.monthly-inventory-card td small { display: block; color: #64746f; font-size: 11px; }
@media (max-width: 640px) {
  .monthly-inventory-toolbar, .monthly-inventory-card .card-heading { align-items: stretch; flex-direction: column; }
  .monthly-inventory-toolbar > div { justify-content: space-between; }
}
</style>
