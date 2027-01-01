<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Clock3 } from "@lucide/vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { formatRupiah } from "../domain/currency.js";
import { getBookkeepingDateRange } from "../domain/bookkeeping.js";
import { getShiftForOrder } from "../domain/shiftHistory.js";
import { getShiftPeriod } from "../domain/shiftPeriod.js";
import { reservationOrderNetSalesCents } from "../domain/reservationSales.js";
import { watchForToast } from "../domain/toast.js";
import {
  baristaClosingVariance,
  aggregateMonthlyInventoryItems,
  buildInventoryHistoryRecords,
  formatSignedVariance,
  inventoryMonthEnd,
  inventoryMonthStart,
  inventoryExportColumnDescriptors,
  normalizeInventoryColumnLayout,
  previousInventoryMonthStart,
  resolveInventoryPeriodMode,
  todayJakarta
} from "../domain/inventory.js";
import OrderDetailsDialog from "./OrderDetailsDialog.vue";
import DateRangePicker from "./DateRangePicker.vue";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  inventoryMode: { type: String, default: "Daily" },
  pendingInventoryMode: { type: String, default: null },
  inventoryModeEffectiveDate: { type: String, default: "" },
  selectedArea: { type: String, required: true },
  areas: { type: Array, required: true },
  areaLabels: { type: Object, required: true },
  canSelectArea: { type: Boolean, required: true },
  isTester: { type: Boolean, required: true }
});
const emit = defineEmits(["area-change"]);

const records = ref([]);
const monthlyClosings = ref([]);
const currentDate = ref(todayJakarta());
const pending = ref(false);
const loadError = ref("");
const cashierOrders = ref([]);
const cashierOrderShifts = ref([]);
const cashierOrdersPending = ref(false);
const cashierOrdersError = ref("");
const cashierShifts = ref([]);
const cashierShiftsPending = ref(false);
const cashierShiftsError = ref("");
const cashierRefunds = ref([]);
const cashierRefundsPending = ref(false);
const cashierRefundsError = ref("");
const cashierReservations = ref([]);
const cashierReservationsPending = ref(false);
const cashierReservationsError = ref("");
const cashierHistoryTab = ref("orders");
const cashierFromDate = ref("");
const cashierToDate = ref("");
const cashierPageSize = ref(10);
const cashierPageIndex = ref(0);
const cashierOrderMessage = ref("");
const selectedCashierOrder = ref(null);
const deletingCashierOrder = ref(null);
const cashierOrderDeletePending = ref(false);
const cashierOrderDeleteError = ref("");
const cashierShiftMessage = ref("");
const deletingCashierShift = ref(null);
const cashierShiftDeletePending = ref(false);
const cashierShiftDeleteError = ref("");
const cashierReservationMessage = ref("");
const deletingCashierReservation = ref(null);
const cashierReservationDeletePending = ref(false);
const cashierReservationDeleteError = ref("");
const pageIndex = ref(0);
const monthlyPageIndex = ref(0);
const selectedDetailDay = ref(null);
const historyDetailDialog = ref(null);
const historyDetailTrigger = ref(null);
const deletingDate = ref("");
const deleteError = ref("");
const requestVersion = ref(0);
const deletingHistory = ref(false);
const exporting = ref(false);
const exportingDate = ref("");
const exportError = ref("");
const exportMessage = ref("");
let cashierRequestVersion = 0;
let cashierShiftRequestVersion = 0;
let cashierRefundRequestVersion = 0;
let cashierReservationRequestVersion = 0;
let historyDateTimer;

watchForToast(loadError);
watchForToast(cashierOrdersError);
watchForToast(cashierShiftsError);
watchForToast(cashierRefundsError);
watchForToast(cashierReservationsError);
watchForToast(cashierOrderDeleteError);
watchForToast(cashierShiftDeleteError);
watchForToast(cashierReservationDeleteError);
watchForToast(deleteError);
watchForToast(exportError);

const area = computed(() => {
  const requested = props.canSelectArea ? props.selectedArea : props.role;
  return props.areas.includes(requested) ? requested : (props.areas[0] || "waiter");
});
const weeks = computed(() => {
  const byMonday = new Map();
  records.value
    .filter(day =>
      day.date &&
      (day.openingSubmittedAt || day.closingSubmittedAt || day.dailySubmittedAt || day.hasMovement) &&
      (day.area || "waiter") === area.value
    )
    .sort((a, b) => b.date.localeCompare(a.date))
    .forEach(day => {
      const monday = mondayOfISODate(day.date);
      if (!byMonday.has(monday)) byMonday.set(monday, []);
      byMonday.get(monday).push(day);
    });

  return [...byMonday.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([monday, days]) => ({
      monday,
      days: days.sort((a, b) => b.date.localeCompare(a.date))
    }));
});
const isMonthlyMode = computed(() => {
  const date = currentDate.value;
  return !props.isTester && resolveInventoryPeriodMode({
    inventoryMode: props.inventoryMode,
    pendingInventoryMode: props.pendingInventoryMode,
    inventoryModeEffectiveDate: props.inventoryModeEffectiveDate,
    date
  }) === "Monthly";
});
const monthlyPeriods = computed(() => {
  const starts = new Set();
  if (isMonthlyMode.value) starts.add(inventoryMonthStart(currentDate.value));
  for (const day of records.value) {
    if (
      day.date &&
      (day.openingSubmittedAt || day.closingSubmittedAt || day.dailySubmittedAt || day.hasMovement) &&
      (day.area || "waiter") === area.value
    ) {
      starts.add(inventoryMonthStart(day.date));
    }
  }
  for (const closing of monthlyClosings.value) {
    if (closing.period_start) starts.add(String(closing.period_start).slice(0, 10));
  }

  return [...starts]
    .filter(Boolean)
    .sort((left, right) => right.localeCompare(left))
    .map(periodStart => {
      const periodDays = records.value.filter(day =>
        (day.area || "waiter") === area.value &&
        day.date >= periodStart &&
        day.date <= inventoryMonthEnd(periodStart)
      );
      const closing = monthlyClosings.value.find(row =>
        String(row.period_start).slice(0, 10) === periodStart
      ) || null;
      const previousMonth = previousInventoryMonthStart(periodStart);
      const previousMonthlyClosing = monthlyClosings.value.find(row =>
        String(row.period_start).slice(0, 10) === previousMonth
      );
      const previousDailyClosing = records.value
        .filter(day =>
          (day.area || "waiter") === area.value &&
          day.date < periodStart &&
          day.closingSubmittedAt
        )
        .sort((left, right) => right.date.localeCompare(left.date))[0];
      const openingItems = previousMonthlyClosing?.items ||
        previousDailyClosing?.closingItems || [];
      const openingSnapshotItems = openingItems.map(item => ({
        ...item,
        opening: item.ending ?? item.opening ?? "",
        ending: ""
      }));
      const movements = periodDays.map(day => ({ items: day.movementItems || [] }));
      const names = new Set([
        ...openingItems.map(item => item.name),
        ...(closing?.items || []).map(item => item.name),
        ...movements.flatMap(row => row.items.map(item => item.name))
      ].filter(Boolean));
      const summaryItems = aggregateMonthlyInventoryItems(
        [...names].map(name => ({ name })),
        movements,
        openingItems
      );
      const detailItems = summaryItems;
      const previousClosingDate = previousMonthlyClosing?.period_start ||
        previousDailyClosing?.date || "";
      const openingLabel = previousClosingDate
        ? `${translate("Otomatis dari closing")} ${previousClosingDate.slice(0, 7)}`
        : "";
      const latestMovement = periodDays
        .filter(day => day.movementUpdatedAt)
        .sort((left, right) => right.date.localeCompare(left.date))[0];
      const periodLabel = new Intl.DateTimeFormat(
        language.value === "en" ? "en-US" : "id-ID",
        { month: "long", year: "numeric", timeZone: "UTC" }
      ).format(new Date(`${periodStart}T00:00:00Z`));
      return {
        date: periodStart,
        periodLabel,
        periodStart,
        periodEnd: inventoryMonthEnd(periodStart),
        periodLabel,
        openingBy: openingLabel,
        openingSubmittedAt: previousMonthlyClosing?.submitted_at ||
          previousDailyClosing?.closingSubmittedAt || "",
        openingItems: openingSnapshotItems,
        closingBy: closing?.submitted_by_name || "",
        closingSubmittedAt: closing?.submitted_at || "",
        closingItems: closing?.items || [],
        monthlyMovementItems: detailItems,
        monthlyMovementAt: latestMovement?.movementUpdatedAt || "",
        days: periodDays
      };
    });
});
const currentMonthlyPeriod = computed(() =>
  monthlyPeriods.value[monthlyPageIndex.value] || null
);
const currentWeek = computed(() => weeks.value[pageIndex.value] || null);
const days = computed(() => currentWeek.value?.days || []);
const showLegacyDaily = computed(() =>
  area.value === "barista" && days.value.some(day => day.dailySubmittedAt)
);
const isAdmin = computed(() => ["admin", "superadmin"].includes(props.role));
const canDelete = computed(() => isAdmin.value || props.isTester);
const canExport = computed(() => isAdmin.value || props.isTester);
const canExportDay = computed(() =>
  isAdmin.value ||
  props.isTester ||
  props.areas.includes(String(props.role || "").toLowerCase())
);
const canViewCashierHistory = isAdmin;
const cashierPageSizes = [10, 20, 30, 50, 100, 0];
const cashierHistoryPending = computed(() => {
  if (cashierHistoryTab.value === "shifts") {
    return cashierShiftsPending.value || cashierShiftDeletePending.value;
  }
  if (cashierHistoryTab.value === "refunds") return cashierRefundsPending.value;
  if (cashierHistoryTab.value === "reservations") {
    return cashierReservationsPending.value || cashierReservationDeletePending.value;
  }
  return cashierOrdersPending.value;
});
const activeCashierHistoryRows = computed(() => {
  if (cashierHistoryTab.value === "shifts") return cashierShifts.value;
  if (cashierHistoryTab.value === "refunds") return cashierRefunds.value;
  if (cashierHistoryTab.value === "reservations") return cashierReservations.value;
  return cashierOrders.value;
});
const cashierHistoryPageCount = computed(() => cashierPageSize.value === 0
  ? 1
  : Math.max(1, Math.ceil(activeCashierHistoryRows.value.length / cashierPageSize.value))
);
const cashierHistoryPageRows = computed(() => {
  if (cashierPageSize.value === 0) return activeCashierHistoryRows.value;
  const start = cashierPageIndex.value * cashierPageSize.value;
  return activeCashierHistoryRows.value.slice(start, start + cashierPageSize.value);
});
const cashierHistoryRangeStart = computed(() =>
  activeCashierHistoryRows.value.length
    ? cashierPageSize.value === 0
      ? 1
      : cashierPageIndex.value * cashierPageSize.value + 1
    : 0
);
const cashierHistoryRangeEnd = computed(() =>
  cashierPageSize.value === 0
    ? activeCashierHistoryRows.value.length
    : Math.min(
      (cashierPageIndex.value + 1) * cashierPageSize.value,
      activeCashierHistoryRows.value.length
    )
);
const areaLabel = computed(() => props.areaLabels[area.value] || area.value);

const detailColumns = computed(() => {
  if (area.value === "kitchen") {
    return [
      { key: "name", label: "Nama Barang" },
      { key: "opening", label: "Stock Awal" },
      { key: "in", label: "In" },
      { key: "out", label: "Out" },
      { key: "unpredicted_out", label: "Out (Unpredicted)" },
      { key: "waste", label: "Waste" },
      { key: "test_product", label: "Test Product" },
      { key: "spoiled", label: "Spoiled" },
      { key: "note", label: "Keterangan" },
      { key: "ending", label: "Stock Akhir" },
      { key: "order", label: "Order" }
    ];
  }
  if (area.value === "barista") {
    return [
      { key: "name", label: "Nama Barang" },
      { key: "opening", label: "Stock Awal" },
      { key: "in", label: "In" },
      { key: "out", label: "Out" },
      { key: "unpredicted_out", label: "Out (Unpredicted)" },
      { key: "waste", label: "Waste" },
      { key: "test_product", label: "Test Product" },
      { key: "ending", label: "Stock Akhir" },
      { key: "spoiled", label: "Spoiled" },
      { key: "note", label: "Keterangan" }
    ];
  }
  return [
    { key: "name", label: "Nama Barang" },
    { key: "opening", label: "Stock Awal" },
    { key: "in", label: "In" },
    { key: "out", label: "Out" },
    { key: "unpredicted_out", label: "Out (Unpredicted)" },
    { key: "waste", label: "Waste" },
    { key: "test_product", label: "Test Product" },
    { key: "spoiled", label: "Spoiled" },
    { key: "ending", label: "Stock Akhir" },
    { key: "note", label: "Keterangan" }
  ];
});

