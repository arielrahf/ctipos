<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import {
  applyInventoryEdit,
  calcStockEnding,
  createInventoryItems,
  formatSignedVariance,
  getInventoryShiftAccess,
  inventoryColumns,
  jakartaMinuteOfDay,
  previousISODate,
  todayJakarta
} from "../domain/inventory.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  selectedArea: { type: String, required: true },
  areas: { type: Array, required: true },
  areaLabels: { type: Object, required: true },
  canSelectArea: { type: Boolean, required: true },
  isTester: { type: Boolean, required: true }
});
const emit = defineEmits(["area-change", "submitted"]);

const selectedDate = ref(
  props.isTester
    ? localStorage.getItem("diw_v02_inventory_operational_date") || todayJakarta()
    : todayJakarta()
);
const selectedShift = ref("Opening");
const catalog = ref([]);
const items = ref([]);
const previousItems = ref([]);
const scheduleByDate = ref({});
const closingSubmitted = ref(false);
const submittedAt = ref("");
const submittedBy = ref("");
const pending = ref(false);
const saving = ref(false);
const statusMessage = ref("");
const loadError = ref("");
let loadRequestId = 0;

const shiftsAccess = computed(() => getInventoryShiftAccess({
  role: props.role,
  date: selectedDate.value,
  minute: jakartaMinuteOfDay(),
  scheduledShift: scheduleByDate.value[selectedDate.value] || null,
  previousDate: previousISODate(selectedDate.value),
  previousShift: scheduleByDate.value[previousISODate(selectedDate.value)] || null,
  closingSubmitted: closingSubmitted.value
}));
const columns = computed(() => inventoryColumns(props.selectedArea, selectedShift.value));
const isReadOnly = computed(() =>
  !props.isTester &&
  (!isOperationalDate.value ||
    shiftsAccess.value.shifts.length === 0 ||
    !shiftsAccess.value.shifts.includes(selectedShift.value))
);
const isOperationalDate = computed(() => {
  if (props.isTester) return true;
  const today = todayJakarta();
  if (selectedDate.value === today) return true;
  return selectedDate.value === previousISODate(today) &&
    ["waiter", "barista"].includes(props.role) &&
    scheduleByDate.value[selectedDate.value] === "E" &&
    jakartaMinuteOfDay() <= 60;
});
const canSubmit = computed(() =>
  !isReadOnly.value &&
  Boolean(selectedShift.value) &&
  !saving.value &&
  catalog.value.length > 0
);
const localKey = computed(() => props.isTester ? "diw_v02_testing" : "diw_v02");
const dateLabel = computed(() => selectedDate.value);

function normalizeScheduleName(value) {
  return String(value || "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
}

function scheduleIdentity(value) {
  const normalized = normalizeScheduleName(value);
  return new Map([
    ["risky", "riki"],
    ["candra", "chandra"],
    ["rizky b", "rizki"],
    ["hazriel", "ariel"]
  ]).get(normalized) || normalized;
}

function localDatabase() {
  const raw = localStorage.getItem(localKey.value);
  if (!raw) return { records: [] };
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.records)) {
    throw new Error("Penyimpanan lokal inventory tidak valid.");
  }
  return parsed;
}

function saveLocalRecord(day) {
  const db = localDatabase();
  const index = db.records.findIndex(record =>
    record.date === day.date && (record.area || "waiter") === day.area
  );
  if (index >= 0) db.records[index] = day;
  else db.records.push(day);
  localStorage.setItem(localKey.value, JSON.stringify(db));
}

function getLocalRecord(date, area) {
  return localDatabase().records.find(record =>
    record.date === date && (record.area || "waiter") === area
  ) || null;
}

