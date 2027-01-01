import { getBookkeepingRefundTaxColumnTitles } from "./bookkeeping.js";
import { language } from "./language.js";

function excelColumnName(index) {
  let name = "";
  let column = index;
  while (column > 0) {
    const remainder = (column - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    column = Math.floor((column - 1) / 26);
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

function formatCurrency(value) {
  return new Intl.NumberFormat(language.value === "en" ? "en-US" : "id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function formatDate(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  });
}

function formatTime(value) {
  const timestamp = new Date(value);
  return Number.isNaN(timestamp.getTime())
    ? ""
    : new Intl.DateTimeFormat("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Jakarta"
    }).format(timestamp);
}

const transactionHeaders = [
  "Outlet", "Date", "Time", "Gross Sales", "Discount", "Refunds",
  "Net Sales", "Additional Fee", "Tax", "Total Amount", "Other Note",
  "Customer", "Sales Type", "Category Name", "Items", "Item Qty",
  "Payment Method"
];
const transactionWidths = [26, 18, 12, 16, 14, 14, 16, 16, 14, 17, 26, 22, 16, 24, 30, 12, 22];

function transactionValues(transaction, outletName) {
  return [
    String(outletName || "").trim() || "—",
    formatDate(transaction.date),
    formatTime(transaction.time),
    transaction.grossSales,
    transaction.discount,
    transaction.refundAmount,
    transaction.netSales,
    transaction.additionalFee,
    transaction.tax,
    transaction.totalAmount,
    transaction.note || "—",
    transaction.customerName || "—",
    transaction.orderType || "—",
    transaction.category,
    transaction.itemName,
    transaction.itemQuantity,
    transaction.paymentMethod || "—"
  ];
}

function addTransactionRows(sheet, report, {
  headerRow,
  firstDataRow,
  footer = true,
  outletName = ""
}) {
  report.transactionRows.forEach(transaction => {
    sheet.addRow(transactionValues(transaction, outletName));
  });
  if (!footer) return;

  const sums = report.transactionRows.reduce((totals, transaction) => {
    totals.grossSales += transaction.grossSales;
    totals.discount += transaction.discount;
    totals.refundAmount += transaction.refundAmount;
    totals.netSales += transaction.netSales;
    totals.additionalFee += transaction.additionalFee;
    totals.tax += transaction.tax;
    totals.totalAmount += transaction.totalAmount;
    totals.itemQuantity += transaction.itemQuantity;
    return totals;
  }, {
    grossSales: 0,
    discount: 0,
    refundAmount: 0,
    netSales: 0,
    additionalFee: 0,
    tax: 0,
    totalAmount: 0,
    itemQuantity: 0
  });
  const totalRow = sheet.addRow([
    "Totals:", "", "",
    sums.grossSales,
    sums.discount,
    sums.refundAmount,
    sums.netSales,
    sums.additionalFee,
    sums.tax,
    sums.totalAmount,
    "", "", "", "", "",
    sums.itemQuantity,
    ""
  ]);
  styleTotal(totalRow);

  const lastDataRow = Math.max(headerRow, firstDataRow + report.transactionRows.length - 1);
  sheet.autoFilter = {
    from: { row: headerRow, column: 1 },
    to: { row: lastDataRow, column: transactionHeaders.length }
  };
  addCurrencyFormat(sheet, [4, 5, 6, 7, 8, 9, 10], totalRow.number, firstDataRow);
}

function styleHeader(row) {
  row.height = 32;
  row.eachCell(cell => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF176B58" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = { bottom: { style: "thin", color: { argb: "FFB8C8C1" } } };
  });
}

function styleTotal(row) {
  row.font = { bold: true };
  row.eachCell(cell => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8F2ED" } };
    cell.border = { top: { style: "thin", color: { argb: "FF176B58" } } };
  });
}

function setupTable(sheet, headers, widths) {
  sheet.columns = headers.map((header, index) => ({
    header,
    width: widths[index]
  }));
  styleHeader(sheet.getRow(1));
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: headers.length }
  };
}

