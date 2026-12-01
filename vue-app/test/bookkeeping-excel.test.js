import assert from "node:assert/strict";
import { test } from "node:test";
import JSZip from "jszip";
import ExcelJS from "exceljs";
import { buildBookkeepingReport } from "../src/domain/bookkeeping.js";
import { createBookkeepingWorkbookBuffer } from "../src/domain/bookkeepingExcel.js";

test("bookkeeping Excel includes period summaries and a native daily line chart", async () => {
  const report = buildBookkeepingReport([
    {
      id: 1,
      created_at: "2026-11-11T03:00:00.000Z",
      total: 22000,
      subtotal: 20000,
      tax: 2000,
      additional_fee: 0,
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
        order_charges: [{ charge_type: "tax", charge_title: "Pajak", amount: 2000 }]
      },
    }
  }], "2026-11-11", "2026-11-12");

  const buffer = await createBookkeepingWorkbookBuffer(report);
  const zip = await JSZip.loadAsync(buffer);
  const chartXml = await zip.file("xl/charts/chart1.xml").async("string");
  assert.match(chartXml, /<c:lineChart>/);
  assert.match(chartXml, /Penjualan Bersih per Hari/);
  assert.match(chartXml, /'Rekap Harian'!\$A\$2:\$A\$3/);
  assert.match(chartXml, /'Rekap Harian'!\$H\$2:\$H\$3/);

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
  assert.equal(workbook.getWorksheet("Ringkasan").getColumn(3).width, 20);
  assert.equal(workbook.getWorksheet("Ringkasan").getColumn(4).width, 20);
  assert.equal(workbook.getWorksheet("Ringkasan").getCell("A19").value, "Rekap Item Terjual");
  assert.equal(workbook.getWorksheet("Ringkasan").getCell("A21").value, "Kopi Susu");
  assert.equal(workbook.getWorksheet("Ringkasan").getCell("B21").value, 2);
  assert.equal(workbook.getWorksheet("Ringkasan").getCell("A24").value, "Rincian Transaksi");
  assert.equal(workbook.getWorksheet("Ringkasan").getCell("O27").value, "Kopi Susu");
  assert.equal(workbook.getWorksheet("Ringkasan").getCell("F27").value, 0);
  assert.equal(workbook.getWorksheet("Ringkasan").getCell("F28").value, 11000);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("Q4").value, "Payment Method");
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("O5").value, "Kopi Susu");
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("F5").value, 0);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("J5").value, 22000);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("F6").value, 11000);
  assert.equal(workbook.getWorksheet("Rincian Transaksi").getCell("J6").value, -11000);
  assert.equal(workbook.getWorksheet("Rekap Harian").getCell("H4").value, 10000);
  assert.equal(workbook.getWorksheet("Rekap Item").getCell("A2").value, "Kopi Susu");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("A1").value, "Tanggal");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("B1").value, "Pajak");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("C1").value, "Total");
  assert.equal(workbook.getWorksheet("Rekap Pajak").getCell("C4").value, 1000);
});