function mondayOfISODate(date) {
  const monday = new Date(`${date}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

function addDays(date, count) {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCDate(result.getUTCDate() + count);
  return result.toISOString().slice(0, 10);
}

function weekLabel(monday) {
  const sunday = addDays(monday, 6);
  const start = new Date(`${monday}T00:00:00Z`);
  const end = new Date(`${sunday}T00:00:00Z`);
  const locale = language.value === "en" ? "en-US" : "id-ID";
  const startLabel = start.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  });
  const endLabel = end.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  });
  return `${startLabel}–${endLabel}`;
}

function displayName(value) {
  const name = String(value || "").trim();
  if (!name) return translate("Pengguna");
  if (!name.includes("@")) return name;
  const email = String(props.user?.email || "").trim();
  const ownName = props.user?.user_metadata?.full_name ||
    props.user?.user_metadata?.name ||
    translate("Pengguna");
  return email && name.toLowerCase() === email.toLowerCase() ? ownName : translate("Pengguna");
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString(language.value === "en" ? "en-US" : "id-ID");
}

function getCashierOrderShiftPeriod(order) {
  const shift = getShiftForOrder(
    order,
    cashierOrderShifts.value,
    order?.created_by
  );
  return getShiftPeriod(shift?.startedAt);
}

function reservationStatusTitle(status) {
  const labels = {
    booked: "Terjadwal",
    in_progress: "Berlangsung",
    completed: "Selesai",
    cancelled: "Dibatalkan"
  };
  return labels[status] ? translate(labels[status]) : status || "—";
}

function valueForCell(item, column, shift) {
  const value = item?.[column.key];
  if (column.key === "spoiled") {
    return shift === "Closing"
      ? formatSignedVariance(baristaClosingVariance(item)) || "—"
      : "—";
  }
  return value === "" || value === null || value === undefined ? "—" : String(value);
}

function shiftSnapshots(day) {
  const shifts = [];
  if (day.monthlyMovementItems?.length) {
    shifts.push({
      label: "Pergerakan bulan ini",
      by: translate("Kasir dan inventory"),
      submittedAt: day.monthlyMovementAt,
      items: day.monthlyMovementItems
    });
  }
  if (day.openingSubmittedAt) {
    shifts.push({
      label: "Opening",
      by: day.openingBy,
      submittedAt: day.openingSubmittedAt,
      items: day.openingItems || day.items
    });
  }
  if (day.closingSubmittedAt) {
    shifts.push({
      label: "Closing",
      by: day.closingBy,
      submittedAt: day.closingSubmittedAt,
      items: day.closingItems || day.items
    });
  }
  if (day.dailySubmittedAt) {
    shifts.push({
      label: "Daily (versi lama)",
      by: day.dailyBy,
      submittedAt: day.dailySubmittedAt,
      items: day.dailyItems || day.items
    });
  }
  if (day.movementSnapshotItems?.length) {
    shifts.push({
      label: day.movementSource || "Pergerakan inventory",
      by: day.movementBy || (day.hasKasirMovement ? "Kasir" : "Pergerakan inventory"),
      submittedAt: day.movementUpdatedAt,
      items: day.movementSnapshotItems
    });
  }
  return shifts;
}

function localTestingRecords() {
  const stored = localStorage.getItem("diw_v02_testing");
  if (!stored) return [];
  const parsed = JSON.parse(stored);
  if (!parsed || !Array.isArray(parsed.records)) {
    throw new Error("Penyimpanan lokal Testing tidak valid.");
  }
  return parsed.records
    .filter(record =>
      record?.type === "daily" &&
      (record.area || "waiter") === area.value
    )
    .map(record => ({ ...record, area: record.area || "waiter" }));
}

async function loadHistory() {
  const request = ++requestVersion.value;
  pending.value = true;
  loadError.value = "";
  deleteError.value = "";
  try {
    if (props.isTester) {
      records.value = localTestingRecords();
      monthlyClosings.value = [];
    } else {
      if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
      const queries = [
        supabase
          .from("inventory_sessions")
          .select("operational_date, area, shift, submitted_by_name, items, submitted_at, is_submitted")
          .eq("area", area.value)
          .eq("is_submitted", true)
          .order("operational_date", { ascending: true })
          .order("submitted_at", { ascending: true }),
        supabase
          .from("inventory_daily_movements")
          .select("operational_date, area, items, updated_at, updated_by_name")
          .eq("area", area.value)
          .order("operational_date", { ascending: true })
      ];
      if (isMonthlyMode.value) {
        queries.push(
          supabase
            .from("inventory_monthly_closings")
            .select("period_start, area, items, submitted_by_name, submitted_at")
            .eq("area", area.value)
            .order("period_start", { ascending: true })
        );
      }
      const [sessionResult, movementResult, monthlyResult] = await Promise.all(queries);
      if (sessionResult.error) throw sessionResult.error;
      if (movementResult.error) throw movementResult.error;
      if (monthlyResult?.error) throw monthlyResult.error;
      const history = buildInventoryHistoryRecords(
        sessionResult.data || [],
        movementResult.data || []
      );
      if (request === requestVersion.value) {
        records.value = history;
        monthlyClosings.value = monthlyResult?.data || [];
      }
    }
    if (request === requestVersion.value) {
      pageIndex.value = 0;
      monthlyPageIndex.value = 0;
    }
  } catch (error) {
    console.error("Gagal memuat History:", error);
    if (request === requestVersion.value) {
      records.value = [];
      monthlyClosings.value = [];
      loadError.value = `History gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
    }
  } finally {
    if (request === requestVersion.value) pending.value = false;
  }
}

function getCashierHistoryDateRange() {
  const hasFromDate = Boolean(cashierFromDate.value);
  const hasToDate = Boolean(cashierToDate.value);
  if (hasFromDate !== hasToDate) {
    throw new Error("Isi tanggal awal dan akhir. Untuk satu hari, pilih tanggal yang sama.");
  }
  return hasFromDate
    ? getBookkeepingDateRange(cashierFromDate.value, cashierToDate.value)
    : null;
}

async function fetchCashierHistoryRows(buildQuery) {
  const rows = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await buildQuery().range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function loadCashierOrderShifts(orders, dateRange) {
  const shiftsById = new Map();
  const addShifts = shifts => {
    for (const shift of shifts || []) shiftsById.set(String(shift.id), shift);
  };
  const shiftFields = "id, cashier_id, employee_name, started_at, ended_at";
  const linkedShiftIds = [...new Set(
    orders.map(order => String(order.kasir_shift_id || "")).filter(Boolean)
  )];

  for (let offset = 0; offset < linkedShiftIds.length; offset += 100) {
    const { data, error } = await supabase
      .from("kasir_shifts")
      .select(shiftFields)
      .in("id", linkedShiftIds.slice(offset, offset + 100));
    if (error) throw error;
    addShifts(data);
  }

  const legacyOrders = orders.filter(order => !order.kasir_shift_id);
  const legacyOrderTimes = legacyOrders
    .map(order => Date.parse(order.created_at))
    .filter(Number.isFinite);
  if (legacyOrders.length && legacyOrderTimes.length) {
    const minOrderTime = legacyOrderTimes.reduce((min, time) => Math.min(min, time), Infinity);
    const maxOrderTime = legacyOrderTimes.reduce((max, time) => Math.max(max, time), -Infinity);
    const overlapRange = dateRange || {
      start: new Date(minOrderTime).toISOString(),
      end: new Date(maxOrderTime).toISOString()
    };
    const cashierIds = [...new Set(
      legacyOrders.map(order => String(order.created_by || "")).filter(Boolean)
    )];
    const buildQuery = () => {
      let query = supabase
        .from("kasir_shifts")
        .select(shiftFields)
        .lte("started_at", overlapRange.end)
        .or(`ended_at.gte.${overlapRange.start},ended_at.is.null`);
      if (cashierIds.length) query = query.in("cashier_id", cashierIds);
      return query
        .order("started_at", { ascending: false })
        .order("id", { ascending: false });
    };
    addShifts(await fetchCashierHistoryRows(buildQuery));
  }

  return [...shiftsById.values()].map(shift => ({
    ...shift,
    employeeId: String(shift.cashier_id || ""),
    startedAt: shift.started_at || "",
    endedAt: shift.ended_at || ""
  }));
}

async function loadCashierOrders() {
  if (!canViewCashierHistory.value) return;
  const request = ++cashierRequestVersion;
  cashierOrdersPending.value = true;
  cashierOrdersError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const dateRange = getCashierHistoryDateRange();
    const buildQuery = () => {
      let query = supabase
        .from("orders")
        .select("id, kasir_shift_id, created_by, display_order_number, customer_name, order_type, payment_method_title, subtotal, discount_amount, tax, additional_fee, total, cash_received, change_due, created_at, order_items(id, product_name, quantity, price, subtotal, discount_amount, promo_free_quantity, notes, bundle_components, order_item_refunds(id, quantity, amount, reservation_deposit_refund, reason, created_at)), order_charges(id, charge_type, charge_title, percentage, amount), order_promotions(code, title, discount_amount)");
      if (dateRange) {
        query = query
          .gte("created_at", dateRange.start)
          .lt("created_at", dateRange.end);
      }
      return query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
    };
    const orders = await fetchCashierHistoryRows(buildQuery);
    if (request !== cashierRequestVersion) return;
    const orderShifts = await loadCashierOrderShifts(orders, dateRange);
    if (request === cashierRequestVersion) {
      cashierOrderShifts.value = orderShifts;
      cashierOrders.value = orders.map(order => ({
        ...order,
        displayOrderNumber: order.display_order_number ?? order.id
      }));
    }
  } catch (error) {
    console.error("Gagal memuat History Kasir di Admin:", error);
    if (request === cashierRequestVersion) {
      cashierOrders.value = [];
      cashierOrderShifts.value = [];
      cashierOrdersError.value = `History Kasir gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
    }
  } finally {
    if (request === cashierRequestVersion) cashierOrdersPending.value = false;
  }
}

async function loadCashierShifts() {
  if (!canViewCashierHistory.value) return;
  const request = ++cashierShiftRequestVersion;
  cashierShiftsPending.value = true;
  cashierShiftsError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const dateRange = getCashierHistoryDateRange();
    const buildQuery = () => {
      let query = supabase
        .from("kasir_shifts")
        .select("id, cashier_id, employee_name, opening_cash, closing_cash, started_at, ended_at");
      if (dateRange) {
        query = query.or(
          `and(ended_at.gte.${dateRange.start},ended_at.lt.${dateRange.end}),and(ended_at.is.null,started_at.gte.${dateRange.start},started_at.lt.${dateRange.end})`
        );
      }
      return query
        .order("ended_at", { ascending: false, nullsFirst: true })
        .order("started_at", { ascending: false })
        .order("id", { ascending: false });
    };
    const shifts = await fetchCashierHistoryRows(buildQuery);
    if (request === cashierShiftRequestVersion) cashierShifts.value = shifts;
  } catch (error) {
    console.error("Gagal memuat History Shift Kasir di Admin:", error);
    if (request === cashierShiftRequestVersion) {
      cashierShifts.value = [];
      cashierShiftsError.value = `History Shift gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
    }
  } finally {
    if (request === cashierShiftRequestVersion) cashierShiftsPending.value = false;
  }
}

