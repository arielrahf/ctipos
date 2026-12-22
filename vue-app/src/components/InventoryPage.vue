<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { CheckCircle2, Clock3, RotateCcw, Search } from "@lucide/vue";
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
  resolveInventoryPeriodMode,
  todayJakarta,
} from "../domain/inventory.js";
import { findScheduleEmployee } from "../domain/scheduleIdentity.js";
import {
  getInventoryStagesForShift,
  isOutletClosedDate,
} from "../domain/scheduleSettings.js";
import { recipeOutIsLocked } from "../domain/recipes.js";
import {
  createInventoryRecipeUsageSet,
  isInventoryRecipeUsed,
} from "../domain/inventoryRecipeUsage.js";
import { language, translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";
import { getInventoryCatalogManagedAreas } from "../domain/inventoryCatalogPermissions.js";
import MonthlyInventoryPage from "./MonthlyInventoryPage.vue";
const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  scheduleSettings: { type: Object, required: true },
  inventoryMode: { type: String, default: "Daily" },
  pendingInventoryMode: { type: String, default: null },
  inventoryModeEffectiveDate: { type: String, default: "" },
  selectedArea: { type: String, required: true },
  areas: { type: Array, required: true },
  areaLabels: { type: Object, required: true },
  canSelectArea: { type: Boolean, required: true },
  isTester: { type: Boolean, required: true },
});
const emit = defineEmits(["area-change", "submitted"]);
const selectedDate = ref(
  props.isTester
    ? localStorage.getItem("diw_v02_inventory_operational_date") ||
        todayJakarta()
    : todayJakarta(),
);
const currentMinute = ref(jakartaMinuteOfDay());
const selectedShift = ref("Opening");
const catalog = ref([]);
const recipeUsedItems = ref(new Set());
const recipeUsageError = ref("");
const items = ref([]);
const previousItems = ref([]);
const columnLayout = ref([]);
const inventoryTableElement = ref(null);
const inventoryTableScrollElement = ref(null);
const inventoryHorizontalScrollbar = ref(null);
const inventoryTableWidth = ref(0);
const inventoryScrollLeft = ref(0);
const inventoryTableDragging = ref(false);
const recipeOutApplied = ref({});
const newColumnLabel = ref("");
const newColumnType = ref("text");
const columnSaving = ref(false);
const itemSearchQuery = ref("");
const newItemUnit = ref("");
const catalogItemSaving = ref(false);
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
let inventoryPointerStart = null;
function measureInventoryTable() {
  const table = inventoryTableElement.value;
  const viewport = inventoryTableScrollElement.value;
  if (!table || !viewport) return;

  inventoryTableWidth.value = Math.max(table.scrollWidth, viewport.clientWidth);
  const maxScroll = inventoryTableWidth.value - viewport.clientWidth;
  inventoryScrollLeft.value = Math.min(inventoryScrollLeft.value, maxScroll);
  if (inventoryHorizontalScrollbar.value) {
    inventoryHorizontalScrollbar.value.scrollLeft = inventoryScrollLeft.value;
  }
}
function syncInventoryScroll(event) {
  inventoryScrollLeft.value = event.currentTarget.scrollLeft;
}
function scrollInventoryOnWheel(event) {
  const delta = event.shiftKey ? event.deltaY : event.deltaX;
  const scrollbar = inventoryHorizontalScrollbar.value;
  if (!delta || !scrollbar) return;

  event.preventDefault();
  scrollbar.scrollLeft += delta;
}
function scrollInventoryByKeyboard(event) {
  if (event.target !== event.currentTarget || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  const scrollbar = inventoryHorizontalScrollbar.value;
  if (!scrollbar) return;

  event.preventDefault();
  scrollbar.scrollLeft += event.key === "ArrowRight" ? 64 : -64;
}
function startInventoryPointerScroll(event) {
  if ((event.pointerType === "mouse" && event.button !== 0) || inventoryTableWidth.value <= (inventoryTableScrollElement.value?.clientWidth || 0)) {
    return;
  }
  inventoryPointerStart = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    scrollLeft: inventoryScrollLeft.value,
    dragging: false,
  };
}
function moveInventoryPointerScroll(event) {
  if (!inventoryPointerStart || event.pointerId !== inventoryPointerStart.pointerId) return;

  const deltaX = inventoryPointerStart.x - event.clientX;
  const deltaY = inventoryPointerStart.y - event.clientY;
  if (Math.abs(deltaX) < 8 || Math.abs(deltaX) <= Math.abs(deltaY)) return;

  event.preventDefault();
  if (!inventoryPointerStart.dragging) {
    inventoryPointerStart.dragging = true;
    inventoryTableDragging.value = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  const scrollbar = inventoryHorizontalScrollbar.value;
  if (scrollbar) scrollbar.scrollLeft = inventoryPointerStart.scrollLeft + deltaX;
}
function endInventoryPointerScroll(event) {
  if (!inventoryPointerStart || event.pointerId !== inventoryPointerStart.pointerId) return;
  if (inventoryPointerStart.dragging && event.currentTarget.hasPointerCapture(event.pointerId)) {
    event.currentTarget.releasePointerCapture(event.pointerId);
  }
  inventoryPointerStart = null;
  inventoryTableDragging.value = false;
}
const shiftsAccess = computed(() =>
  getInventoryShiftAccess({
    role: props.role,
    date: selectedDate.value,
    minute: currentMinute.value,
    scheduledShift: scheduleByDate.value[selectedDate.value] || null,
    previousDate: previousISODate(selectedDate.value),
    previousShift:
      scheduleByDate.value[previousISODate(selectedDate.value)] || null,
    closingSubmitted: closingSubmitted.value,
    scheduleSettings: props.scheduleSettings,
  }),
);
const isMonthlyMode = computed(() => {
  currentMinute.value;
  return (
    !props.isTester &&
    resolveInventoryPeriodMode({
      inventoryMode: props.inventoryMode,
      pendingInventoryMode: props.pendingInventoryMode,
      inventoryModeEffectiveDate: props.inventoryModeEffectiveDate,
    }) === "Monthly"
  );
});
const customColumns = computed(() =>
  columnLayout.value.filter((column) => column.custom),
);
const canManageColumns = computed(
  () => props.role !== "tester" && props.selectedArea !== "barista",
);
const canAddCatalogItem = computed(
  () =>
    !props.isTester &&
    getInventoryCatalogManagedAreas(props.role, [props.selectedArea]).includes(
      props.selectedArea,
    ),
);
const searchItemName = computed(() => itemSearchQuery.value.trim());
const searchHasExactMatch = computed(() => {
  const searchName = searchItemName.value.toLocaleLowerCase("id-ID");
  return (
    Boolean(searchName) &&
    catalog.value.some(
      (item) =>
        String(item.name || "")
          .trim()
          .toLocaleLowerCase("id-ID") === searchName,
    )
  );
});
const showAddCatalogItem = computed(
  () =>
    canAddCatalogItem.value &&
    Boolean(searchItemName.value) &&
    !searchHasExactMatch.value,
);
const visibleItemEntries = computed(() =>
  filterInventoryItemEntries(items.value, itemSearchQuery.value),
);
const columns = computed(() => {
  const builtIn = inventoryColumns(props.selectedArea, selectedShift.value);
  return orderInventoryColumns(
    [...builtIn, ...customColumns.value],
    columnLayout.value.map((column) => column.key),
  );
});
const filledItemCount = computed(() => {
  const progressColumns = columns.value.filter((column) => {
    if (["name", "opening", "spoiled", "note", "order"].includes(column.key)) {
      return false;
    }
    if (column.key === "ending") return selectedShift.value === "Closing";
    return true;
  });
  return items.value.filter((item) =>
    progressColumns.some((column) => {
      if (isToken(item) && column.key !== "ending") return false;
      if (column.key === "out" && isRecipeOutLocked(item)) return false;
      const value = item[column.key];
      if (value === "" || value === null || value === undefined) return false;
      if (typeof value === "string" && !value.trim()) return false;
      const numericValue = Number(value);
      return Number.isFinite(numericValue) ? numericValue > 0 : true;
    }),
  ).length;
});
const isReadOnly = computed(
  () =>
    !props.isTester &&
    (!isOperationalDate.value ||
      shiftsAccess.value.shifts.length === 0 ||
      !shiftsAccess.value.shifts.includes(selectedShift.value)),
);
const isOperationalDate = computed(() => {
  if (props.isTester) return true;
  const today = todayJakarta();
  if (selectedDate.value === today) return true;
  return (
    selectedDate.value === previousISODate(today) &&
    ["waiter", "barista", "kitchen"].includes(props.role) &&
    getInventoryStagesForShift(
      props.role,
      scheduleByDate.value[selectedDate.value],
      props.scheduleSettings,
    ).includes("Closing") &&
    currentMinute.value === 0
  );
});
const canSubmit = computed(
  () =>
    !isReadOnly.value &&
    Boolean(selectedShift.value) &&
    !saving.value &&
    catalog.value.length > 0,
);
const localKey = computed(() =>
  props.isTester ? "diw_v02_testing" : "diw_v02",
);
const dateLabel = computed(() => selectedDate.value);
async function loadColumnLayout() {
  const { data, error } = await supabase
    .from("inventory_area_columns")
    .select("columns")
    .eq("area", props.selectedArea)
    .maybeSingle();
  if (error) throw error;
  const savedColumns = data?.columns || [];
  columnLayout.value = normalizeInventoryColumnLayout(
    props.selectedArea,
    savedColumns,
  );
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
      .upsert(
        {
          area: props.selectedArea,
          columns: nextLayout,
          updated_by: props.user.id,
        },
        { onConflict: "outlet_id,area" },
      );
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
  return rows.map((item) => {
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
  const activeKeys = new Set(customColumns.value.map((column) => column.key));
  return rows.map((item) => {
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
  const index = db.records.findIndex(
    (record) =>
      record.date === day.date && (record.area || "waiter") === day.area,
  );
  if (index >= 0) db.records[index] = day;
  else db.records.push(day);
  localStorage.setItem(localKey.value, JSON.stringify(db));
}
function getLocalRecord(date, area) {
  return (
    localDatabase().records.find(
      (record) => record.date === date && (record.area || "waiter") === area,
    ) || null
  );
}
function makeDay({
  date,
  area,
  remoteSessions = [],
  movement = null,
  local = null,
}) {
  const opening = remoteSessions.find(
    (row) => row.shift === "Opening" && row.is_submitted,
  );
  const closing = remoteSessions.find(
    (row) => row.shift === "Closing" && row.is_submitted,
  );
  const latest = [...remoteSessions].sort((a, b) =>
    String(b.submitted_at || "").localeCompare(String(a.submitted_at || "")),
  )[0];
  const movementUpdatedAt = Date.parse(movement?.updated_at || "");
  const latestSubmittedAt = Date.parse(latest?.submitted_at || "");
  const movementIsNewerThanSubmission =
    !latest ||
    !Number.isFinite(latestSubmittedAt) ||
    (Number.isFinite(movementUpdatedAt) &&
      movementUpdatedAt > latestSubmittedAt);
  const baseItems =
    closing?.items ||
    (movementIsNewerThanSubmission ? movement?.items : latest?.items) ||
    local?.items ||
    [];
  const currentItems = ensureCustomFields(
    createInventoryItems(catalog.value, baseItems, previousItems.value),
  );
  const localDraftShift = local?.draftShift;
  const localIsDraft =
    local &&
    (localDraftShift
      ? !remoteSessions.some(
          (session) =>
            session.shift === localDraftShift && session.is_submitted,
        )
      : !Object.prototype.hasOwnProperty.call(local, "draftShift") && !closing);
  const draftItems = localIsDraft
    ? ensureCustomFields(
        createInventoryItems(
          catalog.value,
          local.items || [],
          opening?.items || currentItems,
        ),
      )
    : currentItems;
  const finalItems = mergeInventoryOpeningStock(
    draftItems,
    opening?.items || [],
  );
  const day = {
    type: "daily",
    date,
    area,
    items: finalItems,
    openingItems: opening?.items || local?.openingItems || [],
    closingItems: closing?.items || local?.closingItems || [],
    openingBy: opening?.submitted_by_name || local?.openingBy || "",
    closingBy: closing?.submitted_by_name || local?.closingBy || "",
    openingSubmittedAt:
      opening?.submitted_at || local?.openingSubmittedAt || "",
    closingSubmittedAt:
      closing?.submitted_at || local?.closingSubmittedAt || "",
    middleItems: movement?.items || local?.middleItems || [],
    middleUpdatedAt: movement?.updated_at || local?.middleUpdatedAt || "",
  };
  if (movement?.items) {
    const movementByName = new Map(
      movement.items.map((item) => [item.name, item]),
    );
    if (!closing && movementIsNewerThanSubmission) {
      day.items = localIsDraft
        ? ensureCustomFields(
            mergeInventoryDraftItems(day.items, movement.items),
          )
        : day.items.map((item) => ({
            ...item,
            ...(movementByName.get(item.name) || {}),
          }));
    } else if (closing) {
      const movementAfterClosing =
        Date.parse(movement.updated_at || "") >
        Date.parse(closing.submitted_at || "");
      if (movementAfterClosing) {
        day.items = mergeInventoryRecipeOutAfterClosing(
          day.items,
          movement.items,
        );
      }
    }
  }
  return day;
}
async function loadSchedules(date) {
  const previousDate = previousISODate(date);
  const dates = [date, previousDate];
  const results = await Promise.all(
    dates.map(async (scheduleDate) => {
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
    }),
  );
  scheduleByDate.value = Object.fromEntries(results);
}
function findCurrentUserShift(scheduleRow, date) {
  if (!scheduleRow) return null;
  const divisions = {
    waiter: "server",
    kitchen: "kitchen",
    barista: "barista",
  };
  const expectedDivision = divisions[props.role] || "";
  const displayName =
    props.user.user_metadata?.full_name || props.user.user_metadata?.name || "";
  const employee = findScheduleEmployee(scheduleRow.schedule?.employees, {
    userId: props.user.id,
    name: displayName,
    division: expectedDivision,
  });
  return employee?.shifts?.[date] || null;
}
async function loadInventory() {
  if (isMonthlyMode.value) return;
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
      Promise.resolve(
        supabase.rpc("get_inventory_recipe_used_items", {
          p_area: props.selectedArea,
        }),
      ).catch((error) => ({ data: null, error })),
    ]);
    if (catalogResult.error) throw catalogResult.error;
    catalog.value = catalogResult.data || [];
    if (requestId !== loadRequestId) return;
    if (recipeUsageResult.error) {
      console.error(
        "Gagal memuat penanda bahan resep:",
        recipeUsageResult.error,
      );
      recipeUsageError.value = `Penanda bahan resep gagal dimuat: ${recipeUsageResult.error.message}`;
    } else {
      try {
        recipeUsedItems.value = createInventoryRecipeUsageSet(
          recipeUsageResult.data,
        );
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
        props.scheduleSettings,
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
      const [
        sessionResult,
        movementResult,
        previousOpeningResult,
        previousResult,
      ] = await Promise.all([
        supabase
          .from("inventory_sessions")
          .select(
            "operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted",
          )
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
          .select(
            "operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted",
          )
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
          .select(
            "operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted",
          )
          .eq("area", props.selectedArea)
          .eq("is_submitted", true)
          .in("shift", ["Opening", "Closing", "Daily"])
          .lt("operational_date", selectedDate.value)
          .order("operational_date", { ascending: false })
          .order("submitted_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);
      const queryError =
        sessionResult.error ||
        movementResult.error ||
        previousOpeningResult.error ||
        previousResult.error;
      if (queryError) throw queryError;
      remoteSessions = sessionResult.data || [];
      movement = movementResult.data;
      const previousAnchor = previousOpeningResult.data || previousResult.data;
      if (previousAnchor) {
        const [previousSessionsResult, previousMovementsResult] =
          await Promise.all([
            supabase
              .from("inventory_sessions")
              .select(
                "operational_date, area, shift, submitted_by_name, submitted_at, items, is_submitted",
              )
              .eq("area", props.selectedArea)
              .eq("is_submitted", true)
              .gte("operational_date", previousAnchor.operational_date)
              .lt("operational_date", selectedDate.value)
              .order("operational_date", { ascending: true })
              .order("submitted_at", { ascending: true }),
            supabase
              .from("inventory_daily_movements")
              .select(
                "operational_date, area, items, updated_at, updated_by_name",
              )
              .eq("area", props.selectedArea)
              .gte("operational_date", previousAnchor.operational_date)
              .lt("operational_date", selectedDate.value)
              .order("operational_date", { ascending: true }),
          ]);
        if (previousSessionsResult.error) throw previousSessionsResult.error;
        if (previousMovementsResult.error) throw previousMovementsResult.error;
        const previousHistory = buildInventoryHistoryRecords(
          previousSessionsResult.data || [],
          previousMovementsResult.data || [],
        );
        priorItems =
          previousHistory[previousHistory.length - 1]?.nextOpeningItems || [];
      } else {
        const { data: previousMovements, error } = await supabase
          .from("inventory_daily_movements")
          .select("operational_date, area, items, updated_at, updated_by_name")
          .eq("area", props.selectedArea)
          .lt("operational_date", selectedDate.value)
          .order("operational_date", { ascending: true });
        if (error) throw error;
        const previousHistory = buildInventoryHistoryRecords(
          [],
          previousMovements || [],
        );
        priorItems =
          previousHistory[previousHistory.length - 1]?.nextOpeningItems || [];
      }
    } else {
      const previousLocalClosing = localDatabase()
        .records.filter(
          (record) =>
            (record.area || "waiter") === props.selectedArea &&
            record.date < selectedDate.value &&
            record.closingSubmittedAt &&
            new Date(`${record.date}T00:00:00Z`).getUTCDay() !== 0,
        )
        .sort((a, b) => b.date.localeCompare(a.date))[0];
      priorItems =
        previousLocalClosing?.closingItems || previousLocalClosing?.items || [];
    }
    if (requestId !== loadRequestId) return;
    previousItems.value = priorItems;
    const local = getLocalRecord(selectedDate.value, props.selectedArea);
    if (
      local?.draftShift &&
      shiftsAccess.value.shifts.includes(local.draftShift)
    ) {
      selectedShift.value = local.draftShift;
    } else if (!shiftsAccess.value.shifts.includes(selectedShift.value)) {
      selectedShift.value = shiftsAccess.value.shifts[0] || "Opening";
    }
    recipeOutApplied.value = props.isTester
      ? local?.recipeOutApplied || {}
      : {};
    const day = makeDay({
      date: selectedDate.value,
      area: props.selectedArea,
      remoteSessions,
      movement,
      local,
    });
    const carriedOpeningByName = new Map(
      priorItems.map((item) => [item.name, item.ending]),
    );
    day.items = day.items.map((item) => {
      const hasOpening =
        item.opening !== "" &&
        item.opening !== null &&
        item.opening !== undefined;
      const carriedOpening = carriedOpeningByName.get(item.name);
      return {
        ...item,
        ...(!day.openingSubmittedAt &&
        !hasOpening &&
        carriedOpening !== undefined
          ? { opening: carriedOpening }
          : {}),
        ...(!day.closingSubmittedAt && !day.dailySubmittedAt
          ? { ending: "" }
          : {}),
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
          isToken: isToken(item),
        });
      }
    }
    items.value = day.items;
    closingSubmitted.value = Boolean(day.closingSubmittedAt);
    submittedAt.value =
      selectedShift.value === "Opening"
        ? day.openingSubmittedAt
        : selectedShift.value === "Closing"
          ? day.closingSubmittedAt
          : day.middleUpdatedAt;
    submittedBy.value =
      selectedShift.value === "Opening"
        ? day.openingBy
        : selectedShift.value === "Closing"
          ? day.closingBy
          : "";
    if (
      !selectedShift.value ||
      !shiftsAccess.value.shifts.includes(selectedShift.value)
    ) {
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
    items: items.value.map((item) => ({ ...item })),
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
  return (
    Boolean(item.recipe_out_unit) ||
    (props.isTester && recipeOutIsLocked(recipeOutApplied.value, item.name))
  );
}
function isRecipeUsedItem(name) {
  return isInventoryRecipeUsed(name, recipeUsedItems.value);
}
function editItem(index, field, value) {
  const item = items.value[index];
  if (field === "out" && isRecipeOutLocked(item)) {
    statusMessage.value =
      "Out ini dikelola otomatis dari jumlah menu terjual dan tidak dapat diubah manual.";
    return;
  }
  const column = columnLayout.value.find((entry) => entry.key === field);
  applyInventoryEdit(item, field, value, {
    area: props.selectedArea,
    shift: selectedShift.value,
    isToken: isToken(item),
    fieldType: column?.type,
  });
  items.value = [...items.value];
  persistDraft();
}
async function addCatalogItem() {
  if (!showAddCatalogItem.value || catalogItemSaving.value) return;
  const name = searchItemName.value;
  if (name.length > 120) {
    loadError.value = "Nama barang maksimal 120 karakter.";
    return;
  }
  if (searchHasExactMatch.value) {
    loadError.value = `Barang tersebut sudah ada di katalog ${props.areaLabels[props.selectedArea]}.`;
    return;
  }
  catalogItemSaving.value = true;
  loadError.value = "";
  try {
    const sortOrder =
      catalog.value.reduce(
        (maximum, item) => Math.max(maximum, Number(item.sort_order) || 0),
        -1,
      ) + 1;
    const { error } = await supabase
      .from("inventory_catalog_items")
      .insert({
        area: props.selectedArea,
        name,
        unit: newItemUnit.value.trim(),
        sort_order: sortOrder,
        updated_by: props.user.id,
      });
    if (error) throw error;
    newItemUnit.value = "";
    await loadInventory();
    if (loadError.value) return;
    statusMessage.value = `Barang "${name}" ditambahkan ke katalog ${props.areaLabels[props.selectedArea]}.`;
  } catch (error) {
    console.error("Gagal menambahkan barang ke katalog inventory:", error);
    loadError.value = `Gagal menambahkan barang: ${error.message}`;
  } finally {
    catalogItemSaving.value = false;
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
      isToken: isToken(item),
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
  const previousByName = new Map(
    previousItems.value.map((item) => [item.name, item]),
  );
  items.value = items.value.map((item) => {
    if (isToken(item)) return item;
    return {
      ...item,
      opening: previousByName.get(item.name)?.ending ?? item.opening,
    };
  });
  persistDraft();
}
async function resetInventory() {
  if (isReadOnly.value || saving.value || !items.value.length) return;
  const confirmed = await requestConfirmation(
    "Kosongkan isian inventory pada shift ini? Data yang belum disubmit tidak dapat dipulihkan.",
    { confirmLabel: "Kosongkan isian", tone: "danger" },
  );
  if (!confirmed) return;
  items.value = items.value.map((item) => {
    const resetItem = { ...item };
    for (const column of columns.value) {
      const key = column.key;
      if (
        ["name", "opening", "spoiled", "note", "order"].includes(key) ||
        (key === "ending" && selectedShift.value !== "Closing") ||
        (key === "out" && isRecipeOutLocked(item)) ||
        (isToken(item) && key !== "ending")
      ) continue;
      const layoutColumn = columnLayout.value.find((entry) => entry.key === key);
      applyInventoryEdit(resetItem, key, "", {
        area: props.selectedArea,
        shift: selectedShift.value,
        isToken: isToken(item),
        fieldType: layoutColumn?.type,
      });
    }
    return resetItem;
  });
  persistDraft();
  statusMessage.value = "Isian inventory pada shift ini sudah dikosongkan.";
}
async function addCustomColumn() {
  const label = newColumnLabel.value.trim();
  if (!canManageColumns.value || !label || columnSaving.value) return;
  const key = `custom_${crypto.randomUUID()}`;
  const nextLayout = [
    ...columnLayout.value,
    { key, label: label.slice(0, 40), type: newColumnType.value, custom: true },
  ];
  if (!(await saveColumnLayout(nextLayout))) return;
  items.value = items.value.map((item) => ({ ...item, [key]: "" }));
  newColumnLabel.value = "";
  persistDraft();
  statusMessage.value = `Kolom "${label}" ditambahkan dan dibagikan ke area ${props.areaLabels[props.selectedArea]}.`;
}
function moveColumn(draggedKey, targetKey) {
  if (
    !canManageColumns.value ||
    !draggedKey ||
    draggedKey === "name" ||
    draggedKey === targetKey ||
    columnSaving.value
  )
    return;
  const keys = columnLayout.value.map((column) => column.key);
  const from = keys.indexOf(draggedKey);
  const to = keys.indexOf(targetKey);
  if (from < 0 || to < 0) return;
  keys.splice(from, 1);
  keys.splice(to, 0, draggedKey);
  void saveColumnLayout(orderInventoryColumns(columnLayout.value, keys));
}
async function moveColumnByStep(key, step) {
  const movable = columns.value
    .filter((column) => column.key !== "name")
    .map((column) => column.key);
  const index = movable.indexOf(key);
  const nextIndex = index + step;
  if (index < 0 || nextIndex < 0 || nextIndex >= movable.length) return;
  moveColumn(key, movable[nextIndex]);
}
async function deleteCustomColumn(column) {
  if (!canManageColumns.value || !column?.custom || columnSaving.value) return;
  const confirmed = await requestConfirmation(
    `Hapus kolom "${column.label}" beserta nilainya dari seluruh inventory tersimpan untuk area ${props.areaLabels[props.selectedArea]}? Tindakan ini tidak dapat dibatalkan.`,
    { confirmLabel: "Hapus kolom", tone: "danger" },
  );
  if (!confirmed) return;
  columnSaving.value = true;
  loadError.value = "";
  try {
    const { error } = await supabase.rpc("remove_inventory_custom_column", {
      p_area: props.selectedArea,
      p_column_key: column.key,
    });
    if (error) throw error;
    columnLayout.value = columnLayout.value.filter(
      (entry) => entry.key !== column.key,
    );
    items.value = items.value.map((item) => {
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
    loadError.value =
      shiftsAccess.value.message || "Shift ini tidak dapat diisi saat ini.";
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
          .upsert(
            {
              operational_date: selectedDate.value,
              area: props.selectedArea,
              items: cleanRemovedCustomFields(items.value).map((item) => {
                const movement = {
                  name: item.name,
                  in: item.in ?? "",
                  out: item.out ?? "",
                  unpredicted_out: item.unpredicted_out ?? "",
                  waste: item.waste ?? "",
                  test_product: item.test_product ?? "",
                };
                if (item.recipe_out_unit)
                  movement.recipe_out_unit = item.recipe_out_unit;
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
              updated_by_name:
                props.user.user_metadata?.full_name ||
                props.user.user_metadata?.name ||
                props.user.email,
            },
            { onConflict: "outlet_id,operational_date,area" },
          )
          .select("updated_at")
          .single();
        if (error) throw error;
        savedAt = savedMovement.updated_at || savedAt;
      }
      const day = currentDay();
      day.draftShift = null;
      day.draftUpdatedAt = "";
      day.middleItems = items.value.map((item) => ({ ...item }));
      day.middleUpdatedAt = savedAt;
      saveLocalRecord(day);
    } else {
      if (!props.isTester) {
        const { data: savedSession, error } = await supabase
          .from("inventory_sessions")
          .upsert(
            {
              operational_date: selectedDate.value,
              area: props.selectedArea,
              shift: selectedShift.value,
              submitted_by: props.user.id,
              submitted_by_name:
                props.user.user_metadata?.full_name ||
                props.user.user_metadata?.name ||
                props.user.email,
              items: cleanRemovedCustomFields(items.value).map((item) => {
                const sessionItem = { ...item };
                delete sessionItem.kasir_recipe_out;
                return sessionItem;
              }),
              is_submitted: true,
            },
            { onConflict: "outlet_id,operational_date,area,shift" },
          )
          .select("submitted_at")
          .single();
        if (error) throw error;
        savedAt = savedSession.submitted_at || savedAt;
      }
      const day = currentDay();
      day.draftShift = null;
      day.draftUpdatedAt = "";
      const submittedByName =
        props.user.user_metadata?.full_name ||
        props.user.user_metadata?.name ||
        props.user.email ||
        "Pengguna";
      if (selectedShift.value === "Opening") {
        day.openingItems = items.value.map((item) => ({ ...item }));
        day.openingBy = submittedByName;
        day.openingRole = props.role;
        day.openingSubmittedAt = savedAt;
      } else {
        day.closingItems = items.value.map((item) => ({ ...item }));
        day.closingBy = submittedByName;
        day.closingRole = props.role;
        day.closingSubmittedAt = savedAt;
      }
      saveLocalRecord(day);
    }
    statusMessage.value = `${selectedShift.value} berhasil disimpan.`;
    submittedAt.value = savedAt;
    submittedBy.value =
      props.user.user_metadata?.full_name ||
      props.user.user_metadata?.name ||
      props.user.email ||
      "Pengguna";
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
    "work_schedules",
  ].includes(table);
  const productionInventory =
    !props.isTester &&
    ["inventory_sessions", "inventory_daily_movements"].includes(table);
  if (
    (sharedConfiguration || productionInventory) &&
    !saving.value &&
    !columnSaving.value
  ) {
    void loadInventory();
  }
}
watch(
  () => [props.selectedArea, props.role, props.user.id],
  () => void loadInventory(),
);
watch(isMonthlyMode, (isMonthly) => {
  if (!isMonthly) void loadInventory();
});
watch(
  () => props.selectedArea,
  () => {
    itemSearchQuery.value = "";
    newItemUnit.value = "";
  },
);
watch(
  [columns, () => visibleItemEntries.value.length, pending],
  async () => {
    await nextTick();
    measureInventoryTable();
  },
  { flush: "post" },
);
watch(selectedDate, (date) => {
  if (props.isTester)
    localStorage.setItem("diw_v02_inventory_operational_date", date);
});
watch(selectedShift, () => {
  const day = getLocalRecord(selectedDate.value, props.selectedArea);
  submittedAt.value =
    selectedShift.value === "Opening"
      ? day?.openingSubmittedAt || ""
      : selectedShift.value === "Closing"
        ? day?.closingSubmittedAt || ""
        : day?.middleUpdatedAt || "";
  submittedBy.value =
    selectedShift.value === "Opening"
      ? day?.openingBy || ""
      : selectedShift.value === "Closing"
        ? day?.closingBy || ""
        : "";
});
onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  window.addEventListener("resize", measureInventoryTable);
  shiftWindowTimer = window.setInterval(() => {
    currentMinute.value = jakartaMinuteOfDay();
  }, 15_000);
  void nextTick(measureInventoryTable);
  void loadInventory();
});
onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  window.removeEventListener("resize", measureInventoryTable);
  if (shiftWindowTimer) window.clearInterval(shiftWindowTimer);
});
</script>
<template>
  <MonthlyInventoryPage
    v-if="isMonthlyMode"
    :user="user"
    :role="role"
    :selected-area="selectedArea"
    :areas="areas"
    :area-labels="areaLabels"
    :can-select-area="canSelectArea"
    @area-change="emit('area-change', $event)"
    @submitted="emit('submitted')"
  />
  <section v-else class="page-section inventory-page">
    <header class="section-heading inventory-heading">
      <div class="inventory-heading-copy">
        <p class="eyebrow">{{ translate("OPERASIONAL HARIAN") }}</p>
        <h1>
          {{ translate("Daily Inventory") }}
          {{ translate(areaLabels[selectedArea]) }}
        </h1>
        <p class="muted">
          {{ dateLabel }} · {{ translate("zona waktu Asia/Jakarta") }}
        </p>
      </div>
      <div
        v-if="canSelectArea"
        class="area-tabs inventory-area-tabs"
        role="group"
        :aria-label="translate('Pilih area inventory')"
      >
        <button
          v-for="area in areas"
          :key="area"
          type="button"
          :class="{ active: selectedArea === area }"
          :aria-pressed="selectedArea === area"
          @click="emit('area-change', area)"
        >
          {{ translate(areaLabels[area]) }}
        </button>
      </div>
    </header>
    <section class="card inventory-controls">
      <label>
        {{ translate("Tanggal") }}
        <input
          v-model="selectedDate"
          type="date"
          :disabled="!isTester"
          @change="onDateChange"
        />
      </label>
      <label>
        {{ translate("Shift") }}
        <select v-model="selectedShift" :disabled="!shiftsAccess.shifts.length">
          <option
            v-for="shift in shiftsAccess.shifts"
            :key="shift"
            :value="shift"
          >
            {{ shift }}
          </option>
          <option v-if="!shiftsAccess.shifts.length" value="Opening">
            {{ translate("Tidak tersedia") }}
          </option>
        </select>
      </label>
      <button
        class="secondary-button"
        type="button"
        :disabled="pending || isReadOnly"
        @click="copyPrevious"
      >
        <Clock3 aria-hidden="true" />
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
      <div class="inventory-item-counters" aria-label="Ringkasan item inventory">
        <div>
          <small>{{ translate("Item") }}</small>
          <strong>{{ items.length }}</strong>
        </div>
        <div>
          <small>{{ translate("Terisi") }}</small>
          <strong>{{ filledItemCount }}</strong>
        </div>
      </div>
    </section>
    <p v-if="shiftsAccess.message" class="notice warning">
      {{ translate(shiftsAccess.message) }}
    </p>
    <p v-if="isTester" class="notice">
      {{
        translate(
          "Mode Testing: perubahan hanya tersimpan di perangkat ini dan tidak memengaruhi inventory operasional.",
        )
      }}
    </p>
    <p v-if="recipeUsageError" class="notice warning" role="status">
      {{ translate(recipeUsageError) }}
    </p>
    <p v-if="submittedAt" class="muted submit-meta">
      {{ translate("Terakhir disimpan") }}
      {{ submittedBy ? `${translate("oleh")} ${submittedBy} · ` : ""
      }}{{
        new Date(submittedAt).toLocaleString(
          language === "en" ? "en-US" : "id-ID",
        )
      }}
    </p>
    <p v-if="statusMessage" class="notice">{{ translate(statusMessage) }}</p>
    <p v-if="loadError" class="notice warning" role="alert">
      {{ translate(loadError) }}
    </p>
    <p v-if="pending" class="muted">{{ translate("Memuat inventory...") }}</p>
    <section v-else class="card inventory-card">
      <div class="inventory-search-tools">
        <label class="inventory-search-field">
          <Search aria-hidden="true" />
          <input
            v-model="itemSearchQuery"
            type="search"
            maxlength="120"
            :aria-label="translate('Cari nama barang')"
            :placeholder="translate('Cari nama barang...')"
            :disabled="pending"
          />
        </label>
        <form
          v-if="showAddCatalogItem"
          class="inventory-add-item-form"
          @submit.prevent="addCatalogItem"
        >
          <span class="muted"
            >{{ translate("Tambah barang baru:") }} {{ searchItemName }}</span
          >
          <input
            v-model="newItemUnit"
            :aria-label="translate('Satuan (boleh kosong)')"
            :placeholder="translate('Satuan (boleh kosong)')"
            maxlength="40"
            :disabled="catalogItemSaving"
          />
          <button
            class="secondary-button"
            type="submit"
            :disabled="catalogItemSaving"
          >
            {{
              catalogItemSaving
                ? translate("Menyimpan...")
                : translate("Tambah barang")
            }}
          </button>
        </form>
      </div>
      <p class="muted">
        {{
          translate(
            "Isi Out (Unpredicted) untuk pemakaian tambahan yang tidak tercatat dari Kasir. Nilainya terpisah dari Out otomatis.",
          )
        }}
      </p>
      <div
        ref="inventoryHorizontalScrollbar"
        class="inventory-horizontal-scroll"
        aria-hidden="true"
        @scroll="syncInventoryScroll"
      >
        <div
          class="inventory-horizontal-scroll-spacer"
          :style="{ width: `${inventoryTableWidth}px` }"
          aria-hidden="true"
        ></div>
      </div>
      <div
        ref="inventoryTableScrollElement"
        class="table-scroll"
        :class="{ 'table-scroll--dragging': inventoryTableDragging }"
        tabindex="0"
        :aria-label="translate('Tabel Daily Inventory. Geser untuk melihat kolom lainnya.')"
        @wheel="scrollInventoryOnWheel"
        @keydown="scrollInventoryByKeyboard"
        @pointerdown="startInventoryPointerScroll"
        @pointermove="moveInventoryPointerScroll"
        @pointerup="endInventoryPointerScroll"
        @pointercancel="endInventoryPointerScroll"
      >
        <table
          ref="inventoryTableElement"
          class="inventory-table"
          :style="{
            transform: `translateX(-${inventoryScrollLeft}px)`,
            '--inventory-scroll-left': `${inventoryScrollLeft}px`,
          }"
        >
          <thead>
            <tr>
              <th v-for="column in columns" :key="column.key">
                <div class="inventory-column-heading">
                  <span>{{ translate(column.label) }}</span>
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
                    :class="{
                      'inventory-item-name--recipe': isRecipeUsedItem(
                        entry.item.name,
                      ),
                    }"
                    :title="
                      isRecipeUsedItem(entry.item.name)
                        ? translate('Digunakan dalam resep')
                        : undefined
                    "
                  >
                    {{ entry.item.name }}
                  </span>
                  <small
                    v-if="
                      catalog.find((row) => row.name === entry.item.name)
                        ?.unit || entry.item.recipe_out_unit
                    "
                    class="unit-label"
                  >
                    {{
                      catalog.find((row) => row.name === entry.item.name)
                        ?.unit || entry.item.recipe_out_unit
                    }}
                  </small>
                </span>
                <span
                  v-else-if="
                    selectedShift === 'Closing' && column.key === 'spoiled'
                  "
                >
                  {{ formatSignedVariance(entry.item.spoiled) || "—" }}
                </span>
                <input
                  v-else-if="
                    column.type === 'text' ||
                    column.key === 'note' ||
                    column.key === 'order'
                  "
                  :value="entry.item[column.key]"
                  :aria-label="translate(`${column.label} ${entry.item.name}`)"
                  :disabled="
                    isReadOnly ||
                    (column.key === 'out' && isRecipeOutLocked(entry.item)) ||
                    (isToken(entry.item) &&
                      [
                        'in',
                        'out',
                        'unpredicted_out',
                        'waste',
                        'test_product',
                        'spoiled',
                      ].includes(column.key))
                  "
                  @input="
                    editItem(entry.index, column.key, $event.target.value)
                  "
                />
                <input
                  v-else
                  :value="
                    Number(entry.item[column.key]) === 0
                      ? ''
                      : entry.item[column.key]
                  "
                  type="number"
                  min="0"
                  step="any"
                  :readonly="
                    ['Closing', 'Middle'].includes(selectedShift) &&
                    column.key === 'opening'
                  "
                  :aria-readonly="
                    ['Closing', 'Middle'].includes(selectedShift) &&
                    column.key === 'opening'
                  "
                  :aria-label="translate(`${column.label} ${entry.item.name}`)"
                  :disabled="
                    isReadOnly ||
                    (column.key === 'out' && isRecipeOutLocked(entry.item)) ||
                    (['Closing', 'Middle'].includes(selectedShift) &&
                      column.key === 'opening') ||
                    (selectedShift === 'Opening' && column.key === 'ending') ||
                    (selectedShift === 'Closing' && column.key === 'spoiled') ||
                    (isToken(entry.item) &&
                      [
                        'in',
                        'out',
                        'unpredicted_out',
                        'waste',
                        'test_product',
                        'spoiled',
                      ].includes(column.key))
                  "
                  @input="
                    editItem(entry.index, column.key, $event.target.value)
                  "
                />
                <small
                  v-if="column.key === 'out' && isRecipeOutLocked(entry.item)"
                  class="recipe-out-lock"
                >
                  {{ translate("Otomatis dari resep") }}
                </small>
              </td>
            </tr>
            <tr v-if="!visibleItemEntries.length">
              <td :colspan="columns.length" class="empty-cell">
                {{
                  items.length
                    ? translate("Tidak ada barang yang cocok dengan pencarian.")
                    : translate("Katalog area ini belum memiliki barang.")
                }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted inventory-footnote">
        {{ visibleItemEntries.length }} / {{ items.length }}
        {{ translate("barang ditampilkan") }} ·
        {{ translate("draft tersimpan otomatis di browser sebelum disubmit.") }}
      </p>
    </section>
    <footer class="inventory-submit-bar">
      <span class="inventory-progress">
        {{ translate("Progres") }}:
        <strong>{{ filledItemCount }}/{{ items.length }}</strong>
        {{ translate("item diisi") }}
      </span>
      <div class="inventory-submit-actions">
        <button
          class="inventory-reset-button"
          type="button"
          :disabled="isReadOnly || saving || pending || !items.length"
          @click="resetInventory"
        >
          <RotateCcw aria-hidden="true" />
          {{ translate("Reset") }}
        </button>
        <button
          class="primary-button inventory-submit-button"
          type="button"
          :disabled="!canSubmit"
          @click="submitInventory"
        >
          <CheckCircle2 aria-hidden="true" />
          {{ saving ? translate("Menyimpan...") : translate("Submit") }}
        </button>
      </div>
    </footer>
  </section>
</template>
<style scoped>
.inventory-page {
  display: grid;
  gap: 14px;
  padding-bottom: 76px;
}

.inventory-page .inventory-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  margin: 0;
}

.inventory-heading-copy { min-width: 0; }
.inventory-heading-copy .eyebrow { margin-bottom: 5px; }
.inventory-heading-copy h1 { margin: 0; }
.inventory-heading-copy .muted { margin: 5px 0 0; }

.inventory-area-tabs {
  display: flex;
  flex: 0 0 auto;
  gap: 3px;
  margin: 0;
  padding: 3px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
}

.inventory-area-tabs button {
  min-width: 56px;
  min-height: 34px;
  padding: 7px 12px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #475569;
  font-size: 12px;
  font-weight: 650;
}

.inventory-area-tabs button.active {
  background: #0f172a;
  color: #fff;
  box-shadow: 0 2px 6px rgb(15 23 42 / 15%);
}

.inventory-page .inventory-controls {
  display: flex;
  align-items: flex-end;
  gap: 9px;
  margin: 0;
  padding: 12px;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 6px 18px rgb(15 23 42 / 4%);
}

.inventory-controls > label {
  display: grid;
  min-width: 112px;
  gap: 5px;
  color: #64748b;
  font-size: 10px;
  font-weight: 750;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.inventory-controls > label input,
.inventory-controls > label select {
  width: 100%;
  min-height: 38px;
  padding: 7px 10px;
  border: 1px solid #dbe4ea;
  border-radius: 9px;
  background: #f8fafc;
  color: #0f172a;
  font-size: 12px;
}

.inventory-controls > button.secondary-button {
  display: inline-flex;
  min-height: 38px;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 8px 11px;
  border: 1px solid #a7f3d0;
  border-radius: 9px;
  background: #ecfdf5;
  color: #047857;
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
}

.inventory-controls > button.secondary-button svg {
  width: 14px;
  height: 14px;
}

.inventory-item-counters {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

.inventory-item-counters > div {
  display: grid;
  min-width: 54px;
  gap: 2px;
  justify-items: center;
  padding: 5px 9px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  background: #f8fafc;
}

.inventory-item-counters > div:last-child {
  border-color: #a7f3d0;
  background: #ecfdf5;
}

.inventory-item-counters small {
  color: #64748b;
  font-size: 9px;
  font-weight: 750;
  text-transform: uppercase;
}

.inventory-item-counters strong {
  color: #0f172a;
  font-size: 13px;
  line-height: 1.1;
}

.inventory-item-counters > div:last-child strong { color: #047857; }

.inventory-page > .notice { margin: 0; }
.inventory-page > .submit-meta { margin: 0; }

.inventory-page .inventory-card {
  min-width: 0;
  overflow: clip;
  padding: 0;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 8px 22px rgb(15 23 42 / 4%);
}

.inventory-item-name--recipe {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 6px;
  background: #e2f5e8;
  color: #17613a;
  font-weight: 700;
}
.inventory-search-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
  padding: 12px;
  border-bottom: 1px solid #e2e8f0;
  background: #fff;
}
.inventory-search-field {
  position: relative;
  display: flex;
  width: min(100%, 290px);
  min-width: min(220px, 100%);
  align-items: center;
  color: #94a3b8;
}
.inventory-search-field > svg {
  position: absolute;
  left: 10px;
  width: 15px;
  height: 15px;
  pointer-events: none;
}
.inventory-search-field input {
  min-height: 36px;
  padding: 7px 10px 7px 32px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
  color: #0f172a;
  font-size: 12px;
}
.inventory-search-field input::placeholder { color: #94a3b8; }
.inventory-search-field input:focus {
  border-color: #94a3b8;
  background: #fff;
}
.inventory-search-field input,
.inventory-add-item-form input {
  min-height: 38px;
}
.inventory-add-item-form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 7px;
}

.inventory-add-item-form > span { font-size: 12px; }
.inventory-add-item-form input { width: 150px; }

.inventory-card > .muted:not(.inventory-footnote) {
  margin: 0;
  padding: 8px 13px;
  border-bottom: 1px solid #e2e8f0;
  background: #f8fafc;
  font-size: 11px;
}

.inventory-page .inventory-horizontal-scroll {
  height: 0;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
  touch-action: pan-x;
}
.inventory-page .inventory-horizontal-scroll::-webkit-scrollbar { display: none; }
.inventory-horizontal-scroll-spacer { height: 1px; }

.inventory-page .table-scroll {
  max-height: none;
  min-width: 0;
  max-width: 100%;
  width: 100%;
  overflow: visible;
  touch-action: pan-y;
  border: 0;
  border-radius: 0;
}
.inventory-page .table-scroll { cursor: grab; }
.inventory-page .table-scroll--dragging {
  cursor: grabbing;
  user-select: none;
}

.inventory-page .inventory-table {
  width: max-content;
  min-width: 100%;
  border-collapse: separate;
  border-spacing: 0;
}

.inventory-page .inventory-table th {
  position: sticky;
  top: 64px;
  z-index: 2;
  padding: 9px 10px;
  border-bottom: 1px solid #e2e8f0;
  background: #f1f5f9;
  color: #64748b;
  font-size: 9px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  white-space: nowrap;
}

.inventory-page .inventory-table th:first-child,
.inventory-page .inventory-table td:first-child {
  z-index: 3;
  transform: translateX(var(--inventory-scroll-left, 0px));
  background-clip: padding-box;
  box-shadow: 1px 0 0 #e2e8f0, 8px 0 10px -10px rgb(15 23 42 / 40%);
}
.inventory-page .inventory-table td:first-child { position: relative; }
.inventory-page .inventory-table th:first-child { z-index: 4; }
.inventory-page .inventory-table tbody tr:hover td:first-child { background: #f8fafc; }

@media (max-width: 720px) {
  .inventory-page .inventory-table th { top: 128px; }
}

@media (max-width: 480px) {
  .inventory-page .inventory-table th { top: 148px; }
}

.inventory-page .inventory-table td {
  padding: 7px 9px;
  border-bottom: 1px solid #e2e8f0;
  background: #fff;
  color: #0f172a;
  font-size: 11px;
}

.inventory-page .inventory-table tbody tr:last-child td { border-bottom: 0; }
.inventory-page .inventory-table tbody tr:hover td { background: #f8fafc; }

.inventory-page .inventory-table input:not([type="checkbox"]) {
  width: 80px;
  max-width: 100%;
  min-width: 66px;
  min-height: 30px;
  padding: 5px 7px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #0f172a;
  font-size: 11px;
}

.inventory-page .inventory-table input:disabled {
  border-color: transparent;
  background: transparent;
  color: #475569;
  opacity: 1;
}

.inventory-page .inventory-table td:first-child { min-width: 170px; font-weight: 700; }

.inventory-page .unit-label {
  display: inline;
  margin-left: 4px;
  color: #94a3b8;
  font-size: 9px;
  font-weight: 500;
}

.inventory-page .inventory-footnote {
  margin: 0;
  padding: 8px 12px;
  border-top: 1px solid #e2e8f0;
  background: #fff;
  font-size: 10px;
}

.inventory-page .inventory-submit-bar {
  position: fixed;
  z-index: 30;
  right: 0;
  bottom: 0;
  left: 304px;
  display: flex;
  min-height: 54px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 24px;
  border-top: 1px solid #e2e8f0;
  background: rgb(255 255 255 / 96%);
  box-shadow: 0 -4px 20px rgb(15 23 42 / 6%);
  backdrop-filter: blur(8px);
}

.inventory-progress {
  color: #64748b;
  font-size: 12px;
}

.inventory-progress strong {
  color: #0f172a;
  font-variant-numeric: tabular-nums;
}

.inventory-submit-actions { display: flex; align-items: center; gap: 8px; }

.inventory-submit-actions button {
  display: inline-flex;
  min-height: 36px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  background: #fff;
  color: #334155;
  font-size: 11px;
  font-weight: 700;
}

.inventory-submit-actions button svg { width: 14px; height: 14px; }

.inventory-submit-actions .inventory-submit-button {
  border-color: #059669;
  background: #059669;
  color: #fff;
}

.inventory-submit-actions .inventory-submit-button:hover:not(:disabled) {
  background: #047857;
}

@media (max-width: 900px) {
  .inventory-page .inventory-submit-bar { left: 0; }
}

@media (max-width: 640px) {
  .inventory-page .inventory-heading {
    align-items: stretch;
    flex-direction: column;
  }
  .inventory-area-tabs { align-self: flex-start; }
  .inventory-page .inventory-controls {
    align-items: stretch;
    flex-wrap: wrap;
  }
  .inventory-controls > label { flex: 1 1 120px; }
  .inventory-item-counters { margin-left: auto; }
  .inventory-page .inventory-submit-bar {
    padding: 8px 12px;
  }
}
</style>
