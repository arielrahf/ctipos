<script setup>
import { computed, onMounted, ref, watch } from "vue";
import { Download, FileSpreadsheet } from "@lucide/vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { getOutletCurrencySymbol } from "../domain/currency.js";
import {
  buildBookkeepingSalesSummary,
  buildBookkeepingMonthlyReport,
  buildBookkeepingReport,
  buildBookkeepingSalesTypeRows,
  getBookkeepingDateRange,
  getBookkeepingMonthDateRange,
  getBookkeepingRefundTaxColumnTitles,
  getJakartaDate
} from "../domain/bookkeeping.js";
import {
  downloadBookkeepingWorkbook,
  downloadMonthlyBookkeepingWorkbook,
  formatCurrency
} from "../domain/bookkeepingExcel.js";
import { showToast } from "../domain/toast.js";
import DateRangePicker from "./DateRangePicker.vue";

const props = defineProps({
  outletName: { type: String, default: "" }
});
const today = getJakartaDate();
const fromDate = ref(today);
const toDate = ref(today);
const selectedRecap = ref("sales-summary");
const recapOptions = [
  { id: "sales-summary", label: "Ringkasan Penjualan" },
  { id: "sales-type", label: "Jenis Penjualan" },
  { id: "payments", label: "Metode Pembayaran" },
  { id: "item-nominal", label: "Penjualan Item" },
  { id: "menu-groups", label: "Penjualan per Kategori" },
  { id: "discounts", label: "Diskon" },
  { id: "taxes", label: "Pajak" },
  { id: "additional-fees", label: "Biaya Tambahan" },
  { id: "daily", label: "Rekap harian" },
  { id: "items", label: "Jumlah Item" }
];
const report = ref(buildBookkeepingReport([], [], today, today));
const loading = ref(false);
const exporting = ref(false);
const monthlyExportOpen = ref(false);
const monthlyExporting = ref(false);
const monthlyExportYear = ref(Number(today.slice(0, 4)));
const selectedMonths = ref([]);
const yearlyYear = ref(Number(today.slice(0, 4)));
const yearlySalesMode = ref("netSales");
const yearlyMonthlySales = ref([]);
const yearlyLoading = ref(false);
const yearlyError = ref("");
const errorMessage = ref("");
const statusMessage = ref("");
let requestVersion = 0;
let yearlyRequestVersion = 0;

watch(errorMessage, message => {
  if (message) showToast(translate(message));
});

const currentYear = Number(today.slice(0, 4));
const currentMonth = Number(today.slice(5, 7));
const monthOptions = computed(() => {
  const locale = language.value === "en" ? "en-US" : "id-ID";
  return Array.from({ length: 12 }, (_, index) => ({
    value: index + 1,
    shortLabel: new Intl.DateTimeFormat(locale, {
      month: "short",
      timeZone: "UTC"
    }).format(new Date(Date.UTC(2020, index, 1))),
    label: new Intl.DateTimeFormat(locale, {
      month: "long",
      timeZone: "UTC"
    }).format(new Date(Date.UTC(2020, index, 1)))
  }));
});
const yearOptions = Array.from(
  { length: currentYear - 1999 },
  (_, index) => currentYear - index
);
const availableMonths = computed(() => {
  if (
    !Number.isInteger(monthlyExportYear.value) ||
    monthlyExportYear.value < 2000 ||
    monthlyExportYear.value > currentYear
  ) return [];
  return monthlyExportYear.value === currentYear
    ? monthOptions.value.slice(0, currentMonth)
    : monthOptions.value;
});
const canExportMonthly = computed(() =>
  Number.isInteger(monthlyExportYear.value) &&
  monthlyExportYear.value >= 2000 &&
  monthlyExportYear.value <= currentYear &&
  selectedMonths.value.length > 0 &&
  !monthlyExporting.value
);
const yearlySalesLabel = computed(() =>
  translate(yearlySalesMode.value === "grossSales" ? "Penjualan kotor" : "Penjualan bersih")
);
const averageSalesPerItem = computed(() => {
  const netItemsSold = report.value.totals.quantitySold - report.value.totals.quantityRefunded;
  return netItemsSold > 0 ? report.value.totals.netSales / netItemsSold : null;
});
const totalItemSalesAmount = computed(() =>
  report.value.itemRows.reduce((total, item) => total + item.grossItemSalesAmount, 0)
);
const totalCategoryGrossSales = computed(() =>
  report.value.categorySalesRows.reduce((total, row) => total + row.grossSales, 0)
);
const totalCategoryNetItemsSold = computed(() =>
  report.value.categorySalesRows.reduce((total, row) => total + row.netItemsSold, 0)
);
const totalCategoryNetBeforeRefund = computed(() =>
  report.value.categorySalesRows.reduce((total, row) => total + row.netSalesBeforeRefund, 0)
);
const totalNetItemSalesBeforeRefundAmount = computed(() =>
  report.value.itemRows.reduce((total, item) => total + item.netItemSalesBeforeRefundAmount, 0)
);
const totalItemRefundTaxAmount = computed(() =>
  report.value.itemRows.reduce((total, item) => total + item.refundTaxAmount, 0)
);
const totalItemRefundTaxServiceAmount = computed(() =>
  report.value.itemRows.reduce((total, item) => total + item.refundTaxServiceAmount, 0)
);
const hasItemRefunds = computed(() =>
  report.value.itemRows.some(item => item.quantityRefunded > 0)
);
const hasRefunds = computed(() =>
  report.value.totals.quantityRefunded > 0 || report.value.totals.refundAmount > 0
);
const itemRefundTaxColumnTitles = computed(() =>
  getBookkeepingRefundTaxColumnTitles(report.value.taxColumns)
);
const hasPaymentRefunds = computed(() =>
  report.value.paymentRows.some(payment => Number(payment.refundAmount) > 0)
);
const taxRowsByDate = computed(() =>
  new Map(report.value.taxRows.map(row => [row.date, row]))
);
const paymentTotals = computed(() =>
  report.value.paymentRows.reduce((totals, payment) => ({
    grossAmount: totals.grossAmount + payment.grossAmount,
    netAmountBeforeRefund: totals.netAmountBeforeRefund + payment.netAmountBeforeRefund,
    refundAmount: totals.refundAmount + payment.refundAmount,
    netAmount: totals.netAmount + payment.netAmount
  }), {
    grossAmount: 0,
    netAmountBeforeRefund: 0,
    refundAmount: 0,
    netAmount: 0
  })
);
const salesTypeRows = computed(() =>
  buildBookkeepingSalesTypeRows(report.value.transactionRows)
);
const dailyDiscountRows = computed(() =>
  report.value.days.filter(day => day.discount !== 0)
);
const dailyAdditionalFeeRows = computed(() => {
  const amountsByDate = new Map(report.value.days.map(day => [day.date, 0]));
  report.value.transactionRows.forEach(transaction => {
    amountsByDate.set(
      transaction.date,
      (amountsByDate.get(transaction.date) || 0) + Number(transaction.additionalFee || 0)
    );
  });
  return report.value.days
    .map(day => ({ date: day.date, amount: amountsByDate.get(day.date) || 0 }))
    .filter(row => row.amount !== 0);
});
const totalAdditionalFee = computed(() =>
  dailyAdditionalFeeRows.value.reduce((total, row) => total + row.amount, 0)
);
const salesSummaryRows = computed(() =>
  buildBookkeepingSalesSummary(report.value)
);