async function loadCashierRefunds() {
  if (!canViewCashierHistory.value) return;
  const request = ++cashierRefundRequestVersion;
  cashierRefundsPending.value = true;
  cashierRefundsError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const dateRange = getCashierHistoryDateRange();
    const buildQuery = () => {
      let query = supabase
        .from("order_item_refunds")
        .select("id, quantity, amount, reason, refunded_by, created_at, order_item:order_items!inner(product_name, order_id, order:orders!inner(id, display_order_number, customer_name))");
      if (dateRange) {
        query = query
          .gte("created_at", dateRange.start)
          .lt("created_at", dateRange.end);
      }
      return query
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
    };
    const refunds = await fetchCashierHistoryRows(buildQuery);
    if (request === cashierRefundRequestVersion) cashierRefunds.value = refunds;
  } catch (error) {
    console.error("Gagal memuat History Refund di Admin:", error);
    if (request === cashierRefundRequestVersion) {
      cashierRefunds.value = [];
      cashierRefundsError.value = `History Refund gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
    }
  } finally {
    if (request === cashierRefundRequestVersion) cashierRefundsPending.value = false;
  }
}

async function loadCashierReservations() {
  if (!canViewCashierHistory.value) return;
  const request = ++cashierReservationRequestVersion;
  cashierReservationsPending.value = true;
  cashierReservationsError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const dateRange = getCashierHistoryDateRange();
    const buildQuery = () => {
      let query = supabase
        .from("kasir_reservations")
        .select("id, customer_name, reserved_at, party_size, room_name, minimum_order, deposit_received_total, deposit_balance, status, created_at");
      if (dateRange) {
        query = query
          .gte("reserved_at", dateRange.start)
          .lt("reserved_at", dateRange.end);
      }
      return query
        .order("reserved_at", { ascending: false })
        .order("id", { ascending: false });
    };
    const reservations = await fetchCashierHistoryRows(buildQuery);
    if (request === cashierReservationRequestVersion) {
      const reservationOrderTotals = await loadReservationOrderTotals(reservations);
      if (request !== cashierReservationRequestVersion) return;
      cashierReservations.value = reservations.map(reservation => ({
        ...reservation,
        total_sales: reservationOrderTotals.get(reservation.id) || 0
      }));
    }
  } catch (error) {
    console.error("Gagal memuat History Reservasi di Admin:", error);
    if (request === cashierReservationRequestVersion) {
      cashierReservations.value = [];
      cashierReservationsError.value =
        `History Reservasi gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
    }
  } finally {
    if (request === cashierReservationRequestVersion) {
      cashierReservationsPending.value = false;
    }
  }
}

async function loadReservationOrderTotals(reservations) {
  const totalsByReservation = new Map();
  const reservationIds = reservations.map(reservation => reservation.id).filter(Boolean);
  const reservationBatchSize = 100;
  const pageSize = 500;

  for (let reservationOffset = 0; reservationOffset < reservationIds.length; reservationOffset += reservationBatchSize) {
    const reservationBatch = reservationIds.slice(
      reservationOffset,
      reservationOffset + reservationBatchSize
    );
    for (let orderOffset = 0; ; orderOffset += pageSize) {
      const { data, error } = await supabase
        .from("orders")
        .select("id, reservation_id, total, order_items(order_item_refunds(amount))")
        .in("reservation_id", reservationBatch)
        .order("id", { ascending: true })
        .range(orderOffset, orderOffset + pageSize - 1);
      if (error) throw error;

      for (const order of data || []) {
        totalsByReservation.set(
          order.reservation_id,
          (totalsByReservation.get(order.reservation_id) || 0) +
            reservationOrderNetSalesCents(order)
        );
      }

      if ((data || []).length < pageSize) break;
    }
  }

  return new Map(
    [...totalsByReservation].map(([reservationId, totalCents]) => [
      reservationId,
      totalCents / 100
    ])
  );
}

function loadActiveCashierHistory() {
  if (cashierHistoryTab.value === "shifts") {
    void loadCashierShifts();
  } else if (cashierHistoryTab.value === "refunds") {
    void loadCashierRefunds();
  } else if (cashierHistoryTab.value === "reservations") {
    void loadCashierReservations();
  } else {
    void loadCashierOrders();
  }
}

watch(cashierHistoryTab, () => {
  cashierPageIndex.value = 0;
  loadActiveCashierHistory();
});
watch(cashierPageSize, () => {
  cashierPageIndex.value = 0;
});
watch(cashierHistoryPageCount, pageCount => {
  if (cashierPageIndex.value >= pageCount) cashierPageIndex.value = pageCount - 1;
});

function changeCashierPage(pageIndex) {
  cashierPageIndex.value = Math.max(0, Math.min(pageIndex, cashierHistoryPageCount.value - 1));
}

function applyCashierDateFilter() {
  cashierPageIndex.value = 0;
  loadActiveCashierHistory();
}

function handleCashierDateRange(range) {
  cashierFromDate.value = range.start;
  cashierToDate.value = range.end;
  applyCashierDateFilter();
}

function clearCashierDateFilter() {
  cashierFromDate.value = "";
  cashierToDate.value = "";
  applyCashierDateFilter();
}

function changeArea(value) {
  if (!props.canSelectArea || !props.areas.includes(value)) return;
  emit("area-change", value);
}

function formatExportDate(date) {
  return new Date(`${date}T00:00:00`).toLocaleDateString(language.value === "en" ? "en-US" : "id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric"
  });
}

function formatExportTimestamp(value) {
  return value ? formatTimestamp(value) : "";
}

function formatExportValue(value) {
  if (value === 0 || value === "0") return "-";
  return value ?? "";
}

function normalizeExportCatalog(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter(item => item && typeof item.name === "string" && item.name.trim())
    .map(item => ({ name: item.name.trim(), unit: String(item.unit || "").trim() }));
}

async function loadExportCatalog() {
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
  const { data, error } = await supabase
    .from("inventory_catalog_items")
    .select("name, unit, sort_order")
    .eq("area", area.value)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw error;
  return normalizeExportCatalog(data);
}

async function loadInventoryColumnLayout() {
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
  const { data, error } = await supabase
    .from("inventory_area_columns")
    .select("columns")
    .eq("area", area.value)
    .maybeSingle();
  if (error) throw error;
  const savedColumns = data?.columns || [];
  return normalizeInventoryColumnLayout(area.value, savedColumns);
}

