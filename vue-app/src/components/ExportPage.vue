<script setup>
import { computed, ref, watch } from "vue";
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

const from = ref("");
const to = ref("");
const exporting = ref(false);
const errorMessage = ref("");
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
  if (props.isTester) {
    const saved = localStorage.getItem("diw_v02_testing_catalog");
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed?.[catalogArea]) return normalizeCatalog(parsed[catalogArea], catalogArea);
    }
  }

  if (!props.isTester && supabase) {
    const { data, error } = await supabase
      .from("inventory_catalog_items")
      .select("id, area, name, unit, sort_order")
      .eq("area", catalogArea)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) throw error;
    if (data?.length) return normalizeCatalog(data, catalogArea);
  }

  if (props.isTester && supabase) {
    const { data, error } = await supabase
      .from("inventory_catalog_items")
      .select("id, area, name, unit, sort_order")
      .eq("area", catalogArea)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (!error && data?.length) return normalizeCatalog(data, catalogArea);
  }

  const shared = window.inventoryCatalog?.[catalogArea] || [];
  return normalizeCatalog(shared.map((name, index) => ({ name, unit: "", sort_order: index })), catalogArea);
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

function numberValue(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const normalized = String(value ?? "").trim().replace(/\s/g, "").replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function movementSummary(records) {
  const totals = new Map();
  for (const day of records) {
    const items = day.items?.length
      ? day.items
      : day.dailyItems || day.closingItems || day.openingItems || [];
    for (const item of items) {
      const name = String(item.name || "").trim();
      if (!name) continue;
      const total = totals.get(name) || { name, in: 0, out: 0 };
      total.in += numberValue(item.in);
      total.out += numberValue(item.out);
      totals.set(name, total);
    }
  }
  return [...totals.values()]
    .filter(item => item.in !== 0 || item.out !== 0)
    .sort((a, b) => (b.in + b.out) - (a.in + a.out));
}

function addMovementChartData(sheet, records) {
  const items = movementSummary(records);
  if (!items.length) return null;

  const sourceColumn = 42;
  const chartStartColumn = Math.max(sheet.columnCount + 1, 16);
  const chartColumn = sourceColumn + 1;
  ["Barang", "In", "Out"].forEach((label, index) => {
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
  });
  return { items, sourceColumn, chartStartColumn, sheetName: sheet.name };
}

function excelColumnName(index) {
  let name = "";
  while (index >= 0) {
    name = String.fromCharCode(index % 26 + 65) + name;
    index = Math.floor(index / 26) - 1;
  }
  return name;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function createNativeBarChartXml(chartInfo) {
  const quotedSheet = `'${chartInfo.sheetName.replace(/'/g, "''")}'`;
  const categoryColumn = excelColumnName(chartInfo.sourceColumn);
  const inColumn = excelColumnName(chartInfo.sourceColumn + 1);
  const outColumn = excelColumnName(chartInfo.sourceColumn + 2);
  const lastRow = chartInfo.items.length + 1;
  const categoriesFormula = `${quotedSheet}!$${categoryColumn}$2:$${categoryColumn}$${lastRow}`;

  const seriesXml = (name, valueColumn, color, index, values) => {
    const valueFormula = `${quotedSheet}!$${valueColumn}$2:$${valueColumn}$${lastRow}`;
    const points = values.map((value, pointIndex) =>
      `<c:pt idx="${pointIndex}"><c:v>${escapeXml(value)}</c:v></c:pt>`
    ).join("");
    const categoryPoints = chartInfo.items.map((item, pointIndex) =>
      `<c:pt idx="${pointIndex}"><c:v>${escapeXml(item.name)}</c:v></c:pt>`
    ).join("");
    return `<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx><c:strRef><c:f>${quotedSheet}!$${valueColumn}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${name}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/><c:dLbls><c:numFmt formatCode="#,##0.##" sourceLinked="0"/><c:dLblPos val="outEnd"/><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showLeaderLines val="0"/></c:dLbls><c:cat><c:strRef><c:f>${categoriesFormula}</c:f><c:strCache><c:ptCount val="${chartInfo.items.length}"/>${categoryPoints}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${valueFormula}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${chartInfo.items.length}"/>${points}</c:numCache></c:numRef></c:val></c:ser>`;
  };
  const chartTitle = "Pergerakan In dan Out per Barang";
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:lang val="id-ID"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="id-ID" b="1" sz="1400"/><a:t>${chartTitle}</a:t></a:r><a:endParaRPr lang="id-ID"/></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/><c:plotArea><c:layout/><c:barChart><c:barDir val="bar"/><c:grouping val="clustered"/><c:varyColors val="0"/>${seriesXml("In", inColumn, "70AD47", 0, chartInfo.items.map(item => item.in))}${seriesXml("Out", outColumn, "ED7D31", 1, chartInfo.items.map(item => item.out))}<c:gapWidth val="60"/><c:overlap val="0"/><c:axId val="123456"/><c:axId val="654321"/></c:barChart><c:catAx><c:axId val="123456"/><c:scaling><c:orientation val="maxMin"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="654321"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="654321"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="D9E1F2"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:numFmt formatCode="#,##0.##" sourceLinked="0"/><c:crossAx val="123456"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/></c:legend><c:plotVisOnly val="0"/><c:dispBlanksAs val="gap"/></c:chart><c:printSettings><c:headerFooter/><c:pageMargins b="0.75" l="0.7" r="0.7" t="0.75" header="0.3" footer="0.3"/><c:pageSetup/></c:printSettings></c:chartSpace>`;
}

function createExcelDrawingXml(chartStartColumn, chartEndRow) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${chartStartColumn}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${chartStartColumn + 20}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${chartEndRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Pergerakan In Out"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
}

function appendRelationship(xml, relationship) {
  if (!xml.includes("</Relationships>")) throw new Error("Struktur relasi workbook tidak valid.");
  return xml.replace("</Relationships>", `${relationship}</Relationships>`);
}

async function injectNativeChart(buffer, chartInfo) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buffer);
  const sheetPath = "xl/worksheets/sheet1.xml";
  const worksheetFile = zip.file(sheetPath);
  const contentTypesFile = zip.file("[Content_Types].xml");
  if (!worksheetFile || !contentTypesFile) {
    throw new Error("Struktur workbook ExcelJS tidak sesuai untuk menyisipkan chart.");
  }

  let worksheetXml = await worksheetFile.async("string");
  if (!worksheetXml.includes("</worksheet>")) throw new Error("Elemen worksheet Excel tidak ditemukan.");
  if (!worksheetXml.includes("xmlns:r=")) {
    worksheetXml = worksheetXml.replace("<worksheet ", '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ');
  }
  if (worksheetXml.includes("<drawing ")) throw new Error("Worksheet sudah memiliki drawing yang tidak didukung.");

  const worksheetRelsPath = "xl/worksheets/_rels/sheet1.xml.rels";
  const existingWorksheetRels = zip.file(worksheetRelsPath);
  let worksheetRelsXml = existingWorksheetRels
    ? await existingWorksheetRels.async("string")
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const relationshipIds = [...worksheetRelsXml.matchAll(/Id="rId(\d+)"/g)].map(match => Number(match[1]));
  const drawingId = `rId${Math.max(0, ...relationshipIds) + 1}`;
  worksheetXml = worksheetXml.replace("</worksheet>", `<drawing r:id="${drawingId}"/></worksheet>`);
  worksheetRelsXml = appendRelationship(
    worksheetRelsXml,
    `<Relationship Id="${drawingId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>`
  );

  const drawingRelsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>';
  let contentTypesXml = await contentTypesFile.async("string");
  if (!contentTypesXml.includes('PartName="/xl/drawings/drawing1.xml"')) {
    contentTypesXml = contentTypesXml.replace("</Types>", '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>');
  }
  if (!contentTypesXml.includes('PartName="/xl/charts/chart1.xml"')) {
    contentTypesXml = contentTypesXml.replace("</Types>", '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>');
  }

  zip.file(sheetPath, worksheetXml);
  zip.file(worksheetRelsPath, worksheetRelsXml);
  zip.file("xl/drawings/drawing1.xml", createExcelDrawingXml(
    chartInfo.chartStartColumn,
    Math.max(20, chartInfo.items.length + 6)
  ));
  zip.file("xl/drawings/_rels/drawing1.xml.rels", drawingRelsXml);
  zip.file("xl/charts/chart1.xml", createNativeBarChartXml(chartInfo));
  zip.file("[Content_Types].xml", contentTypesXml);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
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

function addMovementSummary(workbook, items) {
  const sheet = workbook.addWorksheet("Ringkasan Pergerakan");
  sheet.addRow(["Barang", "In", "Out"]);
  sheet.addRow([]);
  for (const item of items) sheet.addRow([item.name, item.in, item.out]);
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF00FF00" } };
  sheet.columns = [{ width: 32 }, { width: 12 }, { width: 12 }];
}

function exportWaiter(workbook, records, catalog, fallbackRecords = records) {
  const sheet = workbook.addWorksheet("Daily Inventory");
  const headers = [
    "Nama Barang", "Satuan", "Stock Awal", "In", "Out", "Spoiled",
    "Stock Akhir", "Keterangan", "Waiter Opening", "Waiter Closing",
    "Waktu Opening", "Waktu Closing", "Status Opening", "Status Closing"
  ];
  sheet.columns = [
    { width: 23 }, { width: 14 }, { width: 14 }, { width: 10 }, { width: 10 },
    { width: 12 }, { width: 14 }, { width: 25 }, { width: 18 }, { width: 18 },
    { width: 23 }, { width: 23 }, { width: 23 }, { width: 23 }
  ];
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
      const previousItems = previous?.closingItems || previous?.items || [];
      const previousEnding = previousByName.get(item.name)?.ending ??
        previousItems[index]?.ending;
      const openingValue = openingMissing ? (previousEnding ?? item.opening) : item.opening;
      const row = sheet.addRow([
        item.name,
        catalogByName.get(item.name)?.unit || item.unit || "",
        formatValue(openingValue),
        formatValue(item.in),
        formatValue(item.out),
        formatValue(item.spoiled),
        formatValue(item.ending),
        item.note || "",
        day.openingBy ? displayName(day.openingBy) : "",
        day.closingBy ? displayName(day.closingBy) : "",
        timestamp(day.openingSubmittedAt),
        timestamp(day.closingSubmittedAt),
        openingMissing ? "OPENING BELUM DIISI" : "LENGKAP",
        day.closingSubmittedAt ? "LENGKAP" : "BELUM CLOSING"
      ]);
      styleDataRow(row, headers.length, 1, openingMissing ? 13 : null, !day.closingSubmittedAt);
    });
    sheet.addRow([]);
    sheet.addRow([]);
  });
  return addMovementChartData(sheet, records);
}

