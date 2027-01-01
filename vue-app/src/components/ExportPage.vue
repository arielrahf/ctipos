<script setup>
import { computed, ref, watch } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { watchForToast } from "../domain/toast.js";
import { injectNativeCharts } from "../domain/inventoryExcelCharts.js";
import {
  baristaClosingVariance,
  buildInventoryHistoryRecords,
  buildInventoryStockTrend,
  formatSignedVariance,
  inventoryExportColumnDescriptors,
  normalizeInventoryColumnLayout,
  summarizeInventoryMovements
} from "../domain/inventory.js";
import DateRangePicker from "./DateRangePicker.vue";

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

function handleExportDateRange(range) {
  from.value = range.start;
  to.value = range.end;
}

function clearExportDateRange() {
  from.value = "";
  to.value = "";
}

const area = computed(() => {
  const requested = props.canSelectArea ? props.selectedArea : props.role;
  return props.areas.includes(requested) ? requested : (props.areas[0] || "waiter");
});
const areaLabel = computed(() => props.areaLabels[area.value] || area.value);
const canExport = computed(() =>
  (["admin", "superadmin"].includes(props.role) || props.isTester) && !exporting.value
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
  return name.includes("@") ? translate("Pengguna") : name;
}

function timestamp(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString(language.value === "en" ? "en-US" : "id-ID");
}

function dateLabel(value) {
  const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? String(value).slice(0, 10) :
    date.toLocaleDateString(language.value === "en" ? "en-US" : "id-ID", { day: "2-digit", month: "long", year: "numeric" });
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
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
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
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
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
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
  let sessions = supabase
    .from("inventory_sessions")
    .select("operational_date, area, shift, submitted_by_name, items, submitted_at, is_submitted")
    .eq("area", catalogArea)
    .eq("is_submitted", true)
    .order("operational_date", { ascending: true })
    .order("submitted_at", { ascending: true });
  let movements = supabase
    .from("inventory_daily_movements")
    .select("operational_date, area, items, updated_at, updated_by_name")
    .eq("area", catalogArea)
    .order("operational_date", { ascending: true });
  const previousAnchorQuery = from.value
    ? supabase
        .from("inventory_sessions")
        .select("operational_date, area, shift, submitted_by_name, items, submitted_at, is_submitted")
        .eq("area", catalogArea)
        .eq("is_submitted", true)
        .in("shift", ["Opening", "Closing", "Daily"])
        .lt("operational_date", from.value)
        .order("operational_date", { ascending: false })
        .order("submitted_at", { ascending: false })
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
      .eq("area", catalogArea)
      .gte("operational_date", previousAnchor.operational_date)
      .lt("operational_date", from.value)
      .order("operational_date", { ascending: true });
    if (error) throw error;
    earlierMovementRows = data || [];
  }
  return buildInventoryHistoryRecords(
    [...(previousAnchor ? [previousAnchor] : []), ...(sessionRows || [])],
    [...earlierMovementRows, ...(movementRows || [])]
  );
}

