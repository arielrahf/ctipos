import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { buildBookkeepingReport } from "../src/domain/bookkeeping.js";
import {
  createBookkeepingWorkbookBuffer,
  createMonthlyBookkeepingWorkbookBuffer
} from "../src/domain/bookkeepingExcel.js";

function findRowWithLabel(sheet, label) {
  let rowNumber = 0;
  sheet.eachRow((row, index) => {
    if (row.getCell(1).value === label) rowNumber = index;
  });
  assert.ok(rowNumber, `Expected to find row "${label}"`);
  return rowNumber;
}

test("bookkeeping Excel includes period summaries and a native daily line chart", async () => {
  const report = buildBookkeepingReport([
    {
      id: 1,
      created_at: "2026-11-11T03:00:00.000Z",
      total: 22000,
      subtotal: 20000,
      tax: 2000,
      additional_fee: 0,
      order_charges: [
        { charge_type: "tax", charge_title: "PPN", amount: 2000 },
        { charge_type: "additional_fee", charge_title: "Tax Service", amount: 0 }
      ],
      customer_name: "Pelanggan",
      order_type: "Dine In",
      payment_method_title: "Tunai",
      order_items: [{
        id: 10,
        product_id: 1,
        product_name: "Kopi Susu",
        quantity: 2,
        price: 10000,
        subtotal: 20000,
        product: { category: { name: "Kopi" } }
      }]
    }
  ], [{
    created_at: "2026-11-12T03:00:00.000Z",
    quantity: 1,
    amount: 11000,
    order_item: {
      id: 10,
      product_id: 1,
      product_name: "Kopi Susu",
      quantity: 2,
      price: 10000,
      subtotal: 20000,
      order: {
        id: 1,
        payment_method_title: "Tunai",
        subtotal: 20000,
        tax: 2000,
        additional_fee: 0,
        order_charges: [
          { charge_type: "tax", charge_title: "PPN", amount: 2000 },
          { charge_type: "additional_fee", charge_title: "Tax Service", amount: 0 }
        ]
      },
    }
  }], "2026-11-11", "2026-11-12");

  const buffer = await createBookkeepingWorkbookBuffer(report, "CTI POS Setiabudi");
  const zip = await JSZip.loadAsync(buffer);
  const chartXml = await zip.file("xl/charts/chart1.xml").async("string");
  const drawingXml = await zip.file("xl/drawings/drawing1.xml").async("string");
  assert.match(chartXml, /<c:lineChart>/);
  assert.match(chartXml, /Penjualan Bersih per Hari/);
  assert.match(chartXml, /'Rekap Harian'!\$A\$2:\$A\$3/);
  assert.match(chartXml, /'Rekap Harian'!\$I\$2:\$I\$3/);
  assert.match(drawingXml, /<xdr:from><xdr:col>5<\/xdr:col>/);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), [
    "Ringkasan",
    "Rincian Transaksi",
    "Rekap Item",
    "Rekap Nominal",
    "Rekap Harian",
    "Rekap Pajak"
  ]);
  const summary = workbook.getWorksheet("Ringkasan");
  assert.equal(summary.getColumn(3).width, 20);
  assert.equal(summary.getColumn(4).width, 20);
  assert.equal(summary.getCell(`B${findRowWithLabel(summary, "PPN")}`).value, report.taxTotals[0]);
  assert.equal(summary.getCell(`B${findRowWithLabel(summary, "Penjualan Kotor Akhir")}`).value, 11000);
  assert.equal(
    summary.getCell(`B${findRowWithLabel(summary, "Penjualan Bersih Sebelum Refund")}`).value,
    report.totals.netSalesBeforeRefund
  );
  const categoryHeaderRow = findRowWithLabel(summary, "Kelompok Menu");
  assert.equal(summary.getCell(`B${categoryHeaderRow}`).value, "Item bersih terjual");
  assert.equal(
    summary.getCell(`C${categoryHeaderRow}`).value,
    "Penjualan Kotor"
  );
  assert.equal(
    summary.getCell(`D${categoryHeaderRow}`).value,
    "Nominal Bersih Sebelum Refund"
  );
  assert.equal(summary.getCell(`B${categoryHeaderRow + 4}`).value, 1);
  assert.equal(summary.getCell(`D${categoryHeaderRow + 4}`).value, 20000);
  const paymentHeaderRow = findRowWithLabel(summary, "Metode Pembayaran");
  assert.deepEqual(summary.getRow(paymentHeaderRow).values.slice(1, 7), [
    "Metode Pembayaran",
    "Penjualan Kotor",
    "Nominal Bersih Sebelum Refund",
    "Refund",
    "Penjualan Kotor - Refund",
    "Bersih"
  ]);
  assert.equal(summary.getCell(`E${paymentHeaderRow + 1}`).value, 11000);
  assert.equal(summary.getCell(`F${paymentHeaderRow + 1}`).value, report.paymentRows[0].netAmount);
  const itemSummaryTitleRow = findRowWithLabel(summary, "Rekap Item Terjual");
  assert.equal(summary.getCell(`A${itemSummaryTitleRow + 2}`).value, "Kopi Susu");
  assert.equal(summary.getCell(`B${itemSummaryTitleRow + 2}`).value, 2);
  const transactionTitleRow = findRowWithLabel(summary, "Rincian Transaksi");
  assert.equal(summary.getCell(`A${transactionTitleRow + 3}`).value, "CTI POS Setiabudi");
  assert.equal(summary.getCell(`A${transactionTitleRow + 4}`).value, "CTI POS Setiabudi");
  assert.equal(summary.getCell(`O${transactionTitleRow + 3}`).value, "Kopi Susu");
  assert.equal(summary.getCell(`F${transactionTitleRow + 3}`).value, 0);
  assert.equal(summary.getCell(`F${transactionTitleRow + 4}`).value, 11000);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("Q4").value, "Payment Method");
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("A5").value, "CTI POS Setiabudi");
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("A6").value, "CTI POS Setiabudi");
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("O5").value, "Kopi Susu");
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("F5").value, 0);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("J5").value, 22000);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("F6").value, 11000);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("J6").value, -11000);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("J7").numFmt, '"Rp" #,##0;[Red]-"Rp" #,##0');
  assert.equal(workbook.getWorksheet("Rekap Harian").getCell("G4").value, 20000);
  assert.equal(workbook.getWorksheet("Rekap Harian").getCell("I4").value, 10000);
  assert.equal(workbook.getWorksheet("Rekap Item").getCell("A2").value, "Kopi Susu");
  const nominal = workbook.getWorksheet("Rekap Nominal");
  assert.equal(nominal.getCell("F3").value, "Penjualan Item Kotor");
  assert.equal(nominal.getCell("F4").value, 22000);
  assert.equal(nominal.getCell("G3").value, "Nominal Bersih Sebelum Refund");
  assert.equal(nominal.getCell("G4").value, 20000);
  assert.equal(nominal.getCell("H4").value, 10000);
  assert.equal(nominal.getCell("I3").value, "PPN");
  assert.equal(nominal.getCell("J3").value, "Tax Service");
  assert.equal(nominal.getCell("I4").value, 1000);
  assert.equal(nominal.getCell("J4").value, 0);
  assert.equal(nominal.getCell("K4").value, 10000);
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("A1").value, "Tanggal");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("B1").value, "PPN Sebelum Refund");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("C1").value, "PPN Setelah Refund");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("D1").value, "Tax Service Sebelum Refund");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("E1").value, "Tax Service Setelah Refund");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("F1").value, "Total Sebelum Refund");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("G1").value, "Total Setelah Refund");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("F4").value, 2000);
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("G4").value, 1000);
});

