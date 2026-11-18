<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import { formatSignedVariance } from "../domain/inventory.js";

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

const records = ref([]);
const pending = ref(false);
const loadError = ref("");
const pageIndex = ref(0);
const expandedDates = ref(new Set());
const deletingDate = ref("");
const deleteError = ref("");
const requestVersion = ref(0);
const exporting = ref(false);
const exportError = ref("");
const exportMessage = ref("");

const area = computed(() => {
  const requested = props.canSelectArea ? props.selectedArea : props.role;
  return props.areas.includes(requested) ? requested : (props.areas[0] || "waiter");
});
const weeks = computed(() => {
  const byMonday = new Map();
  records.value
    .filter(day =>
      day.date &&
      !isSunday(day.date) &&
      (day.openingSubmittedAt || day.closingSubmittedAt || day.dailySubmittedAt) &&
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
      days: days.sort((a, b) => a.date.localeCompare(b.date))
    }));
});
const currentWeek = computed(() => weeks.value[pageIndex.value] || null);
const days = computed(() => currentWeek.value?.days || []);
const showLegacyDaily = computed(() =>
  area.value === "barista" && days.value.some(day => day.dailySubmittedAt)
);
const canDelete = computed(() => props.role === "admin" || props.isTester);
const canExport = computed(() => props.role === "admin" || props.isTester);
const areaLabel = computed(() => props.areaLabels[area.value] || area.value);

const detailColumns = computed(() => {
  if (area.value === "kitchen") {
    return [
      { key: "name", label: "Nama Barang" },
      { key: "opening", label: "Stock Awal" },
      { key: "in", label: "In" },
      { key: "out", label: "Out" },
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
    { key: "spoiled", label: "Spoiled" },
    { key: "ending", label: "Stock Akhir" },
    { key: "note", label: "Keterangan" }
  ];
});

function isSunday(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}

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
  const saturday = addDays(monday, 5);
  const start = new Date(`${monday}T00:00:00Z`);
  const end = new Date(`${saturday}T00:00:00Z`);
  const startLabel = start.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    timeZone: "UTC"
  });
  const endLabel = end.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  });
  return `${startLabel}–${endLabel}`;
}

function displayName(value) {
  const name = String(value || "").trim();
  if (!name) return "Pengguna";
  if (!name.includes("@")) return name;
  const email = String(props.user?.email || "").trim();
  const ownName = props.user?.user_metadata?.full_name ||
    props.user?.user_metadata?.name ||
    "Pengguna";
  return email && name.toLowerCase() === email.toLowerCase() ? ownName : "Pengguna";
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("id-ID");
}

function valueForCell(item, column, shift) {
  const value = item?.[column.key];
  if (area.value === "barista" && shift === "Closing" && column.key === "spoiled") {
    return formatSignedVariance(value) || "—";
  }
  return value === "" || value === null || value === undefined ? "—" : String(value);
}