function getLocalExportRecords(from, to) {
  const stored = localStorage.getItem("diw_v02_testing");
  if (!stored) return [];
  const database = JSON.parse(stored);
  if (!database || !Array.isArray(database.records)) {
    throw new Error("Penyimpanan lokal Testing tidak valid.");
  }
  return database.records
    .filter(record =>
      record?.type === "daily" &&
      (record.area || "waiter") === area.value &&
      record.date >= from &&
      record.date <= to &&
      (record.openingSubmittedAt || record.closingSubmittedAt || record.dailySubmittedAt)
    )
    .map(record => ({ ...record, area: record.area || "waiter" }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function getProductionExportRecords(from, to) {
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
  const sessions = supabase
    .from("inventory_sessions")
    .select("operational_date, area, shift, submitted_by_name, items, submitted_at, is_submitted")
    .eq("area", area.value)
    .eq("is_submitted", true)
    .gte("operational_date", from)
    .lte("operational_date", to)
    .order("operational_date", { ascending: true })
    .order("submitted_at", { ascending: true });
  const movements = supabase
    .from("inventory_daily_movements")
    .select("operational_date, area, items, updated_at, updated_by_name")
    .eq("area", area.value)
    .gte("operational_date", from)
    .lte("operational_date", to)
    .order("operational_date", { ascending: true });
  const previousAnchorQuery = supabase
    .from("inventory_sessions")
    .select("operational_date, area, shift, submitted_by_name, items, submitted_at, is_submitted")
    .eq("area", area.value)
    .eq("is_submitted", true)
    .in("shift", ["Opening", "Closing", "Daily"])
    .lt("operational_date", from)
    .order("operational_date", { ascending: false })
    .order("submitted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const [
    { data: sessionRows, error: sessionError },
    { data: movementRows, error: movementError },
    { data: previousAnchor, error: previousAnchorError }
  ] = await Promise.all([sessions, movements, previousAnchorQuery]);
  if (sessionError) throw sessionError;
  if (movementError) throw movementError;
  if (previousAnchorError) throw previousAnchorError;
  let earlierMovementRows = [];
  if (previousAnchor) {
    const { data, error } = await supabase
      .from("inventory_daily_movements")
      .select("operational_date, area, items, updated_at, updated_by_name")
      .eq("area", area.value)
      .gte("operational_date", previousAnchor.operational_date)
      .lt("operational_date", from)
      .order("operational_date", { ascending: true });
    if (error) throw error;
    earlierMovementRows = data || [];
  }
  return buildInventoryHistoryRecords(
    [...(previousAnchor ? [previousAnchor] : []), ...(sessionRows || [])],
    [...earlierMovementRows, ...(movementRows || [])]
  ).filter(day => day.date >= from && day.date <= to);
}

const excelBorder = {
  top: { style: "thin", color: { argb: "FF000000" } },
  bottom: { style: "thin", color: { argb: "FF000000" } },
  left: { style: "thin", color: { argb: "FF000000" } },
  right: { style: "thin", color: { argb: "FF000000" } }
};

function styleExportTitle(row, columnCount) {
  row.height = 28;
  for (let column = 1; column <= columnCount; column += 1) {
    const cell = row.getCell(column);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
    cell.font = { bold: true, size: 14, color: { argb: "FF000000" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = excelBorder;
  }
}

function styleExportHeader(row, columnCount) {
  row.height = 32;
  for (let column = 1; column <= columnCount; column += 1) {
    const cell = row.getCell(column);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00FF00" } };
    cell.font = { bold: true, color: { argb: "FF000000" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = excelBorder;
  }
}

function styleExportData(row, columnCount, nameColumn, openingMissingColumn = null, closingMissing = false) {
  for (let column = 1; column <= columnCount; column += 1) {
    const cell = row.getCell(column);
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: column === nameColumn ? "FF87CEEB" : "FFFFFFFF" }
    };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = excelBorder;
  }
  if (openingMissingColumn) {
    const cell = row.getCell(openingMissingColumn);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF0000" } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
  }
  if (closingMissing) {
    const cell = row.getCell(columnCount);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF0000" } };
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
  }
}

function addExportSection(sheet, title, headers, items, createRow, options = {}) {
  const titleRow = sheet.addRow([title]);
  sheet.mergeCells(titleRow.number, 1, titleRow.number, headers.length);
  styleExportTitle(titleRow, headers.length);
  const headerRow = sheet.addRow(headers);
  styleExportHeader(headerRow, headers.length);
  for (const item of items) {
    const row = sheet.addRow(createRow(item));
    styleExportData(
      row,
      headers.length,
      options.nameColumn || 1,
      options.openingMissingColumn || null,
      options.closingMissing || false
    );
  }
  sheet.addRow([]);
}

function historyExportCellValue(column, item, day, shift, index, catalogByName, openingMissing) {
  if (column.key === "row_number") return index + 1;
  if (column.key === "date") return day.date;
  if (column.key === "shift") return shift;
  if (column.key === "unit") return catalogByName.get(item.name)?.unit || item.unit || "";
  if (column.key === "opening_by") return day.openingBy ? displayName(day.openingBy) : "";
  if (column.key === "closing_by") return day.closingBy ? displayName(day.closingBy) : "";
  if (column.key === "movement_source") {
    return day.movementSnapshotItems?.length &&
      (!shift || shift === day.movementSource)
      ? day.movementSource
      : "";
  }
  if (column.key === "opening_time") return formatExportTimestamp(day.openingSubmittedAt);
  if (column.key === "closing_time") return formatExportTimestamp(day.closingSubmittedAt);
  if (column.key === "opening_status") return openingMissing ? "OPENING BELUM DIISI" : "LENGKAP";
  if (column.key === "closing_status") return day.closingSubmittedAt ? "LENGKAP" : "BELUM CLOSING";
  if (column.key === "note" || column.key === "order") return item[column.key] || "";
  return formatExportValue(item[column.key]);
}

function buildHistoryWorkbook(records, catalog, columnLayout, ExcelJS) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Daily Inventory";
  workbook.created = new Date();
  const catalogByName = new Map(catalog.map(item => [item.name, item]));
  const descriptors = inventoryExportColumnDescriptors(area.value, areaLabel.value, columnLayout);
  const headers = descriptors.map(column => column.label);

  if (area.value === "waiter") {
    const sheet = workbook.addWorksheet("Daily Inventory");
    sheet.columns = descriptors.map(column => ({ width: column.width }));
    for (const day of records) {
      const items = day.items?.length
        ? day.items
        : day.closingItems || day.openingItems || day.dailyItems || [];
      const openingMissing = !day.openingSubmittedAt;
      const rows = items.map((item, index) => ({
        item,
        index,
        openingMissing,
        day
      }));
      const titleRow = sheet.addRow([`TANGGAL ${formatExportDate(day.date).toUpperCase()}`]);
      sheet.mergeCells(titleRow.number, 1, titleRow.number, headers.length);
      styleExportTitle(titleRow, headers.length);
      const headerRow = sheet.addRow(headers);
      styleExportHeader(headerRow, headers.length);
      for (const { item, index } of rows) {
        const row = sheet.addRow(descriptors.map(column =>
          historyExportCellValue(column, item, day, "", index, catalogByName, openingMissing)
        ));
        const nameColumn = descriptors.findIndex(column => column.key === "name") + 1;
        const openingStatusColumn = descriptors.findIndex(column => column.key === "opening_status") + 1;
        styleExportData(
          row,
          headers.length,
          nameColumn,
          openingMissing ? openingStatusColumn : null,
          !day.closingSubmittedAt
        );
      }
      sheet.addRow([]);
      sheet.addRow([]);
    }
  } else {
    const barista = area.value === "barista";
    const sheet = workbook.addWorksheet(areaLabel.value);
    sheet.columns = descriptors.map(column => ({ width: column.width }));
    const exportRecords = barista
      ? records.flatMap(day => {
          const shifts = [];
          if (day.openingSubmittedAt) shifts.push({ day, shift: "Opening", items: day.openingItems || day.items });
          if (day.closingSubmittedAt) shifts.push({ day, shift: "Closing", items: day.closingItems || day.items });
          if (day.dailySubmittedAt && !day.openingSubmittedAt && !day.closingSubmittedAt) {
            shifts.push({ day, shift: "Daily", items: day.dailyItems || day.items });
          }
          if (day.movementSnapshotItems?.length) {
            shifts.push({
              day,
              shift: day.movementSource || "Pergerakan inventory",
              items: day.movementSnapshotItems
            });
          }
          return shifts;
        })
      : records.map(day => ({
          day,
          shift: "",
          items: day.items?.length ? day.items : day.closingItems || day.openingItems || []
        }));

    for (const { day, shift, items } of exportRecords) {
      const title = `${area.value.toUpperCase()}${shift ? ` - ${shift.toUpperCase()}` : ""} - ${formatExportDate(day.date).toUpperCase()}`;
      const titleRow = sheet.addRow([title]);
      sheet.mergeCells(titleRow.number, 1, titleRow.number, headers.length);
      styleExportTitle(titleRow, headers.length);
      const headerRow = sheet.addRow(headers);
      styleExportHeader(headerRow, headers.length);
      for (const [index, item] of (items || []).entries()) {
        const row = sheet.addRow(descriptors.map(column =>
          historyExportCellValue(column, item, day, shift, index, catalogByName, !day.openingSubmittedAt)
        ));
        const nameColumn = descriptors.findIndex(column => column.key === "name") + 1;
        const openingStatusColumn = descriptors.findIndex(column => column.key === "opening_status") + 1;
        styleExportData(
          row,
          headers.length,
          nameColumn,
          !day.openingSubmittedAt ? openingStatusColumn : null,
          !day.closingSubmittedAt
        );
      }
      sheet.addRow([]);
    }
  }
  return workbook;
}

async function exportCurrentWeek() {
  exportError.value = "";
  exportMessage.value = "";
  if (!canExport.value) {
    exportError.value = "Export Excel hanya tersedia untuk Admin atau akun Testing.";
    return;
  }
  const week = currentWeek.value;
  if (!week || exporting.value) {
    exportError.value = "Tidak ada data History pada minggu ini untuk diekspor.";
    return;
  }

  const from = week.monday;
  const to = addDays(week.monday, 6);
  exporting.value = true;
  try {
    const [catalog, columnLayout, reportRecords] = await Promise.all([
      loadExportCatalog(),
      loadInventoryColumnLayout(),
      props.isTester
        ? Promise.resolve(getLocalExportRecords(from, to))
        : getProductionExportRecords(from, to)
    ]);
    const filtered = reportRecords.filter(day =>
      day.date >= from &&
      day.date <= to &&
      (day.openingSubmittedAt || day.closingSubmittedAt || day.dailySubmittedAt || day.hasMovement)
    );
    if (!filtered.length) throw new Error("Tidak ada data pada minggu yang dipilih.");

    const ExcelJS = (await import("exceljs")).default;
    const workbook = buildHistoryWorkbook(filtered, catalog, columnLayout, ExcelJS);
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `Daily_Inventory_${area.value}_${from}_${to}.xlsx`;
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    exportMessage.value = `Excel ${areaLabel.value} untuk ${weekLabel(from)} berhasil diunduh.`;
  } catch (error) {
    console.error("Gagal export History:", error);
    exportError.value = `Export gagal: ${error?.message || "Kesalahan tidak diketahui."}`;
  } finally {
    exporting.value = false;
  }
}

async function exportMonthlyPeriod(period) {
  exportError.value = "";
  exportMessage.value = "";
  if (!canExportDay.value || !period || exporting.value) return;

  exporting.value = true;
  try {
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Monthly Inventory");
    const headers = [
      "Nama Barang",
      "Satuan",
      "Stock Awal",
      "In",
      "Out",
      "Out (Unpredicted)",
      "Waste",
      "Test Product",
      "Perkiraan Stock Akhir",
      "Stock Fisik Closing",
      "Selisih"
    ];
    const title = sheet.addRow([
      `${areaLabel.value.toLocaleUpperCase("id-ID")} - ${period.periodLabel.toLocaleUpperCase("id-ID")}`
    ]);
    sheet.mergeCells(title.number, 1, title.number, headers.length);
    styleExportTitle(title, headers.length);
    const header = sheet.addRow(headers);
    styleExportHeader(header, headers.length);
    const closingByName = new Map((period.closingItems || []).map(item => [item.name, item]));
    for (const item of period.monthlyMovementItems || []) {
      const actual = closingByName.get(item.name)?.ending;
      sheet.addRow([
        item.name,
        item.unit || "",
        item.opening ?? 0,
        item.in ?? 0,
        item.out ?? 0,
        item.unpredicted_out ?? 0,
        item.waste ?? 0,
        item.test_product ?? 0,
        item.ending ?? 0,
        actual ?? "",
        actual === undefined ? "" : formatSignedVariance(Number(actual) - Number(item.ending)) || 0
      ]);
    }
    sheet.columns = headers.map((headerText, index) => ({
      width: index === 0 ? 30 : index === 1 ? 14 : 18
    }));
    const buffer = await workbook.xlsx.writeBuffer();
    const url = URL.createObjectURL(new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `Monthly_Inventory_${area.value}_${period.periodStart}.xlsx`;
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    exportMessage.value = `Excel ${areaLabel.value} ${period.periodLabel} berhasil diunduh.`;
  } catch (error) {
    console.error("Gagal export Monthly Inventory:", error);
    exportError.value = `Export gagal: ${error?.message || "Kesalahan tidak diketahui."}`;
  } finally {
    exporting.value = false;
  }
}

async function exportHistoryDay(day) {
  exportError.value = "";
  exportMessage.value = "";
  if (!canExportDay.value) {
    exportError.value = "Export History inventory tidak tersedia untuk role ini.";
    return;
  }
  if (!day?.date || exporting.value) return;

  exporting.value = true;
  exportingDate.value = day.date;
  try {
    const [catalog, columnLayout, reportRecords] = await Promise.all([
      loadExportCatalog(),
      loadInventoryColumnLayout(),
      props.isTester
        ? Promise.resolve(getLocalExportRecords(day.date, day.date))
        : getProductionExportRecords(day.date, day.date)
    ]);
    const filtered = reportRecords.filter(record =>
      record.date === day.date &&
      (record.openingSubmittedAt || record.closingSubmittedAt || record.dailySubmittedAt || record.hasMovement)
    );
    if (!filtered.length) throw new Error("Tidak ada data pada tanggal yang dipilih.");

    const ExcelJS = (await import("exceljs")).default;
    const workbook = buildHistoryWorkbook(filtered, catalog, columnLayout, ExcelJS);
    const buffer = await workbook.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `Daily_Inventory_${area.value}_${day.date}.xlsx`;
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    exportMessage.value = `Excel ${areaLabel.value} tanggal ${formatExportDate(day.date)} berhasil diunduh.`;
  } catch (error) {
    console.error("Gagal export History:", error);
    exportError.value = `Export gagal: ${error?.message || "Kesalahan tidak diketahui."}`;
  } finally {
    exporting.value = false;
    exportingDate.value = "";
  }
}

function onSharedDataUpdated(event) {
  const table = event.detail?.table;
  if (
    canViewCashierHistory.value &&
    !cashierOrderDeletePending.value &&
    !cashierShiftDeletePending.value &&
    !cashierReservationDeletePending.value
  ) {
    if (table === "orders" && cashierHistoryTab.value === "orders") {
      void loadCashierOrders();
    } else if (table === "orders" && cashierHistoryTab.value === "refunds") {
      void loadCashierRefunds();
    } else if (table === "kasir_shifts" && cashierHistoryTab.value === "shifts") {
      void loadCashierShifts();
    } else if (table === "order_item_refunds" && cashierHistoryTab.value === "refunds") {
      void loadCashierRefunds();
    } else if (
      cashierHistoryTab.value === "reservations" &&
      ["kasir_reservations", "reservation_deposits", "orders", "order_item_refunds"]
        .includes(table)
    ) {
      void loadCashierReservations();
    }
  }
  if (
    (!props.isTester && [
      "inventory_sessions",
      "inventory_daily_movements",
      "inventory_monthly_closings"
    ].includes(table)) ||
    ["inventory_catalog_items", "inventory_area_columns"].includes(table)
  ) {
    if (deletingHistory.value) return;
    void loadHistory();
  }
}

function changeWeek(direction) {
  closeDetails();
  pageIndex.value = Math.max(0, Math.min(weeks.value.length - 1, pageIndex.value + direction));
}

function changeMonthlyPeriod(direction) {
  closeDetails();
  monthlyPageIndex.value = Math.max(
    0,
    Math.min(monthlyPeriods.value.length - 1, monthlyPageIndex.value + direction)
  );
}

function toggleDetails(day, event) {
  if (selectedDetailDay.value?.date === day.date) {
    closeDetails();
    return;
  }
  historyDetailTrigger.value = event.currentTarget;
  selectedDetailDay.value = day;
}

function closeDetails() {
  const trigger = historyDetailTrigger.value;
  const wasOpen = Boolean(selectedDetailDay.value);
  historyDetailTrigger.value = null;
  selectedDetailDay.value = null;
  if (wasOpen && trigger) {
    nextTick(() => {
      if (trigger.isConnected) trigger.focus();
    });
  }
}

function handleHistoryDetailKeydown(event) {
  if (event.key === "Escape") closeDetails();
}

function startDelete(day) {
  if (!canDelete.value || pending.value) return;
  deleteError.value = "";
  deletingDate.value = day.date;
}

function startDeleteCashierOrder(order) {
  if (!canViewCashierHistory.value || cashierOrderDeletePending.value) return;
  cashierOrderDeleteError.value = "";
  deletingCashierOrder.value = order;
}

function cancelDeleteCashierOrder() {
  if (cashierOrderDeletePending.value) return;
  deletingCashierOrder.value = null;
  cashierOrderDeleteError.value = "";
}

async function confirmDeleteCashierOrder() {
  const order = deletingCashierOrder.value;
  if (!order || !canViewCashierHistory.value || cashierOrderDeletePending.value) return;
  cashierOrderDeleteError.value = "";
  cashierOrderDeletePending.value = true;

  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { error } = await supabase.rpc("delete_kasir_order", {
      p_order_id: order.id
    });
    if (error) throw error;
    if (selectedCashierOrder.value?.id === order.id) selectedCashierOrder.value = null;
    deletingCashierOrder.value = null;
    cashierOrders.value = cashierOrders.value.filter(item => item.id !== order.id);
    cashierOrderMessage.value =
      `Pesanan #${order.displayOrderNumber ?? order.id} dihapus dan stok bahan dikembalikan.`;
  } catch (error) {
    console.error("Gagal menghapus pesanan Kasir dari Admin:", error);
    cashierOrderDeleteError.value = `Gagal menghapus pesanan: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    cashierOrderDeletePending.value = false;
  }
}

function startDeleteCashierShift(shift) {
  if (!canViewCashierHistory.value || cashierShiftDeletePending.value) return;
  cashierShiftDeleteError.value = "";
  deletingCashierShift.value = shift;
}

function cancelDeleteCashierShift() {
  if (cashierShiftDeletePending.value) return;
  deletingCashierShift.value = null;
  cashierShiftDeleteError.value = "";
}

async function confirmDeleteCashierShift() {
  const shift = deletingCashierShift.value;
  if (!shift || !canViewCashierHistory.value || cashierShiftDeletePending.value) return;
  cashierShiftDeleteError.value = "";
  cashierShiftDeletePending.value = true;

  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { data, error } = await supabase
      .from("kasir_shifts")
      .delete()
      .eq("id", shift.id)
      .select("id");
    if (error) throw error;
    if (!data?.length) throw new Error("Riwayat shift tidak ditemukan atau Anda tidak memiliki izin.");
    cashierShifts.value = cashierShifts.value.filter(item => item.id !== shift.id);
    cashierShiftMessage.value =
      `Riwayat shift ${shift.employee_name || "Kasir"} berhasil dihapus.`;
    deletingCashierShift.value = null;
  } catch (error) {
    console.error("Gagal menghapus History Shift Kasir:", error);
    cashierShiftDeleteError.value =
      `Gagal menghapus riwayat shift: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    cashierShiftDeletePending.value = false;
  }
}

function startDeleteCashierReservation(reservation) {
  if (!canViewCashierHistory.value || cashierReservationDeletePending.value) return;
  cashierReservationDeleteError.value = "";
  deletingCashierReservation.value = reservation;
}

function cancelDeleteCashierReservation() {
  if (cashierReservationDeletePending.value) return;
  deletingCashierReservation.value = null;
  cashierReservationDeleteError.value = "";
}

async function confirmDeleteCashierReservation() {
  const reservation = deletingCashierReservation.value;
  if (!reservation || !canViewCashierHistory.value || cashierReservationDeletePending.value) return;
  cashierReservationDeleteError.value = "";
  cashierReservationDeletePending.value = true;

  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const { data, error } = await supabase.rpc("delete_kasir_reservation_history", {
      p_reservation_id: reservation.id
    });
    if (error) throw error;
    if (
      !data ||
      String(data.reservation_id || "").toLowerCase() !== String(reservation.id).toLowerCase()
    ) {
      throw new Error("Respons penghapusan reservasi tidak valid.");
    }
    cashierReservations.value = cashierReservations.value.filter(item => item.id !== reservation.id);
    cashierReservationMessage.value =
      `Reservasi ${reservation.customer_name} dihapus bersama ${Number(data.orders_deleted) || 0} transaksi dan ${Number(data.deposits_deleted) || 0} catatan DP; stok menu dan Out bahan terkait dikembalikan.`;
    deletingCashierReservation.value = null;
  } catch (error) {
    console.error("Gagal menghapus History Reservasi Kasir:", error);
    cashierReservationDeleteError.value =
      `Gagal menghapus riwayat reservasi: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    cashierReservationDeletePending.value = false;
  }
}

function cancelDelete() {
  if (pending.value) return;
  deletingDate.value = "";
  deleteError.value = "";
}

async function confirmDelete() {
  const date = deletingDate.value;
  if (!date || !canDelete.value || pending.value) return;
  deleteError.value = "";
  pending.value = true;
  deletingHistory.value = true;

  try {
    if (props.isTester) {
      const raw = localStorage.getItem("diw_v02_testing");
      const database = raw ? JSON.parse(raw) : { records: [] };
      if (!database || !Array.isArray(database.records)) {
        throw new Error("Penyimpanan lokal Testing tidak valid.");
      }
      database.records = database.records.filter(record =>
        !(record?.type === "daily" &&
          record.date === date &&
          (record.area || "waiter") === area.value)
      );
      localStorage.setItem("diw_v02_testing", JSON.stringify(database));
    } else {
      const { data, error } = await supabase.rpc("delete_inventory_day", {
        p_operational_date: date,
        p_area: area.value
      });
      if (error) throw error;
      if (!data) {
        throw new Error("Tidak ada data yang terhapus. Muat ulang halaman dan coba lagi.");
      }
    }

    records.value = records.value.filter(record => record.date !== date);
    pageIndex.value = 0;
    deletingDate.value = "";
  } catch (error) {
    console.error("Gagal menghapus History:", error);
    deleteError.value = `Gagal menghapus History: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    pending.value = false;
    deletingHistory.value = false;
  }
}

watch(area, () => {
  pageIndex.value = 0;
  monthlyPageIndex.value = 0;
  closeDetails();
  void loadHistory();
});

watch([area, currentWeek], () => {
  exportError.value = "";
  exportMessage.value = "";
});
watch([area, currentMonthlyPeriod], () => {
  exportError.value = "";
  exportMessage.value = "";
});
watch(isMonthlyMode, () => {
  monthlyPageIndex.value = 0;
  void loadHistory();
});

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadHistory();
  void loadCashierOrders();
  const timer = window.setInterval(() => {
    const nextDate = todayJakarta();
    if (nextDate !== currentDate.value) {
      currentDate.value = nextDate;
      if (isMonthlyMode.value) void loadHistory();
    }
  }, 30_000);
  historyDateTimer = timer;
});

let previousBodyOverflow = "";
let detailScrollLocked = false;
watch(selectedDetailDay, async day => {
  if (day) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    detailScrollLocked = true;
    window.addEventListener("keydown", handleHistoryDetailKeydown);
    await nextTick();
    historyDetailDialog.value?.focus();
    return;
  }
  if (detailScrollLocked) {
    document.body.style.overflow = previousBodyOverflow;
    detailScrollLocked = false;
  }
  window.removeEventListener("keydown", handleHistoryDetailKeydown);
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  window.removeEventListener("keydown", handleHistoryDetailKeydown);
  if (historyDateTimer) window.clearInterval(historyDateTimer);
  if (detailScrollLocked) document.body.style.overflow = previousBodyOverflow;
});
</script>