function exportDepartment(workbook, records, catalog, catalogArea) {
  const sheet = workbook.addWorksheet(areaLabel.value);
  const kitchen = catalogArea === "kitchen";
  const barista = catalogArea === "barista";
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
  sheet.columns = headers.map((header, index) => ({
    width: header.includes("Waktu") ? 23 :
      header.includes(" Opening") || header.includes(" Closing") || header.startsWith("Status ") ? 22 :
        index === 1 && kitchen ? 34 : 19
  }));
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
      const inventoryRow = kitchen
        ? [index + 1, item.name, catalogByName.get(item.name)?.unit || item.unit || "", item.opening ?? "", item.in ?? "", item.out ?? "", item.spoiled ?? "", item.note || "", item.ending ?? "", item.order || ""]
        : barista
          ? [index + 1, day.date, shift, item.name, catalogByName.get(item.name)?.unit || item.unit || "", item.opening ?? "", item.in ?? "", item.out ?? "", item.ending ?? "", item.spoiled ?? "", item.note || ""]
          : [index + 1, day.date, item.name, catalogByName.get(item.name)?.unit || item.unit || "", item.opening ?? "", item.in ?? "", item.out ?? "", item.ending ?? ""];
      const row = sheet.addRow([
        ...inventoryRow,
        day.openingBy ? displayName(day.openingBy) : "",
        day.closingBy ? displayName(day.closingBy) : "",
        timestamp(day.openingSubmittedAt),
        timestamp(day.closingSubmittedAt),
        day.openingSubmittedAt ? "LENGKAP" : "OPENING BELUM DIISI",
        day.closingSubmittedAt ? "LENGKAP" : "BELUM CLOSING"
      ]);
      styleDataRow(row, headers.length, kitchen ? 2 : barista ? 4 : 3);
    });
    sheet.addRow([]);
  });
  return addMovementChartData(sheet, records);
}