function inRange(day) {
  const date = String(day.date || "").slice(0, 10);
  return (!from.value || date >= from.value) &&
    (!to.value || date <= to.value) &&
    Boolean(day.openingSubmittedAt || day.closingSubmittedAt || day.dailySubmittedAt || day.hasMovement);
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
  if (column.key === "movement_source") {
    return day.movementSnapshotItems?.length &&
      (!shift || shift === day.movementSource)
      ? day.movementSource
      : "";
  }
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
      const hasCarriedOpening =
        item.opening !== "" && item.opening !== null && item.opening !== undefined;
      const exportItem = openingMissing && !hasCarriedOpening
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
  if (!["admin", "superadmin"].includes(props.role) && !props.isTester) {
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
        movementChart && `${translate("In/Out bar chart")}: ${translate(movementChart.thirdMetricLabel)}`,
        stockTrendChart && translate("Daily ending stock line chart")
      ].filter(Boolean);
      statusMessage.value = `${translate("Excel file created with charts")} ${chartLabels.join(` ${translate("and")} `)}.`;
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
        <p class="eyebrow">{{ translate("Pusat Unduhan") }}</p>
        <h1>Export Excel</h1>
        <p class="intro">{{ translate("Pilih rentang tanggal dan kategori laporan yang ingin diunduh dalam format .xlsx.") }}</p>
      </div>
      <label v-if="canSelectArea" class="area-picker">
        <span>{{ translate("Area inventory") }}</span>
        <select :value="area" @change="changeArea($event.target.value)">
          <option v-for="item in areas" :key="item" :value="item">
            {{ areaLabels[item] || item }}
          </option>
        </select>
      </label>
    </header>

    <div class="panel export-panel">
      <div class="export-toolbar">
        <DateRangePicker
          :start-date="from"
          :end-date="to"
          :loading="exporting"
          clearable
          @select="handleExportDateRange"
          @clear="clearExportDateRange"
        />
      </div>
    </div>

    <div class="export-grid">
      <article class="panel export-card">
        <div class="export-card-content">
          <div class="export-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M5 3.75h9l5 5v11.5H5V3.75Z" />
              <path d="M14 3.75v5h5M8 13h8M8 16.5h8" />
            </svg>
          </div>
          <div>
            <h2>{{ translate("Daily Inventory") }}</h2>
            <p class="export-card-description">
              {{ translate("Area:") }} <strong>{{ areaLabel }}</strong>
              <template v-if="isTester"> · {{ translate("Mode Testing (data lokal)") }}</template>
            </p>
          </div>
        </div>
        <button class="primary-button export-card-button" type="button" :disabled="!canExport" @click="exportExcel">
          {{ exporting ? translate("Menyiapkan...") : translate("Download Excel") }}
        </button>
      </article>
    </div>

    <p v-if="statusMessage" class="notice" role="status">{{ translate(statusMessage) }}</p>
  </section>
</template>

<style scoped>
.export-page {
  display: grid;
  gap: 1.5rem;
  padding-bottom: 1rem;
  color: #382a25;
}
.page-heading,
.export-toolbar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}
.page-heading h1 {
  margin: 0.15rem 0 0.35rem;
  color: #382a25;
  font-size: clamp(1.6rem, 3vw, 2rem);
  letter-spacing: -0.025em;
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
.area-picker select {
  min-height: 2.5rem;
  padding: 0.45rem 0.65rem;
  border: 1px solid #e6ddd4;
  border-radius: 0.7rem;
  background: #fff;
  color: #382a25;
  font: inherit;
}
.export-panel {
  display: grid;
  gap: 0.75rem;
  padding: 1.1rem;
  border-color: #e6ddd4;
  border-radius: 1rem;
  background: #fff;
  box-shadow: 0 0.35rem 1.2rem rgb(56 42 37 / 5%);
}
.export-toolbar { justify-content: flex-start; }
.export-toolbar .date-range-picker { width: min(100%, 360px); }
.muted {
  margin: 0;
  color: #746b66;
  font-size: 0.84rem;
}
.export-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
}
.export-card {
  display: flex;
  min-height: 13rem;
  flex-direction: column;
  justify-content: space-between;
  gap: 1.25rem;
  padding: 1.25rem;
  border-color: #e6ddd4;
  border-radius: 1rem;
  background: #fff;
  box-shadow: 0 0.35rem 1.2rem rgb(56 42 37 / 5%);
}
.export-card-content {
  display: flex;
  align-items: flex-start;
  gap: 0.85rem;
}
.export-icon {
  display: grid;
  width: 2.75rem;
  height: 2.75rem;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 0.8rem;
  background: #eaf5ee;
  color: #176b58;
}
.export-icon svg {
  width: 1.4rem;
  height: 1.4rem;
  stroke: currentColor;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.7;
}
.export-card h2 {
  margin: 0.15rem 0 0.35rem;
  color: #382a25;
  font-size: 1rem;
}
.export-card-description {
  margin: 0;
  color: #746b66;
  font-size: 0.82rem;
  line-height: 1.5;
}
.export-card-description strong { color: #382a25; }
.export-card-button {
  width: 100%;
  min-height: 2.5rem;
  border: 1px solid #cfe2d4;
  border-radius: 0.7rem;
  background: #eff8f1;
  color: #285d40;
  font-weight: 700;
}
.export-card-button:hover:not(:disabled) {
  background: #e1f1e5;
}
.export-card-button:disabled {
  cursor: not-allowed;
  opacity: 0.55;
}
@media (max-width: 900px) {
  .export-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .page-heading { align-items: stretch; flex-direction: column; }
  .area-picker,
  .export-toolbar .date-range-picker { width: 100%; }
  .export-grid { grid-template-columns: 1fr; }
}
</style>