test("bookkeeping Excel omits the payment sales-minus-refund column when no refunds exist", async () => {
  const report = buildBookkeepingReport([{
    id: 1,
    created_at: "2026-11-11T03:00:00.000Z",
    total: 10000,
    payment_method_title: "Tunai",
    order_items: []
  }], [], "2026-11-11", "2026-11-11");
  const buffer = await createBookkeepingWorkbookBuffer(report);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const summary = workbook.getWorksheet("Ringkasan");
  assert.equal(summary.getColumn(1).values.includes("Penjualan Bersih Sebelum Refund"), false);
  const paymentHeaderRow = findRowWithLabel(summary, "Metode Pembayaran");
  assert.deepEqual(summary.getRow(paymentHeaderRow).values.slice(1, 6), [
    "Metode Pembayaran",
    "Penjualan Kotor",
    "Refund",
    "Bersih"
  ]);
  const categoryHeaderRow = findRowWithLabel(summary, "Kelompok Menu");
  assert.deepEqual(summary.getRow(categoryHeaderRow).values.slice(1, 6), [
    "Kelompok Menu",
    "Item bersih terjual",
    "Penjualan Kotor",
    "Nominal Refund Bersih",
    "Penjualan Bersih (tanpa pajak)"
  ]);
  const daily = workbook.getWorksheet("Rekap Harian");
  assert.deepEqual(daily.getRow(1).values.slice(1, 9), [
    "Tanggal",
    "Transaksi",
    "Qty Terjual",
    "Qty Refund",
    "Penjualan Kotor",
    "Diskon/Promo",
    "Refund",
    "Penjualan Bersih"
  ]);
  const nominal = workbook.getWorksheet("Rekap Nominal");
  assert.equal(nominal.getCell("G3").value, "Nominal Refund Bersih");
  assert.equal(nominal.getCell("H3").value, "Penjualan Item Bersih");
  assert.equal(nominal.getCell("I3").value, null);
});

