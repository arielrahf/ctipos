<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import {
  applyInventoryEdit,
  buildInventoryHistoryRecords,
  calcStockEnding,
  createInventoryItems,
  filterInventoryItemEntries,
  formatSignedVariance,
  getInventoryShiftAccess,
  inventoryColumns,
  mergeInventoryRecipeOutAfterClosing,
  mergeInventoryOpeningStock,
  mergeInventoryDraftItems,
  jakartaMinuteOfDay,
  normalizeInventoryColumnLayout,
  orderInventoryColumns,
  previousISODate,
  todayJakarta
} from "../domain/inventory.js";
import { findScheduleEmployee } from "../domain/scheduleIdentity.js";
import {
  getInventoryStagesForShift,
  isOutletClosedDate
} from "../domain/scheduleSettings.js";
import { recipeOutIsLocked } from "../domain/recipes.js";
import {
  createInventoryRecipeUsageSet,
  isInventoryRecipeUsed
} from "../domain/inventoryRecipeUsage.js";
import { language, translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";
import { getInventoryCatalogManagedAreas } from "../domain/inventoryCatalogPermissions.js";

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
const emit = defineEmits(["area-change", "submitted"]);

const selectedDate = ref(
  props.isTester
    ? localStorage.getItem("diw_v02_inventory_operational_date") || todayJakarta()
    : todayJakarta()
);
const currentMinute = ref(jakartaMinuteOfDay());
const selectedShift = ref("Opening");
const catalog = ref([]);
const recipeUsedItems = ref(new Set());
const recipeUsageError = ref("");
const items = ref([]);
const previousItems = ref([]);
const columnLayout = ref([]);
const recipeOutApplied = ref({});
const newColumnLabel = ref("");
const newColumnType = ref("text");
const columnSaving = ref(false);
const baristaSearchQuery = ref("");
const baristaNewItemUnit = ref("");
const baristaItemSaving = ref(false);
const scheduleByDate = ref({});
const closingSubmitted = ref(false);
const submittedAt = ref("");
const submittedBy = ref("");
const pending = ref(false);
const saving = ref(false);
const statusMessage = ref("");
const loadError = ref("");
watchForToast(loadError);
let loadRequestId = 0;
let shiftWindowTimer;

const shiftsAccess = computed(() => getInventoryShiftAccess({
  role: props.role,
  date: selectedDate.value,
  minute: currentMinute.value,
  scheduledShift: scheduleByDate.value[selectedDate.value] || null,
  previousDate: previousISODate(selectedDate.value),
  previousShift: scheduleByDate.value[previousISODate(selectedDate.value)] || null,
  closingSubmitted: closingSubmitted.value,
  scheduleSettings: props.scheduleSettings
}));
const customColumns = computed(() => columnLayout.value.filter(column => column.custom));
const canManageColumns = computed(() => props.role !== "tester" && props.selectedArea !== "barista");
const canAddBaristaCatalogItem = computed(() =>
  !props.isTester &&
  props.selectedArea === "barista" &&
  getInventoryCatalogManagedAreas(props.role, [props.selectedArea]).includes(props.selectedArea)
);
const baristaSearchName = computed(() => baristaSearchQuery.value.trim());
const baristaSearchHasExactMatch = computed(() => {
  const searchName = baristaSearchName.value.toLocaleLowerCase("id-ID");
  return Boolean(searchName) && catalog.value.some(item =>
    String(item.name || "").trim().toLocaleLowerCase("id-ID") === searchName
  );
});
const showBaristaAddItem = computed(() =>
  canAddBaristaCatalogItem.value &&
  Boolean(baristaSearchName.value) &&
  !baristaSearchHasExactMatch.value
);
const visibleItemEntries = computed(() => filterInventoryItemEntries(
  items.value,
  props.selectedArea === "barista" ? baristaSearchQuery.value : ""
));
const columns = computed(() => {
  const builtIn = inventoryColumns(props.selectedArea, selectedShift.value);
  return orderInventoryColumns(
    [...builtIn, ...customColumns.value],
    columnLayout.value.map(column => column.key)
  );
});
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
    ["waiter", "barista", "kitchen"].includes(props.role) &&
    getInventoryStagesForShift(
      props.role,
      scheduleByDate.value[selectedDate.value],
      props.scheduleSettings
    ).includes("Closing") &&
    currentMinute.value === 0;
});
const canSubmit = computed(() =>
  !isReadOnly.value &&
  Boolean(selectedShift.value) &&
  !saving.value &&
  catalog.value.length > 0
);
const localKey = computed(() => props.isTester ? "diw_v02_testing" : "diw_v02");
const dateLabel = computed(() => selectedDate.value);
async function loadColumnLayout() {
  const { data, error } = await supabase
    .from("inventory_area_columns")
    .select("columns")
    .eq("area", props.selectedArea)
    .maybeSingle();
  if (error) throw error;
  const savedColumns = data?.columns || [];
  columnLayout.value = normalizeInventoryColumnLayout(props.selectedArea, savedColumns);
}