function makeDay({ date, area, remoteSessions = [], movement = null, local = null }) {
  const opening = remoteSessions.find(row => row.shift === "Opening" && row.is_submitted);
  const closing = remoteSessions.find(row => row.shift === "Closing" && row.is_submitted);
  const latest = [...remoteSessions].sort((a, b) =>
    String(b.submitted_at || "").localeCompare(String(a.submitted_at || ""))
  )[0];
  const baseItems = closing?.items || movement?.items || latest?.items || local?.items || [];
  const currentItems = createInventoryItems(catalog.value, baseItems, previousItems.value);
  const localIsDraft = local && !closing;
  const finalItems = localIsDraft
    ? createInventoryItems(catalog.value, local.items || [], opening?.items || currentItems)
    : currentItems;
  const day = {
    type: "daily",
    date,
    area,
    items: finalItems,
    openingItems: opening?.items || local?.openingItems || [],
    closingItems: closing?.items || local?.closingItems || [],
    openingBy: opening?.submitted_by_name || local?.openingBy || "",
    closingBy: closing?.submitted_by_name || local?.closingBy || "",
    openingSubmittedAt: opening?.submitted_at || local?.openingSubmittedAt || "",
    closingSubmittedAt: closing?.submitted_at || local?.closingSubmittedAt || "",
    middleItems: movement?.items || local?.middleItems || [],
    middleUpdatedAt: movement?.updated_at || local?.middleUpdatedAt || ""
  };
  if (movement?.items && !closing) {
    const movementByName = new Map(movement.items.map(item => [item.name, item]));
    day.items = day.items.map(item => ({ ...item, ...(movementByName.get(item.name) || {}) }));
  }
  return day;
}

async function loadSchedules(date) {
  const previousDate = previousISODate(date);
  const dates = [date, previousDate];
  const results = {};
  if (props.isTester) {
    const raw = localStorage.getItem("diw_v02_testing_schedules");
    const schedules = raw ? JSON.parse(raw) : [];
    for (const scheduleDate of dates) {
      const schedule = schedules
        .filter(row => row.week_start <= scheduleDate && row.week_end >= scheduleDate)
        .sort((a, b) => b.week_start.localeCompare(a.week_start))[0];
      results[scheduleDate] = findCurrentUserShift(schedule, scheduleDate);
    }
  } else {
    for (const scheduleDate of dates) {
      const { data, error } = await supabase
        .from("work_schedules")
        .select("week_start, week_end, schedule")
        .lte("week_start", scheduleDate)
        .gte("week_end", scheduleDate)
        .order("week_start", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      results[scheduleDate] = findCurrentUserShift(data, scheduleDate);
    }
  }
  scheduleByDate.value = results;
}

function findCurrentUserShift(scheduleRow, date) {
  if (!scheduleRow) return null;
  const divisions = { waiter: "server", kitchen: "kitchen", barista: "barista" };
  const expectedDivision = divisions[props.role] || "";
  const displayName = props.user.user_metadata?.full_name ||
    props.user.user_metadata?.name || "";
  const employee = scheduleRow.schedule?.employees?.find(person =>
    scheduleIdentity(person.name) === scheduleIdentity(displayName) &&
    (!expectedDivision || normalizeScheduleName(person.division) === expectedDivision)
  );
  return employee?.shifts?.[date] || null;
}

async function loadInventory() {
  const requestId = ++loadRequestId;
  pending.value = true;
  loadError.value = "";
  statusMessage.value = "";
  try {
    await loadSchedules(selectedDate.value);
    const currentDate = todayJakarta();
    const graceDate = previousISODate(currentDate);
    if (
      !props.isTester &&
      ["waiter", "barista"].includes(props.role) &&
      selectedDate.value === currentDate &&
      scheduleByDate.value[graceDate] === "E" &&
      jakartaMinuteOfDay() <= 60 &&
      scheduleByDate.value[currentDate] !== "OFF"
    ) {
      selectedDate.value = graceDate;
      await loadSchedules(graceDate);
    }

    if (props.isTester && localStorage.getItem("diw_v02_testing_catalog")) {
      const localCatalog = JSON.parse(localStorage.getItem("diw_v02_testing_catalog"));
      catalog.value = localCatalog[props.selectedArea] || [];
    } else {
      const { data, error } = await supabase
        .from("inventory_catalog_items")
        .select("id, area, name, unit, sort_order")
        .eq("area", props.selectedArea)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true });
      if (error) throw error;
      catalog.value = data || [];
    }

    let remoteSessions = [];
    let movement = null;
    if (!props.isTester) {
      const { data: sessionData, error: sessionError } = await supabase
        .from("inventory_sessions")
        .select("operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted")
        .eq("area", props.selectedArea)
        .eq("operational_date", selectedDate.value)
        .eq("is_submitted", true)
        .order("submitted_at", { ascending: false });
      if (sessionError) throw sessionError;
      remoteSessions = sessionData || [];

      const { data: movementData, error: movementError } = await supabase
        .from("inventory_daily_movements")
        .select("operational_date, area, items, updated_at")
        .eq("area", props.selectedArea)
        .eq("operational_date", selectedDate.value)
        .maybeSingle();
      if (movementError) throw movementError;
      movement = movementData;

      const { data: previousData, error: previousError } = await supabase
        .from("inventory_sessions")
        .select("items")
        .eq("area", props.selectedArea)
        .eq("shift", "Closing")
        .eq("is_submitted", true)
        .lt("operational_date", selectedDate.value)
        .order("operational_date", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (previousError) throw previousError;
      previousItems.value = previousData?.items || [];
    } else {
      const previousLocalClosing = localDatabase().records
        .filter(record =>
          (record.area || "waiter") === props.selectedArea &&
          record.date < selectedDate.value &&
          record.closingSubmittedAt &&
          new Date(`${record.date}T00:00:00Z`).getUTCDay() !== 0
        )
        .sort((a, b) => b.date.localeCompare(a.date))[0];
      previousItems.value = previousLocalClosing?.closingItems || previousLocalClosing?.items || [];
    }

    if (requestId !== loadRequestId) return;
    const local = getLocalRecord(selectedDate.value, props.selectedArea);
    const day = makeDay({
      date: selectedDate.value,
      area: props.selectedArea,
      remoteSessions,
      movement,
      local
    });
    items.value = day.items;
    closingSubmitted.value = Boolean(day.closingSubmittedAt);
    submittedAt.value = selectedShift.value === "Opening"
      ? day.openingSubmittedAt
      : selectedShift.value === "Closing"
        ? day.closingSubmittedAt
        : day.middleUpdatedAt;
    submittedBy.value = selectedShift.value === "Opening"
      ? day.openingBy
      : selectedShift.value === "Closing"
        ? day.closingBy
        : "";

    if (!selectedShift.value || !shiftsAccess.value.shifts.includes(selectedShift.value)) {
      selectedShift.value = shiftsAccess.value.shifts[0] || "Opening";
    }
  } catch (error) {
    console.error("Gagal memuat Daily Inventory:", error);
    loadError.value = `Daily Inventory gagal dimuat: ${error.message}`;
  } finally {
    if (requestId === loadRequestId) pending.value = false;
  }
}