function addCurrencyFormat(sheet, columns, lastRow, firstRow = 2) {
  for (const column of columns) {
    for (let row = firstRow; row <= lastRow; row += 1) {
      sheet.getCell(row, column).numFmt = '"Rp" #,##0;[Red]-"Rp" #,##0';
    }
  }
}

function hasReportRefunds(report) {
  return Number(report.totals.quantityRefunded) > 0 ||
    Number(report.totals.refundAmount) > 0;
}

function addReportSheets(workbook, report, outletName = "") {
  const hasRefunds = hasReportRefunds(report);
  const summary = workbook.addWorksheet("Ringkasan");
  summary.columns = [
    { width: 28 }, { width: 22 }, { width: 20 }, { width: 20 },
    { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 },
    { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 },
    { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 },
    { width: 18 }
  ];
  summary.mergeCells("A1:B1");
  summary.getCell("A1").value = "PEMBUKUAN PENJUALAN";
  summary.getCell("A1").font = { bold: true, size: 18, color: { argb: "FF176B58" } };
  summary.getCell("A2").value = "Periode";
  summary.getCell("B2").value = `${formatDate(report.startDate)} - ${formatDate(report.endDate)}`;
  summary.getCell("A4").value = "Ringkasan";
  summary.getCell("A4").font = { bold: true, size: 13 };
  summary.addRow([]);
  summary.addRow(["Metrik", "Total"]);
  styleHeader(summary.getRow(6));
  const categoryTotals = report.categorySalesRows.reduce((totals, row) => ({
    netItemsSold: totals.netItemsSold + row.netItemsSold,
    grossSales: totals.grossSales + row.grossSales,
    netSalesBeforeRefund: totals.netSalesBeforeRefund + row.netSalesBeforeRefund,
    refundAmount: totals.refundAmount + row.refundAmount,
    netSales: totals.netSales + row.netSales
  }), {
    netItemsSold: 0,
    grossSales: 0,
    netSalesBeforeRefund: 0,
    refundAmount: 0,
    netSales: 0
  });
  const summaryMetrics = [
    ["Jumlah Transaksi", report.totals.orderCount],
    ["Item Terjual", report.totals.quantitySold],
    ["Item Refund", report.totals.quantityRefunded],
    ["Penjualan Kotor", report.totals.grossSales],
    ...report.taxColumns.map((column, index) => [
      column.title,
      report.taxTotals[index] || 0
    ]),
    ["Diskon/Promo", report.totals.discount],
    ["Nominal Refund", report.totals.refundAmount],
    ["Penjualan Kotor Akhir", report.totals.grossSales - report.totals.refundAmount],
    ...(hasRefunds
      ? [["Penjualan Bersih Sebelum Refund", report.totals.netSalesBeforeRefund]]
      : []),
    ["Penjualan Bersih", report.totals.netSales]
  ];
  summaryMetrics.forEach((metric, index) => {
    const row = summary.addRow(metric);
    if (index >= 3) {
      row.getCell(2).numFmt = '"Rp" #,##0;[Red]-"Rp" #,##0';
    }
  });
  const categorySectionTitle = summary.addRow(["Rekap Kategori"]);
  categorySectionTitle.getCell(1).font = { bold: true, size: 13 };
  const categoryHeaderRow = summary.addRow([
    "Kelompok Menu",
    "Item bersih terjual",
    "Penjualan Kotor",
    ...(hasRefunds ? ["Nominal Bersih Sebelum Refund"] : []),
    "Nominal Refund Bersih",
    "Penjualan Bersih (tanpa pajak)"
  ]);
  styleHeader(categoryHeaderRow);
  report.categorySalesRows.forEach(row => {
    summary.addRow([
      row.menuGroup,
      row.netItemsSold,
      row.grossSales,
      ...(hasRefunds ? [row.netSalesBeforeRefund] : []),
      row.refundAmount,
      row.netSales
    ]);
  });
  const categoryTotalsRow = summary.addRow([
    "Total:",
    categoryTotals.netItemsSold,
    categoryTotals.grossSales,
    ...(hasRefunds ? [categoryTotals.netSalesBeforeRefund] : []),
    categoryTotals.refundAmount,
    categoryTotals.netSales
  ]);
  styleTotal(categoryTotalsRow);
  const categoryCurrencyColumns = [3];
  let categoryColumn = 4;
  if (hasRefunds) categoryCurrencyColumns.push(categoryColumn++);
  categoryCurrencyColumns.push(categoryColumn++, categoryColumn);
  addCurrencyFormat(
    summary,
    categoryCurrencyColumns,
    categoryTotalsRow.number,
    categoryHeaderRow.number + 1
  );
  const paymentSectionTitle = summary.addRow(["Ringkasan Pembayaran"]);
  paymentSectionTitle.getCell(1).font = { bold: true, size: 13 };
  summary.addRow([]);
  const hasPaymentRefunds = report.paymentRows.some(payment =>
    Number(payment.refundAmount) > 0
  );
  const paymentHeaders = [
    "Metode Pembayaran",
    "Penjualan Kotor",
    ...(hasRefunds ? ["Nominal Bersih Sebelum Refund"] : []),
    "Refund",
    ...(hasPaymentRefunds ? ["Penjualan Kotor - Refund"] : []),
    "Bersih"
  ];
  const paymentHeaderRow = summary.addRow(paymentHeaders);
  styleHeader(paymentHeaderRow);
  report.paymentRows.forEach(payment => {
    summary.addRow([
      payment.title,
      payment.grossAmount,
      ...(hasRefunds ? [payment.netAmountBeforeRefund] : []),
      payment.refundAmount,
      ...(hasPaymentRefunds
        ? [payment.grossAmount - payment.refundAmount]
        : []),
      payment.netAmount
    ]);
  });
  const paymentCurrencyColumns = [2];
  let paymentColumn = 3;
  if (hasRefunds) paymentCurrencyColumns.push(paymentColumn++);
  paymentCurrencyColumns.push(paymentColumn++);
  if (hasPaymentRefunds) paymentCurrencyColumns.push(paymentColumn++);
  paymentCurrencyColumns.push(paymentColumn);
  addCurrencyFormat(
    summary,
    paymentCurrencyColumns,
    summary.rowCount,
    paymentHeaderRow.number + 1
  );
  summary.addRow([]);
  const itemSummaryTitle = summary.addRow(["Rekap Item Terjual"]);
  itemSummaryTitle.getCell(1).font = { bold: true, size: 13 };
  const itemSummaryHeader = summary.addRow([
    "Item Name", "Qty Sold", "Qty Refunded", "Net Qty"
  ]);
  styleHeader(itemSummaryHeader);
  report.itemRows.forEach(item => {
    summary.addRow([
      item.name,
      item.quantitySold,
      item.quantityRefunded,
      item.netQuantity
    ]);
  });
  const itemSummaryTotals = summary.addRow([
    "Totals:",
    report.totals.quantitySold,
    report.totals.quantityRefunded,
    report.totals.quantitySold - report.totals.quantityRefunded
  ]);
  styleTotal(itemSummaryTotals);

  summary.addRow([]);
  const transactionTitle = summary.addRow(["Rincian Transaksi"]);
  transactionTitle.getCell(1).font = { bold: true, size: 13 };
  const transactionNote = summary.addRow([
    "Satu baris per item. Diskon, biaya, dan pajak dialokasikan sesuai data order."
  ]);
  transactionNote.getCell(1).font = { italic: true, color: { argb: "FF596B63" } };
  const transactionHeader = summary.addRow(transactionHeaders);
  styleHeader(transactionHeader);
  const transactionFirstDataRow = transactionHeader.number + 1;
  addTransactionRows(summary, report, {
    headerRow: transactionHeader.number,
    firstDataRow: transactionFirstDataRow,
    footer: true,
    outletName
  });

  const transactions = workbook.addWorksheet("Rincian Transaksi");
  transactions.columns = transactionWidths.map(width => ({ width }));
  transactions.mergeCells("A1:Q1");
  transactions.getCell("A1").value = "RINCIAN TRANSAKSI PENJUALAN";
  transactions.getCell("A1").font = { bold: true, size: 16, color: { argb: "FF176B58" } };
  transactions.mergeCells("A2:Q2");
  transactions.getCell("A2").value =
    "Satu baris per item. Biaya dan pajak dialokasikan sesuai subtotal item; diskon tidak tercatat di data POS.";
  transactions.getCell("A2").font = { italic: true, color: { argb: "FF596B63" } };
  transactionHeaders.forEach((header, index) => {
    transactions.getCell(4, index + 1).value = header;
  });
  styleHeader(transactions.getRow(4));
  transactions.views = [{ state: "frozen", ySplit: 4 }];
  const transactionsFirstDataRow = 5;
  addTransactionRows(transactions, report, {
    headerRow: 4,
    firstDataRow: transactionsFirstDataRow,
    footer: true,
    outletName
  });

  const items = workbook.addWorksheet("Rekap Item");
  setupTable(items, [
    "Item Name", "SKU", "Category", "Qty Sold", "Qty Refunded", "Net Qty"
  ], [34, 16, 22, 14, 16, 14]);
  report.itemRows.forEach(item => items.addRow([
    item.name,
    item.sku || "—",
    item.category,
    item.quantitySold,
    item.quantityRefunded,
    item.netQuantity
  ]));
  const itemTotals = items.addRow([
    "Totals:", "",
    "",
    report.totals.quantitySold,
    report.totals.quantityRefunded,
    report.totals.quantitySold - report.totals.quantityRefunded
  ]);
  styleTotal(itemTotals);
  items.autoFilter.to.row = Math.max(1, itemTotals.number - 1);

  const nominal = workbook.addWorksheet("Rekap Nominal");
  const hasItemRefunds = report.itemRows.some(item => item.quantityRefunded > 0);
  const refundTaxColumnTitles = getBookkeepingRefundTaxColumnTitles(report.taxColumns);
  const nominalColumnCount = 8 + (hasRefunds ? 1 : 0) + (hasItemRefunds ? 2 : 0);
  nominal.mergeCells(1, 1, 1, nominalColumnCount);
  nominal.getCell("A1").value =
    "Penjualan item kotor sebelum diskon dan termasuk pajak; penjualan dan refund bersih tidak mencakup pajak.";
  nominal.getCell("A1").font = { italic: true, color: { argb: "FF596B63" } };
  nominal.columns = [
    34, 22, 14, 14, 14, 24,
    ...(hasRefunds ? [24] : []),
    22,
    ...(hasItemRefunds ? [22, 22] : []),
    24
  ].map(width => ({ width }));
  nominal.addRow([]);
  nominal.addRow([
    "Item Name", "Category", "Qty Terjual", "Qty Refund", "Qty Bersih",
    "Penjualan Item Kotor",
    ...(hasRefunds ? ["Nominal Bersih Sebelum Refund"] : []),
    "Nominal Refund Bersih",
    ...(hasItemRefunds
      ? [refundTaxColumnTitles.tax, refundTaxColumnTitles.additionalFee]
      : []),
    "Penjualan Item Bersih"
  ]);
  styleHeader(nominal.getRow(3));
  nominal.views = [{ state: "frozen", ySplit: 3 }];
  nominal.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: 3, column: nominalColumnCount }
  };
  report.itemRows.forEach(item => nominal.addRow([
    item.name,
    item.category,
    item.quantitySold,
    item.quantityRefunded,
    item.netQuantity,
    item.grossItemSalesAmount,
    ...(hasRefunds ? [item.netItemSalesBeforeRefundAmount] : []),
    item.refundAmount,
    ...(hasItemRefunds ? [item.refundTaxAmount, item.refundTaxServiceAmount] : []),
    item.netItemSalesAmount
  ]));
  const refundTotals = report.itemRows.reduce((total, item) => total + item.refundAmount, 0);
  const nominalTotals = nominal.addRow([
    "Totals:", "",
    report.totals.quantitySold,
    report.totals.quantityRefunded,
    report.totals.quantitySold - report.totals.quantityRefunded,
    report.itemRows.reduce((total, item) => total + item.grossItemSalesAmount, 0),
    ...(hasRefunds
      ? [report.itemRows.reduce((total, item) =>
        total + item.netItemSalesBeforeRefundAmount, 0)]
      : []),
    refundTotals,
    ...(hasItemRefunds
      ? [
          report.itemRows.reduce((total, item) => total + item.refundTaxAmount, 0),
          report.itemRows.reduce((total, item) => total + item.refundTaxServiceAmount, 0)
        ]
      : []),
    report.itemRows.reduce((total, item) => total + item.netItemSalesAmount, 0)
  ]);
  styleTotal(nominalTotals);
  const nominalCurrencyColumns = [6];
  let nominalColumn = 7;
  if (hasRefunds) nominalCurrencyColumns.push(nominalColumn++);
  nominalCurrencyColumns.push(nominalColumn++);
  if (hasItemRefunds) nominalCurrencyColumns.push(nominalColumn++, nominalColumn++);
  nominalCurrencyColumns.push(nominalColumn);
  addCurrencyFormat(
    nominal,
    nominalCurrencyColumns,
    nominal.rowCount,
    4
  );
  nominal.autoFilter.from.row = 3;
  nominal.autoFilter.to.row = Math.max(3, nominalTotals.number - 1);

  const daily = workbook.addWorksheet("Rekap Harian");
  setupTable(daily, [
    "Tanggal", "Transaksi", "Qty Terjual", "Qty Refund",
    "Penjualan Kotor", "Diskon/Promo",
    ...(hasRefunds ? ["Nominal Bersih Sebelum Refund"] : []),
    "Refund", "Penjualan Bersih"
  ], [
    16, 14, 14, 14, 22, 20,
    ...(hasRefunds ? [24] : []),
    20, 22
  ]);
  report.days.forEach(day => daily.addRow([
    day.date,
    day.orderCount,
    day.quantitySold,
    day.quantityRefunded,
    day.grossSales,
    day.discount,
    ...(hasRefunds ? [day.netSalesBeforeRefund] : []),
    day.refundAmount,
    day.netSales
  ]));
  const dailyTotals = daily.addRow([
    "Totals:",
    report.totals.orderCount,
    report.totals.quantitySold,
    report.totals.quantityRefunded,
    report.totals.grossSales,
    report.totals.discount,
    ...(hasRefunds ? [report.totals.netSalesBeforeRefund] : []),
    report.totals.refundAmount,
    report.totals.netSales
  ]);
  styleTotal(dailyTotals);
  addCurrencyFormat(
    daily,
    hasRefunds ? [5, 6, 7, 8, 9] : [5, 6, 7, 8],
    daily.rowCount,
    2
  );
  daily.autoFilter.to.row = Math.max(1, dailyTotals.number - 1);

  const taxes = workbook.addWorksheet("Rekap Pajak");
  const taxHeaders = [
    "Tanggal",
    ...report.taxColumns.flatMap(charge => hasRefunds
      ? [`${charge.title} Sebelum Refund`, `${charge.title} Setelah Refund`]
      : [charge.title]),
    ...(hasRefunds ? ["Total Sebelum Refund"] : []),
    hasRefunds ? "Total Setelah Refund" : "Total"
  ];
  const taxWidths = [
    16,
    ...report.taxColumns.flatMap(() => hasRefunds ? [20, 20] : [20]),
    ...(hasRefunds ? [22] : []),
    22
  ];
  setupTable(taxes, taxHeaders, taxWidths);
  report.taxRows.forEach(row => {
    taxes.addRow([
      row.date,
      ...report.taxColumns.flatMap((charge, index) => hasRefunds
        ? [row.amountsBeforeRefund[index], row.amounts[index]]
        : [row.amounts[index]]),
      ...(hasRefunds ? [row.totalBeforeRefund] : []),
      row.total
    ]);
  });
  const taxTotals = taxes.addRow([
    "Totals:",
    ...report.taxColumns.flatMap((charge, index) => hasRefunds
      ? [report.taxTotalsBeforeRefund[index], report.taxTotals[index]]
      : [report.taxTotals[index]]),
    ...(hasRefunds ? [report.taxGrandTotalBeforeRefund] : []),
    report.taxGrandTotal
  ]);
  styleTotal(taxTotals);
  addCurrencyFormat(
    taxes,
    Array.from({ length: taxHeaders.length - 1 }, (_, index) => index + 2),
    taxes.rowCount,
    2
  );
  taxes.autoFilter.to.row = Math.max(1, taxTotals.number - 1);
}