async function saveColumnLayout(nextLayout) {
  if (!canManageColumns.value) {
    loadError.value = "Mode Testing hanya dapat melihat tata kolom bersama.";
    return false;
  }
  columnSaving.value = true;
  loadError.value = "";
  try {
    const { error } = await supabase
      .from("inventory_area_columns")
      .upsert({
        area: props.selectedArea,
        columns: nextLayout,
        updated_by: props.user.id
      }, { onConflict: "outlet_id,area" });
    if (error) throw error;
    columnLayout.value = nextLayout;
    return true;
  } catch (error) {
    console.error("Gagal menyimpan susunan kolom inventory:", error);
    loadError.value = `Gagal menyimpan susunan kolom: ${error.message}`;
    return false;
  } finally {
    columnSaving.value = false;
  }
}

function ensureCustomFields(rows) {
  return rows.map(item => {
    const result = { ...item };
    for (const column of customColumns.value) {
      if (result[column.key] === undefined || result[column.key] === null) {
        result[column.key] = "";
      }
    }
    return result;
  });
}

function cleanRemovedCustomFields(rows) {
  const activeKeys = new Set(customColumns.value.map(column => column.key));
  return rows.map(item => {
    const result = { ...item };
    for (const key of Object.keys(result)) {
      if (/^custom_[0-9a-f-]{36}$/i.test(key) && !activeKeys.has(key)) {
        delete result[key];
      }
    }
    return result;
  });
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
  const movementUpdatedAt = Date.parse(movement?.updated_at || "");
  const latestSubmittedAt = Date.parse(latest?.submitted_at || "");
  const movementIsNewerThanSubmission = !latest ||
    !Number.isFinite(latestSubmittedAt) ||
    (Number.isFinite(movementUpdatedAt) && movementUpdatedAt > latestSubmittedAt);
  const baseItems = closing?.items ||
    (movementIsNewerThanSubmission ? movement?.items : latest?.items) ||
    local?.items || [];
  const currentItems = ensureCustomFields(
    createInventoryItems(catalog.value, baseItems, previousItems.value)
  );
  const localDraftShift = local?.draftShift;
  const localIsDraft = local && (
    localDraftShift
      ? !remoteSessions.some(session =>
        session.shift === localDraftShift && session.is_submitted
      )
      : !Object.prototype.hasOwnProperty.call(local, "draftShift") && !closing
  );
  const draftItems = localIsDraft
    ? ensureCustomFields(
      createInventoryItems(catalog.value, local.items || [], opening?.items || currentItems)
    )
    : currentItems;
  const finalItems = mergeInventoryOpeningStock(draftItems, opening?.items || []);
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
  if (movement?.items) {
    const movementByName = new Map(movement.items.map(item => [item.name, item]));
    if (!closing && movementIsNewerThanSubmission) {
      day.items = localIsDraft
        ? ensureCustomFields(mergeInventoryDraftItems(day.items, movement.items))
        : day.items.map(item => ({
          ...item,
          ...(movementByName.get(item.name) || {})
        }));
    } else if (closing) {
      const movementAfterClosing = Date.parse(movement.updated_at || "") >
        Date.parse(closing.submitted_at || "");
      if (movementAfterClosing) {
        day.items = mergeInventoryRecipeOutAfterClosing(day.items, movement.items);
      }
    }
  }
  return day;
}

