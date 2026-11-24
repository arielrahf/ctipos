<script setup>
import { computed, ref, watch } from "vue";
import { supabase } from "../supabase";
import { watchForToast } from "../domain/toast.js";
import { injectNativeCharts } from "../domain/inventoryExcelCharts.js";
import {
  baristaClosingVariance,
  buildInventoryStockTrend,
  formatSignedVariance,
  inventoryExportColumnDescriptors,
  normalizeInventoryColumnLayout,
  summarizeInventoryMovements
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
const emit = defineEmits(["area-change"]);

const from = ref("");
const to = ref("");
const exporting = ref(false);
const errorMessage = ref("");
watchForToast(errorMessage);
const statusMessage = ref("");

const area = computed(() => {
  const requested = props.canSelectArea ? props.selectedArea : props.role;
  return props.areas.includes(requested) ? requested : (props.areas[0] || "waiter");
});
const areaLabel = computed(() => props.areaLabels[area.value] || area.value);
const canExport = computed(() =>
  (props.role === "admin" || props.isTester) && !exporting.value
);

function changeArea(value) {
  if (!props.canSelectArea || !props.areas.includes(value)) return;
  emit("area-change", value);
}

function displayName(value) {
  const name = String(value || "").trim();
  if (!name) return "";
  const ownEmail = String(props.user?.email || "").trim();
  const ownName = props.user?.user_metadata?.full_name ||
    props.user?.user_metadata?.name || "";
  if (ownEmail && name.toLowerCase() === ownEmail.toLowerCase() && ownName) return ownName;
  return name.includes("@") ? "Pengguna" : name;
}

function timestamp(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("id-ID");
}

function dateLabel(value) {
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) :
    date.toLocaleDateString("id-ID", { day: "2-digit", month: "long", year: "numeric" });
}

function normalizeCatalog(items, catalogArea) {
  if (!Array.isArray(items)) return [];
  return items
    .filter(item => item && typeof item.name === "string" && item.name.trim())
    .map((item, index) => ({
      name: item.name.trim(),
      unit: String(item.unit || "").trim(),
      sort_order: Number.isFinite(Number(item.sort_order)) ? Number(item.sort_order) : index,
      area: catalogArea
    }));
}

async function loadCatalog(catalogArea) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum tersedia.");
  const { data, error } = await supabase
    .from("inventory_catalog_items")
    .select("id, area, name, unit, sort_order")
    .eq("area", catalogArea)
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw error;
  return normalizeCatalog(data, catalogArea);
}

async function loadInventoryColumnLayout(catalogArea) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum tersedia.");
  const { data, error } = await supabase
    .from("inventory_area_columns")
    .select("columns")
    .eq("area", catalogArea)
    .maybeSingle();
  if (error) throw error;
  const savedColumns = data?.columns || [];
  return normalizeInventoryColumnLayout(catalogArea, savedColumns);
}

function loadLocalRecords(catalogArea) {
  const raw = localStorage.getItem("diw_v02_testing");
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.records)) {
    throw new Error("Penyimpanan lokal Testing tidak valid.");
  }
  return parsed.records
    .filter(record => record?.type === "daily" && (record.area || "waiter") === catalogArea)
    .map(record => ({
      type: "daily",
      area: catalogArea,
      date: String(record.date || "").slice(0, 10),
      openingBy: record.openingBy || "",
      openingSubmittedAt: record.openingSubmittedAt || "",
      openingItems: record.openingItems || null,
      closingBy: record.closingBy || "",
      closingSubmittedAt: record.closingSubmittedAt || "",
      closingItems: record.closingItems || null,
      dailyBy: record.dailyBy || "",
      dailySubmittedAt: record.dailySubmittedAt || "",
      dailyItems: record.dailyItems || null,
      items: Array.isArray(record.items) ? record.items : [],
      middleItems: record.middleItems || []
    }))
    .filter(day => day.date);
}