function shiftSnapshots(day) {
  const shifts = [];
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
    } else {
      let query = supabase
        .from("inventory_sessions")
        .select("operational_date, area, shift, submitted_by_name, items, submitted_at, is_submitted")
        .eq("area", area.value)
        .eq("is_submitted", true)
        .order("operational_date", { ascending: true })
        .order("submitted_at", { ascending: true });

      const { data, error } = await query;
      if (error) throw error;

      const byDay = new Map();
      for (const session of data || []) {
        const key = `${session.area}:${session.operational_date}`;
        let day = byDay.get(key);
        if (!day) {
          day = {
            type: "daily",
            area: session.area,
            date: session.operational_date,
            openingBy: "",
            openingSubmittedAt: "",
            openingItems: null,
            closingBy: "",
            closingSubmittedAt: "",
            closingItems: null,
            dailyBy: "",
            dailySubmittedAt: "",
            dailyItems: null,
            items: []
          };
          byDay.set(key, day);
        }
        const snapshot = Array.isArray(session.items)
          ? session.items.map(item => ({ ...item }))
          : [];
        day.items = snapshot;
        if (session.shift === "Opening") {
          day.openingBy = session.submitted_by_name || "";
          day.openingSubmittedAt = session.submitted_at || "";
          day.openingItems = snapshot;
        } else if (session.shift === "Closing") {
          day.closingBy = session.submitted_by_name || "";
          day.closingSubmittedAt = session.submitted_at || "";
          day.closingItems = snapshot;
        } else if (session.shift === "Daily") {
          day.dailyBy = session.submitted_by_name || "";
          day.dailySubmittedAt = session.submitted_at || "";
          day.dailyItems = snapshot;
        }
      }

      if (request === requestVersion.value) records.value = [...byDay.values()];
    }
    if (request === requestVersion.value) pageIndex.value = 0;
  } catch (error) {
    console.error("Gagal memuat History:", error);
    if (request === requestVersion.value) {
      records.value = [];
      loadError.value = `History gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
    }
  } finally {
    if (request === requestVersion.value) pending.value = false;
  }
}

function changeArea(value) {
  if (!props.canSelectArea || !props.areas.includes(value)) return;
  emit("area-change", value);
}

function formatExportDate(date) {
  return new Date(`${date}T00:00:00`).toLocaleDateString("id-ID", {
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
  if (props.isTester) {
    const saved = localStorage.getItem("diw_v02_testing_catalog");
    if (saved) {
      const parsed = JSON.parse(saved);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Data katalog lokal Testing tidak valid.");
      }
      if (Array.isArray(parsed[area.value])) return normalizeExportCatalog(parsed[area.value]);
    }
    return normalizeExportCatalog(
      (window.inventoryCatalog?.[area.value] || []).map(name => ({ name, unit: "" }))
    );
  }

  if (!supabase) throw new Error("Konfigurasi Supabase belum tersedia.");
  const { data, error } = await supabase
    .from("inventory_catalog_items")
    .select("name, unit, sort_order")
    .eq("area", area.value)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw error;
  return normalizeExportCatalog(data?.length
    ? data
    : (window.inventoryCatalog?.[area.value] || []).map(name => ({ name, unit: "" })));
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
  if (!supabase) throw new Error("Konfigurasi Supabase belum tersedia.");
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
    .select("operational_date, area, items")
    .eq("area", area.value)
    .gte("operational_date", from)
    .lte("operational_date", to)
    .order("operational_date", { ascending: true });
  const [
    { data: sessionRows, error: sessionError },
    { data: movementRows, error: movementError }
  ] = await Promise.all([sessions, movements]);
  if (sessionError) throw sessionError;
  if (movementError) throw movementError;

  const byDate = new Map();
  for (const session of sessionRows || []) {
    const date = String(session.operational_date || "").slice(0, 10);
    if (!date) continue;
    let day = byDate.get(date);
    if (!day) {
      day = {
        type: "daily",
        area: area.value,
        date,
        openingBy: "",
        openingSubmittedAt: "",
        openingItems: null,
        closingBy: "",
        closingSubmittedAt: "",
        closingItems: null,
        dailyBy: "",
        dailySubmittedAt: "",
        dailyItems: null,
        items: []
      };
      byDate.set(date, day);
    }
    const snapshot = Array.isArray(session.items)
      ? session.items.map(item => ({ ...item }))
      : [];
    day.items = snapshot;
    if (session.shift === "Opening") {
      day.openingBy = session.submitted_by_name || "";
      day.openingSubmittedAt = session.submitted_at || "";
      day.openingItems = snapshot;
    } else if (session.shift === "Closing") {
      day.closingBy = session.submitted_by_name || "";
      day.closingSubmittedAt = session.submitted_at || "";
      day.closingItems = snapshot;
    } else if (session.shift === "Daily") {
      day.dailyBy = session.submitted_by_name || "";
      day.dailySubmittedAt = session.submitted_at || "";
      day.dailyItems = snapshot;
    }
  }

  for (const movement of movementRows || []) {
    const date = String(movement.operational_date || "").slice(0, 10);
    const day = byDate.get(date);
    if (!day || day.closingSubmittedAt) continue;
    for (const [index, item] of (Array.isArray(movement.items) ? movement.items : []).entries()) {
      if (!item) continue;
      const target = item.name
        ? day.items.find(row => row.name === item.name)
        : day.items[index];
      if (!target) continue;
      for (const field of ["in", "out", "spoiled", "note"]) {
        if (Object.prototype.hasOwnProperty.call(item, field)) target[field] = item[field];
      }
    }
  }

  return [...byDate.values()].filter(day =>
    day.openingSubmittedAt || day.closingSubmittedAt || day.dailySubmittedAt
  );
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

function buildHistoryWorkbook(records, catalog, ExcelJS) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Daily Inventory";
  workbook.created = new Date();
  const catalogByName = new Map(catalog.map(item => [item.name, item]));

  if (area.value === "waiter") {
    const headers = [
      "Nama Barang", "Satuan", "Stock Awal", "In", "Out", "Spoiled",
      "Stock Akhir", "Keterangan", "Waiter Opening", "Waiter Closing",
      "Waktu Opening", "Waktu Closing", "Status Opening", "Status Closing"
    ];
    const sheet = workbook.addWorksheet("Daily Inventory");
    sheet.columns = [
      { width: 23 }, { width: 14 }, { width: 14 }, { width: 10 }, { width: 10 },
      { width: 12 }, { width: 14 }, { width: 25 }, { width: 18 }, { width: 18 },
      { width: 23 }, { width: 23 }, { width: 23 }, { width: 23 }
    ];
    for (const day of records) {
      const items = day.items?.length
        ? day.items
        : day.closingItems || day.openingItems || day.dailyItems || [];
      const openingMissing = !day.openingSubmittedAt;
      const rows = items.map(item => ({
        item,
        openingMissing,
        day
      }));
      const titleRow = sheet.addRow([`TANGGAL ${formatExportDate(day.date).toUpperCase()}`]);
      sheet.mergeCells(titleRow.number, 1, titleRow.number, headers.length);
      styleExportTitle(titleRow, headers.length);
      const headerRow = sheet.addRow(headers);
      styleExportHeader(headerRow, headers.length);
      for (const { item } of rows) {
        const row = sheet.addRow([
          item.name,
          catalogByName.get(item.name)?.unit || item.unit || "",
          formatExportValue(item.opening),
          formatExportValue(item.in),
          formatExportValue(item.out),
          formatExportValue(item.spoiled),
          formatExportValue(item.ending),
          item.note || "",
          day.openingBy ? displayName(day.openingBy) : "",
          day.closingBy ? displayName(day.closingBy) : "",
          formatExportTimestamp(day.openingSubmittedAt),
          formatExportTimestamp(day.closingSubmittedAt),
          openingMissing ? "OPENING BELUM DIISI" : "LENGKAP",
          day.closingSubmittedAt ? "LENGKAP" : "BELUM CLOSING"
        ]);
        styleExportData(row, headers.length, 1, openingMissing ? 13 : null, !day.closingSubmittedAt);
      }
      sheet.addRow([]);
      sheet.addRow([]);
    }
  } else {
    const kitchen = area.value === "kitchen";
    const barista = area.value === "barista";
    const inventoryHeaders = kitchen
      ? ["NO", "NAMA BARANG", "SATUAN", "STOCK AWAL", "IN", "OUT", "SPOILED", "KETERANGAN", "STOCK AKHIR", "ORDER"]
      : barista
        ? ["NO", "TANGGAL", "SHIFT", "NAMA BARANG", "SATUAN", "STOCK AWAL", "IN", "OUT", "STOCK AKHIR", "SPOILED", "KETERANGAN"]
        : ["NO", "TANGGAL", "NAMA BARANG", "SATUAN", "STOCK AWAL", "IN", "OUT", "STOCK AKHIR"];
    const headers = [
      ...inventoryHeaders,
      `${areaLabel.value} Opening`, `${areaLabel.value} Closing`,
      "Waktu Opening", "Waktu Closing", "Status Opening", "Status Closing"
    ];
    const sheet = workbook.addWorksheet(areaLabel.value);
    sheet.columns = headers.map((header, index) => ({
      width: header.includes("Waktu") ? 23 :
        header.includes(" Opening") || header.includes(" Closing") || header.startsWith("Status ") ? 22 :
          index === 1 && kitchen ? 34 : 19
    }));
    const exportRecords = barista
      ? records.flatMap(day => {
          const shifts = [];
          if (day.openingSubmittedAt) shifts.push({ day, shift: "Opening", items: day.openingItems || day.items });
          if (day.closingSubmittedAt) shifts.push({ day, shift: "Closing", items: day.closingItems || day.items });
          if (day.dailySubmittedAt && !day.openingSubmittedAt && !day.closingSubmittedAt) {
            shifts.push({ day, shift: "Daily", items: day.dailyItems || day.items });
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
        const inventoryRow = kitchen
          ? [index + 1, item.name, catalogByName.get(item.name)?.unit || item.unit || "", item.opening ?? "", item.in ?? "", item.out ?? "", item.spoiled ?? "", item.note || "", item.ending ?? "", item.order || ""]
          : barista
            ? [index + 1, day.date, shift, item.name, catalogByName.get(item.name)?.unit || item.unit || "", item.opening ?? "", item.in ?? "", item.out ?? "", item.ending ?? "", item.spoiled ?? "", item.note || ""]
            : [index + 1, day.date, item.name, catalogByName.get(item.name)?.unit || item.unit || "", item.opening ?? "", item.in ?? "", item.out ?? "", item.ending ?? ""];
        const row = sheet.addRow([
          ...inventoryRow,
          day.openingBy ? displayName(day.openingBy) : "",
          day.closingBy ? displayName(day.closingBy) : "",
          formatExportTimestamp(day.openingSubmittedAt),
          formatExportTimestamp(day.closingSubmittedAt),
          day.openingSubmittedAt ? "LENGKAP" : "OPENING BELUM DIISI",
          day.closingSubmittedAt ? "LENGKAP" : "BELUM CLOSING"
        ]);
        styleExportData(row, headers.length, kitchen ? 2 : barista ? 4 : 3, null, !day.closingSubmittedAt);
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
  const to = addDays(week.monday, 5);
  exporting.value = true;
  try {
    const [catalog, reportRecords] = await Promise.all([
      loadExportCatalog(),
      props.isTester
        ? Promise.resolve(getLocalExportRecords(from, to))
        : getProductionExportRecords(from, to)
    ]);
    const filtered = reportRecords.filter(day =>
      day.date >= from &&
      day.date <= to &&
      !isSunday(day.date) &&
      (day.openingSubmittedAt || day.closingSubmittedAt || day.dailySubmittedAt)
    );
    if (!filtered.length) throw new Error("Tidak ada data pada minggu yang dipilih.");

    const ExcelJS = (await import("exceljs")).default;
    const workbook = buildHistoryWorkbook(filtered, catalog, ExcelJS);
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

function onSharedDataUpdated(event) {
  if (
    !props.isTester &&
    ["inventory_sessions", "inventory_daily_movements"].includes(event.detail?.table)
  ) {
    void loadHistory();
  }
}

function changeWeek(direction) {
  pageIndex.value = Math.max(0, Math.min(weeks.value.length - 1, pageIndex.value + direction));
}

function toggleDetails(date) {
  const next = new Set(expandedDates.value);
  if (next.has(date)) next.delete(date);
  else next.add(date);
  expandedDates.value = next;
}

function startDelete(day) {
  if (!canDelete.value || pending.value) return;
  deleteError.value = "";
  deletingDate.value = day.date;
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

    deletingDate.value = "";
    await loadHistory();
  } catch (error) {
    console.error("Gagal menghapus History:", error);
    deleteError.value = `Gagal menghapus History: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    pending.value = false;
  }
}