async function loadSchedules(date) {
  const previousDate = previousISODate(date);
  const dates = [date, previousDate];
  const results = await Promise.all(dates.map(async scheduleDate => {
    const { data, error } = await supabase
      .from("work_schedules")
      .select("week_start, week_end, schedule")
      .lte("week_start", scheduleDate)
      .gte("week_end", scheduleDate)
      .order("week_start", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return [scheduleDate, findCurrentUserShift(data, scheduleDate)];
  }));
  scheduleByDate.value = Object.fromEntries(results);
}

function findCurrentUserShift(scheduleRow, date) {
  if (!scheduleRow) return null;
  const divisions = { waiter: "server", kitchen: "kitchen", barista: "barista" };
  const expectedDivision = divisions[props.role] || "";
  const displayName = props.user.user_metadata?.full_name ||
    props.user.user_metadata?.name || "";
  const employee = findScheduleEmployee(scheduleRow.schedule?.employees, {
    userId: props.user.id,
    name: displayName,
    division: expectedDivision
  });
  return employee?.shifts?.[date] || null;
}

async function loadInventory() {
  const requestId = ++loadRequestId;
  currentMinute.value = jakartaMinuteOfDay();
  pending.value = true;
  loadError.value = "";
  statusMessage.value = "";
  recipeOutApplied.value = {};
  recipeUsedItems.value = new Set();
  recipeUsageError.value = "";
  try {
    const [, catalogResult, , recipeUsageResult] = await Promise.all([
      loadSchedules(selectedDate.value),
      supabase
        .from("inventory_catalog_items")
        .select("id, area, name, unit, sort_order")
        .eq("area", props.selectedArea)
        .order("sort_order", { ascending: true })
        .order("name", { ascending: true }),
      loadColumnLayout(),
      Promise.resolve(supabase.rpc("get_inventory_recipe_used_items", {
        p_area: props.selectedArea
      })).catch(error => ({ data: null, error }))
    ]);
    if (catalogResult.error) throw catalogResult.error;
    catalog.value = catalogResult.data || [];
    if (requestId !== loadRequestId) return;
    if (recipeUsageResult.error) {
      console.error("Gagal memuat penanda bahan resep:", recipeUsageResult.error);
      recipeUsageError.value = `Penanda bahan resep gagal dimuat: ${recipeUsageResult.error.message}`;
    } else {
      try {
        recipeUsedItems.value = createInventoryRecipeUsageSet(recipeUsageResult.data);
      } catch (error) {
        console.error("Gagal memuat penanda bahan resep:", error);
        recipeUsageError.value = `Penanda bahan resep gagal dimuat: ${error.message}`;
      }
    }

    const currentDate = todayJakarta();
    const graceDate = previousISODate(currentDate);
    if (
      !props.isTester &&
      ["waiter", "barista", "kitchen"].includes(props.role) &&
      selectedDate.value === currentDate &&
      getInventoryStagesForShift(
        props.role,
        scheduleByDate.value[graceDate],
        props.scheduleSettings
      ).includes("Closing") &&
      currentMinute.value === 0 &&
      !isOutletClosedDate(currentDate, props.scheduleSettings) &&
      !isOutletClosedDate(graceDate, props.scheduleSettings)
    ) {
      selectedDate.value = graceDate;
      await loadSchedules(graceDate);
    }

    let remoteSessions = [];
    let movement = null;
    let priorItems = [];
    if (!props.isTester) {
      const [sessionResult, movementResult, previousOpeningResult, previousResult] = await Promise.all([
        supabase
          .from("inventory_sessions")
          .select("operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted")
          .eq("area", props.selectedArea)
          .eq("operational_date", selectedDate.value)
          .eq("is_submitted", true)
          .order("submitted_at", { ascending: false }),
        supabase
          .from("inventory_daily_movements")
          .select("operational_date, area, items, updated_at")
          .eq("area", props.selectedArea)
          .eq("operational_date", selectedDate.value)
          .maybeSingle(),
        supabase
          .from("inventory_sessions")
          .select("operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted")
          .eq("area", props.selectedArea)
          .eq("is_submitted", true)
          .eq("shift", "Opening")
          .lt("operational_date", selectedDate.value)
          .order("operational_date", { ascending: false })
          .order("submitted_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from("inventory_sessions")
          .select("operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted")
          .eq("area", props.selectedArea)
          .eq("is_submitted", true)
          .in("shift", ["Opening", "Closing", "Daily"])
          .lt("operational_date", selectedDate.value)
          .order("operational_date", { ascending: false })
          .order("submitted_at", { ascending: false })
          .limit(1)
          .maybeSingle()
      ]);
      const queryError = sessionResult.error || movementResult.error ||
        previousOpeningResult.error || previousResult.error;
      if (queryError) throw queryError;
      remoteSessions = sessionResult.data || [];
      movement = movementResult.data;
      const previousAnchor = previousOpeningResult.data || previousResult.data;
      if (previousAnchor) {
        const [previousSessionsResult, previousMovementsResult] = await Promise.all([
          supabase
            .from("inventory_sessions")
            .select("operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted")
            .eq("area", props.selectedArea)
            .eq("is_submitted", true)
            .gte("operational_date", previousAnchor.operational_date)
            .lt("operational_date", selectedDate.value)
            .order("operational_date", { ascending: true })
            .order("submitted_at", { ascending: true }),
          supabase
            .from("inventory_daily_movements")
            .select("operational_date, area, items, updated_at, updated_by_name")
            .eq("area", props.selectedArea)
            .gte("operational_date", previousAnchor.operational_date)
            .lt("operational_date", selectedDate.value)
            .order("operational_date", { ascending: true })
        ]);
        if (previousSessionsResult.error) throw previousSessionsResult.error;
        if (previousMovementsResult.error) throw previousMovementsResult.error;
        const previousHistory = buildInventoryHistoryRecords(
          previousSessionsResult.data || [],
          previousMovementsResult.data || []
        );
        priorItems = previousHistory[previousHistory.length - 1]?.nextOpeningItems || [];
      } else {
        const { data: previousMovements, error } = await supabase
          .from("inventory_daily_movements")
          .select("operational_date, area, items, updated_at, updated_by_name")
          .eq("area", props.selectedArea)
          .lt("operational_date", selectedDate.value)
          .order("operational_date", { ascending: true });
        if (error) throw error;
        const previousHistory = buildInventoryHistoryRecords([], previousMovements || []);
        priorItems = previousHistory[previousHistory.length - 1]?.nextOpeningItems || [];
      }
    } else {
      const previousLocalClosing = localDatabase().records
        .filter(record =>
          (record.area || "waiter") === props.selectedArea &&
          record.date < selectedDate.value &&
          record.closingSubmittedAt &&
          new Date(`${record.date}T00:00:00Z`).getUTCDay() !== 0
        )
        .sort((a, b) => b.date.localeCompare(a.date))[0];
      priorItems = previousLocalClosing?.closingItems || previousLocalClosing?.items || [];
    }

    if (requestId !== loadRequestId) return;
    previousItems.value = priorItems;
    const local = getLocalRecord(selectedDate.value, props.selectedArea);
    if (local?.draftShift && shiftsAccess.value.shifts.includes(local.draftShift)) {
      selectedShift.value = local.draftShift;
    } else if (!shiftsAccess.value.shifts.includes(selectedShift.value)) {
      selectedShift.value = shiftsAccess.value.shifts[0] || "Opening";
    }
    recipeOutApplied.value = props.isTester ? local?.recipeOutApplied || {} : {};
    const day = makeDay({
      date: selectedDate.value,
      area: props.selectedArea,
      remoteSessions,
      movement,
      local
    });
    const carriedOpeningByName = new Map(
      priorItems.map(item => [item.name, item.ending])
    );
    day.items = day.items.map(item => {
      const hasOpening = item.opening !== "" &&
        item.opening !== null &&
        item.opening !== undefined;
      const carriedOpening = carriedOpeningByName.get(item.name);
      return {
        ...item,
        ...(!day.openingSubmittedAt && !hasOpening && carriedOpening !== undefined
          ? { opening: carriedOpening }
          : {}),
        ...(!day.closingSubmittedAt && !day.dailySubmittedAt
          ? { ending: "" }
          : {})
      };
    });
    if (
      selectedShift.value === "Closing" &&
      !day.closingSubmittedAt &&
      ["waiter", "kitchen"].includes(props.selectedArea)
    ) {
      for (const item of day.items) {
        applyInventoryEdit(item, "ending", item.ending, {
          area: props.selectedArea,
          shift: "Closing",
          isToken: isToken(item)
        });
      }
    }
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
    const day = currentDay();
    day.draftShift = selectedShift.value;
    day.draftUpdatedAt = new Date().toISOString();
    saveLocalRecord(day);
    statusMessage.value = "Perubahan tersimpan sebagai draft di browser ini.";
  } catch (error) {
    console.error("Gagal menyimpan draft inventory:", error);
    loadError.value = `Draft gagal disimpan: ${error.message}`;
  }
}

function isToken(item) {
  return /token/i.test(item.name);
}

function isRecipeOutLocked(item) {
  return Boolean(item.recipe_out_unit) ||
    (props.isTester && recipeOutIsLocked(recipeOutApplied.value, item.name));
}

function isRecipeUsedItem(name) {
  return isInventoryRecipeUsed(name, recipeUsedItems.value);
}

function editItem(index, field, value) {
  const item = items.value[index];
  if (field === "out" && isRecipeOutLocked(item)) {
    statusMessage.value = "Out ini dikelola otomatis dari jumlah menu terjual dan tidak dapat diubah manual.";
    return;
  }
  const column = columnLayout.value.find(entry => entry.key === field);
  applyInventoryEdit(item, field, value, {
    area: props.selectedArea,
    shift: selectedShift.value,
    isToken: isToken(item),
    fieldType: column?.type
  });
  items.value = [...items.value];
  persistDraft();
}

async function addBaristaCatalogItem() {
  if (!showBaristaAddItem.value || baristaItemSaving.value) return;
  const name = baristaSearchName.value;
  if (name.length > 120) {
    loadError.value = "Nama barang maksimal 120 karakter.";
    return;
  }
  if (baristaSearchHasExactMatch.value) {
    loadError.value = "Barang tersebut sudah ada di katalog Barista.";
    return;
  }

  baristaItemSaving.value = true;
  loadError.value = "";
  try {
    const sortOrder = catalog.value.reduce(
      (maximum, item) => Math.max(maximum, Number(item.sort_order) || 0),
      -1
    ) + 1;
    const { error } = await supabase
      .from("inventory_catalog_items")
      .insert({
        area: "barista",
        name,
        unit: baristaNewItemUnit.value.trim(),
        sort_order: sortOrder,
        updated_by: props.user.id
      });
    if (error) throw error;

    baristaNewItemUnit.value = "";
    await loadInventory();
    if (loadError.value) return;
    statusMessage.value = `Barang "${name}" ditambahkan ke katalog Barista.`;
  } catch (error) {
    console.error("Gagal menambahkan barang Barista:", error);
    loadError.value = `Gagal menambahkan barang: ${error.message}`;
  } finally {
    baristaItemSaving.value = false;
  }
}

function autoFill() {
  if (selectedShift.value !== "Closing") {
    statusMessage.value = "Auto Fill Stock Akhir hanya tersedia di Closing.";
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
    applyInventoryEdit(item, "ending", item.ending, {
      area: props.selectedArea,
      shift: selectedShift.value,
      isToken: isToken(item)
    });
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

async function addCustomColumn() {
  const label = newColumnLabel.value.trim();
  if (!canManageColumns.value || !label || columnSaving.value) return;
  const key = `custom_${crypto.randomUUID()}`;
  const nextLayout = [
    ...columnLayout.value,
    { key, label: label.slice(0, 40), type: newColumnType.value, custom: true }
  ];
  if (!await saveColumnLayout(nextLayout)) return;
  items.value = items.value.map(item => ({ ...item, [key]: "" }));
  newColumnLabel.value = "";
  persistDraft();
  statusMessage.value = `Kolom "${label}" ditambahkan dan dibagikan ke area ${props.areaLabels[props.selectedArea]}.`;
}

function moveColumn(draggedKey, targetKey) {
  if (!canManageColumns.value || !draggedKey || draggedKey === "name" ||
    draggedKey === targetKey || columnSaving.value) return;
  const keys = columnLayout.value.map(column => column.key);
  const from = keys.indexOf(draggedKey);
  const to = keys.indexOf(targetKey);
  if (from < 0 || to < 0) return;
  keys.splice(from, 1);
  keys.splice(to, 0, draggedKey);
  void saveColumnLayout(orderInventoryColumns(columnLayout.value, keys));
}

async function moveColumnByStep(key, step) {
  const movable = columns.value.filter(column => column.key !== "name").map(column => column.key);
  const index = movable.indexOf(key);
  const nextIndex = index + step;
  if (index < 0 || nextIndex < 0 || nextIndex >= movable.length) return;
  moveColumn(key, movable[nextIndex]);
}

async function deleteCustomColumn(column) {
  if (!canManageColumns.value || !column?.custom || columnSaving.value) return;
  const confirmed = await requestConfirmation(
    `Hapus kolom "${column.label}" beserta nilainya dari seluruh inventory tersimpan untuk area ${props.areaLabels[props.selectedArea]}? Tindakan ini tidak dapat dibatalkan.`,
    { confirmLabel: "Hapus kolom", tone: "danger" }
  );
  if (!confirmed) return;

  columnSaving.value = true;
  loadError.value = "";
  try {
    const { error } = await supabase.rpc("remove_inventory_custom_column", {
      p_area: props.selectedArea,
      p_column_key: column.key
    });
    if (error) throw error;
    columnLayout.value = columnLayout.value.filter(entry => entry.key !== column.key);
    items.value = items.value.map(item => {
      const next = { ...item };
      delete next[column.key];
      return next;
    });
    statusMessage.value = `Kolom "${column.label}" dan nilainya sudah dihapus dari inventory tersimpan.`;
  } catch (error) {
    console.error("Gagal menghapus kolom inventory:", error);
    loadError.value = `Gagal menghapus kolom: ${error.message}`;
  } finally {
    columnSaving.value = false;
  }
}

function handleColumnDragStart(event, column) {
  if (column.key === "name") {
    event.preventDefault();
    return;
  }
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", column.key);
}

function handleColumnDrop(event, column) {
  event.preventDefault();
  moveColumn(event.dataTransfer.getData("text/plain"), column.key);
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
    let savedAt = new Date().toISOString();
    if (selectedShift.value === "Middle") {
      if (!props.isTester) {
        const { data: savedMovement, error } = await supabase
          .from("inventory_daily_movements")
          .upsert({
            operational_date: selectedDate.value,
            area: props.selectedArea,
            items: cleanRemovedCustomFields(items.value).map(item => {
              const movement = {
                name: item.name,
                in: item.in ?? "",
                out: item.out ?? "",
                unpredicted_out: item.unpredicted_out ?? "",
                waste: item.waste ?? "",
                test_product: item.test_product ?? ""
              };
              if (item.recipe_out_unit) movement.recipe_out_unit = item.recipe_out_unit;
              if (item.kasir_recipe_out !== undefined) {
                movement.kasir_recipe_out = item.kasir_recipe_out;
              }
              if (props.selectedArea !== "barista") {
                movement.spoiled = item.spoiled ?? "";
                movement.note = item.note ?? "";
              }
              for (const column of customColumns.value) {
                movement[column.key] = item[column.key] ?? "";
              }
              return movement;
            }),
            updated_by: props.user.id,
            updated_by_name: props.user.user_metadata?.full_name ||
              props.user.user_metadata?.name || props.user.email
          }, { onConflict: "outlet_id,operational_date,area" })
          .select("updated_at")
          .single();
        if (error) throw error;
        savedAt = savedMovement.updated_at || savedAt;
      }
      const day = currentDay();
      day.draftShift = null;
      day.draftUpdatedAt = "";
      day.middleItems = items.value.map(item => ({ ...item }));
      day.middleUpdatedAt = savedAt;
      saveLocalRecord(day);
    } else {
      if (!props.isTester) {
        const { data: savedSession, error } = await supabase
          .from("inventory_sessions")
          .upsert({
            operational_date: selectedDate.value,
            area: props.selectedArea,
            shift: selectedShift.value,
            submitted_by: props.user.id,
            submitted_by_name: props.user.user_metadata?.full_name ||
              props.user.user_metadata?.name || props.user.email,
            items: cleanRemovedCustomFields(items.value).map(item => {
              const sessionItem = { ...item };
              delete sessionItem.kasir_recipe_out;
              return sessionItem;
            }),
            is_submitted: true
          }, { onConflict: "outlet_id,operational_date,area,shift" })
          .select("submitted_at")
          .single();
        if (error) throw error;
        savedAt = savedSession.submitted_at || savedAt;
      }
      const day = currentDay();
      day.draftShift = null;
      day.draftUpdatedAt = "";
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
  const table = event.detail?.table;
  const sharedConfiguration = [
    "inventory_catalog_items",
    "inventory_area_columns",
    "work_schedules"
  ].includes(table);
  const productionInventory = !props.isTester &&
    ["inventory_sessions", "inventory_daily_movements"].includes(table);
  if ((sharedConfiguration || productionInventory) && !saving.value && !columnSaving.value) {
    void loadInventory();
  }
}

watch(
  () => [props.selectedArea, props.role, props.user.id],
  () => void loadInventory()
);
watch(() => props.selectedArea, area => {
  if (area === "barista") return;
  baristaSearchQuery.value = "";
  baristaNewItemUnit.value = "";
});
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
  shiftWindowTimer = window.setInterval(() => {
    currentMinute.value = jakartaMinuteOfDay();
  }, 15_000);
  void loadInventory();
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  if (shiftWindowTimer) window.clearInterval(shiftWindowTimer);
});
</script>

<template>
  <section class="page-section inventory-page">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("OPERASIONAL HARIAN") }}</p>
        <h1>{{ translate("Daily Inventory") }} {{ translate(areaLabels[selectedArea]) }}</h1>
        <p class="muted">{{ dateLabel }} · {{ translate("zona waktu Asia/Jakarta") }}</p>
      </div>
      <button class="primary-button" type="button" :disabled="!canSubmit" @click="submitInventory">
        {{ saving ? translate("Menyimpan...") : translate(`Submit ${selectedShift}`) }}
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

    <section class="card inventory-controls">
      <label>
        {{ translate("Tanggal operasional") }}
        <input v-model="selectedDate" type="date" :disabled="!isTester" @change="onDateChange" />
      </label>
      <label>
        {{ translate("Shift") }}
        <select v-model="selectedShift" :disabled="!shiftsAccess.shifts.length">
          <option v-for="shift in shiftsAccess.shifts" :key="shift" :value="shift">{{ shift }}</option>
          <option v-if="!shiftsAccess.shifts.length" value="Opening">{{ translate("Tidak tersedia") }}</option>
        </select>
      </label>
      <button class="secondary-button" type="button" :disabled="pending" @click="copyPrevious">
        {{ translate("Ambil Closing sebelumnya") }}
      </button>
      <button
        v-if="selectedShift === 'Closing'"
        class="secondary-button"
        type="button"
        :disabled="isReadOnly"
        @click="autoFill"
      >
        {{ translate("Auto Fill Stock Akhir") }}
      </button>
    </section>

    <p v-if="shiftsAccess.message" class="notice warning">{{ translate(shiftsAccess.message) }}</p>
    <p v-if="isTester" class="notice">
      {{ translate("Mode Testing: perubahan hanya tersimpan di perangkat ini dan tidak memengaruhi inventory operasional.") }}
    </p>
    <p v-if="recipeUsageError" class="notice warning" role="status">{{ translate(recipeUsageError) }}</p>
    <p v-if="submittedAt" class="muted submit-meta">
      {{ translate("Terakhir disimpan") }} {{ submittedBy ? `${translate("oleh")} ${submittedBy} · ` : "" }}{{ new Date(submittedAt).toLocaleString(language === "en" ? "en-US" : "id-ID") }}
    </p>
    <p v-if="statusMessage" class="notice">{{ translate(statusMessage) }}</p>
    <p v-if="pending" class="muted">{{ translate("Memuat inventory...") }}</p>

    <section v-else class="card inventory-card">
      <div v-if="selectedArea === 'barista'" class="barista-inventory-tools">
        <label class="barista-search-field">
          <span>{{ translate("Cari nama barang") }}</span>
          <input
            v-model="baristaSearchQuery"
            type="search"
            maxlength="120"
            :aria-label="translate('Cari nama barang')"
            :placeholder="translate('Cari nama barang...')"
            :disabled="pending"
          />
          <small class="muted">{{ translate("Untuk menghapus barang, buka Kelola Barang.") }}</small>
        </label>
        <form v-if="showBaristaAddItem" class="barista-add-item-form" @submit.prevent="addBaristaCatalogItem">
          <span class="muted">{{ translate("Tambah barang baru:") }} {{ baristaSearchName }}</span>
          <input
            v-model="baristaNewItemUnit"
            :aria-label="translate('Satuan (boleh kosong)')"
            :placeholder="translate('Satuan (boleh kosong)')"
            maxlength="40"
            :disabled="baristaItemSaving"
          />
          <button class="secondary-button" type="submit" :disabled="baristaItemSaving">
            {{ baristaItemSaving ? translate("Menyimpan...") : translate("Tambah barang") }}
          </button>
        </form>
      </div>
      <div v-else-if="canManageColumns" class="column-controls">
        <div>
          <strong>{{ translate("Atur kolom") }} {{ translate(areaLabels[selectedArea]) }}</strong>
          <p class="muted">{{ translate("Perubahan berlaku untuk semua akun di area ini. Nama Barang tetap di posisi pertama.") }}</p>
        </div>
        <form class="column-add-form" @submit.prevent="addCustomColumn">
          <input
            v-model="newColumnLabel"
            :aria-label="translate('Nama kolom baru')"
            maxlength="40"
            :placeholder="translate('Nama kolom baru')"
            :disabled="columnSaving"
            required
          />
          <select v-model="newColumnType" :aria-label="translate('Tipe kolom baru')" :disabled="columnSaving">
            <option value="text">{{ translate("Teks") }}</option>
            <option value="number">{{ translate("Angka") }}</option>
          </select>
          <button class="secondary-button" type="submit" :disabled="columnSaving || !newColumnLabel.trim()">
            {{ translate("Tambah kolom") }}
          </button>
        </form>
      </div>
      <p v-else class="muted">
        {{ translate("Tata kolom ini digunakan bersama. Mode Testing hanya dapat melihat konfigurasinya.") }}
      </p>
      <p class="muted">
        {{ translate("Isi Out (Unpredicted) untuk pemakaian tambahan yang tidak tercatat dari Kasir. Nilainya terpisah dari Out otomatis.") }}
      </p>
      <div class="table-scroll">
        <table class="inventory-table">
          <thead>
            <tr>
              <th
                v-for="(column, columnIndex) in columns"
                :key="column.key"
                :draggable="selectedArea !== 'barista' && column.key !== 'name' && !columnSaving"
                :class="{ 'column-dragging': selectedArea !== 'barista' && column.key !== 'name' }"
                @dragstart="handleColumnDragStart($event, column)"
                @dragover.prevent
                @drop="handleColumnDrop($event, column)"
              >
                <div class="inventory-column-heading">
                  <span>{{ translate(column.label) }}</span>
                  <span v-if="column.key !== 'name' && selectedArea !== 'barista'" class="column-actions">
                    <button
                      type="button"
                      :aria-label="translate(`Geser ${column.label} ke kiri`)"
                      :title="translate('Geser ke kiri')"
                      :disabled="columnSaving || columnIndex <= 1"
                      @click.stop="moveColumnByStep(column.key, -1)"
                    >←</button>
                    <button
                      type="button"
                      :aria-label="translate(`Geser ${column.label} ke kanan`)"
                      :title="translate('Geser ke kanan')"
                      :disabled="columnSaving || columnIndex === columns.length - 1"
                      @click.stop="moveColumnByStep(column.key, 1)"
                    >→</button>
                    <button
                      v-if="column.custom"
                      type="button"
                      class="column-delete"
                      :aria-label="translate(`Hapus kolom ${column.label}`)"
                      :title="translate('Hapus kolom dan semua nilainya')"
                      :disabled="columnSaving"
                      @click.stop="deleteCustomColumn(column)"
                    >×</button>
                  </span>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="entry in visibleItemEntries" :key="entry.item.name">
              <td v-for="column in columns" :key="column.key">
                <span v-if="column.key === 'name'">
                  <span
                    class="inventory-item-name"
                    :class="{ 'inventory-item-name--recipe': isRecipeUsedItem(entry.item.name) }"
                    :title="isRecipeUsedItem(entry.item.name) ? translate('Digunakan dalam resep') : undefined"
                  >
                    {{ entry.item.name }}
                  </span>
                  <small v-if="catalog.find(row => row.name === entry.item.name)?.unit || entry.item.recipe_out_unit" class="unit-label">
                    {{ catalog.find(row => row.name === entry.item.name)?.unit || entry.item.recipe_out_unit }}
                  </small>
                </span>
                <span v-else-if="selectedShift === 'Closing' && column.key === 'spoiled'">
                  {{ formatSignedVariance(entry.item.spoiled) || "—" }}
                </span>
                <input
                  v-else-if="column.type === 'text' || column.key === 'note' || column.key === 'order'"
                  :value="entry.item[column.key]"
                  :aria-label="translate(`${column.label} ${entry.item.name}`)"
                  :disabled="isReadOnly || (column.key === 'out' && isRecipeOutLocked(entry.item)) || (isToken(entry.item) && ['in', 'out', 'unpredicted_out', 'waste', 'test_product', 'spoiled'].includes(column.key))"
                  @input="editItem(entry.index, column.key, $event.target.value)"
                />
                <input
                  v-else
                  :value="Number(entry.item[column.key]) === 0 ? '' : entry.item[column.key]"
                  type="number"
                  min="0"
                  step="any"
                  :aria-label="translate(`${column.label} ${entry.item.name}`)"
                  :disabled="isReadOnly || (column.key === 'out' && isRecipeOutLocked(entry.item)) || (selectedShift === 'Closing' && column.key === 'opening') || (selectedShift === 'Opening' && column.key === 'ending') || (selectedShift === 'Closing' && column.key === 'spoiled') || (isToken(entry.item) && ['in', 'out', 'unpredicted_out', 'waste', 'test_product', 'spoiled'].includes(column.key))"
                  @input="editItem(entry.index, column.key, $event.target.value)"
                />
                <small v-if="column.key === 'out' && isRecipeOutLocked(entry.item)" class="recipe-out-lock">
                  {{ translate("Otomatis dari resep") }}
                </small>
              </td>
            </tr>
            <tr v-if="!items.length">
              <td :colspan="columns.length" class="empty-cell">
                {{ items.length ? translate("Tidak ada barang yang cocok dengan pencarian.") : translate("Katalog area ini belum memiliki barang.") }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted inventory-footnote">
        {{ visibleItemEntries.length }} / {{ items.length }} {{ translate("barang ditampilkan") }} · {{ translate("draft tersimpan otomatis di browser sebelum disubmit.") }}
      </p>
    </section>
  </section>
</template>

<style scoped>
.inventory-item-name--recipe {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 6px;
  background: #e2f5e8;
  color: #17613a;
  font-weight: 700;
}

.barista-inventory-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}

.barista-search-field {
  display: grid;
  min-width: min(320px, 100%);
  gap: 6px;
  color: #53656c;
  font-size: 12px;
  font-weight: 650;
}

.barista-search-field input,
.barista-add-item-form input {
  min-height: 38px;
}

.barista-add-item-form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 7px;
}
</style>