function currentDay() {
  const local = getLocalRecord(selectedDate.value, props.selectedArea);
  return {
    ...(local || {}),
    type: "daily",
    date: selectedDate.value,
    area: props.selectedArea,
    items: items.value.map(item => ({ ...item }))
  };
}

function persistDraft() {
  try {
    saveLocalRecord(currentDay());
    statusMessage.value = "Perubahan tersimpan sebagai draft di browser ini.";
  } catch (error) {
    console.error("Gagal menyimpan draft inventory:", error);
    loadError.value = `Draft gagal disimpan: ${error.message}`;
  }
}

function isToken(item) {
  return /token/i.test(item.name);
}

function editItem(index, field, value) {
  const item = items.value[index];
  applyInventoryEdit(item, field, value, {
    area: props.selectedArea,
    shift: selectedShift.value,
    isToken: isToken(item)
  });
  items.value = [...items.value];
  persistDraft();
}

function autoFill() {
  if (selectedShift.value !== "Closing") {
    statusMessage.value = "Auto Fill Stock Akhir hanya tersedia di Closing.";
    return;
  }
  if (props.selectedArea === "barista") {
    statusMessage.value = "Stock Akhir Barista harus diisi dari hasil timbang fisik.";
    return;
  }
  for (const item of items.value) {
    if (isToken(item)) {
      if (item.ending === "" || item.ending == null) {
        item.in = "";
        item.out = "";
      } else {
        const movement = Number(item.ending) - (Number(item.opening) || 0);
        item.in = Math.max(0, movement);
        item.out = Math.max(0, -movement);
      }
    } else {
      item.ending = calcStockEnding(item);
    }
  }
  items.value = [...items.value];
  persistDraft();
}

function copyPrevious() {
  if (!previousItems.value.length) {
    statusMessage.value = "Belum ada Closing dari hari sebelumnya.";
    return;
  }
  const previousByName = new Map(previousItems.value.map(item => [item.name, item]));
  items.value = items.value.map(item => {
    if (isToken(item)) return item;
    return { ...item, opening: previousByName.get(item.name)?.ending ?? item.opening };
  });
  persistDraft();
}

function validateOperationalDate() {
  if (isOperationalDate.value) return true;
  loadError.value = "Tanggal inventory harus tanggal operasional hari ini.";
  return false;
}