watch(area, () => {
  pageIndex.value = 0;
  expandedDates.value = new Set();
  void loadHistory();
});

watch([area, currentWeek], () => {
  exportError.value = "";
  exportMessage.value = "";
});

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadHistory();
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="history-page">
    <header class="page-heading">
      <div>
        <p class="eyebrow">RIWAYAT INVENTORY</p>
        <h1>History</h1>
        <p class="intro">Riwayat submit beserta pengisi dan timestamp, dikelompokkan per minggu.</p>
      </div>
      <div class="heading-actions">
        <label v-if="canSelectArea" class="area-picker">
          <span>Area inventory</span>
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
          :disabled="!currentWeek || exporting"
          @click="exportCurrentWeek"
        >
          {{ exporting ? "Menyiapkan Excel…" : "Export halaman ini" }}
        </button>
      </div>
    </header>

    <p v-if="exportError" class="notice error" role="alert">{{ exportError }}</p>
    <p v-if="exportMessage" class="notice success" role="status">{{ exportMessage }}</p>
    <div v-if="loadError" class="notice error" role="alert">
      <span>{{ loadError }}</span>
      <button type="button" class="secondary" @click="loadHistory">Coba lagi</button>
    </div>

    <div v-if="pending && !records.length" class="panel state-message" role="status">
      Memuat History {{ areaLabel }}…
    </div>
    <div v-else-if="!pending && !loadError && !weeks.length" class="panel state-message">
      Belum ada riwayat.
    </div>

    <div v-if="currentWeek" class="panel history-panel">
      <div class="week-toolbar">
        <strong>Minggu {{ weekLabel(currentWeek.monday) }} · Senin–Sabtu</strong>
        <div class="pagination">
          <button
            type="button"
            class="secondary"
            :disabled="pageIndex === 0 || exporting"
            @click="changeWeek(-1)"
          >
            Minggu lebih baru
          </button>
          <span>Halaman {{ pageIndex + 1 }} dari {{ weeks.length }}</span>
          <button
            type="button"
            class="secondary"
            :disabled="pageIndex >= weeks.length - 1 || exporting"
            @click="changeWeek(1)"
          >
            Minggu sebelumnya
          </button>
        </div>
      </div>

      <div class="table-scroll">
        <table class="history-table">
          <thead>
            <tr>
              <th>Tanggal</th>
              <th>Opening</th>
              <th>Waktu Opening</th>
              <th>Closing</th>
              <th>Waktu Closing</th>
              <template v-if="showLegacyDaily">
                <th>Daily (versi lama)</th>
                <th>Waktu Daily</th>
              </template>
              <th>Lihat</th>
              <th v-if="canDelete">Aksi</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="day in days" :key="`${area}-${day.date}`">
              <tr>
                <td>{{ day.date }}</td>
                <td>{{ day.openingBy ? displayName(day.openingBy) : "Belum" }}</td>
                <td>{{ formatTimestamp(day.openingSubmittedAt) }}</td>
                <td>{{ day.closingBy ? displayName(day.closingBy) : "Belum" }}</td>
                <td>{{ formatTimestamp(day.closingSubmittedAt) }}</td>
                <template v-if="showLegacyDaily">
                  <td>{{ day.dailyBy ? displayName(day.dailyBy) : "—" }}</td>
                  <td>{{ formatTimestamp(day.dailySubmittedAt) }}</td>
                </template>
                <td>
                  <button
                    type="button"
                    class="view-button"
                    :aria-label="`Lihat detail inventory ${day.date}`"
                    :aria-expanded="expandedDates.has(day.date)"
                    @click="toggleDetails(day.date)"
                  >
                    <span aria-hidden="true">◉</span>
                  </button>
                </td>
                <td v-if="canDelete">
                  <button
                    type="button"
                    class="delete-button"
                    :disabled="pending"
                    @click="startDelete(day)"
                  >
                    Hapus
                  </button>
                </td>
              </tr>
              <tr v-if="expandedDates.has(day.date)" class="detail-row">
                <td :colspan="6 + (showLegacyDaily ? 2 : 0) + (canDelete ? 1 : 0)">
                  <div class="detail-content">
                    <section
                      v-for="snapshot in shiftSnapshots(day)"
                      :key="`${day.date}-${snapshot.label}`"
                      class="shift-snapshot"
                    >
                      <h2>{{ snapshot.label }}</h2>
                      <p class="snapshot-meta">
                        Pengisi: {{ displayName(snapshot.by) }} · {{ formatTimestamp(snapshot.submittedAt) }}
                      </p>
                      <div class="table-scroll">
                        <table class="items-table">
                          <thead>
                            <tr>
                              <th v-for="column in detailColumns" :key="column.key">
                                {{ column.label }}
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
                                Tidak ada rincian item pada snapshot ini.
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </section>
                    <p v-if="!shiftSnapshots(day).length" class="empty-detail">
                      Belum ada detail submit untuk tanggal ini.
                    </p>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </div>

    <div v-if="deletingDate" class="confirmation-backdrop" role="presentation">
      <section
        class="confirmation-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-title"
        aria-describedby="delete-description"
      >
        <h2 id="delete-title">Hapus History?</h2>
        <p id="delete-description">
          Hapus semua History {{ areaLabel }} tanggal {{ deletingDate }},
          termasuk Opening dan Closing? Data ini akan hilang dari Export Excel dan tidak dapat dipulihkan.
        </p>
        <p v-if="isTester" class="local-note">
          Data Testing hanya dihapus dari penyimpanan lokal browser ini.
        </p>
        <p v-if="deleteError" class="notice error" role="alert">{{ deleteError }}</p>
        <div class="dialog-actions">
          <button type="button" class="secondary" :disabled="pending" @click="cancelDelete">
            Batal
          </button>
          <button type="button" class="delete-button" :disabled="pending" @click="confirmDelete">
            {{ pending ? "Menghapus…" : "Hapus permanen" }}
          </button>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.history-page {
  display: grid;
  gap: 1rem;
  color: #23332d;
}