async function downloadWorkbook(workbook, filename, chartInfo) {
  let buffer = await workbook.xlsx.writeBuffer();
  let chartAdded = false;
  if (chartInfo) {
    try {
      buffer = await injectNativeChart(buffer, chartInfo);
      chartAdded = true;
    } catch (error) {
      console.warn("Native chart injection failed; exporting movement summary instead.", error);
      addMovementSummary(workbook, chartInfo.items);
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
    const chartInfo = area.value === "waiter"
      ? exportWaiter(workbook, filtered, catalog, records)
      : exportDepartment(workbook, filtered, catalog, area.value);

    const filename = `Daily_Inventory_${area.value}_${from.value || "all"}_${to.value || "all"}.xlsx`;
    const chartAdded = await downloadWorkbook(workbook, filename, chartInfo);
    statusMessage.value = chartAdded
      ? "Excel berhasil dibuat dengan chart native In/Out."
      : chartInfo
        ? "Excel berhasil dibuat. Chart native tidak dapat disisipkan dengan aman; ringkasan In/Out disertakan sebagai sheet alternatif."
        : "Excel berhasil dibuat. Tidak ada pergerakan In/Out pada periode ini untuk ditampilkan dalam chart.";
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
        <button type="button" :disabled="!canExport" @click="exportExcel">
          {{ exporting ? "Menyiapkan..." : "Download Excel" }}
        </button>
      </div>
      <p class="muted">
        Area: <strong>{{ areaLabel }}</strong>
        <template v-if="isTester"> · Mode Testing (data lokal)</template>
      </p>
    </div>

    <p v-if="errorMessage" class="notice error" role="alert">{{ errorMessage }}</p>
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