async function loadProductionRecords(catalogArea) {
  if (!supabase) throw new Error("Konfigurasi Supabase belum tersedia.");
  let sessions = supabase
    .from("inventory_sessions")
    .select("operational_date, area, shift, submitted_by_name, items, submitted_at, is_submitted")
    .eq("area", catalogArea)
    .eq("is_submitted", true)
    .order("operational_date", { ascending: true })
    .order("submitted_at", { ascending: true });
  let movements = supabase
    .from("inventory_daily_movements")
    .select("operational_date, area, items")
    .eq("area", catalogArea)
    .order("operational_date", { ascending: true });
  const previousClosingQuery = from.value
    ? supabase
        .from("inventory_sessions")
        .select("operational_date, area, shift, submitted_by_name, items, submitted_at, is_submitted")
        .eq("area", catalogArea)
        .eq("shift", "Closing")
        .eq("is_submitted", true)
        .lt("operational_date", from.value)
        .order("operational_date", { ascending: false })
        .limit(1)
        .maybeSingle()
    : Promise.resolve({ data: null, error: null });
  if (from.value) {
    sessions = sessions.gte("operational_date", from.value);
    movements = movements.gte("operational_date", from.value);
  }
  if (to.value) {
    sessions = sessions.lte("operational_date", to.value);
    movements = movements.lte("operational_date", to.value);
  }
  const [
    { data: sessionRows, error: sessionError },
    { data: movementRows, error: movementError },
    { data: previousClosing, error: previousClosingError }
  ] = await Promise.all([sessions, movements, previousClosingQuery]);
  if (sessionError) throw sessionError;
  if (movementError) throw movementError;
  if (previousClosingError) throw previousClosingError;

  const byDay = new Map();
  for (const session of [...(sessionRows || []), ...(previousClosing ? [previousClosing] : [])]) {
    const date = String(session.operational_date || "").slice(0, 10);
    if (!date) continue;
    const key = `${catalogArea}:${date}`;
    if (!byDay.has(key)) {
      byDay.set(key, {
        type: "daily", area: catalogArea, date,
        openingBy: "", openingSubmittedAt: "", openingItems: null,
        closingBy: "", closingSubmittedAt: "", closingItems: null,
        dailyBy: "", dailySubmittedAt: "", dailyItems: null, items: []
      });
    }
    const day = byDay.get(key);
    const snapshot = Array.isArray(session.items) ? session.items.map(item => ({ ...item })) : [];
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
    const key = `${catalogArea}:${date}`;
    if (!date) continue;
    if (!byDay.has(key)) {
      byDay.set(key, {
        type: "daily", area: catalogArea, date,
        openingBy: "", openingSubmittedAt: "", openingItems: null,
        closingBy: "", closingSubmittedAt: "", closingItems: null,
        dailyBy: "", dailySubmittedAt: "", dailyItems: null, items: []
      });
    }
    const day = byDay.get(key);
    if (day.closingSubmittedAt) continue;
    const movementItems = Array.isArray(movement.items) ? movement.items : [];
    for (const [index, movementItem] of movementItems.entries()) {
      const target = movementItem?.name
        ? day.items.findIndex(item => item.name === movementItem.name)
        : index;
      if (target >= 0 && day.items[target]) day.items[target] = { ...day.items[target], ...movementItem };
    }
  }
  return [...byDay.values()];
}

function inRange(day) {
  const date = String(day.date || "").slice(0, 10);
  return (!from.value || date >= from.value) &&
    (!to.value || date <= to.value) &&
    Boolean(day.openingSubmittedAt || day.closingSubmittedAt || day.dailySubmittedAt);
}

function formatValue(value) {
  if (value === 0 || value === "0") return "-";
  return value ?? "";
}

function addMovementChartData(sheet, records) {
  const items = summarizeInventoryMovements(records, area.value);
  if (!items.length) return null;

  const sourceColumn = 42;
  const chartStartColumn = Math.max(sheet.columnCount + 1, 16);
  const chartColumn = sourceColumn + 1;
  const thirdMetricLabel = ["barista", "waiter", "kitchen"].includes(area.value)
    ? "Selisih Closing"
    : "Spoiled";
  ["Barang", "In", "Out", thirdMetricLabel].forEach((label, index) => {
    const column = sheet.getColumn(chartColumn + index);
    column.hidden = true;
    column.width = 12;
    sheet.getCell(1, chartColumn + index).value = label;
  });
  items.forEach((item, index) => {
    const row = index + 2;
    sheet.getCell(row, chartColumn).value = item.name;
    sheet.getCell(row, chartColumn + 1).value = item.in;
    sheet.getCell(row, chartColumn + 2).value = item.out;
    sheet.getCell(row, chartColumn + 3).value = item.spoiled;
  });
  return {
    kind: "bar",
    items,
    sourceColumn,
    chartStartColumn,
    sheetName: sheet.name,
    sheetId: sheet.id,
    thirdMetricLabel
  };
}