.page-heading,
.heading-actions,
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
}

.eyebrow {
  margin: 0;
  color: #64746d;
  font-size: 0.73rem;
  font-weight: 750;
  letter-spacing: 0.12em;
}

.intro {
  margin: 0;
  color: #62726b;
}

.area-picker {
  display: grid;
  gap: 0.35rem;
  min-width: 12rem;
  color: #52635b;
  font-size: 0.84rem;
  font-weight: 650;
}

.area-picker select,
.history-page button {
  min-height: 2.45rem;
  border: 1px solid #ced8d2;
  border-radius: 0.55rem;
  background: #fff;
  color: #23332d;
  font: inherit;
}

.heading-actions {
  flex-wrap: wrap;
  justify-content: flex-end;
}

.export-button {
  background: #eaf3ed !important;
  border-color: #b6d0bf !important;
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
  border-color: #6a9681;
  background: #f3f8f5;
}

.history-page button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.panel {
  overflow: hidden;
  border: 1px solid #e0e7e2;
  border-radius: 0.85rem;
  background: #fff;
  box-shadow: 0 0.35rem 1.2rem rgb(35 51 45 / 5%);
}

.state-message {
  padding: 1.5rem;
  color: #64746d;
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
  padding: 1rem;
  border-bottom: 1px solid #e5ebe7;
}

.pagination {
  flex-wrap: wrap;
  justify-content: flex-end;
  color: #66756e;
  font-size: 0.86rem;
}

.table-scroll {
  overflow-x: auto;
  width: 100%;
}

.history-table,
.items-table {
  width: 100%;
  border-collapse: collapse;
}

.history-table {
  min-width: 720px;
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
  background: #f5f8f6;
  color: #52635b;
  font-size: 0.78rem;
  font-weight: 750;
  white-space: nowrap;
}

.history-table td {
  font-size: 0.88rem;
}

.view-button {
  width: 2.3rem;
  padding: 0.25rem !important;
  color: #356c52 !important;
}

.delete-button {
  border-color: #e6b7b1 !important;
  background: #fff5f3 !important;
  color: #a4352a !important;
}

.detail-row > td {
  padding: 0;
  background: #fbfcfb;
}

.detail-content {
  display: grid;
  gap: 1rem;
  padding: 1rem;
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
  .week-toolbar {
    align-items: stretch;
    flex-direction: column;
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