test("monthly bookkeeping Excel stacks each selected month vertically in one workbook", async () => {
  const january = buildBookkeepingReport([{
    id: 1,
    created_at: "2026-01-10T03:00:00.000Z",
    total: 12000,
    subtotal: 12000,
    payment_method_title: "Tunai",
    order_items: [{
      id: 10,
      product_id: 1,
      product_name: "Kopi",
      quantity: 1,
      price: 12000,
      subtotal: 12000
    }]
  }], [], "2026-01-01", "2026-01-31");
  const february = buildBookkeepingReport([{
    id: 2,
    created_at: "2026-02-10T03:00:00.000Z",
    total: 18000,
    subtotal: 18000,
    payment_method_title: "Tunai",
    order_items: [{
      id: 20,
      product_id: 2,
      product_name: "Teh",
      quantity: 1,
      price: 18000,
      subtotal: 18000
    }]
  }], [], "2026-02-01", "2026-02-28");

  const buffer = await createMonthlyBookkeepingWorkbookBuffer(
    [january, february],
    "CTI POS Setiabudi"
  );
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const zip = await JSZip.loadAsync(buffer);
  const januaryChartXml = await zip.file("xl/charts/chart1.xml").async("string");
  const februaryChartXml = await zip.file("xl/charts/chart2.xml").async("string");
  const drawingXml = await zip.file("xl/drawings/drawing1.xml").async("string");

  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), [
    "Ringkasan",
    "Rincian Transaksi",
    "Rekap Item",
    "Rekap Nominal",
    "Rekap Harian",
    "Rekap Pajak",
    "Data Grafik"
  ]);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("A6").value, "CTI POS Setiabudi");
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("A14").value, "CTI POS Setiabudi");
  assert.equal(workbook.getWorksheet("Data Grafik").state, "hidden");
  assert.match(januaryChartXml, /'Data Grafik'!\$A\$2:\$A\$32/);
  assert.match(januaryChartXml, /'Data Grafik'!\$B\$2:\$B\$32/);
  assert.match(januaryChartXml, /Penjualan Bersih per Hari - Januari 2026/);
  assert.match(februaryChartXml, /'Data Grafik'!\$A\$33:\$A\$60/);
  assert.match(februaryChartXml, /'Data Grafik'!\$B\$33:\$B\$60/);
  assert.match(februaryChartXml, /Penjualan Bersih per Hari - Februari 2026/);
  assert.equal((drawingXml.match(/<xdr:graphicFrame /g) || []).length, 2);
  const summary = workbook.getWorksheet("Ringkasan");
  const monthSections = summary.getColumn(1).values.filter(value =>
    typeof value === "string" && value.startsWith("BULAN ")
  );
  assert.deepEqual(monthSections, ["BULAN JANUARI 2026", "BULAN FEBRUARI 2026"]);

  const daily = workbook.getWorksheet("Rekap Harian");
  let januaryDateRow = 0;
  let februaryDateRow = 0;
  daily.eachRow((row, rowNumber) => {
    if (row.getCell(1).value === "2026-01-10") januaryDateRow = rowNumber;
    if (row.getCell(1).value === "2026-02-10") februaryDateRow = rowNumber;
  });
  assert.ok(januaryDateRow > 0);
  assert.ok(februaryDateRow > januaryDateRow);
  assert.equal(daily.getCell(`H${januaryDateRow}`).value, january.totals.netSales);
  assert.equal(daily.getCell(`H${februaryDateRow}`).value, february.totals.netSales);
});