function addMonthlyReportSheets(workbook, reports, ExcelJS, outletName = "") {
  const chartAnchorRows = [];
  reports.forEach(report => {
    const sourceStartDate = report.startDate;
    const [year, month] = sourceStartDate.split("-").map(Number);
    const monthTitle = new Intl.DateTimeFormat("id-ID", {
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }).format(new Date(Date.UTC(year, month - 1, 1))).toLocaleUpperCase("id-ID");
    const temporaryWorkbook = new ExcelJS.Workbook();
    addReportSheets(temporaryWorkbook, report, outletName);
    temporaryWorkbook.worksheets.forEach(source => {
      let target = workbook.getWorksheet(source.name);
      if (!target) {
        target = workbook.addWorksheet(source.name);
        source.columns.forEach((column, index) => {
          if (column.width) target.getColumn(index + 1).width = column.width;
        });
        target.views = [{ state: "frozen", ySplit: 1 }];
      }

      const monthRow = target.addRow([`BULAN ${monthTitle}`]);
      if (source.name === "Ringkasan") chartAnchorRows.push(monthRow.number + 1);
      monthRow.height = 25;
      monthRow.font = { bold: true, size: 14, color: { argb: "FF176B58" } };
      for (let column = 1; column <= Math.max(source.columnCount, target.columnCount); column += 1) {
        monthRow.getCell(column).fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFE8F2ED" }
        };
      }

      for (let rowNumber = 1; rowNumber <= source.rowCount; rowNumber += 1) {
        const sourceRow = source.getRow(rowNumber);
        const targetRow = target.addRow(sourceRow.values);
        targetRow.height = sourceRow.height;
        for (let column = 1; column <= source.columnCount; column += 1) {
          targetRow.getCell(column).style = sourceRow.getCell(column).style;
        }
      }
      target.addRow([]);
    });
  });
  return chartAnchorRows;
}