const chart = computed(() => {
  const width = 760;
  const height = 280;
  const left = 84;
  const right = 22;
  const top = 18;
  const bottom = 38;
  const values = report.value.days.map(day => day.netSales);
  const minimum = Math.min(0, ...values);
  const maximum = Math.max(0, ...values);
  const span = maximum - minimum || 1;
  const points = report.value.days.map((day, index) => {
    const x = report.value.days.length <= 1
      ? (left + width - right) / 2
      : left + index / (report.value.days.length - 1) * (width - left - right);
    const y = top + (maximum - day.netSales) / span * (height - top - bottom);
    return { x, y, date: day.date, value: day.netSales };
  });
  const grid = [0, 1, 2, 3].map(index => {
    const value = maximum - index / 3 * span;
    return {
      y: top + index / 3 * (height - top - bottom),
      label: new Intl.NumberFormat(language.value === "en" ? "en-US" : "id-ID", {
        notation: "compact",
        maximumFractionDigits: 1
      }).format(value)
    };
  });
  const labelIndexes = new Set([
    0,
    Math.floor((points.length - 1) / 2),
    points.length - 1
  ]);
  return {
    points,
    pointString: points.map(point => `${point.x},${point.y}`).join(" "),
    grid,
    labels: points.filter((point, index) => labelIndexes.has(index)),
    width,
    height,
    left,
    right,
    top,
    bottom
  };
});

const yearlyChart = computed(() => {
  const width = 940;
  const height = 330;
  const left = 78;
  const right = 18;
  const top = 24;
  const bottom = 48;
  const values = yearlyMonthlySales.value.map(month => month[yearlySalesMode.value]);
  const minimum = Math.min(0, ...values);
  let maximum = Math.max(0, ...values);
  if (minimum === maximum) maximum = minimum + 1;
  const span = maximum - minimum;
  const plotHeight = height - top - bottom;
  const baseline = top + maximum / span * plotHeight;
  const step = (width - left - right) / 12;
  const barWidth = Math.min(38, step * 0.62);
  const bars = yearlyMonthlySales.value.map((month, index) => {
    const chartValue = month[yearlySalesMode.value];
    const valueY = top + (maximum - chartValue) / span * plotHeight;
    return {
      ...month,
      chartValue,
      x: left + index * step + (step - barWidth) / 2,
      y: Math.min(baseline, valueY),
      height: Math.max(0, Math.abs(baseline - valueY)),
      labelX: left + index * step + step / 2
    };
  });
  const grid = [0, 1, 2, 3].map(index => {
    const value = maximum - index / 3 * span;
    return {
      y: top + index / 3 * plotHeight,
      label: new Intl.NumberFormat(language.value === "en" ? "en-US" : "id-ID", {
        notation: "compact",
        maximumFractionDigits: 1
      }).format(value)
    };
  });
  return { width, height, left, right, top, bottom, bars, grid, baseline, barWidth };
});

function formatDate(value) {
  if (!value) return "—";
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(language.value === "en" ? "en-US" : "id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC"
  });
}

function handleDateRangeSelected(range) {
  fromDate.value = range.start;
  toDate.value = range.end;
  loadReport();
}

function formatCount(value) {
  return new Intl.NumberFormat(language.value === "en" ? "en-US" : "id-ID").format(Number(value) || 0);
}

async function fetchAllPages(buildQuery) {
  const pageSize = 500;
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await buildQuery()
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

async function fetchBookkeepingData(range) {
  return Promise.all([
    fetchAllPages(() => supabase
      .from("orders")
      .select("id, created_at, customer_name, order_type, total, subtotal, discount_amount, tax, additional_fee, payment_method_title, order_charges(id, charge_type, charge_title, amount), order_items(id, order_id, product_id, product_name, quantity, price, subtotal, discount_amount, notes, product:products(menu_group, category:categories(name, menu_group)))")
      .gte("created_at", range.start)
      .lt("created_at", range.end)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })),
    fetchAllPages(() => supabase
      .from("order_item_refunds")
      .select("order_item_id, quantity, amount, created_at, order_item:order_items!inner(id, order_id, product_id, product_name, quantity, price, subtotal, discount_amount, notes, product:products(menu_group, category:categories(name, menu_group)), order:orders!inner(id, created_at, customer_name, order_type, payment_method_title, subtotal, discount_amount, tax, additional_fee, order_charges(id, charge_type, charge_title, amount)))")
      .gte("created_at", range.start)
      .lt("created_at", range.end)
      .order("created_at", { ascending: true }))
  ]);
}

async function loadReport() {
  const request = ++requestVersion;
  loading.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const range = getBookkeepingDateRange(fromDate.value, toDate.value);
    const [orders, refunds] = await fetchBookkeepingData(range);
    if (request !== requestVersion) return;
    report.value = buildBookkeepingReport(orders, refunds, fromDate.value, toDate.value);
    statusMessage.value = `${formatCount(orders.length)} transaksi dan ${formatCount(refunds.length)} refund dimuat.`;
  } catch (error) {
    if (request !== requestVersion) return;
    console.error("Gagal memuat pembukuan penjualan:", error);
    errorMessage.value = `Pembukuan gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    if (request === requestVersion) loading.value = false;
  }
}

async function loadYearlyReport() {
  const request = ++yearlyRequestVersion;
  yearlyLoading.value = true;
  yearlyError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const year = Number(yearlyYear.value);
    const yearRange = getBookkeepingMonthDateRange(year, 1);
    const yearEnd = getBookkeepingMonthDateRange(year, 12);
    const range = getBookkeepingDateRange(yearRange.startDate, yearEnd.endDate);
    const [orders, refunds] = await fetchBookkeepingData(range);
    if (request !== yearlyRequestVersion) return;
    const annualReport = buildBookkeepingReport(
      orders,
      refunds,
      yearRange.startDate,
      yearEnd.endDate
    );
    const monthlyTotals = new Map(monthOptions.value.map(month => [
      month.value,
      { grossSales: 0, netSales: 0 }
    ]));
    annualReport.days.forEach(day => {
      const month = Number(day.date.slice(5, 7));
      const totals = monthlyTotals.get(month);
      totals.grossSales += day.grossSales;
      totals.netSales += day.netSales;
    });
    yearlyMonthlySales.value = monthOptions.value.map(month => {
      return {
        ...month,
        ...monthlyTotals.get(month.value)
      };
    });
  } catch (error) {
    if (request !== yearlyRequestVersion) return;
    console.error("Gagal memuat tren pembukuan tahunan:", error);
    yearlyError.value = `Grafik tahunan gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    if (request === yearlyRequestVersion) yearlyLoading.value = false;
  }
}

function updateSelectedMonthsForYear() {
  selectedMonths.value = availableMonths.value.map(month => month.value);
}

function openMonthlyExport() {
  monthlyExportYear.value = currentYear;
  updateSelectedMonthsForYear();
  errorMessage.value = "";
  monthlyExportOpen.value = true;
}

function closeMonthlyExport() {
  if (!monthlyExporting.value) monthlyExportOpen.value = false;
}

async function exportMonthlyReport() {
  if (!canExportMonthly.value) return;
  monthlyExporting.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const months = [...selectedMonths.value].sort((left, right) => left - right);
    const monthRanges = months.map(month => ({
      month,
      ...getBookkeepingMonthDateRange(monthlyExportYear.value, month)
    }));
    const queryRange = getBookkeepingDateRange(
      monthRanges[0].startDate,
      monthRanges[monthRanges.length - 1].endDate
    );
    const [orders, refunds] = await fetchBookkeepingData(queryRange);
    const reports = monthRanges.map(({ month }) =>
      buildBookkeepingMonthlyReport(
        orders,
        refunds,
        monthlyExportYear.value,
        month
      )
    );
    await downloadMonthlyBookkeepingWorkbook(reports, props.outletName);
    statusMessage.value = `${reports.length} bulan berhasil diekspor dalam satu file Excel.`;
    monthlyExportOpen.value = false;
  } catch (error) {
    console.error("Ekspor pembukuan bulanan gagal:", error);
    errorMessage.value = `Ekspor laporan bulanan gagal: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    monthlyExporting.value = false;
  }
}

async function exportReport() {
  exporting.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    await downloadBookkeepingWorkbook(report.value, props.outletName);
    statusMessage.value = "File Excel berhasil diekspor dengan rekap, rincian transaksi, dan line chart.";
  } catch (error) {
    console.error("Ekspor pembukuan Excel gagal:", error);
    errorMessage.value = `Ekspor Excel gagal: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    exporting.value = false;
  }
}

