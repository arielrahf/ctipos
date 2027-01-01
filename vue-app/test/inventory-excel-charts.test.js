import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { injectNativeCharts } from "../src/domain/inventoryExcelCharts.js";

test("inventory workbook injects movement and selectable stock trend charts", async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Inventory").addRow(["Tanggal", "Barang"]);
  const trendSheet = workbook.addWorksheet("Tren Stok");
  const dataSheet = workbook.addWorksheet("Data Tren");
  dataSheet.state = "hidden";

  const buffer = await workbook.xlsx.writeBuffer();
  const result = await injectNativeCharts(buffer, [
    {
      kind: "bar",
      sheetId: 1,
      sheetName: "Inventory",
      sourceColumn: 42,
      chartStartColumn: 46,
      thirdMetricLabel: "Spoiled",
      items: [{ name: "Milk", in: 3, out: 2, spoiled: 0.5 }]
    },
    {
      kind: "line",
      sheetId: trendSheet.id,
      sheetName: "Data Tren",
      categoriesFormula: "'Data Tren'!$C$5:$D$5",
      valuesFormula: "'Data Tren'!$C$6:$D$6",
      categories: ["2026-11-20", "2026-11-21"],
      values: [8, 5],
      fromColumn: 0,
      fromRow: 8,
      toColumn: 12,
      toRow: 28
    }
  ]);
  const zip = await JSZip.loadAsync(result);
  const movementChart = await zip.file("xl/charts/chart1.xml").async("string");
  const trendChart = await zip.file("xl/charts/chart2.xml").async("string");
  const reportSheet = await zip.file("xl/worksheets/sheet1.xml").async("string");
  const trendDashboard = await zip.file("xl/worksheets/sheet2.xml").async("string");
  const reportDrawingRels = await zip.file("xl/drawings/_rels/drawing1.xml.rels").async("string");
  const trendDrawingRels = await zip.file("xl/drawings/_rels/drawing2.xml.rels").async("string");
  const contentTypes = await zip.file("[Content_Types].xml").async("string");

  assert.match(movementChart, /<c:barChart>/);
  assert.match(movementChart, /Spoiled/);
  assert.match(trendChart, /<c:lineChart>/);
  assert.match(trendChart, /'Data Tren'!\$C\$5:\$D\$5/);
  assert.match(reportSheet, /<drawing r:id="rId1"\/>/);
  assert.match(trendDashboard, /<drawing r:id="rId1"\/>/);
  assert.match(reportDrawingRels, /Target="\.\.\/charts\/chart1\.xml"/);
  assert.match(trendDrawingRels, /Target="\.\.\/charts\/chart2\.xml"/);
  assert.match(contentTypes, /PartName="\/xl\/drawings\/drawing1\.xml"/);
  assert.match(contentTypes, /PartName="\/xl\/drawings\/drawing2\.xml"/);
});