function addStockTrendSheet(workbook, records, catalog) {
  const items = buildInventoryStockTrend(records, catalog);
  const selectedItem = items.find(item => item.values.some(Number.isFinite));
  if (!selectedItem || !records.length) return null;

  const dates = records.map(day => String(day.date).slice(0, 10));
  const lastDataRow = items.length + 1;
  const dashboard = workbook.addWorksheet("Tren Stok");
  const data = workbook.addWorksheet("Data Tren");
  data.state = "hidden";
  data.addRow(["Barang", "Satuan", ...dates]);
  for (const item of items) {
    data.addRow([
      item.name,
      item.unit,
      ...item.values.map(value => value ?? { formula: "NA()" })
    ]);
  }
  data.getColumn(1).width = 32;
  data.getColumn(2).width = 12;
  for (let index = 0; index < dates.length; index += 1) {
    data.getColumn(index + 3).width = 14;
  }

  const helperDateRow = items.length + 4;
  const helperValueRow = helperDateRow + 1;
  data.getCell(helperDateRow, 1).value = "Tanggal";
  data.getCell(helperValueRow, 1).value = "Stok Akhir";
  dates.forEach((date, index) => {
    const columnNumber = index + 3;
    const column = excelColumnName(columnNumber - 1);
    data.getCell(helperDateRow, columnNumber).value = date;
    data.getCell(helperValueRow, columnNumber).value = {
      formula: `IFERROR(INDEX(${column}$2:${column}$${lastDataRow},MATCH('Tren Stok'!$B$3,$A$2:$A$${lastDataRow},0)),NA())`
    };
  });

  dashboard.mergeCells("A1:D1");
  dashboard.getCell("A1").value = "TREN STOK AKHIR HARIAN";
  dashboard.getCell("A1").font = { bold: true, size: 15 };
  dashboard.getCell("A3").value = "Pilih barang";
  dashboard.getCell("B3").value = selectedItem.name;
  dashboard.getCell("A4").value = "Satuan";
  dashboard.getCell("B4").value = {
    formula: `IFERROR(INDEX('Data Tren'!$B$2:$B$${lastDataRow},MATCH($B$3,'Data Tren'!$A$2:$A$${lastDataRow},0)),"")`
  };
  dashboard.getCell("A6").value = "Ubah pilihan di B3 untuk melihat tren barang lain.";
  dashboard.getCell("A7").value = "Grafik hanya menampilkan satu barang agar mudah dibaca.";
  dashboard.getColumn(1).width = 25;
  dashboard.getColumn(2).width = 28;
  dashboard.getColumn(30).hidden = true;
  items.forEach((item, index) => {
    dashboard.getCell(index + 2, 30).value = item.name;
  });
  dashboard.getCell("B3").dataValidation = {
    type: "list",
    allowBlank: false,
    formulae: [`=$AD$2:$AD$${items.length + 1}`],
    showErrorMessage: true,
    errorTitle: "Barang tidak tersedia",
    error: "Pilih barang dari daftar inventory."
  };

  workbook.calcProperties.fullCalcOnLoad = true;
  return {
    kind: "line",
    sheetId: dashboard.id,
    sheetName: "Data Tren",
    categoriesFormula: `'Data Tren'!$C$${helperDateRow}:$${excelColumnName(dates.length + 1)}$${helperDateRow}`,
    valuesFormula: `'Data Tren'!$C$${helperValueRow}:$${excelColumnName(dates.length + 1)}$${helperValueRow}`,
    categories: dates,
    values: selectedItem.values,
    fromColumn: 0,
    fromRow: 8,
    toColumn: 12,
    toRow: 28
  };
}