<template>
  <section class="history-page">
    <header class="page-heading">
      <div>
        <p class="eyebrow">{{ translate("RIWAYAT INVENTORY") }}</p>
        <h1>History</h1>
        <p class="intro">{{ translate(isMonthlyMode ? "Riwayat stok opname dan pergerakan, dikelompokkan per bulan." : "Riwayat submit beserta pengisi dan timestamp, dikelompokkan per minggu.") }}</p>
      </div>
      <div class="heading-actions">
        <label v-if="canSelectArea" class="area-picker">
          <span>{{ translate("Area inventory") }}</span>
          <select :value="area" :disabled="exporting" @change="changeArea($event.target.value)">
            <option v-for="item in areas" :key="item" :value="item">
              {{ areaLabels[item] || item }}
            </option>
          </select>
        </label>
        <button
          v-if="canExport"
          type="button"
          class="export-button"
          :disabled="(isMonthlyMode ? !currentMonthlyPeriod : !currentWeek) || exporting"
          @click="isMonthlyMode ? exportMonthlyPeriod(currentMonthlyPeriod) : exportCurrentWeek()"
        >
          {{ exporting ? translate("Menyiapkan Excel…") : translate(isMonthlyMode ? "Export bulan ini" : "Export halaman ini") }}
        </button>
      </div>
    </header>

    <p v-if="exportMessage" class="notice success" role="status">{{ translate(exportMessage) }}</p>
    <div v-if="loadError" class="history-error-actions">
      <button type="button" class="secondary" @click="loadHistory">{{ translate("Coba lagi") }}</button>
    </div>

    <div v-if="pending && !records.length" class="panel state-message" role="status">
      {{ translate("Memuat History") }} {{ areaLabel }}…
    </div>
    <div v-else-if="!pending && !loadError && !(isMonthlyMode ? monthlyPeriods.length : weeks.length)" class="panel state-message">
      {{ translate("Belum ada riwayat.") }}
    </div>

    <div v-if="isMonthlyMode && currentMonthlyPeriod" class="panel history-panel">
      <div class="week-toolbar">
        <strong>{{ currentMonthlyPeriod.periodLabel }} · {{ currentMonthlyPeriod.periodStart }} – {{ currentMonthlyPeriod.periodEnd }}</strong>
        <div class="pagination">
          <button
            type="button"
            class="secondary"
            :disabled="monthlyPageIndex === 0 || exporting"
            @click="changeMonthlyPeriod(-1)"
          >
            {{ translate("Bulan lebih baru") }}
          </button>
          <span>{{ translate("Halaman") }} {{ monthlyPageIndex + 1 }} {{ translate("dari") }} {{ monthlyPeriods.length }}</span>
          <button
            type="button"
            class="secondary"
            :disabled="monthlyPageIndex >= monthlyPeriods.length - 1 || exporting"
            @click="changeMonthlyPeriod(1)"
          >
            {{ translate("Bulan sebelumnya") }}
          </button>
        </div>
      </div>

      <div class="table-scroll">
        <table class="history-table">
          <thead>
            <tr>
              <th>{{ translate("Periode") }}</th>
              <th>{{ translate("Opening") }}</th>
              <th>{{ translate("Closing") }}</th>
              <th class="actions-heading">{{ translate("Aksi") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td class="date-cell">{{ currentMonthlyPeriod.periodLabel }}</td>
              <td>
                <div class="submission-cell">
                  <span class="submission-name opening" :class="{ missing: !currentMonthlyPeriod.openingBy }">
                    {{ currentMonthlyPeriod.openingBy || translate("Belum") }}
                  </span>
                  <small v-if="currentMonthlyPeriod.openingSubmittedAt">
                    {{ formatTimestamp(currentMonthlyPeriod.openingSubmittedAt) }}
                  </small>
                </div>
              </td>
              <td>
                <div class="submission-cell">
                  <span class="submission-name closing" :class="{ missing: !currentMonthlyPeriod.closingBy }">
                    {{ currentMonthlyPeriod.closingBy ? displayName(currentMonthlyPeriod.closingBy) : translate("Belum") }}
                  </span>
                  <small v-if="currentMonthlyPeriod.closingSubmittedAt">
                    {{ formatTimestamp(currentMonthlyPeriod.closingSubmittedAt) }}
                  </small>
                </div>
              </td>
              <td class="row-actions">
                <button
                  v-if="canExportDay"
                  type="button"
                  class="export-button"
                  :disabled="exporting"
                  :aria-label="`${translate('Export Excel inventory')} ${currentMonthlyPeriod.periodLabel}`"
                  @click="exportMonthlyPeriod(currentMonthlyPeriod)"
                >
                  {{ exporting ? translate("Menyiapkan…") : translate("Excel") }}
                </button>
                <button
                  type="button"
                  class="view-button"
                  :aria-label="`${translate('Lihat detail inventory')} ${currentMonthlyPeriod.periodLabel}`"
                  :aria-expanded="selectedDetailDay?.date === currentMonthlyPeriod.date"
                  @click="toggleDetails(currentMonthlyPeriod, $event)"
                >
                  <span aria-hidden="true">◉</span>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div v-else-if="!isMonthlyMode && currentWeek" class="panel history-panel">
      <div class="week-toolbar">
        <strong>{{ language === "en" ? translate("Minggu (periode)") : "Minggu" }} {{ weekLabel(currentWeek.monday) }} · {{ translate("Senin–Minggu") }}</strong>
        <div class="pagination">
          <button
            type="button"
            class="secondary"
            :disabled="pageIndex === 0 || exporting"
            @click="changeWeek(-1)"
          >
            {{ translate("Minggu lebih baru") }}
          </button>
          <span>{{ translate("Halaman") }} {{ pageIndex + 1 }} {{ translate("dari") }} {{ weeks.length }}</span>
          <button
            type="button"
            class="secondary"
            :disabled="pageIndex >= weeks.length - 1 || exporting"
            @click="changeWeek(1)"
          >
            {{ translate("Minggu sebelumnya") }}
          </button>
        </div>
      </div>

      <div class="table-scroll">
        <table class="history-table">
          <thead>
            <tr>
              <th>{{ translate("Tanggal") }}</th>
              <th>{{ translate("Opening") }}</th>
              <th>{{ translate("Closing") }}</th>
              <template v-if="showLegacyDaily">
                <th>{{ translate("Daily (versi lama)") }}</th>
              </template>
              <th class="actions-heading">{{ translate("Aksi") }}</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="day in days" :key="`${area}-${day.date}`">
              <tr>
                <td class="date-cell">{{ day.date }}</td>
                <td>
                  <div class="submission-cell">
                    <span class="submission-name opening" :class="{ missing: !day.openingBy }">
                      {{ day.openingBy ? displayName(day.openingBy) : translate("Belum") }}
                    </span>
                    <small v-if="day.openingSubmittedAt">{{ formatTimestamp(day.openingSubmittedAt) }}</small>
                  </div>
                </td>
                <td>
                  <div class="submission-cell">
                    <span class="submission-name closing" :class="{ missing: !day.closingBy }">
                      {{ day.closingBy ? displayName(day.closingBy) : translate("Belum") }}
                    </span>
                    <small v-if="day.closingSubmittedAt">{{ formatTimestamp(day.closingSubmittedAt) }}</small>
                  </div>
                </td>
                <template v-if="showLegacyDaily">
                  <td>
                    <div class="submission-cell">
                      <span class="submission-name opening" :class="{ missing: !day.dailyBy }">
                        {{ day.dailyBy ? displayName(day.dailyBy) : "—" }}
                      </span>
                      <small v-if="day.dailySubmittedAt">{{ formatTimestamp(day.dailySubmittedAt) }}</small>
                    </div>
                  </td>
                </template>
                <td class="row-actions">
                  <button
                    v-if="canExportDay"
                    type="button"
                    class="export-button"
                    :disabled="exporting"
                    :aria-label="`${translate('Export Excel inventory')} ${day.date}`"
                    @click="exportHistoryDay(day)"
                  >
                    {{ exportingDate === day.date ? translate("Menyiapkan…") : translate("Excel") }}
                  </button>
                  <button
                    type="button"
                    class="view-button"
                    :aria-label="`${translate('Lihat detail inventory')} ${day.date}`"
                    :aria-expanded="selectedDetailDay?.date === day.date"
                    @click="toggleDetails(day, $event)"
                  >
                    <span aria-hidden="true">◉</span>
                  </button>
                  <button
                    v-if="canDelete"
                    type="button"
                    class="delete-button"
                    :disabled="pending"
                    @click="startDelete(day)"
                  >
                    {{ translate("Hapus") }}
                  </button>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </div>

    <Teleport to="body">
      <Transition name="history-detail">
        <div
          v-if="selectedDetailDay"
          class="history-detail-overlay"
          role="presentation"
          @click.self="closeDetails"
        >
          <section
            ref="historyDetailDialog"
            class="history-detail-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="history-detail-title"
            tabindex="-1"
          >
            <header class="history-detail-heading">
              <div>
                <p class="eyebrow">{{ translate("DETAIL HISTORY INVENTORY") }}</p>
                <h2 id="history-detail-title">{{ translate(selectedDetailDay.periodLabel ? "Periode" : "Tanggal") }} {{ selectedDetailDay.periodLabel || selectedDetailDay.date }}</h2>
              </div>
              <button
                type="button"
                class="history-detail-close"
                :aria-label="translate('Tutup detail history')"
                @click="closeDetails"
              >
                ×
              </button>
            </header>
            <div class="history-detail-body">
              <div class="detail-content">
                <section
                  v-for="snapshot in shiftSnapshots(selectedDetailDay)"
                  :key="`${selectedDetailDay.date}-${snapshot.label}`"
                  class="shift-snapshot"
                >
                  <h2>{{ translate(snapshot.label) }}</h2>
                  <p class="snapshot-meta">
                    {{ translate("Pengisi:") }} {{ displayName(snapshot.by) }} · {{ formatTimestamp(snapshot.submittedAt) }}
                  </p>
                  <div class="table-scroll">
                    <table class="items-table">
                      <thead>
                        <tr>
                          <th v-for="column in detailColumns" :key="column.key">
                            {{ translate(column.label) }}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="(item, index) in snapshot.items || []" :key="`${item.name || 'item'}-${index}`">
                          <td v-for="column in detailColumns" :key="column.key">
                            {{ valueForCell(item, column, snapshot.label) }}
                          </td>
                        </tr>
                        <tr v-if="!snapshot.items?.length">
                          <td :colspan="detailColumns.length" class="empty-detail">
                            {{ translate("Tidak ada rincian item pada snapshot ini.") }}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </section>
                <p v-if="!shiftSnapshots(selectedDetailDay).length" class="empty-detail">
                  {{ translate("Belum ada detail submit untuk tanggal ini.") }}
                </p>
              </div>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>

    <section v-if="canViewCashierHistory" class="cashier-history-section">
      <header class="cashier-history-heading">
        <div>
          <p class="eyebrow">{{ translate("RIWAYAT POS") }}</p>
          <h2>{{ translate("History Kasir") }}</h2>
          <p class="intro">{{ translate("Riwayat transaksi, shift, refund, dan reservasi Kasir.") }}</p>
        </div>
        <button
          type="button"
          class="secondary"
          :disabled="cashierHistoryPending"
          @click="loadActiveCashierHistory"
        >
          {{ cashierHistoryPending ? translate("Memuat...") : translate("Muat ulang") }}
        </button>
      </header>

      <div class="cashier-history-tabs" role="group" :aria-label="translate('Kategori History Kasir')">
        <button
          type="button"
          :class="{ active: cashierHistoryTab === 'orders' }"
          :aria-pressed="cashierHistoryTab === 'orders'"
          @click="cashierHistoryTab = 'orders'"
        >
          {{ translate("Transaksi") }}
        </button>
        <button
          type="button"
          :class="{ active: cashierHistoryTab === 'shifts' }"
          :aria-pressed="cashierHistoryTab === 'shifts'"
          @click="cashierHistoryTab = 'shifts'"
        >
          {{ translate("Shift") }}
        </button>
        <button
          type="button"
          :class="{ active: cashierHistoryTab === 'refunds' }"
          :aria-pressed="cashierHistoryTab === 'refunds'"
          @click="cashierHistoryTab = 'refunds'"
        >
          {{ translate("Refund") }}
        </button>
        <button
          type="button"
          :class="{ active: cashierHistoryTab === 'reservations' }"
          :aria-pressed="cashierHistoryTab === 'reservations'"
          @click="cashierHistoryTab = 'reservations'"
        >
          {{ translate("Reservasi") }}
        </button>
      </div>

      <div class="cashier-date-filter">
        <DateRangePicker
          :start-date="cashierFromDate"
          :end-date="cashierToDate"
          :loading="cashierHistoryPending"
          @select="handleCashierDateRange"
        />
        <button
          type="button"
          class="secondary"
          :disabled="cashierHistoryPending || (!cashierFromDate && !cashierToDate)"
          @click="clearCashierDateFilter"
        >
          {{ translate("Reset") }}
        </button>
        <p class="cashier-date-note">
          {{ translate("Tanpa filter tanggal, ditampilkan maksimal 100 data terbaru.") }}
        </p>
      </div>

      <template v-if="cashierHistoryTab === 'orders'">
        <div v-if="cashierOrdersError" class="history-error-actions">
          <button type="button" class="secondary" @click="loadCashierOrders">{{ translate("Coba lagi") }}</button>
        </div>
        <p v-if="cashierOrderMessage" class="notice success" role="status">
          {{ translate(cashierOrderMessage) }}
        </p>
        <div v-if="cashierOrdersPending && !cashierOrders.length" class="panel state-message" role="status">
          {{ translate("Memuat History Kasir") }}…
        </div>
        <div v-else-if="!cashierOrdersPending && !cashierOrdersError && !cashierOrders.length" class="panel state-message">
          {{ translate("Belum ada transaksi Kasir.") }}
        </div>
        <div v-else-if="cashierOrders.length" class="panel table-scroll">
          <table class="history-table cashier-orders-table">
            <thead>
              <tr>
                <th>{{ translate("No. Pesanan") }}</th>
                <th>{{ translate("Pelanggan") }}</th>
                <th>{{ translate("Jenis") }}</th>
                <th>{{ translate("Total") }}</th>
                <th>{{ translate("Waktu") }}</th>
                <th>{{ translate("Nota") }}</th>
                <th>{{ translate("Aksi") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="order in cashierHistoryPageRows" :key="order.id">
                <td>#{{ order.displayOrderNumber ?? order.id }}</td>
                <td>{{ order.customer_name || "—" }}</td>
                <td>{{ order.order_type || "—" }}</td>
                <td>{{ formatRupiah(order.total) }}</td>
                <td>
                  <span class="cashier-order-time">
                    <span>{{ formatTimestamp(order.created_at) }}</span>
                    <span
                      v-if="getCashierOrderShiftPeriod(order)"
                      class="cashier-shift-period-badge"
                      :class="`cashier-shift-period-badge--${getCashierOrderShiftPeriod(order).toLowerCase()}`"
                    >
                      <Clock3 aria-hidden="true" />
                      {{ translate("Shift") }}: {{ translate(getCashierOrderShiftPeriod(order)) }}
                    </span>
                  </span>
                </td>
                <td>
                  <button type="button" class="order-detail-button" @click="selectedCashierOrder = order">
                    {{ translate("Detail Nota") }}
                  </button>
                </td>
                <td>
                  <button
                    type="button"
                    class="delete-button"
                    :disabled="cashierOrderDeletePending"
                    @click="startDeleteCashierOrder(order)"
                  >
                    {{ translate("Hapus") }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <template v-else-if="cashierHistoryTab === 'shifts'">
        <div v-if="cashierShiftsError" class="history-error-actions">
          <button type="button" class="secondary" @click="loadCashierShifts">{{ translate("Coba lagi") }}</button>
        </div>
        <p v-if="cashierShiftMessage" class="notice success" role="status">
          {{ translate(cashierShiftMessage) }}
        </p>
        <div v-if="cashierShiftsPending && !cashierShifts.length" class="panel state-message" role="status">
          {{ translate("Memuat History Shift") }}…
        </div>
        <div v-else-if="!cashierShiftsPending && !cashierShiftsError && !cashierShifts.length" class="panel state-message">
          {{ translate("Belum ada riwayat shift Kasir.") }}
        </div>
        <div v-else-if="cashierShifts.length" class="panel table-scroll">
          <table class="history-table cashier-shifts-table">
            <thead>
              <tr>
                <th>{{ translate("Kasir") }}</th>
                <th>{{ translate("Shift") }}</th>
                <th>{{ translate("Status") }}</th>
                <th>{{ translate("Mulai") }}</th>
                <th>{{ translate("Selesai (kolom)") }}</th>
                <th>{{ translate("Kas awal") }}</th>
                <th>{{ translate("Kas akhir") }}</th>
                <th>{{ translate("Aksi") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="shift in cashierHistoryPageRows" :key="shift.id">
                <td>{{ shift.employee_name || translate("Kasir") }}</td>
                <td>
                  <span
                    v-if="getShiftPeriod(shift.started_at)"
                    class="cashier-shift-period-badge"
                    :class="`cashier-shift-period-badge--${getShiftPeriod(shift.started_at).toLowerCase()}`"
                  >
                    <Clock3 aria-hidden="true" />
                    {{ translate("Shift") }}: {{ translate(getShiftPeriod(shift.started_at)) }}
                  </span>
                  <span v-else>—</span>
                </td>
                <td>
                  <span
                    class="cashier-shift-status"
                    :class="shift.ended_at ? 'completed' : 'active'"
                  >
                    {{ translate(shift.ended_at ? "Selesai" : "Aktif") }}
                  </span>
                </td>
                <td>{{ formatTimestamp(shift.started_at) }}</td>
                <td>{{ shift.ended_at ? formatTimestamp(shift.ended_at) : "—" }}</td>
                <td>{{ formatRupiah(shift.opening_cash) }}</td>
                <td>{{ shift.closing_cash === null ? "—" : formatRupiah(shift.closing_cash) }}</td>
                <td>
                  <button
                    v-if="shift.ended_at"
                    type="button"
                    class="delete-button"
                    :disabled="cashierShiftDeletePending"
                    :aria-label="`${translate('Hapus riwayat shift')} ${shift.employee_name || translate('Kasir')} ${formatTimestamp(shift.ended_at)}`"
                    @click="startDeleteCashierShift(shift)"
                  >
                    {{ translate("Hapus") }}
                  </button>
                  <span v-else>—</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <template v-else-if="cashierHistoryTab === 'reservations'">
        <div v-if="cashierReservationsError" class="history-error-actions">
          <button type="button" class="secondary" @click="loadCashierReservations">{{ translate("Coba lagi") }}</button>
        </div>
        <p v-if="cashierReservationMessage" class="notice success" role="status">
          {{ translate(cashierReservationMessage) }}
        </p>
        <div
          v-if="cashierReservationsPending && !cashierReservations.length"
          class="panel state-message"
          role="status"
        >
          {{ translate("Memuat History Reservasi") }}…
        </div>
        <div
          v-else-if="!cashierReservationsPending && !cashierReservationsError && !cashierReservations.length"
          class="panel state-message"
        >
          {{ translate("Belum ada riwayat reservasi.") }}
        </div>
        <div v-else-if="cashierReservations.length" class="panel table-scroll">
          <table class="history-table cashier-reservations-table">
            <thead>
              <tr>
                <th>{{ translate("Nama Reservasi") }}</th>
                <th>{{ translate("Waktu Reservasi") }}</th>
                <th>{{ translate("Jumlah") }}</th>
                <th>{{ translate("Area") }}</th>
                <th>{{ translate("Minimal Order") }}</th>
                <th>{{ translate("Total Pesanan") }}</th>
                <th>{{ translate("DP Diterima") }}</th>
                <th>{{ translate("Status") }}</th>
                <th>{{ translate("Aksi") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="reservation in cashierHistoryPageRows" :key="reservation.id">
                <td>{{ reservation.customer_name }}</td>
                <td>{{ formatTimestamp(reservation.reserved_at) }}</td>
                <td>{{ reservation.party_size }} {{ translate("orang") }}</td>
                <td>{{ reservation.room_name }}</td>
                <td>{{ formatRupiah(reservation.minimum_order) }}</td>
                <td>{{ formatRupiah(reservation.total_sales) }}</td>
                <td>
                  {{ formatRupiah(reservation.deposit_received_total) }}
                  <small v-if="Number(reservation.deposit_balance) > 0">
                    ({{ translate("sisa") }} {{ formatRupiah(reservation.deposit_balance) }})
                  </small>
                </td>
                <td>
                  <span
                    v-if="reservation.status === 'completed'"
                    class="cashier-shift-status completed"
                  >
                    {{ reservationStatusTitle(reservation.status) }}
                  </span>
                  <template v-else>{{ reservationStatusTitle(reservation.status) }}</template>
                </td>
                <td>
                  <button
                    type="button"
                    class="delete-button"
                    :disabled="cashierReservationDeletePending"
                    :aria-label="`${translate('Hapus reservasi')} ${reservation.customer_name}`"
                    @click="startDeleteCashierReservation(reservation)"
                  >
                    {{ translate("Hapus") }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <template v-else>
        <div v-if="cashierRefundsError" class="history-error-actions">
          <button type="button" class="secondary" @click="loadCashierRefunds">{{ translate("Coba lagi") }}</button>
        </div>
        <div v-if="cashierRefundsPending && !cashierRefunds.length" class="panel state-message" role="status">
          {{ translate("Memuat History Refund") }}…
        </div>
        <div v-else-if="!cashierRefundsPending && !cashierRefundsError && !cashierRefunds.length" class="panel state-message">
          {{ translate("Belum ada riwayat refund Kasir.") }}
        </div>
        <div v-else-if="cashierRefunds.length" class="panel table-scroll">
          <table class="history-table cashier-refunds-table">
            <thead>
              <tr>
                <th>{{ translate("Waktu refund") }}</th>
                <th>{{ translate("No. Pesanan") }}</th>
                <th>{{ translate("Pelanggan") }}</th>
                <th>{{ translate("Item") }}</th>
                <th>{{ translate("Qty refund") }}</th>
                <th>{{ translate("Nominal refund") }}</th>
                <th>{{ translate("Alasan") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="refund in cashierHistoryPageRows" :key="refund.id">
                <td>{{ formatTimestamp(refund.created_at) }}</td>
                <td>{{ refund.order_item?.order?.display_order_number ?? refund.order_item?.order?.id ?? "—" }}</td>
                <td>{{ refund.order_item?.order?.customer_name || "—" }}</td>
                <td>{{ refund.order_item?.product_name || "—" }}</td>
                <td>{{ refund.quantity }}</td>
                <td>{{ formatRupiah(refund.amount) }}</td>
                <td>{{ refund.reason || "—" }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <div v-if="activeCashierHistoryRows.length" class="cashier-pagination">
        <p class="cashier-pagination-range" role="status">
          {{ translate("Menampilkan") }} {{ cashierHistoryRangeStart }}–{{ cashierHistoryRangeEnd }}
          {{ translate("dari") }} {{ activeCashierHistoryRows.length }} {{ translate("data") }}
        </p>
        <label class="cashier-page-size">
          {{ translate("Baris per halaman") }}
          <select
            v-model.number="cashierPageSize"
            :aria-label="translate('Jumlah data History Kasir per halaman')"
            :disabled="cashierHistoryPending"
          >
            <option v-for="size in cashierPageSizes" :key="size" :value="size">
              {{ size === 0 ? translate("Semua") : size }}
            </option>
          </select>
        </label>
        <nav class="pagination cashier-pagination-controls" :aria-label="translate('Navigasi halaman History Kasir')">
          <button
            type="button"
            :disabled="cashierHistoryPending || cashierPageIndex === 0"
            :aria-label="translate('Halaman pertama')"
            @click="changeCashierPage(0)"
          >
            {{ translate("Pertama") }}
          </button>
          <button
            type="button"
            :disabled="cashierHistoryPending || cashierPageIndex === 0"
            @click="changeCashierPage(cashierPageIndex - 1)"
          >
            {{ translate("Sebelumnya") }}
          </button>
          <span>{{ translate("Halaman") }} {{ cashierPageIndex + 1 }} {{ translate("dari") }} {{ cashierHistoryPageCount }}</span>
          <button
            type="button"
            :disabled="cashierHistoryPending || cashierPageIndex >= cashierHistoryPageCount - 1"
            @click="changeCashierPage(cashierPageIndex + 1)"
          >
            {{ translate("Berikutnya") }}
          </button>
          <button
            type="button"
            :disabled="cashierHistoryPending || cashierPageIndex >= cashierHistoryPageCount - 1"
            :aria-label="translate('Halaman terakhir')"
            @click="changeCashierPage(cashierHistoryPageCount - 1)"
          >
            {{ translate("Terakhir") }}
          </button>
        </nav>
      </div>
    </section>

    <div v-if="deletingDate" class="confirmation-backdrop" role="presentation">
      <section
        class="confirmation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-title"
        :aria-describedby="isTester
          ? 'delete-description'
          : 'delete-description delete-dependency-warning'"
      >
        <h2 id="delete-title">{{ translate("Hapus History?") }}</h2>
        <p id="delete-description">
          {{ translate("Hapus semua History") }} {{ areaLabel }} {{ translate("tanggal") }} {{ deletingDate }},
          {{ translate("termasuk Opening dan Closing? Data ini akan hilang dari Export Excel dan tidak dapat dipulihkan.") }}
        </p>
        <p v-if="!isTester" id="delete-dependency-warning" class="dependency-warning" role="note">
          {{ translate("Sebelum menghapus, selesaikan refund yang masih diperlukan atau hapus transaksi Kasir terkait selagi pergerakan inventory tanggal ini masih tersedia. Jika masih ada pemakaian Kasir yang belum direfund, sistem akan menolak penghapusan.") }}
        </p>
        <p v-if="isTester" class="local-note">
          {{ translate("Data Testing hanya dihapus dari penyimpanan lokal browser ini.") }}
        </p>
        <div class="dialog-actions">
          <button type="button" class="secondary" :disabled="pending" @click="cancelDelete">
            {{ translate("Batal") }}
          </button>
          <button type="button" class="delete-button" :disabled="pending" @click="confirmDelete">
            {{ pending ? translate("Menghapus…") : translate("Hapus permanen") }}
          </button>
        </div>
      </section>
    </div>

    <div v-if="deletingCashierOrder" class="confirmation-backdrop" role="presentation">
      <section
        class="confirmation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-cashier-order-title"
        aria-describedby="delete-cashier-order-description delete-cashier-order-warning"
      >
        <h2 id="delete-cashier-order-title">{{ translate("Hapus Pesanan Kasir?") }}</h2>
        <p id="delete-cashier-order-description">
          {{ translate("Pesanan Kasir") }} #{{ deletingCashierOrder.displayOrderNumber ?? deletingCashierOrder.id }} {{ translate("akan dihapus permanen dan Out bahan resepnya dikembalikan.") }}
        </p>
        <p id="delete-cashier-order-warning" class="dependency-warning" role="note">
          {{ translate("Pastikan History inventory pada tanggal transaksi masih tersedia. Jangan hapus History inventory terlebih dahulu; jika pergerakannya sudah hilang, pulihkan dulu sebelum menghapus pesanan.") }}
        </p>
        <div class="dialog-actions">
          <button type="button" class="secondary" :disabled="cashierOrderDeletePending" @click="cancelDeleteCashierOrder">
            {{ translate("Batal") }}
          </button>
          <button
            type="button"
            class="delete-button"
            :disabled="cashierOrderDeletePending"
            @click="confirmDeleteCashierOrder"
          >
            {{ cashierOrderDeletePending ? translate("Menghapus…") : translate("Hapus permanen") }}
          </button>
        </div>
      </section>
    </div>

    <div v-if="deletingCashierShift" class="confirmation-backdrop" role="presentation">
      <section
        class="confirmation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-cashier-shift-title"
        aria-describedby="delete-cashier-shift-description delete-cashier-shift-warning"
      >
        <h2 id="delete-cashier-shift-title">{{ translate("Hapus Riwayat Shift?") }}</h2>
        <p id="delete-cashier-shift-description">
          {{ translate("Riwayat shift") }} {{ deletingCashierShift.employee_name || translate("Kasir") }} {{ translate("yang selesai") }}
          {{ formatTimestamp(deletingCashierShift.ended_at) }} {{ translate("akan dihapus permanen.") }}
        </p>
        <p id="delete-cashier-shift-warning" class="dependency-warning" role="note">
          {{ translate("Transaksi terkait tidak ikut dihapus, tetapi tautannya ke shift ini akan dilepas.") }}
        </p>
        <div class="dialog-actions">
          <button
            type="button"
            class="secondary"
            :disabled="cashierShiftDeletePending"
            @click="cancelDeleteCashierShift"
          >
            {{ translate("Batal") }}
          </button>
          <button
            type="button"
            class="delete-button"
            :disabled="cashierShiftDeletePending"
            @click="confirmDeleteCashierShift"
          >
            {{ cashierShiftDeletePending ? translate("Menghapus…") : translate("Hapus permanen") }}
          </button>
        </div>
      </section>
    </div>

    <div v-if="deletingCashierReservation" class="confirmation-backdrop" role="presentation">
      <section
        class="confirmation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-cashier-reservation-title"
        aria-describedby="delete-cashier-reservation-description delete-cashier-reservation-warning"
      >
        <h2 id="delete-cashier-reservation-title">{{ translate("Hapus Reservasi Permanen?") }}</h2>
        <p id="delete-cashier-reservation-description">
          {{ translate("Reservasi ini") }} {{ deletingCashierReservation.customer_name }} {{ translate("beserta transaksi dan refund terkait, serta seluruh catatan DP, akan dihapus permanen.") }}
        </p>
        <p id="delete-cashier-reservation-warning" class="dependency-warning" role="note">
          {{ translate("Nilai transaksi dan DP akan hilang dari laporan shift. Pemakaian Out bahan resep dan stok menu yang direservasi akan dibalikkan. Jika sistem tidak dapat memverifikasi pemakaian inventory, seluruh penghapusan akan dibatalkan.") }}
        </p>
        <div class="dialog-actions">
          <button
            type="button"
            class="secondary"
            :disabled="cashierReservationDeletePending"
            @click="cancelDeleteCashierReservation"
          >
            {{ translate("Batal") }}
          </button>
          <button
            type="button"
            class="delete-button"
            :disabled="cashierReservationDeletePending"
            @click="confirmDeleteCashierReservation"
          >
            {{ cashierReservationDeletePending ? translate("Menghapus…") : translate("Hapus permanen") }}
          </button>
        </div>
      </section>
    </div>

    <OrderDetailsDialog
      :order="selectedCashierOrder"
      :can-refund="false"
      @close="selectedCashierOrder = null"
    />
  </section>
</template>

<style scoped>
.history-page {
  display: grid;
  min-width: 0;
  gap: 1.75rem;
  color: #382a25;
}

.page-heading,
.heading-actions,
.cashier-history-heading,
.week-toolbar,
.pagination,
.dialog-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.page-heading h1 {
  margin: 0.15rem 0 0.35rem;
  font-size: clamp(1.6rem, 3vw, 2rem);
  letter-spacing: -0.025em;
}

.page-heading {
  align-items: flex-end;
}

.cashier-history-section {
  display: grid;
  min-width: 0;
  gap: 1rem;
}

.cashier-history-heading {
  flex-wrap: wrap;
}

.cashier-history-heading h2 {
  margin: 0.15rem 0 0.35rem;
}

.cashier-history-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  width: fit-content;
  max-width: 100%;
  padding: 0.25rem;
  border: 1px solid #e6ddd4;
  border-radius: 999px;
  background: #fff;
  box-shadow: 0 0.2rem 0.7rem rgb(56 42 37 / 4%);
}

.cashier-history-tabs button {
  min-height: 2.2rem;
  padding: 0.35rem 1rem;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: #746b66;
  font-size: 0.82rem;
}

.cashier-history-tabs button.active,
.cashier-history-tabs button.active:hover:not(:disabled) {
  border-color: #176b58;
  background: #176b58;
  color: #fff;
}

.history-panel {
  border-color: #e6ddd4;
  border-radius: 1rem;
  box-shadow: 0 0.35rem 1.2rem rgb(56 42 37 / 5%);
}

.cashier-date-filter {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 0.8rem;
  padding: 1rem;
  border: 1px solid #e6ddd4;
  border-radius: 0.85rem;
  background: #fff;
}

.cashier-date-filter .date-range-picker { width: min(100%, 320px); }

.cashier-date-note {
  flex-basis: 100%;
  margin: 0;
  color: #746b66;
  font-size: 0.82rem;
}

.cashier-pagination {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  border: 1px solid #e6ddd4;
  border-radius: 0.85rem;
  background: #fff;
}

.cashier-pagination-range {
  margin: 0;
  color: #746b66;
  font-size: 0.84rem;
}

.cashier-page-size {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: #655b55;
  font-size: 0.84rem;
  font-weight: 650;
}

.cashier-page-size select {
  min-height: 2.4rem;
  padding: 0.35rem 0.6rem;
  border: 1px solid #e6ddd4;
  border-radius: 0.55rem;
  background: #fff;
  color: #382a25;
  font: inherit;
}

.cashier-pagination-controls {
  position: relative;
  z-index: 1;
  flex: 1 1 auto;
  gap: 0.5rem;
}

.cashier-pagination-controls button:not(:disabled) {
  cursor: pointer;
}

.cashier-pagination-controls button:hover:not(:disabled),
.cashier-pagination-controls button:focus-visible:not(:disabled) {
  border-color: #059669;
  background: #ecfdf5;
  color: #047857;
}

.cashier-pagination-controls span {
  color: #746b66;
  font-size: 0.84rem;
  white-space: nowrap;
}

.eyebrow {
  margin: 0;
  color: #176b58;
  font-size: 0.73rem;
  font-weight: 750;
  letter-spacing: 0.12em;
}

.intro {
  margin: 0;
  color: #746b66;
}

.area-picker {
  display: grid;
  gap: 0.35rem;
  min-width: 12rem;
  color: #655b55;
  font-size: 0.84rem;
  font-weight: 650;
}

.area-picker select,
.history-page button {
  min-height: 2.45rem;
  border: 1px solid #e6ddd4;
  border-radius: 0.65rem;
  background: #fff;
  color: #382a25;
  font: inherit;
}

.heading-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
}

.export-button {
  background: #eff8f1 !important;
  border-color: #cfe2d4 !important;
  color: #285d40 !important;
  white-space: nowrap;
}

.area-picker select {
  padding: 0.45rem 0.65rem;
}

.history-page button {
  padding: 0.45rem 0.8rem;
  cursor: pointer;
  font-weight: 650;
}

.history-page button:hover:not(:disabled) {
  border-color: #d3c5b8;
  background: #faf7f2;
}

.history-page button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.panel {
  overflow: hidden;
  border: 1px solid #e6ddd4;
  border-radius: 1rem;
  background: #fff;
  box-shadow: 0 0.35rem 1.2rem rgb(56 42 37 / 5%);
}

.state-message {
  padding: 1.5rem;
  color: #746b66;
}

.notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.85rem 1rem;
  border-radius: 0.65rem;
}

.notice.error {
  border: 1px solid #f1c2bc;
  background: #fff4f2;
  color: #9c3025;
}

.notice.success {
  border: 1px solid #b8d7c2;
  background: #f0f8f2;
  color: #285d40;
}

.week-toolbar {
  flex-wrap: wrap;
  padding: 0.9rem 1.25rem;
  border-bottom: 1px solid #e6ddd4;
  background: #faf7f2;
  color: #382a25;
}

.pagination {
  flex-wrap: wrap;
  justify-content: flex-end;
  color: #746b66;
  font-size: 0.86rem;
}

.table-scroll {
  display: block;
  width: 100%;
  min-width: 0;
  max-width: 100%;
  overflow-x: auto !important;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  touch-action: pan-x pan-y;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.table-scroll::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

.cashier-history-section > .table-scroll {
  box-sizing: border-box;
}

.history-table,
.items-table {
  width: 100%;
  border-collapse: collapse;
}

.history-table {
  min-width: 760px;
}

.cashier-orders-table {
  min-width: 900px;
}

.cashier-shifts-table {
  min-width: 900px;
}

.cashier-order-time {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.cashier-shift-period-badge {
  display: inline-flex;
  min-height: 1.35rem;
  align-items: center;
  gap: 0.3rem;
  padding: 0.2rem 0.5rem;
  border: 1px solid #1e293b;
  border-radius: 0.4rem;
  background: #0f172a;
  color: #f8fafc;
  font-size: 0.7rem;
  font-weight: 750;
  line-height: 1;
  white-space: nowrap;
}

.cashier-shift-period-badge svg {
  width: 0.8rem;
  height: 0.8rem;
  flex: 0 0 0.8rem;
  stroke-width: 2;
}

.cashier-shift-period-badge--pagi {
  border-color: #7dd3fc;
  background: #e0f2fe;
  color: #075985;
}

.cashier-shift-period-badge--siang {
  border-color: #fde047;
  background: #fef9c3;
  color: #854d0e;
}

.cashier-shift-period-badge--sore {
  border-color: #fdba74;
  background: #ffedd5;
  color: #9a3412;
}

.cashier-shift-period-badge--malam {
  border-color: #334155;
  background: #0f172a;
  color: #f8fafc;
}

.cashier-shift-status {
  display: inline-flex;
  min-width: 4.5rem;
  justify-content: center;
  padding: 0.3rem 0.65rem;
  border-radius: 999px;
  font-size: 0.78rem;
  font-weight: 750;
  line-height: 1.2;
  white-space: nowrap;
}

.cashier-shift-status.active {
  background: #fff1bd;
  color: #775600;
}

.cashier-shift-status.completed {
  background: #dff3e5;
  color: #17613a;
}

.cashier-refunds-table {
  min-width: 920px;
}

.cashier-reservations-table {
  min-width: 1120px;
}

.history-table th,
.history-table td,
.items-table th,
.items-table td {
  padding: 0.7rem 0.8rem;
  border-bottom: 1px solid #e8edea;
  text-align: left;
  vertical-align: top;
}

.history-table th,
.items-table th {
  background: #faf7f2;
  color: #655b55;
  font-size: 0.72rem;
  font-weight: 750;
  letter-spacing: 0.055em;
  text-transform: uppercase;
  white-space: nowrap;
}

.history-table td {
  font-size: 0.88rem;
  color: #4c403a;
}

.history-table tbody tr {
  transition: background-color 140ms ease;
}

.history-table tbody tr:hover {
  background: #fcfaf7;
}

.history-table .date-cell {
  color: #382a25;
  font-weight: 750;
  white-space: nowrap;
}

.submission-cell {
  display: grid;
  justify-items: start;
  gap: 0.25rem;
}

.submission-name {
  display: inline-flex;
  max-width: 15rem;
  align-items: center;
  padding: 0.2rem 0.55rem;
  border: 1px solid #d5e7d9;
  border-radius: 999px;
  background: #eff8f1;
  color: #285d40;
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 1.25;
}

.submission-name.closing {
  border-color: #e6ddd4;
  background: #f6f1eb;
  color: #493830;
}

.submission-name.missing {
  border-color: #efd0cb;
  background: #fff2f0;
  color: #a4352a;
}

.submission-cell small {
  color: #918780;
  font-size: 0.72rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.actions-heading {
  text-align: right !important;
}

.row-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.4rem;
  white-space: nowrap;
}

.view-button {
  width: 2.3rem;
  padding: 0.25rem !important;
  color: #356c52 !important;
}

.order-detail-button {
  white-space: nowrap;
}

.delete-button {
  border-color: #e6b7b1 !important;
  background: #fff5f3 !important;
  color: #a4352a !important;
}

.history-detail-overlay {
  position: fixed;
  z-index: 1200;
  inset: 0;
  display: grid;
  place-items: center;
  overflow-y: auto;
  padding: 1rem;
  background: rgb(18 31 25 / 68%);
}

.history-detail-dialog {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  width: min(100%, 1100px);
  max-height: calc(100vh - 2rem);
  overflow: hidden;
  border: 1px solid #e0e7e2;
  border-radius: 0.9rem;
  outline: none;
  background: #fff;
  box-shadow: 0 1.25rem 3rem rgb(0 0 0 / 28%);
}

.history-detail-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1rem 1.25rem;
  border-bottom: 1px solid #e5ebe7;
}

.history-detail-heading h2 {
  margin: 0.2rem 0 0;
  font-size: 1.2rem;
}

.history-detail-close {
  flex: 0 0 auto;
  width: 2.5rem;
  min-height: 2.5rem !important;
  padding: 0 !important;
  font-size: 1.6rem !important;
  line-height: 1;
}

.history-detail-body {
  min-height: 0;
  overflow: auto;
  padding: 1rem 1.25rem;
}

.history-detail-enter-active,
.history-detail-leave-active {
  transition: opacity 180ms ease;
}

.history-detail-enter-active .history-detail-dialog,
.history-detail-leave-active .history-detail-dialog {
  transition: transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.history-detail-enter-from,
.history-detail-leave-to {
  opacity: 0;
}

.history-detail-enter-from .history-detail-dialog,
.history-detail-leave-to .history-detail-dialog {
  transform: translateY(14px) scale(0.97);
}

.detail-content {
  display: grid;
  gap: 1rem;
}

.shift-snapshot {
  min-width: 0;
}

.shift-snapshot h2 {
  margin: 0 0 0.3rem;
  font-size: 1rem;
}

.snapshot-meta {
  margin: 0 0 0.7rem;
  color: #65756d;
  font-size: 0.84rem;
}

.items-table {
  min-width: 600px;
}

.items-table td {
  font-size: 0.84rem;
  white-space: pre-wrap;
}

.empty-detail {
  padding: 1rem;
  color: #78867f;
  text-align: center !important;
}

.confirmation-backdrop {
  position: fixed;
  z-index: 1000;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 1rem;
  background: rgb(18 31 25 / 48%);
}

.confirmation-dialog {
  width: min(100%, 30rem);
  padding: 1.3rem;
  border: 1px solid #e0e7e2;
  border-radius: 0.9rem;
  background: #fff;
  box-shadow: 0 1.25rem 3rem rgb(0 0 0 / 18%);
}

.confirmation-dialog h2 {
  margin: 0 0 0.7rem;
}

.confirmation-dialog p {
  line-height: 1.55;
}

.dependency-warning {
  padding: 0.7rem 0.8rem;
  border-left: 4px solid #b7791f;
  border-radius: 0.35rem;
  background: #fff8e6;
  color: #6b4c00;
  font-size: 0.88rem;
}

.local-note {
  color: #66756e;
  font-size: 0.87rem;
}

.dialog-actions {
  justify-content: flex-end;
  margin-top: 1.2rem;
}

@media (max-width: 700px) {
  .page-heading,
  .cashier-history-heading,
  .week-toolbar {
    align-items: stretch;
    flex-direction: column;
  }

  .cashier-date-filter {
    align-items: stretch;
    flex-direction: column;
  }

  .cashier-date-filter .date-range-picker,
  .cashier-date-filter > button {
    width: 100%;
  }

  .pagination {
    justify-content: space-between;
  }

  .pagination button {
    padding-inline: 0.55rem;
    font-size: 0.82rem;
  }
}
</style>