async function submitInventory() {
  if (saving.value || !canSubmit.value) return;
  if (!validateOperationalDate()) return;
  if (!shiftsAccess.value.shifts.includes(selectedShift.value)) {
    loadError.value = shiftsAccess.value.message || "Shift ini tidak dapat diisi saat ini.";
    return;
  }
  saving.value = true;
  loadError.value = "";
  try {
    const savedAt = new Date().toISOString();
    if (selectedShift.value === "Middle") {
      if (!props.isTester) {
        const { error } = await supabase
          .from("inventory_daily_movements")
          .upsert({
            operational_date: selectedDate.value,
            area: props.selectedArea,
            items: items.value.map(item => {
              const movement = { name: item.name, in: item.in ?? "", out: item.out ?? "" };
              if (props.selectedArea !== "barista") {
                movement.spoiled = item.spoiled ?? "";
                movement.note = item.note ?? "";
              }
              return movement;
            }),
            updated_by: props.user.id,
            updated_by_name: props.user.user_metadata?.full_name ||
              props.user.user_metadata?.name || props.user.email
          }, { onConflict: "operational_date,area" });
        if (error) throw error;
      }
      const day = currentDay();
      day.middleItems = items.value.map(item => ({ ...item }));
      day.middleUpdatedAt = savedAt;
      saveLocalRecord(day);
    } else {
      if (!props.isTester) {
        const { error } = await supabase
          .from("inventory_sessions")
          .upsert({
            operational_date: selectedDate.value,
            area: props.selectedArea,
            shift: selectedShift.value,
            submitted_by: props.user.id,
            submitted_by_name: props.user.user_metadata?.full_name ||
              props.user.user_metadata?.name || props.user.email,
            items: items.value.map(item => ({ ...item })),
            is_submitted: true
          }, { onConflict: "operational_date,area,shift" });
        if (error) throw error;
      }
      const day = currentDay();
      const submittedByName = props.user.user_metadata?.full_name ||
        props.user.user_metadata?.name || props.user.email || "Pengguna";
      if (selectedShift.value === "Opening") {
        day.openingItems = items.value.map(item => ({ ...item }));
        day.openingBy = submittedByName;
        day.openingRole = props.role;
        day.openingSubmittedAt = savedAt;
      } else {
        day.closingItems = items.value.map(item => ({ ...item }));
        day.closingBy = submittedByName;
        day.closingRole = props.role;
        day.closingSubmittedAt = savedAt;
      }
      saveLocalRecord(day);
    }
    statusMessage.value = `${selectedShift.value} berhasil disimpan.`;
    submittedAt.value = savedAt;
    submittedBy.value = props.user.user_metadata?.full_name ||
      props.user.user_metadata?.name || props.user.email || "Pengguna";
    if (selectedShift.value === "Closing") closingSubmitted.value = true;
    emit("submitted");
    await loadInventory();
  } catch (error) {
    console.error("Gagal menyimpan Daily Inventory:", error);
    loadError.value = `Gagal menyimpan inventory: ${error.message}`;
  } finally {
    saving.value = false;
  }
}

function onDateChange() {
  selectedDate.value = selectedDate.value || todayJakarta();
  void loadInventory();
}

function onSharedDataUpdated(event) {
  if (props.isTester) return;
  const table = event.detail?.table;
  if (["inventory_catalog_items", "inventory_sessions", "inventory_daily_movements", "work_schedules"].includes(table)) {
    void loadInventory();
  }
}