function excelColumnName(index) {
  let name = "";
  while (index >= 0) {
    name = String.fromCharCode(index % 26 + 65) + name;
    index = Math.floor(index / 26) - 1;
  }
  return name;
}

const border = {
  top: { style: "thin", color: { argb: "FF000000" } },
  bottom: { style: "thin", color: { argb: "FF000000" } },
  left: { style: "thin", color: { argb: "FF000000" } },
  right: { style: "thin", color: { argb: "FF000000" } }
};

function styleTitle(row, columnCount) {
  row.height = 28;
  for (let column = 1; column <= columnCount; column += 1) {
    row.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
    row.getCell(column).font = { bold: true, size: 14, color: { argb: "FF000000" } };
    row.getCell(column).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    row.getCell(column).border = border;
  }
}

function styleHeader(row, columnCount) {
  row.height = 32;
  for (let column = 1; column <= columnCount; column += 1) {
    row.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00FF00" } };
    row.getCell(column).font = { bold: true, color: { argb: "FF000000" } };
    row.getCell(column).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    row.getCell(column).border = border;
  }
}

function styleDataRow(row, columnCount, nameColumn, openingMissingColumn = null, closingMissing = false) {
  for (let column = 1; column <= columnCount; column += 1) {
    const fill = column === nameColumn ? "FF87CEEB" : "FFFFFFFF";
    row.getCell(column).fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
    row.getCell(column).alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    row.getCell(column).border = border;
  }
  if (openingMissingColumn) {
    row.getCell(openingMissingColumn).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF0000" } };
    row.getCell(openingMissingColumn).font = { bold: true, color: { argb: "FFFFFFFF" } };
  }
  if (closingMissing) {
    row.getCell(columnCount).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFF0000" } };
    row.getCell(columnCount).font = { bold: true, color: { argb: "FFFFFFFF" } };
  }
}

function addMovementSummary(workbook, chartInfo) {
  const sheet = workbook.addWorksheet("Ringkasan Pergerakan");
  sheet.addRow(["Barang", "In", "Out", chartInfo.thirdMetricLabel]);
  sheet.addRow([]);
  for (const item of chartInfo.items) {
    sheet.addRow([item.name, item.in, item.out, item.spoiled]);
  }
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00FF00" } };
  sheet.columns = [{ width: 32 }, { width: 12 }, { width: 12 }, { width: 12 }];
}

function exportCellValue(column, item, day, shift, index, catalogByName, openingMissing) {
  if (column.key === "row_number") return index + 1;
  if (column.key === "date") return day.date;
  if (column.key === "shift") return shift;
  if (column.key === "unit") return catalogByName.get(item.name)?.unit || item.unit || "";
  if (column.key === "opening_by") return day.openingBy ? displayName(day.openingBy) : "";
  if (column.key === "closing_by") return day.closingBy ? displayName(day.closingBy) : "";
  if (column.key === "opening_time") return timestamp(day.openingSubmittedAt);
  if (column.key === "closing_time") return timestamp(day.closingSubmittedAt);
  if (column.key === "opening_status") return openingMissing ? "OPENING BELUM DIISI" : "LENGKAP";
  if (column.key === "closing_status") return day.closingSubmittedAt ? "LENGKAP" : "BELUM CLOSING";
  if (column.key === "note" || column.key === "order") return item[column.key] || "";
  if (column.key === "spoiled") {
    const hasClosingValue = shift === "Closing" || (!shift && day.closingSubmittedAt);
    return hasClosingValue
      ? formatSignedVariance(baristaClosingVariance(item)) || "-"
      : "";
  }
  return formatValue(item[column.key]);
}