onMounted(() => {
  loadReport();
  loadYearlyReport();
});
</script>

<template>
  <section class="page-section bookkeeping-page">
    <div class="section-heading bookkeeping-heading">
      <div>
        <p class="eyebrow">{{ translate("LAPORAN ADMIN") }}</p>
        <h1>{{ translate("Pembukuan") }}</h1>
        <p class="muted">{{ translate("Rekap penjualan, refund, dan jumlah item berdasarkan tanggal transaksi.") }}</p>
      </div>
    </div>

    <Transition name="bookkeeping-modal">
      <div
        v-if="monthlyExportOpen"
        class="bookkeeping-modal-backdrop"
        @click.self="closeMonthlyExport"
      >
        <form
          class="bookkeeping-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bookkeeping-monthly-title"
          @submit.prevent="exportMonthlyReport"
        >
          <header class="bookkeeping-modal-heading">
            <div>
              <h2 id="bookkeeping-monthly-title">{{ translate("Export Laporan Bulanan") }}</h2>
              <p>{{ translate("Pilih tahun dan bulan. Setiap bulan akan disusun berurutan ke bawah dalam satu file Excel.") }}</p>
            </div>
            <button type="button" :aria-label="translate('Tutup')" :disabled="monthlyExporting" @click="closeMonthlyExport">×</button>
          </header>
          <label class="bookkeeping-year-picker">
            <span>{{ translate("Tahun") }}</span>
            <input
              v-model.number="monthlyExportYear"
              type="number"
              min="2000"
              :max="currentYear"
              required
              @change="updateSelectedMonthsForYear"
            />
          </label>
          <fieldset class="bookkeeping-month-picker">
            <legend>{{ translate("Pilih bulan") }}</legend>
            <label
              v-for="month in monthOptions"
              :key="month.value"
              :class="{ 'bookkeeping-month-disabled': !availableMonths.some(item => item.value === month.value) }"
            >
              <input
                v-model="selectedMonths"
                type="checkbox"
                :value="month.value"
                :disabled="!availableMonths.some(item => item.value === month.value) || monthlyExporting"
              />
              <span>{{ month.label }}</span>
            </label>
          </fieldset>
          <p v-if="errorMessage" class="bookkeeping-message bookkeeping-error" role="alert">
            {{ translate(errorMessage) }}
          </p>
          <footer class="bookkeeping-modal-actions">
            <button type="button" class="bookkeeping-cancel" :disabled="monthlyExporting" @click="closeMonthlyExport">
              {{ translate("Batal") }}
            </button>
            <button type="submit" class="primary-button bookkeeping-monthly-submit" :disabled="!canExportMonthly">
              {{ monthlyExporting ? translate("Membuat Excel...") : `${translate("Export")} ${selectedMonths.length} ${translate("Bulan")}` }}
            </button>
          </footer>
        </form>
      </div>
    </Transition>

    <div class="bookkeeping-toolbar">
      <div class="card bookkeeping-filter">
        <DateRangePicker
          :start-date="fromDate"
          :end-date="toDate"
          :loading="loading"
          @select="handleDateRangeSelected"
        />
      </div>
      <div class="bookkeeping-export-actions">
        <button
          type="button"
          class="primary-button bookkeeping-export"
          :disabled="loading || exporting"
          @click="exportReport"
        >
          <FileSpreadsheet class="bookkeeping-action-icon" aria-hidden="true" />
          {{ exporting ? translate("Membuat Excel...") : translate("Export Excel") }}
        </button>
        <button
          type="button"
          class="bookkeeping-monthly-trigger"
          :disabled="loading || exporting || monthlyExporting"
          @click="openMonthlyExport"
        >
          <Download class="bookkeeping-action-icon" aria-hidden="true" />
          {{ translate("Export Laporan Bulanan") }}
        </button>
      </div>
    </div>

    <nav class="bookkeeping-recap-nav" :aria-label="translate('Pilih jenis rekap')">
      <button
        v-for="recap in recapOptions"
        :key="recap.id"
        type="button"
        class="bookkeeping-recap-tab"
        :aria-pressed="selectedRecap === recap.id"
        @click="selectedRecap = recap.id"
      >
        {{ translate(recap.label) }}
      </button>
    </nav>

    <p v-if="errorMessage" class="bookkeeping-message bookkeeping-error" role="alert">
      {{ translate(errorMessage) }}
    </p>
    <p v-else-if="statusMessage" class="bookkeeping-message" role="status">
      {{ translate(statusMessage) }}
    </p>

    <Transition name="bookkeeping-recap" mode="out-in">
      <div
        :key="selectedRecap"
        class="bookkeeping-recap-view"
      >
    <template v-if="selectedRecap === 'sales-summary'">
    <section class="card bookkeeping-card bookkeeping-sales-summary">
      <div class="bookkeeping-card-heading bookkeeping-summary-heading">
        <div>
          <h2>{{ translate("Ringkasan Penjualan") }}</h2>
          <p>{{ translate("Ringkasan penjualan untuk rentang tanggal yang dipilih.") }}</p>
        </div>
      </div>
      <dl class="bookkeeping-sales-summary-list">
        <div
          v-for="row in salesSummaryRows"
          :key="row.label"
          :class="{
            'bookkeeping-sales-summary-emphasis': row.emphasis,
            'bookkeeping-sales-summary-tax-refund': row.refundChargeType
          }"
        >
          <dt>
            {{ row.refundChargeType
              ? `${translate(row.refundChargeType === 'tax' ? 'Pajak refund' : 'Biaya tambahan refund')} · ${translate(row.label)}`
              : translate(row.label) }}
          </dt>
          <dd>{{ formatCurrency(row.amount) }}</dd>
        </div>
      </dl>
    </section>

    <div class="bookkeeping-stats">
      <article class="card bookkeeping-stat">
        <small>{{ translate("Transaksi") }}</small>
        <strong>{{ formatCount(report.totals.orderCount) }}</strong>
      </article>
      <article class="card bookkeeping-stat">
        <small>{{ translate("Item bersih terjual") }}</small>
        <strong>{{ formatCount(report.totals.quantitySold - report.totals.quantityRefunded) }}</strong>
      </article>
      <article class="card bookkeeping-stat">
        <small>{{ translate("Item refund") }}</small>
        <strong>{{ formatCount(report.totals.quantityRefunded) }}</strong>
      </article>
      <article class="card bookkeeping-stat">
        <small>{{ translate("Penjualan kotor") }}</small>
        <strong>{{ formatCurrency(report.totals.grossSales) }}</strong>
      </article>
      <article class="card bookkeeping-stat">
        <small>{{ translate("Diskon/Promo") }}</small>
        <strong>{{ formatCurrency(report.totals.discount) }}</strong>
      </article>
      <article
        v-for="(taxColumn, index) in report.taxColumns"
        :key="taxColumn.key"
        class="card bookkeeping-stat"
      >
        <small>{{ taxColumn.title }}{{ hasRefunds ? ` ${translate('setelah refund')}` : "" }}</small>
        <strong>{{ formatCurrency(report.taxTotals[index]) }}</strong>
      </article>
      <article v-if="hasRefunds" class="card bookkeeping-stat">
        <small>{{ translate("Penjualan bersih sebelum refund") }}</small>
        <strong>{{ formatCurrency(report.totals.netSalesBeforeRefund) }}</strong>
      </article>
      <article class="card bookkeeping-stat">
        <small>{{ translate("Nominal refund") }}</small>
        <strong>{{ formatCurrency(report.totals.refundAmount) }}</strong>
      </article>
      <article class="card bookkeeping-stat">
        <small>{{ translate("Penjualan bersih") }}</small>
        <strong>{{ formatCurrency(report.totals.netSales) }}</strong>
      </article>
      <article class="card bookkeeping-stat">
        <small>{{ translate("Rata-rata penjualan per menu") }}</small>
        <strong>{{ averageSalesPerItem === null ? "—" : formatCurrency(averageSalesPerItem) }}</strong>
      </article>
    </div>

    <section class="card bookkeeping-card">
      <div class="bookkeeping-card-heading bookkeeping-yearly-heading">
        <div>
          <h2>{{ yearlySalesLabel }} {{ translate("per bulan") }}</h2>
          <p>{{ translate("Perbandingan") }} {{ yearlySalesLabel.toLocaleLowerCase(language === "en" ? "en-US" : "id-ID") }} {{ translate("tiap bulan pada tahun yang dipilih.") }}</p>
        </div>
        <div class="bookkeeping-yearly-controls">
          <label class="bookkeeping-year-picker">
            <span>{{ translate("Jenis penjualan") }}</span>
            <select v-model="yearlySalesMode">
              <option value="netSales">{{ translate("Bersih") }}</option>
              <option value="grossSales">{{ translate("Kotor") }}</option>
            </select>
          </label>
          <label class="bookkeeping-year-picker">
            <span>{{ translate("Tahun") }}</span>
            <select v-model.number="yearlyYear" :disabled="yearlyLoading" @change="loadYearlyReport">
              <option v-for="year in yearOptions" :key="year" :value="year">{{ year }}</option>
            </select>
          </label>
        </div>
      </div>
      <p v-if="yearlyError" class="bookkeeping-message bookkeeping-error" role="alert">
        {{ translate(yearlyError) }}
      </p>
      <p v-else-if="yearlyLoading" class="bookkeeping-message" role="status">
        {{ translate("Memuat rekap bulanan tahun") }} {{ yearlyYear }}...
      </p>
      <template v-else>
        <div class="bookkeeping-chart-wrap">
          <svg
            class="bookkeeping-chart bookkeeping-yearly-chart"
            :viewBox="`0 0 ${yearlyChart.width} ${yearlyChart.height}`"
            role="img"
            :aria-label="`${translate('Grafik')} ${yearlySalesLabel.toLocaleLowerCase(language === 'en' ? 'en-US' : 'id-ID')} ${translate('per bulan tahun')} ${yearlyYear}`"
          >
            <g v-for="line in yearlyChart.grid" :key="line.y">
              <line
                :x1="yearlyChart.left"
                :x2="yearlyChart.width - yearlyChart.right"
                :y1="line.y"
                :y2="line.y"
                class="bookkeeping-chart-grid"
              />
              <text x="0" :y="line.y + 4" class="bookkeeping-chart-axis">
                {{ getOutletCurrencySymbol() }} {{ line.label }}
              </text>
            </g>
            <line
              :x1="yearlyChart.left"
              :x2="yearlyChart.width - yearlyChart.right"
              :y1="yearlyChart.baseline"
              :y2="yearlyChart.baseline"
              class="bookkeeping-yearly-baseline"
            />
            <rect
              v-for="bar in yearlyChart.bars"
              :key="bar.value"
              :x="bar.x"
              :y="bar.y"
              :width="yearlyChart.barWidth"
              :height="bar.height"
              :class="[
                'bookkeeping-yearly-bar',
                { 'bookkeeping-yearly-bar-negative': bar.chartValue < 0 }
              ]"
              rx="4"
            >
              <title>{{ bar.label }} {{ yearlyYear }}: {{ formatCurrency(bar.chartValue) }}</title>
            </rect>
            <text
              v-for="bar in yearlyChart.bars"
              :key="`month-${bar.value}`"
              :x="bar.labelX"
              :y="yearlyChart.height - 14"
              text-anchor="middle"
              class="bookkeeping-chart-axis bookkeeping-yearly-month-label"
            >
              {{ bar.shortLabel }}
            </text>
          </svg>
        </div>
        <div class="bookkeeping-monthly-sales-grid">
          <div v-for="month in yearlyMonthlySales" :key="month.value">
            <span>{{ month.label }}</span>
            <strong>{{ formatCurrency(month[yearlySalesMode]) }}</strong>
          </div>
        </div>
      </template>
    </section>

    <section class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Tren penjualan bersih") }}</h2>
          <p>{{ translate("Line chart harian untuk rentang") }} {{ formatDate(report.startDate) }} – {{ formatDate(report.endDate) }}.</p>
        </div>
      </div>
      <div class="bookkeeping-chart-wrap">
        <svg
          class="bookkeeping-chart"
          :viewBox="`0 0 ${chart.width} ${chart.height}`"
          role="img"
          :aria-label="translate('Line chart penjualan bersih per hari')"
        >
          <g v-for="line in chart.grid" :key="line.y">
            <line
              :x1="chart.left"
              :x2="chart.width - chart.right"
              :y1="line.y"
              :y2="line.y"
              class="bookkeeping-chart-grid"
            />
            <text x="0" :y="line.y + 4" class="bookkeeping-chart-axis">
              {{ getOutletCurrencySymbol() }} {{ line.label }}
            </text>
          </g>
          <polyline
            :points="chart.pointString"
            fill="none"
            class="bookkeeping-chart-line"
          />
          <circle
            v-for="point in chart.points"
            :key="point.date"
            :cx="point.x"
            :cy="point.y"
            r="3.5"
            class="bookkeeping-chart-point"
          >
            <title>{{ formatDate(point.date) }}: {{ formatCurrency(point.value) }}</title>
          </circle>
          <text
            v-for="point in chart.labels"
            :key="`label-${point.date}`"
            :x="point.x"
            :y="chart.height - 8"
            text-anchor="middle"
            class="bookkeeping-chart-axis"
          >
            {{ formatDate(point.date) }}
          </text>
        </svg>
      </div>
    </section>
    </template>

    <section v-if="selectedRecap === 'sales-type'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Jenis Penjualan") }}</h2>
          <p>{{ translate("Penjualan dikelompokkan berdasarkan jenis pesanan.") }}</p>
        </div>
      </div>
      <div class="bookkeeping-table-wrap">
        <table class="bookkeeping-table">
          <thead>
            <tr>
              <th>{{ translate("Jenis pesanan") }}</th>
              <th>{{ translate("Transaksi") }}</th>
              <th>{{ translate("Penjualan Kotor") }}</th>
              <th>{{ translate("Diskon/Promo") }}</th>
              <th>{{ translate("Refund") }}</th>
              <th>{{ translate("Penjualan Bersih") }}</th>
              <th>{{ translate("Total Terkumpul") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in salesTypeRows" :key="row.title">
              <td>{{ translate(row.title) }}</td>
              <td>{{ formatCount(row.orderCount) }}</td>
              <td>{{ formatCurrency(row.grossSales) }}</td>
              <td>{{ formatCurrency(row.discount) }}</td>
              <td>{{ formatCurrency(row.refundAmount) }}</td>
              <td>{{ formatCurrency(row.netSales) }}</td>
              <td>{{ formatCurrency(row.totalAmount) }}</td>
            </tr>
            <tr v-if="!salesTypeRows.length">
              <td colspan="7" class="bookkeeping-empty">{{ translate("Tidak ada transaksi pada rentang tanggal ini.") }}</td>
            </tr>
          </tbody>
          <tfoot v-if="salesTypeRows.length">
            <tr>
              <th>{{ translate("Total") }}:</th>
              <th>{{ formatCount(salesTypeRows.reduce((total, row) => total + row.orderCount, 0)) }}</th>
              <th>{{ formatCurrency(salesTypeRows.reduce((total, row) => total + row.grossSales, 0)) }}</th>
              <th>{{ formatCurrency(salesTypeRows.reduce((total, row) => total + row.discount, 0)) }}</th>
              <th>{{ formatCurrency(salesTypeRows.reduce((total, row) => total + row.refundAmount, 0)) }}</th>
              <th>{{ formatCurrency(salesTypeRows.reduce((total, row) => total + row.netSales, 0)) }}</th>
              <th>{{ formatCurrency(salesTypeRows.reduce((total, row) => total + row.totalAmount, 0)) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <section v-if="selectedRecap === 'discounts'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Diskon") }}</h2>
          <p>{{ translate("Total diskon dan promo pada tanggal transaksi.") }}</p>
        </div>
      </div>
      <div class="bookkeeping-table-wrap">
        <table class="bookkeeping-table">
          <thead>
            <tr>
              <th>{{ translate("Tanggal") }}</th>
              <th>{{ translate("Diskon/Promo") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in dailyDiscountRows" :key="row.date">
              <td>{{ formatDate(row.date) }}</td>
              <td>{{ formatCurrency(row.discount) }}</td>
            </tr>
            <tr v-if="!dailyDiscountRows.length">
              <td colspan="2" class="bookkeeping-empty">{{ translate("Tidak ada diskon pada rentang tanggal ini.") }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th>{{ translate("Total") }}:</th>
              <th>{{ formatCurrency(report.totals.discount) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <section v-if="selectedRecap === 'additional-fees'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Biaya Tambahan") }}</h2>
          <p>{{ translate("Biaya tambahan bersih; pengembalian biaya mengikuti tanggal refund.") }}</p>
        </div>
      </div>
      <div class="bookkeeping-table-wrap">
        <table class="bookkeeping-table">
          <thead>
            <tr>
              <th>{{ translate("Tanggal") }}</th>
              <th>{{ translate("Biaya Tambahan") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in dailyAdditionalFeeRows" :key="row.date">
              <td>{{ formatDate(row.date) }}</td>
              <td>{{ formatCurrency(row.amount) }}</td>
            </tr>
            <tr v-if="!dailyAdditionalFeeRows.length">
              <td colspan="2" class="bookkeeping-empty">{{ translate("Tidak ada biaya tambahan pada rentang tanggal ini.") }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th>{{ translate("Total") }}:</th>
              <th>{{ formatCurrency(totalAdditionalFee) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <section v-if="selectedRecap === 'menu-groups'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Rekap Kategori") }}</h2>
          <p>{{ translate("Penjualan kotor termasuk pajak; penjualan bersih dan refund tidak termasuk pajak.") }}</p>
        </div>
      </div>
      <div
        class="bookkeeping-table-wrap"
        :class="{ 'bookkeeping-table-wrap--scroll': report.categorySalesRows.length > 10 }"
      >
        <table class="bookkeeping-table">
          <thead>
            <tr>
              <th>{{ translate("Kelompok Menu") }}</th>
              <th>{{ translate("Item bersih terjual") }}</th>
              <th>{{ translate("Penjualan Kotor") }}</th>
              <th
                v-for="taxColumn in report.taxColumns"
                :key="taxColumn.key"
              >
                {{ taxColumn.title }}{{ hasRefunds ? ` (${translate('setelah refund')})` : "" }}
              </th>
              <th v-if="hasRefunds">{{ translate("Nominal Bersih Sebelum Refund") }}</th>
              <th>{{ translate("Nominal Refund Bersih") }}</th>
              <th>{{ translate("Penjualan Bersih (tanpa pajak)") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in report.categorySalesRows" :key="row.menuGroup">
              <td>{{ row.menuGroup }}</td>
              <td>{{ row.netItemsSold }}</td>
              <td>{{ formatCurrency(row.grossSales) }}</td>
              <td
                v-for="(taxColumn, index) in report.taxColumns"
                :key="taxColumn.key"
              >
                {{ formatCurrency(row.taxAmounts?.[index] || 0) }}
              </td>
              <td v-if="hasRefunds">{{ formatCurrency(row.netSalesBeforeRefund) }}</td>
              <td>{{ formatCurrency(row.refundAmount) }}</td>
              <td>{{ formatCurrency(row.netSales) }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th>{{ translate("Total") }}:</th>
              <th>{{ totalCategoryNetItemsSold }}</th>
              <th>{{ formatCurrency(totalCategoryGrossSales) }}</th>
              <th v-for="(taxColumn, index) in report.taxColumns" :key="taxColumn.key">
                {{ formatCurrency(report.taxTotals[index]) }}
              </th>
              <th v-if="hasRefunds">{{ formatCurrency(totalCategoryNetBeforeRefund) }}</th>
              <th>{{ formatCurrency(totalItemRefundAmount) }}</th>
              <th>{{ formatCurrency(totalNetItemSalesAmount) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <section v-if="selectedRecap === 'items'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Rekap item") }}</h2>
          <p>{{ translate("SKU belum disimpan di katalog POS, sehingga ditampilkan sebagai “—”. Penjualan juga belum dipisahkan antara a la carte dan bundle.") }}</p>
        </div>
      </div>
      <div
        class="bookkeeping-table-wrap"
        :class="{ 'bookkeeping-table-wrap--scroll': report.itemRows.length > 10 }"
      >
        <table class="bookkeeping-table">
          <thead>
            <tr>
              <th>{{ translate("Nama Barang") }}</th><th>SKU</th><th>{{ translate("Kategori") }}</th>
              <th>{{ translate("Qty Terjual") }}</th><th>{{ translate("Qty Refund") }}</th><th>{{ translate("Qty Bersih") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in report.itemRows" :key="item.id || item.name">
              <td>{{ item.name }}</td>
              <td>{{ item.sku || "—" }}</td>
              <td>{{ item.category }}</td>
              <td>{{ formatCount(item.quantitySold) }}</td>
              <td>{{ formatCount(item.quantityRefunded) }}</td>
              <td>{{ formatCount(item.netQuantity) }}</td>
            </tr>
            <tr v-if="!report.itemRows.length">
              <td colspan="6" class="bookkeeping-empty">{{ translate("Tidak ada item pada rentang tanggal ini.") }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th colspan="3">{{ translate("Total") }}:</th>
              <th>{{ formatCount(report.totals.quantitySold) }}</th>
              <th>{{ formatCount(report.totals.quantityRefunded) }}</th>
              <th>{{ formatCount(report.totals.quantitySold - report.totals.quantityRefunded) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <section v-if="selectedRecap === 'item-nominal'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Rekap nominal per item") }}</h2>
          <p>{{ translate("Penjualan kotor sebelum diskon dan termasuk pajak; penjualan dan refund bersih tidak mencakup pajak.") }}</p>
        </div>
      </div>
      <div
        class="bookkeeping-table-wrap"
        :class="{ 'bookkeeping-table-wrap--scroll': report.itemRows.length > 10 }"
      >
        <table class="bookkeeping-table bookkeeping-nominal-table">
          <thead>
            <tr>
              <th>{{ translate("Nama Barang") }}</th><th>{{ translate("Kategori") }}</th><th>{{ translate("Qty Terjual") }}</th><th>{{ translate("Qty Refund") }}</th>
              <th>{{ translate("Qty Bersih") }}</th><th>{{ translate("Penjualan Item Kotor") }}</th>
              <th
                v-for="taxColumn in report.taxColumns"
                :key="taxColumn.key"
              >
                {{ taxColumn.title }}{{ hasRefunds ? ` (${translate('setelah refund')})` : "" }}
              </th>
              <th v-if="hasRefunds">{{ translate("Nominal Bersih Sebelum Refund") }}</th>
              <th>{{ translate("Nominal Refund Bersih") }}</th>
              <th v-if="hasItemRefunds">{{ itemRefundTaxColumnTitles.tax }}</th>
              <th v-if="hasItemRefunds">{{ itemRefundTaxColumnTitles.additionalFee }}</th>
              <th>{{ translate("Penjualan Item Bersih") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in report.itemRows" :key="item.id || item.name">
              <td>{{ item.name }}</td>
              <td>{{ item.category }}</td>
              <td>{{ formatCount(item.quantitySold) }}</td>
              <td>{{ formatCount(item.quantityRefunded) }}</td>
              <td>{{ formatCount(item.netQuantity) }}</td>
              <td>{{ formatCurrency(item.grossItemSalesAmount) }}</td>
              <td
                v-for="(taxColumn, index) in report.taxColumns"
                :key="taxColumn.key"
              >
                {{ formatCurrency(item.taxAmounts?.[index] || 0) }}
              </td>
              <td v-if="hasRefunds">{{ formatCurrency(item.netItemSalesBeforeRefundAmount) }}</td>
              <td>{{ formatCurrency(item.refundAmount) }}</td>
              <td v-if="hasItemRefunds">{{ formatCurrency(item.refundTaxAmount) }}</td>
              <td v-if="hasItemRefunds">{{ formatCurrency(item.refundTaxServiceAmount) }}</td>
              <td>{{ formatCurrency(item.netItemSalesAmount) }}</td>
            </tr>
            <tr v-if="!report.itemRows.length">
              <td :colspan="8 + report.taxColumns.length + (hasRefunds ? 1 : 0) + (hasItemRefunds ? 2 : 0)" class="bookkeeping-empty">
                {{ translate("Tidak ada nominal pada rentang tanggal ini.") }}
              </td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th colspan="2">{{ translate("Total") }}:</th>
              <th>{{ formatCount(report.totals.quantitySold) }}</th>
              <th>{{ formatCount(report.totals.quantityRefunded) }}</th>
              <th>{{ formatCount(report.totals.quantitySold - report.totals.quantityRefunded) }}</th>
              <th>{{ formatCurrency(totalItemSalesAmount) }}</th>
              <th v-for="(taxColumn, index) in report.taxColumns" :key="taxColumn.key">
                {{ formatCurrency(report.taxTotals[index]) }}
              </th>
              <th v-if="hasRefunds">{{ formatCurrency(totalNetItemSalesBeforeRefundAmount) }}</th>
              <th>{{ formatCurrency(totalItemRefundAmount) }}</th>
              <th v-if="hasItemRefunds">{{ formatCurrency(totalItemRefundTaxAmount) }}</th>
              <th v-if="hasItemRefunds">{{ formatCurrency(totalItemRefundTaxServiceAmount) }}</th>
              <th>{{ formatCurrency(totalNetItemSalesAmount) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <section v-if="selectedRecap === 'daily'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Rekap harian") }}</h2>
          <p>{{ translate("Refund dihitung pada tanggal refund diproses.") }}</p>
        </div>
      </div>
      <div
        class="bookkeeping-table-wrap"
        :class="{ 'bookkeeping-table-wrap--scroll': report.days.length > 10 }"
      >
        <table class="bookkeeping-table bookkeeping-daily-table">
          <thead>
            <tr>
              <th>{{ translate("Tanggal") }}</th><th>{{ translate("Transaksi") }}</th><th>{{ translate("Qty Terjual") }}</th><th>{{ translate("Qty Refund") }}</th>
              <th>{{ translate("Penjualan Kotor") }}</th>
              <th
                v-for="taxColumn in report.taxColumns"
                :key="taxColumn.key"
              >
                {{ taxColumn.title }}{{ hasRefunds ? ` (${translate('setelah refund')})` : "" }}
              </th>
              <th>{{ translate("Diskon/Promo") }}</th>
              <th v-if="hasRefunds">{{ translate("Nominal Bersih Sebelum Refund") }}</th><th>{{ translate("Refund") }}</th>
              <th v-if="hasPaymentRefunds">{{ translate("Penjualan − Refund") }}</th>
              <th>{{ translate("Penjualan Bersih") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="day in report.days" :key="day.date">
              <td>{{ formatDate(day.date) }}</td>
              <td>{{ formatCount(day.orderCount) }}</td>
              <td>{{ formatCount(day.quantitySold) }}</td>
              <td>{{ formatCount(day.quantityRefunded) }}</td>
              <td>{{ formatCurrency(day.grossSales) }}</td>
              <td
                v-for="(taxColumn, index) in report.taxColumns"
                :key="taxColumn.key"
              >
                {{ formatCurrency(taxRowsByDate.get(day.date)?.amounts[index] || 0) }}
              </td>
              <td>{{ formatCurrency(day.discount) }}</td>
              <td v-if="hasRefunds">{{ formatCurrency(day.netSalesBeforeRefund) }}</td>
              <td>{{ formatCurrency(day.refundAmount) }}</td>
              <td v-if="hasPaymentRefunds">
                {{ formatCurrency(day.grossSales - day.refundAmount) }}
              </td>
              <td>{{ formatCurrency(day.netSales) }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th>{{ translate("Total") }}:</th>
              <th>{{ formatCount(report.totals.orderCount) }}</th>
              <th>{{ formatCount(report.totals.quantitySold) }}</th>
              <th>{{ formatCount(report.totals.quantityRefunded) }}</th>
              <th>{{ formatCurrency(report.totals.grossSales) }}</th>
              <th v-for="(taxColumn, index) in report.taxColumns" :key="taxColumn.key">
                {{ formatCurrency(report.taxTotals[index]) }}
              </th>
              <th>{{ formatCurrency(report.totals.discount) }}</th>
              <th v-if="hasRefunds">{{ formatCurrency(report.totals.netSalesBeforeRefund) }}</th>
              <th>{{ formatCurrency(report.totals.refundAmount) }}</th>
              <th v-if="hasPaymentRefunds">
                {{ formatCurrency(report.totals.grossSales - report.totals.refundAmount) }}
              </th>
              <th>{{ formatCurrency(report.totals.netSales) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <section v-if="selectedRecap === 'payments'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Rekap pembayaran") }}</h2>
          <p>{{ translate("Penjualan bersih sudah dikurangi refund, pajak, dan Tax Service.") }}</p>
        </div>
      </div>
      <div
        class="bookkeeping-table-wrap"
        :class="{ 'bookkeeping-table-wrap--scroll': report.paymentRows.length > 10 }"
      >
        <table class="bookkeeping-table">
          <thead>
            <tr>
              <th>{{ translate("Metode Pembayaran") }}</th>
              <th>{{ translate("Penjualan Kotor") }}</th>
              <th
                v-for="taxColumn in report.taxColumns"
                :key="taxColumn.key"
              >
                {{ taxColumn.title }}{{ hasRefunds ? ` (${translate('setelah refund')})` : "" }}
              </th>
              <th v-if="hasRefunds">{{ translate("Nominal Bersih Sebelum Refund") }}</th>
              <th>{{ translate("Refund") }}</th>
              <th v-if="hasPaymentRefunds">{{ translate("Penjualan − Refund") }}</th>
              <th>{{ translate("Bersih") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="payment in report.paymentRows" :key="payment.title">
              <td>{{ payment.title }}</td>
              <td>{{ formatCurrency(payment.grossAmount) }}</td>
              <td
                v-for="(taxColumn, index) in report.taxColumns"
                :key="taxColumn.key"
              >
                {{ formatCurrency(payment.taxAmounts?.[index] || 0) }}
              </td>
              <td v-if="hasRefunds">{{ formatCurrency(payment.netAmountBeforeRefund) }}</td>
              <td>{{ formatCurrency(payment.refundAmount) }}</td>
              <td v-if="hasPaymentRefunds">
                {{ formatCurrency(payment.grossAmount - payment.refundAmount) }}
              </td>
              <td>{{ formatCurrency(payment.netAmount) }}</td>
            </tr>
            <tr v-if="!report.paymentRows.length">
              <td :colspan="report.taxColumns.length + (hasRefunds ? 1 : 0) + (hasPaymentRefunds ? 1 : 0) + 4" class="bookkeeping-empty">
                {{ translate("Tidak ada transaksi pada rentang tanggal ini.") }}
              </td>
            </tr>
          </tbody>
          <tfoot v-if="report.paymentRows.length">
            <tr>
              <th>{{ translate("Total") }}</th>
              <th>{{ formatCurrency(paymentTotals.grossAmount) }}</th>
              <th v-for="(taxColumn, index) in report.taxColumns" :key="taxColumn.key">
                {{ formatCurrency(report.taxTotals[index]) }}
              </th>
              <th v-if="hasRefunds">{{ formatCurrency(paymentTotals.netAmountBeforeRefund) }}</th>
              <th>{{ formatCurrency(paymentTotals.refundAmount) }}</th>
              <th v-if="hasPaymentRefunds">
                {{ formatCurrency(paymentTotals.grossAmount - paymentTotals.refundAmount) }}
              </th>
              <th>{{ formatCurrency(paymentTotals.netAmount) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>

    <section v-if="selectedRecap === 'taxes'" class="card bookkeeping-card">
      <div class="bookkeeping-card-heading">
        <div>
          <h2>{{ translate("Rekap pajak") }}</h2>
          <p>{{ translate("Rincian tiap pajak dan Tax Service sebelum dan setelah refund.") }}</p>
        </div>
      </div>
      <div
        v-if="report.taxColumns.length"
        class="bookkeeping-table-wrap"
        :class="{ 'bookkeeping-table-wrap--scroll': report.taxRows.length > 10 }"
      >
        <table class="bookkeeping-table bookkeeping-tax-table">
          <thead>
            <tr>
              <th>{{ translate("Tanggal") }}</th>
              <template v-for="charge in report.taxColumns" :key="charge.key">
                <th v-if="hasRefunds">{{ charge.title }} {{ translate("Sebelum Refund") }}</th>
                <th>{{ hasRefunds ? `${charge.title} ${translate("Setelah Refund")}` : charge.title }}</th>
              </template>
              <th v-if="hasRefunds">{{ translate("Total Sebelum Refund") }}</th>
              <th>{{ hasRefunds ? translate("Total Setelah Refund") : translate("Total") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in report.taxRows" :key="row.date">
              <td>{{ formatDate(row.date) }}</td>
              <template v-for="(charge, index) in report.taxColumns" :key="charge.key">
                <td v-if="hasRefunds">{{ formatCurrency(row.amountsBeforeRefund[index]) }}</td>
                <td>{{ formatCurrency(row.amounts[index]) }}</td>
              </template>
              <td v-if="hasRefunds">{{ formatCurrency(row.totalBeforeRefund) }}</td>
              <td>{{ formatCurrency(row.total) }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th>{{ translate("Total") }}:</th>
              <template v-for="(charge, index) in report.taxColumns" :key="charge.key">
                <th v-if="hasRefunds">{{ formatCurrency(report.taxTotalsBeforeRefund[index]) }}</th>
                <th>{{ formatCurrency(report.taxTotals[index]) }}</th>
              </template>
              <th v-if="hasRefunds">{{ formatCurrency(report.taxGrandTotalBeforeRefund) }}</th>
              <th>{{ formatCurrency(report.taxGrandTotal) }}</th>
            </tr>
          </tfoot>
        </table>
      </div>
      <p v-else class="bookkeeping-empty">{{ translate("Tidak ada pajak pada rentang tanggal ini.") }}</p>
    </section>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.bookkeeping-page { display: grid; gap: 20px; }
.bookkeeping-heading { margin-bottom: 0; }
.bookkeeping-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
.bookkeeping-heading > div:first-child { flex: 1 1 320px; }
.bookkeeping-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.bookkeeping-export-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.bookkeeping-export-actions .bookkeeping-export, .bookkeeping-export-actions .bookkeeping-monthly-trigger { flex: 0 0 auto; }
.bookkeeping-filter { display: flex; flex: 1 1 420px; align-items: center; gap: 12px; padding: 12px 16px; border: 1px solid #e2e8f0; border-radius: 16px; background: #fff; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.bookkeeping-filter :deep(.date-range-picker) { flex: 1 1 360px; max-width: 520px; }
.bookkeeping-recap-nav { display: flex; align-items: center; gap: 8px; overflow-x: auto; padding: 2px 0 4px; }
.bookkeeping-recap-tab { min-width: max-content; min-height: 38px; padding: 8px 14px; border: 1px solid #e2e8f0; border-radius: 999px; background: #fff; color: #475569; box-shadow: none; cursor: pointer; font: inherit; font-size: 12px; font-weight: 650; white-space: nowrap; }
.bookkeeping-recap-tab[aria-pressed="true"] { border-color: #059669; background: #059669; color: #fff; box-shadow: 0 4px 10px rgb(5 150 105 / 14%); }
.bookkeeping-recap-tab[aria-pressed="true"]:hover { background: #047857; }
.bookkeeping-export, .bookkeeping-monthly-trigger { display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
.bookkeeping-action-icon { width: 16px; height: 16px; stroke-width: 1.8; }
.bookkeeping-export { min-height: 40px; padding: 9px 14px; border: 0; border-radius: 10px; background: #059669; color: white; cursor: pointer; font: inherit; font-weight: 700; }
.bookkeeping-export:disabled { cursor: wait; opacity: .6; }
.bookkeeping-monthly-trigger, .bookkeeping-cancel { min-height: 40px; padding: 9px 14px; border: 1px solid #e2e8f0; border-radius: 10px; background: #fff; color: #334155; cursor: pointer; font: inherit; font-weight: 700; }
.bookkeeping-monthly-trigger:disabled, .bookkeeping-cancel:disabled { cursor: wait; opacity: .6; }
.bookkeeping-modal-backdrop { position: fixed; z-index: 1200; inset: 0; display: grid; place-items: center; overflow-y: auto; padding: 16px; background: rgb(12 24 20 / 62%); }
.bookkeeping-modal { display: grid; width: min(100%, 520px); max-height: min(90vh, 720px); gap: 18px; overflow-y: auto; padding: 22px; border: 1px solid #e3ebe7; border-radius: 16px; background: #fff; box-shadow: 0 24px 70px rgb(0 0 0 / 28%); }
.bookkeeping-modal-heading { display: flex; align-items: start; justify-content: space-between; gap: 12px; }
.bookkeeping-modal-heading h2, .bookkeeping-modal-heading p { margin: 0; }
.bookkeeping-modal-heading h2 { color: #20352d; font-size: 19px; }
.bookkeeping-modal-heading p { margin-top: 6px; color: #64746d; font-size: 13px; line-height: 1.5; }
.bookkeeping-modal-heading > button { width: 34px; height: 34px; flex: 0 0 auto; border: 1px solid #d5dfda; border-radius: 50%; background: #fff; color: #36544a; cursor: pointer; font-size: 22px; line-height: 1; }
.bookkeeping-year-picker { display: grid; max-width: 180px; gap: 6px; color: #53665e; font-size: 12px; font-weight: 700; }
.bookkeeping-year-picker input, .bookkeeping-year-picker select { min-height: 40px; padding: 8px 10px; border: 1px solid #d5dfda; border-radius: 9px; color: #20352d; font: inherit; }
.bookkeeping-year-picker select:disabled { cursor: wait; opacity: .65; }
.bookkeeping-month-picker { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin: 0; padding: 14px; border: 1px solid #e3ebe7; border-radius: 12px; }
.bookkeeping-month-picker legend { padding: 0 5px; color: #36544a; font-size: 13px; font-weight: 750; }
.bookkeeping-month-picker label { display: flex; align-items: center; gap: 8px; color: #30473d; font-size: 13px; text-transform: capitalize; }
.bookkeeping-month-picker input { width: 16px; height: 16px; margin: 0; accent-color: #176b58; }
.bookkeeping-month-disabled { color: #a7b2ac !important; }
.bookkeeping-modal-actions { display: flex; justify-content: flex-end; gap: 8px; }
.bookkeeping-monthly-submit { min-height: 40px; padding: 9px 14px; border: 0; border-radius: 9px; background: #176b58; color: #fff; cursor: pointer; font: inherit; font-weight: 700; }
.bookkeeping-monthly-submit:disabled { cursor: wait; opacity: .6; }
.bookkeeping-modal-enter-active, .bookkeeping-modal-leave-active { transition: opacity .18s ease; }
.bookkeeping-modal-enter-active .bookkeeping-modal, .bookkeeping-modal-leave-active .bookkeeping-modal { transition: opacity .18s ease, transform .2s cubic-bezier(.2, .8, .2, 1); }
.bookkeeping-modal-enter-from, .bookkeeping-modal-leave-to { opacity: 0; }
.bookkeeping-modal-enter-from .bookkeeping-modal, .bookkeeping-modal-leave-to .bookkeeping-modal { opacity: 0; transform: translateY(10px) scale(.97); }
.bookkeeping-message { margin: 0; color: #176b58; font-size: 13px; }
.bookkeeping-error { color: #a33; }
.bookkeeping-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; }
.bookkeeping-recap-view { display: grid; gap: 16px; }
.bookkeeping-recap-enter-active, .bookkeeping-recap-leave-active { transition: opacity .18s ease; }
.bookkeeping-recap-enter-from, .bookkeeping-recap-leave-to { opacity: 0; }
.bookkeeping-stat { display: grid; min-width: 0; gap: 8px; padding: 18px; border: 1px solid #e2e8f0; border-radius: 16px; background: #fff; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.bookkeeping-stat small { color: #64748b; }
.bookkeeping-stat strong { overflow-wrap: anywhere; font-size: clamp(17px, 2vw, 22px); }
.bookkeeping-sales-summary-list { display: grid; margin: 0; padding: 8px 18px; border-radius: 10px; background: #fff; }
.bookkeeping-sales-summary-list > div { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 4px; border-bottom: 1px solid #edf0ef; }
.bookkeeping-sales-summary-list > div:last-child { border-bottom: 0; }
.bookkeeping-sales-summary-list dt { color: #64748b; font-size: 13px; }
.bookkeeping-sales-summary-list dd { margin: 0; color: #0f172a; font-size: 13px; font-weight: 650; text-align: right; }
.bookkeeping-sales-summary-list .bookkeeping-sales-summary-emphasis { margin-top: 4px; padding-top: 14px; border-top: 1px solid #dce3e1; }
.bookkeeping-sales-summary-list .bookkeeping-sales-summary-emphasis dt,
.bookkeeping-sales-summary-list .bookkeeping-sales-summary-emphasis dd { color: #0f172a; font-weight: 750; }
.bookkeeping-sales-summary-list .bookkeeping-sales-summary-tax-refund { padding-top: 4px; padding-bottom: 4px; border-bottom: 0; }
.bookkeeping-sales-summary-list .bookkeeping-sales-summary-tax-refund dt { padding-left: 18px; font-size: 12px; }
.bookkeeping-sales-summary-list .bookkeeping-sales-summary-tax-refund dd { font-size: 12px; font-weight: 500; }
.bookkeeping-card { display: grid; gap: 14px; padding: 18px; border: 1px solid #e2e8f0; border-radius: 16px; background: #fff; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.bookkeeping-card-heading h2 { margin: 0; font-size: 17px; }
.bookkeeping-card-heading p { margin: 5px 0 0; color: #64748b; font-size: 12px; }
.bookkeeping-summary-heading { margin: -18px -18px 0; padding: 16px 22px; border-bottom: 1px solid #e2e8f0; background: #f8fafc; }
.bookkeeping-chart-wrap { overflow-x: auto; }
.bookkeeping-chart { display: block; width: 100%; min-width: 540px; height: auto; }
.bookkeeping-yearly-heading { display: flex; align-items: end; justify-content: space-between; gap: 14px; }
.bookkeeping-yearly-controls { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; }
.bookkeeping-yearly-controls .bookkeeping-year-picker { min-width: 140px; }
.bookkeeping-yearly-chart { min-width: 760px; }
.bookkeeping-yearly-baseline { stroke: #cbd5e1; stroke-width: 1.5; }
.bookkeeping-yearly-bar { fill: #059669; }
.bookkeeping-yearly-bar-negative { fill: #bd554b; }
.bookkeeping-yearly-month-label { text-transform: capitalize; }
.bookkeeping-monthly-sales-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.bookkeeping-monthly-sales-grid > div { display: grid; gap: 5px; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 10px; }
.bookkeeping-monthly-sales-grid span { color: #64748b; font-size: 12px; text-transform: capitalize; }
.bookkeeping-monthly-sales-grid strong { font-size: 13px; overflow-wrap: anywhere; }
.bookkeeping-chart-grid { stroke: #e2e8f0; stroke-width: 1; }
.bookkeeping-chart-axis { fill: #64748b; font-size: 11px; }
.bookkeeping-chart-line { stroke: #059669; stroke-linecap: round; stroke-linejoin: round; stroke-width: 3; }
.bookkeeping-chart-point { fill: #fff; stroke: #059669; stroke-width: 2; }
.bookkeeping-table-wrap { overflow-x: auto; }
.bookkeeping-table-wrap--scroll { max-height: 430px; overflow: auto; }
.bookkeeping-table-wrap--scroll .bookkeeping-table thead th { position: sticky; top: 0; z-index: 1; }
.bookkeeping-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.bookkeeping-table th, .bookkeeping-table td { padding: 10px 12px; border-bottom: 1px solid #e2e8f0; text-align: left; white-space: nowrap; }
.bookkeeping-table thead th { background: #f8fafc; color: #64748b; font-size: 11px; }
.bookkeeping-table td:nth-child(n+4), .bookkeeping-table th:nth-child(n+4) { text-align: right; }
.bookkeeping-tax-table td:nth-child(n+2), .bookkeeping-tax-table th:nth-child(n+2) { text-align: right; }
.bookkeeping-table tfoot th { background: #f7faf8; border-top: 1px solid #cbd9d2; font-weight: 750; }
.bookkeeping-empty { padding: 18px !important; color: #64746d; text-align: center !important; }
@media (max-width: 760px) {
  .bookkeeping-heading { align-items: stretch; }
  .bookkeeping-toolbar { align-items: stretch; flex-direction: column; }
  .bookkeeping-export-actions { width: 100%; }
  .bookkeeping-export-actions .bookkeeping-export, .bookkeeping-export-actions .bookkeeping-monthly-trigger { flex: 1 1 100%; width: 100%; }
  .bookkeeping-yearly-heading { align-items: stretch; flex-direction: column; }
  .bookkeeping-yearly-controls { width: 100%; }
  .bookkeeping-yearly-controls .bookkeeping-year-picker { width: 100%; max-width: none; }
  .bookkeeping-filter { flex: 0 0 auto; align-items: stretch; flex-direction: column; }
  .bookkeeping-filter :deep(.date-range-picker) { width: 100%; min-width: 0; max-width: none; flex: 0 0 auto; }
  .bookkeeping-recap-nav { gap: 6px; }
}
@media (max-width: 560px) {
  .bookkeeping-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bookkeeping-stat { padding: 13px; }
  .bookkeeping-monthly-sales-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bookkeeping-modal { padding: 16px; }
  .bookkeeping-month-picker { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bookkeeping-modal-actions { flex-direction: column-reverse; }
  .bookkeeping-modal-actions button { width: 100%; }
}
</style>