function createLineChartXml(
  days,
  sheetName,
  valueColumnNumber = 8,
  dataStartRow = 2,
  title = "Penjualan Bersih per Hari"
) {
  const quotedSheet = `'${sheetName.replace(/'/g, "''")}'`;
  const lastRow = dataStartRow + days.length - 1;
  const categoryColumn = excelColumnName(1);
  const valueColumn = excelColumnName(valueColumnNumber);
  const categoryFormula = `${quotedSheet}!$${categoryColumn}$${dataStartRow}:$${categoryColumn}$${lastRow}`;
  const valueFormula = `${quotedSheet}!$${valueColumn}$${dataStartRow}:$${valueColumn}$${lastRow}`;
  const categories = days.map((day, index) =>
    `<c:pt idx="${index}"><c:v>${escapeXml(day.date)}</c:v></c:pt>`
  ).join("");
  const values = days.map((day, index) =>
    `<c:pt idx="${index}"><c:v>${escapeXml(day.netSales)}</c:v></c:pt>`
  ).join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:lang val="id-ID"/><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr/></a:pPr><a:r><a:rPr lang="id-ID" b="1" sz="1400"/><a:t>${escapeXml(title)}</a:t></a:r><a:endParaRPr lang="id-ID"/></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:plotArea><c:layout/><c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>${quotedSheet}!$${valueColumn}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>Penjualan Bersih</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="16735F"/></a:solidFill></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr><a:solidFill><a:srgbClr val="16735F"/></a:solidFill><a:ln><a:solidFill><a:srgbClr val="16735F"/></a:solidFill></a:ln></c:spPr></c:marker><c:cat><c:strRef><c:f>${categoryFormula}</c:f><c:strCache><c:ptCount val="${days.length}"/>${categories}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${valueFormula}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${days.length}"/>${values}</c:numCache></c:numRef></c:val></c:ser><c:smooth val="0"/><c:axId val="123456"/><c:axId val="654321"/></c:lineChart><c:catAx><c:axId val="123456"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="654321"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx><c:valAx><c:axId val="654321"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln><a:solidFill><a:srgbClr val="D9E1F2"/></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:numFmt formatCode="#,##0" sourceLinked="0"/><c:crossAx val="123456"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx></c:plotArea><c:legend><c:legendPos val="b"/><c:layout/><c:overlay val="0"/></c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

function createDrawingXml(charts) {
  const anchors = charts.map((chart, index) => {
    const fromRow = (chart.anchorRow || 2) - 1;
    const toRow = fromRow + 19;
    const chartName = escapeXml(chart.title || "Penjualan Bersih per Hari");
    const relationshipId = `rId${index + 1}`;
    return `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${fromRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>11</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${toRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${index + 2}" name="${chartName}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${relationshipId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
  }).join("");
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
    anchors +
    '</xdr:wsDr>';
}

function appendRelationship(xml, relationship) {
  if (!xml.includes("</Relationships>")) {
    throw new Error("Struktur relasi workbook Excel tidak valid.");
  }
  return xml.replace("</Relationships>", `${relationship}</Relationships>`);
}

async function injectLineCharts(buffer, charts) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buffer);
  const worksheetPath = "xl/worksheets/sheet1.xml";
  const worksheetFile = zip.file(worksheetPath);
  const contentTypesFile = zip.file("[Content_Types].xml");
  if (!worksheetFile || !contentTypesFile) {
    throw new Error("Struktur workbook Excel tidak sesuai untuk menyisipkan chart.");
  }

  let worksheetXml = await worksheetFile.async("string");
  if (!worksheetXml.includes("</worksheet>")) {
    throw new Error("Elemen worksheet Excel tidak ditemukan.");
  }
  if (!worksheetXml.includes("xmlns:r=")) {
    worksheetXml = worksheetXml.replace(
      "<worksheet ",
      '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
    );
  }
  if (worksheetXml.includes("<drawing ")) {
    throw new Error("Worksheet Ringkasan sudah memiliki drawing.");
  }

  const worksheetRelsPath = "xl/worksheets/_rels/sheet1.xml.rels";
  const existingWorksheetRels = zip.file(worksheetRelsPath);
  let worksheetRelsXml = existingWorksheetRels
    ? await existingWorksheetRels.async("string")
    : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const relationshipIds = [...worksheetRelsXml.matchAll(/Id="rId(\d+)"/g)]
    .map(match => Number(match[1]));
  const drawingId = `rId${Math.max(0, ...relationshipIds) + 1}`;
  worksheetXml = worksheetXml.replace("</worksheet>", `<drawing r:id="${drawingId}"/></worksheet>`);
  worksheetRelsXml = appendRelationship(
    worksheetRelsXml,
    `<Relationship Id="${drawingId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>`
  );

  const drawingRelationships = charts.map((chart, index) =>
    `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${index + 1}.xml"/>`
  ).join("");
  const drawingRelsXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    drawingRelationships +
    '</Relationships>';
  let contentTypesXml = await contentTypesFile.async("string");
  if (!contentTypesXml.includes('PartName="/xl/drawings/drawing1.xml"')) {
    contentTypesXml = contentTypesXml.replace(
      "</Types>",
      '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'
    );
  }
  zip.file(worksheetPath, worksheetXml);
  zip.file(worksheetRelsPath, worksheetRelsXml);
  zip.file("xl/drawings/drawing1.xml", createDrawingXml(charts));
  zip.file("xl/drawings/_rels/drawing1.xml.rels", drawingRelsXml);
  charts.forEach((chart, index) => {
    const chartPath = `xl/charts/chart${index + 1}.xml`;
    zip.file(
      chartPath,
      createLineChartXml(
        chart.days,
        chart.sheetName,
        chart.valueColumn || 8,
        chart.dataStartRow || 2,
        chart.title
      )
    );
    contentTypesXml = contentTypesXml.replace(
      "</Types>",
      `<Override PartName="/${chartPath}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>`
    );
  });
  zip.file("[Content_Types].xml", contentTypesXml);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

export async function createBookkeepingWorkbookBuffer(report, outletName = "") {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CTI POS";
  workbook.created = new Date();
  addReportSheets(workbook, report, outletName);
  const buffer = await workbook.xlsx.writeBuffer();
  return injectLineCharts(buffer, [{
    days: report.days,
    sheetName: "Rekap Harian",
    valueColumn: hasReportRefunds(report) ? 9 : 8,
    dataStartRow: 2,
    anchorRow: 2
  }]);
}

export async function createMonthlyBookkeepingWorkbookBuffer(reports, outletName = "") {
  if (!Array.isArray(reports) || reports.length === 0) {
    throw new Error("Pilih setidaknya satu bulan untuk diekspor.");
  }
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CTI POS";
  workbook.created = new Date();
  const chartAnchorRows = addMonthlyReportSheets(workbook, reports, ExcelJS, outletName);
  const chartData = workbook.addWorksheet("Data Grafik");
  chartData.state = "hidden";
  chartData.addRow(["Tanggal", "Penjualan Bersih"]);
  const charts = reports.map((report, index) => {
    const dataStartRow = chartData.rowCount + 1;
    report.days.forEach(day => chartData.addRow([day.date, day.netSales]));
    const [year, month] = report.startDate.split("-").map(Number);
    const monthTitle = new Intl.DateTimeFormat("id-ID", {
      month: "long",
      year: "numeric",
      timeZone: "UTC"
    }).format(new Date(Date.UTC(year, month - 1, 1)));
    return {
      days: report.days,
      sheetName: "Data Grafik",
      valueColumn: 2,
      dataStartRow,
      anchorRow: chartAnchorRows[index],
      title: `Penjualan Bersih per Hari - ${monthTitle}`
    };
  });
  chartData.getColumn(1).width = 16;
  chartData.getColumn(2).width = 22;
  const buffer = await workbook.xlsx.writeBuffer();
  return injectLineCharts(buffer, charts);
}

function downloadWorkbookBuffer(buffer, filename) {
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
  URL.revokeObjectURL(url);
}

export async function downloadBookkeepingWorkbook(report, outletName = "") {
  const buffer = await createBookkeepingWorkbookBuffer(report, outletName);
  downloadWorkbookBuffer(
    buffer,
    `Pembukuan_Penjualan_${report.startDate}_${report.endDate}.xlsx`
  );
}

export async function downloadMonthlyBookkeepingWorkbook(reports, outletName = "") {
  const buffer = await createMonthlyBookkeepingWorkbookBuffer(reports, outletName);
  const firstMonth = reports[0].startDate.slice(0, 7);
  const lastMonth = reports[reports.length - 1].startDate.slice(0, 7);
  downloadWorkbookBuffer(
    buffer,
    `Pembukuan_Bulanan_${firstMonth}_${lastMonth}.xlsx`
  );
}

export { formatCurrency };