function exportWaiter(workbook, records, catalog, layout, fallbackRecords = records) {
  const sheet = workbook.addWorksheet("Daily Inventory");
  const descriptors = inventoryExportColumnDescriptors("waiter", areaLabel.value, layout);
  const headers = descriptors.map(column => column.label);
  sheet.columns = descriptors.map(column => ({ width: column.width }));
  const catalogByName = new Map(catalog.map(item => [item.name, item]));

  records.forEach(day => {
    const titleRow = sheet.addRow([`TANGGAL ${dateLabel(day.date).toUpperCase()}`]);
    sheet.mergeCells(titleRow.number, 1, titleRow.number, headers.length);
    styleTitle(titleRow, headers.length);
    const headerRow = sheet.addRow(headers);
    styleHeader(headerRow, headers.length);

    const previous = fallbackRecords
      .filter(record => String(record.date).slice(0, 10) < String(day.date).slice(0, 10) && record.closingSubmittedAt)
      .sort((a, b) => String(b.date).slice(0, 10).localeCompare(String(a.date).slice(0, 10)))[0];
    const openingMissing = !day.openingSubmittedAt;
    const previousByName = new Map((previous?.closingItems || previous?.items || []).map(item => [item.name, item]));
    const items = day.items?.length ? day.items : day.closingItems || day.openingItems || [];
    items.forEach((item, index) => {
      const previousEnding = previousByName.get(item.name)?.ending ??
        (previous?.closingItems || previous?.items || [])[index]?.ending;
      const exportItem = openingMissing
        ? { ...item, opening: previousEnding ?? item.opening }
        : item;
      const row = sheet.addRow(descriptors.map(column =>
        exportCellValue(column, exportItem, day, "", index, catalogByName, openingMissing)
      ));
      const nameColumn = descriptors.findIndex(column => column.key === "name") + 1;
      const openingStatusColumn = descriptors.findIndex(column => column.key === "opening_status") + 1;
      styleDataRow(
        row,
        headers.length,
        nameColumn,
        openingMissing ? openingStatusColumn : null,
        !day.closingSubmittedAt
      );
    });
    sheet.addRow([]);
    sheet.addRow([]);
  });
  return addMovementChartData(sheet, records);
}

function exportDepartment(workbook, records, catalog, catalogArea, layout) {
  const sheet = workbook.addWorksheet(areaLabel.value);
  const barista = catalogArea === "barista";
  const descriptors = inventoryExportColumnDescriptors(catalogArea, areaLabel.value, layout);
  const headers = descriptors.map(column => column.label);
  sheet.columns = descriptors.map(column => ({ width: column.width }));
  const catalogByName = new Map(catalog.map(item => [item.name, item]));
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

  exportRecords.forEach(({ day, shift, items }) => {
    const titleRow = sheet.addRow([`${catalogArea.toUpperCase()}${shift ? ` - ${shift.toUpperCase()}` : ""} - ${dateLabel(day.date).toUpperCase()}`]);
    sheet.mergeCells(titleRow.number, 1, titleRow.number, headers.length);
    styleTitle(titleRow, headers.length);
    const headerRow = sheet.addRow(headers);
    styleHeader(headerRow, headers.length);
    items.forEach((item, index) => {
      const row = sheet.addRow(descriptors.map(column =>
        exportCellValue(column, item, day, shift, index, catalogByName, !day.openingSubmittedAt)
      ));
      const nameColumn = descriptors.findIndex(column => column.key === "name") + 1;
      const openingStatusColumn = descriptors.findIndex(column => column.key === "opening_status") + 1;
      styleDataRow(
        row,
        headers.length,
        nameColumn,
        !day.openingSubmittedAt ? openingStatusColumn : null,
        !day.closingSubmittedAt
      );
    });
    sheet.addRow([]);
  });
  return addMovementChartData(sheet, records);
}

async function downloadWorkbook(workbook, filename, chartInfos) {
  let buffer = await workbook.xlsx.writeBuffer();
  let chartAdded = false;
  if (chartInfos.length) {
    try {
      buffer = await injectNativeCharts(buffer, chartInfos);
      chartAdded = true;
    } catch (error) {
      console.warn("Native chart injection failed; exporting chart data instead.", error);
      const movementChart = chartInfos.find(chart => chart.kind === "bar");
      if (movementChart) addMovementSummary(workbook, movementChart);
      const trendData = workbook.getWorksheet("Data Tren");
      if (trendData) trendData.state = "visible";
      buffer = await workbook.xlsx.writeBuffer();
    }
  }
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return chartAdded;
}