watch(
  () => [props.selectedArea, props.role, props.user.id],
  () => void loadInventory()
);
watch(selectedDate, date => {
  if (props.isTester) localStorage.setItem("diw_v02_inventory_operational_date", date);
});
watch(selectedShift, () => {
  const day = getLocalRecord(selectedDate.value, props.selectedArea);
  submittedAt.value = selectedShift.value === "Opening"
    ? day?.openingSubmittedAt || ""
    : selectedShift.value === "Closing"
      ? day?.closingSubmittedAt || ""
      : day?.middleUpdatedAt || "";
  submittedBy.value = selectedShift.value === "Opening"
    ? day?.openingBy || ""
    : selectedShift.value === "Closing"
      ? day?.closingBy || ""
      : "";
});

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadInventory();
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="page-section">
    <div class="section-heading">
      <div>
        <p class="eyebrow">OPERASIONAL HARIAN</p>
        <h1>Daily Inventory {{ areaLabels[selectedArea] }}</h1>
        <p class="muted">{{ dateLabel }} · zona waktu Asia/Jakarta</p>
      </div>
      <button class="primary-button" type="button" :disabled="!canSubmit" @click="submitInventory">
        {{ saving ? "Menyimpan..." : `Submit ${selectedShift}` }}
      </button>
    </div>

    <div v-if="canSelectArea" class="area-tabs" role="group" aria-label="Pilih area inventory">
      <button
        v-for="area in areas"
        :key="area"
        type="button"
        :class="{ active: selectedArea === area }"
        @click="emit('area-change', area)"
      >
        {{ areaLabels[area] }}
      </button>
    </div>

    <section class="card inventory-controls">
      <label>
        Tanggal operasional
        <input v-model="selectedDate" type="date" :disabled="!isTester" @change="onDateChange" />
      </label>
      <label>
        Shift
        <select v-model="selectedShift" :disabled="!shiftsAccess.shifts.length">
          <option v-for="shift in shiftsAccess.shifts" :key="shift" :value="shift">{{ shift }}</option>
          <option v-if="!shiftsAccess.shifts.length" value="Opening">Tidak tersedia</option>
        </select>
      </label>
      <button class="secondary-button" type="button" :disabled="pending" @click="copyPrevious">
        Ambil Closing sebelumnya
      </button>
      <button
        v-if="selectedShift === 'Closing' && selectedArea !== 'barista'"
        class="secondary-button"
        type="button"
        :disabled="isReadOnly"
        @click="autoFill"
      >
        Auto Fill Stock Akhir
      </button>
    </section>

    <p v-if="shiftsAccess.message" class="notice warning">{{ shiftsAccess.message }}</p>
    <p v-if="isTester" class="notice">
      Mode Testing: draft dan submit hanya disimpan di browser ini; tidak mengubah inventory Supabase.
    </p>
    <p v-if="submittedAt" class="muted submit-meta">
      Terakhir disimpan {{ submittedBy ? `oleh ${submittedBy} · ` : "" }}{{ new Date(submittedAt).toLocaleString("id-ID") }}
    </p>
    <p v-if="statusMessage" class="notice">{{ statusMessage }}</p>
    <p v-if="loadError" class="notice error" role="alert">{{ loadError }}</p>
    <p v-if="pending" class="muted">Memuat inventory...</p>

    <section v-else class="card inventory-card">
      <div class="table-scroll">
        <table class="inventory-table">
          <thead>
            <tr>
              <th v-for="column in columns" :key="column.key">{{ column.label }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(item, index) in items" :key="item.name">
              <td v-for="column in columns" :key="column.key">
                <span v-if="column.key === 'name'">
                  {{ item.name }}
                  <small v-if="catalog.find(row => row.name === item.name)?.unit" class="unit-label">
                    {{ catalog.find(row => row.name === item.name)?.unit }}
                  </small>
                </span>
                <span v-else-if="selectedArea === 'barista' && selectedShift === 'Closing' && column.key === 'spoiled'">
                  {{ formatSignedVariance(item.spoiled) || "—" }}
                </span>
                <input
                  v-else-if="column.key === 'note' || column.key === 'order'"
                  :value="item[column.key]"
                  :aria-label="`${column.label} ${item.name}`"
                  :disabled="isReadOnly || (isToken(item) && ['in', 'out', 'spoiled'].includes(column.key))"
                  @input="editItem(index, column.key, $event.target.value)"
                />
                <input
                  v-else
                  :value="Number(item[column.key]) === 0 ? '' : item[column.key]"
                  type="number"
                  min="0"
                  step="any"
                  :aria-label="`${column.label} ${item.name}`"
                  :disabled="isReadOnly || (selectedShift === 'Closing' && column.key === 'opening') || (selectedShift === 'Opening' && column.key === 'ending') || (selectedArea === 'barista' && selectedShift === 'Closing' && column.key === 'spoiled') || (isToken(item) && ['in', 'out', 'spoiled'].includes(column.key))"
                  @input="editItem(index, column.key, $event.target.value)"
                />
              </td>
            </tr>
            <tr v-if="!items.length">
              <td :colspan="columns.length" class="empty-cell">
                Katalog area ini belum memiliki barang.
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted inventory-footnote">
        {{ items.length }} barang · draft tersimpan otomatis di browser sebelum disubmit.
      </p>
    </section>
  </section>
</template>