async function exportExcel() {
  errorMessage.value = "";
  statusMessage.value = "";
  if (props.role !== "admin" && !props.isTester) {
    errorMessage.value = "Export Excel hanya tersedia untuk admin atau akun Testing.";
    return;
  }
  if (from.value && to.value && from.value > to.value) {
    errorMessage.value = "Tanggal awal tidak boleh lebih besar dari tanggal akhir.";
    return;
  }
  exporting.value = true;
  try {
    const catalog = await loadCatalog(area.value);
    const columnLayout = await loadInventoryColumnLayout(area.value);
    const records = props.isTester
      ? loadLocalRecords(area.value)
      : await loadProductionRecords(area.value);
    const filtered = records
      .filter(inRange)
      .sort((a, b) => String(a.date).slice(0, 10).localeCompare(String(b.date).slice(0, 10)));
    if (!filtered.length) {
      errorMessage.value = "Tidak ada data pada rentang tanggal tersebut.";
      return;
    }

    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    workbook.creator = "Daily Inventory";
    workbook.created = new Date();
    const movementChart = area.value === "waiter"
      ? exportWaiter(workbook, filtered, catalog, columnLayout, records)
      : exportDepartment(workbook, filtered, catalog, area.value, columnLayout);
    const stockTrendChart = addStockTrendSheet(workbook, filtered, catalog);
    const chartInfos = [movementChart, stockTrendChart].filter(Boolean);

    const filename = `Daily_Inventory_${area.value}_${from.value || "all"}_${to.value || "all"}.xlsx`;
    const chartAdded = await downloadWorkbook(workbook, filename, chartInfos);
    if (chartAdded) {
      const chartLabels = [
        movementChart && `batang In/Out/${movementChart.thirdMetricLabel}`,
        stockTrendChart && "garis stok akhir harian"
      ].filter(Boolean);
      statusMessage.value = `Excel berhasil dibuat dengan grafik ${chartLabels.join(" dan ")}.`;
    } else if (chartInfos.length) {
      statusMessage.value = "Excel berhasil dibuat. Grafik tidak dapat disisipkan; ringkasan pergerakan dan data tren tersedia di sheet alternatif.";
    } else {
      statusMessage.value = "Excel berhasil dibuat. Tidak ada data pergerakan atau stok akhir yang cukup untuk grafik.";
    }
  } catch (error) {
    console.error("Gagal export Excel:", error);
    errorMessage.value = `Export gagal: ${error?.message || "Kesalahan tidak diketahui."}`;
  } finally {
    exporting.value = false;
  }
}

watch(area, () => {
  errorMessage.value = "";
  statusMessage.value = "";
});
</script>

<template>
  <section class="export-page">
    <header class="page-heading">
      <div>
        <p class="eyebrow">LAPORAN INVENTORY</p>
        <h1>Export Excel</h1>
        <p class="intro">Unduh laporan inventory yang sudah disubmit dalam format .xlsx.</p>
      </div>
      <label v-if="canSelectArea" class="area-picker">
        <span>Area inventory</span>
        <select :value="area" @change="changeArea($event.target.value)">
          <option v-for="item in areas" :key="item" :value="item">
            {{ areaLabels[item] || item }}
          </option>
        </select>
      </label>
    </header>

    <div class="panel export-panel">
      <div class="export-toolbar">
        <label class="field">
          <span>Dari tanggal</span>
          <input v-model="from" type="date" :disabled="exporting">
        </label>
        <label class="field">
          <span>Sampai tanggal</span>
          <input v-model="to" type="date" :disabled="exporting">
        </label>
        <button class="primary-button" type="button" :disabled="!canExport" @click="exportExcel">
          {{ exporting ? "Menyiapkan..." : "Download Excel" }}
        </button>
      </div>
      <p class="muted">
        Area: <strong>{{ areaLabel }}</strong>
        <template v-if="isTester"> · Mode Testing (data lokal)</template>
      </p>
    </div>

    <p v-if="statusMessage" class="notice" role="status">{{ statusMessage }}</p>
  </section>
</template>

<style scoped>
.export-page { display: grid; gap: 14px; }
.page-heading,
.export-toolbar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.export-toolbar { justify-content: flex-start; }
.area-picker,
.field { display: grid; gap: 6px; min-width: 180px; }
.export-panel { display: grid; gap: 10px; }
.muted { margin: 0; color: var(--muted, #667085); }
</style>
