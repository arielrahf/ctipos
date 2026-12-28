<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from "vue";
import {
  Activity,
  ArrowRight,
  Bluetooth,
  Bookmark,
  CalendarDays,
  Clock3,
  Coffee,
  Languages,
  Menu,
  MonitorSmartphone,
  Package,
  Power,
  Printer,
  ReceiptText,
  RefreshCw,
  Settings,
  UserRound,
  WalletCards,
  Wifi
} from "@lucide/vue";
import "./kasirLayout.css";
import "./kasirWorkspaceViews.css";
import SingleDatePicker from "./SingleDatePicker.vue";
import PrinterSettingsSelect from "./PrinterSettingsSelect.vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import {
  isCashPaymentMethod,
  isCashPaymentTitle,
  normalizeCashQuickAmounts,
  resolvePaymentMethodIcon,
  resolvePaymentMethodType
} from "../domain/paymentMethods.js";
import { formatRupiah, getOutletCurrencySymbol } from "../domain/currency.js";
import { formatCashInput as formatCashInputValue, parseCashInput } from "../domain/cashInput.js";
import {
  getKasirStockLimitExceeded,
  isKasirProductAvailable,
  sortKasirMenuProducts
} from "../domain/kasir.js";
import {
  buildShiftReport,
  calculateShiftCashVariance,
  createClosedShiftReportSnapshot,
  isShiftSummaryCharge,
  mergeShiftReportOrders,
  summarizeShiftSales,
  sumShiftRevenue,
  sumShiftRevenueExcludingTax
} from "../domain/shiftReport.js";
import {
  getNextShiftOrderNumber,
  recordShiftOrderNumber as recordShiftOrderNumberInShift
} from "../domain/shiftOrderNumber.js";
import { getOrderItemsForCrewPrint } from "../domain/orderPrint.js";
import {
  getReservationPaymentAllocation,
  getReservationProgress,
  removePendingReservationCartItems
} from "../domain/reservations.js";
import {
  calculatePromotions,
  getCashierVisiblePromotions,
  normalizeRetainedPromotionCodes,
  normalizePromotionCode
} from "../domain/discountPromotions.js";
import {
  CUSTOMER_RECEIPT_COPY_FORMATS,
  createDefaultCustomerReceiptCopyFormats,
  isValidCustomerReceiptCopyFormats,
  normalizeCustomerReceiptCopyFormats
} from "../domain/customerReceiptCopies.js";
import {
  createDefaultCrewReceiptCopyGroups,
  isValidCrewReceiptCopyGroups,
  normalizeCrewReceiptCopyGroups
} from "../domain/crewReceiptCopies.js";
import {
  filterCompletedShiftSessions,
  filterOrdersForShift,
  getShiftForOrder,
  getNextShiftSelection,
  getShiftEndReportForRemoteUpdate,
  reconcileCashierShiftHistory
} from "../domain/shiftHistory.js";
import {
  bestSellerProductKey,
  buildBestSellerQuantities,
  getBestSellerPeriodRange
} from "../domain/bestSellers.js";
import {
  normalizeRecipeChoiceGroups,
  normalizeRecipeModifiers
} from "../domain/recipes.js";
import {
  areRecipeChoiceSelectionsValid,
  areRecipeModifierSelectionsValid,
  recipeModifierSelectionKey,
  serializeRecipeSelections
} from "../domain/kasirRecipeChoices.js";
import {
  DEFAULT_PRINTER_COPY_DELAY_SECONDS,
  MAX_PRINTER_COPY_DELAY_SECONDS,
  PRINTER_COPY_DELAY_TYPES,
  createDefaultPrinterCopyDelays,
  getPrinterCopyDelaySeconds,
  isValidPrinterCopyDelays,
  normalizePrinterCopyDelays
} from "../domain/printerCopyDelay.js";
import {
  formatCrewTicketEscPos,
  formatCustomerReceiptEscPos,
  formatRefundReceiptEscPos,
  formatShiftReceiptEscPos,
  getCrewTicketItemGroups,
  getCrewBundleContents,
  getCrewTicketItemsForGroups,
  formatReceiptCustomerName,
  formatOrderItemNote,
  normalizeOrderItemNote,
  getThermalPaperFormat,
  formatReceiptDate,
  formatReceiptTime,
  rasterizeReceiptImage,
  rasterizeReceiptLogo
} from "../domain/thermalReceipt.js";
import {
  pairBluetoothPrinter,
  listPairedPrinters,
  printBluetoothBytes,
  printWebSerialBytes,
  requestWebSerialPrinter,
  getAuthorizedWebSerialPrinters,
  scanBluetoothPrinters,
  supportsBluetoothPrinting,
  supportsWebSerialPrinting
} from "../bluetoothPrinter.js";
import { watchForToast } from "../domain/toast.js";
import {
  LEGACY_OUTLET_BRANDING,
  getOutletReceiptQrUrl,
  normalizeOutletBranding
} from "../domain/outletBranding.js";
import { getShiftPeriod } from "../domain/shiftPeriod.js";
import { getBookkeepingDateRange, getJakartaDate } from "../domain/bookkeeping.js";
import { sumDailyNetSales } from "../domain/dailySales.js";
import KasirPaymentPage from "./KasirPaymentPage.vue";
import ReservationsPage from "./ReservationsPage.vue";
import OrderDetailsDialog from "./OrderDetailsDialog.vue";
import RefundReceiptPreview from "./RefundReceiptPreview.vue";
import ShiftReceiptPreview from "./ShiftReceiptPreview.vue";

const logoUrl = "/assets/defaultlogo.png";
const KASIR_MENU_IMAGE_BUCKET = "kasir-menu-images";
const KASIR_DEVICE_SETTINGS_KEY = "kopinisihub.kasir.device-settings.v1";
const KASIR_OPEN_ORDERS_KEY = "kopinisihub.kasir.open-orders.v1";
const KASIR_SHIFTS_KEY = "kopinisihub.kasir.shifts.v1";
const WEB_SERIAL_PRINTER_ADDRESS = "__web_serial_bluetooth_classic__";
const WEB_SERIAL_PRINTER = {
  address: WEB_SERIAL_PRINTER_ADDRESS,
  name: "Bluetooth Classic (COM)"
};
const MAX_KASIR_MENU_STOCK = 2147483647;
const customerReceiptCopyFormatOptions = [
  {
    value: CUSTOMER_RECEIPT_COPY_FORMATS.FEEDBACK,
    label: "Lengkap + QR kritik & saran"
  },
  {
    value: CUSTOMER_RECEIPT_COPY_FORMATS.SIMPLE,
    label: "Ringkas tanpa QR"
  }
];
let orderLoadRequestId = 0;
let bestSellerRequestId = 0;
let cashierShiftHistorySyncRequest = 0;
let todaySalesRequestId = 0;
let todaySalesRefreshTimer = null;
let openOrdersClockTimer = null;

const props = defineProps({
  employeeName: { type: String, default: "Kasir" },
  employeeId: { type: String, default: "" },
  language: { type: String, default: "id" },
  languageSaving: { type: Boolean, default: false },
  outletBranding: { type: Object, default: () => ({}) },
  websiteLogoUrl: { type: String, default: "" }
});
const emit = defineEmits(["logout", "language-change"]);

const resolvedOutletBranding = computed(() =>
  normalizeOutletBranding(props.outletBranding, LEGACY_OUTLET_BRANDING.name)
);
const outletReceiptQrUrl = computed(() => getOutletReceiptQrUrl(resolvedOutletBranding.value));
const crewReceiptLayout = computed(() => resolvedOutletBranding.value.receiptLayouts.crew);
function crewReceiptSectionVisible(sectionId) {
  return !crewReceiptLayout.value.hiddenSections.includes(sectionId);
}
function crewReceiptSectionStyle(sectionId) {
  const headerOrder = {
    orderNumber: -4,
    orderType: -3,
    customer: -2,
    dateTime: -1
  };
  return {
    order: headerOrder[sectionId] ?? crewReceiptLayout.value.sectionOrder.indexOf(sectionId)
  };
}
function crewReceiptDateTime(order) {
  return [
    crewReceiptSectionVisible("date") ? formatReceiptDate(order.createdAt) : "",
    crewReceiptSectionVisible("time") ? formatReceiptTime(order.createdAt) : ""
  ].filter(Boolean).join(" ");
}
const outletAppLogoUrl = computed(() =>
  props.websiteLogoUrl || logoUrl
);
function receiptLogoUrlFor(type) {
  const layout = resolvedOutletBranding.value.receiptLayouts[type];
  return layout.logoEnabled ? layout.logoUrl : "";
}
const outletReceiptLogoUrl = computed(() => receiptLogoUrlFor("customer"));
const crewReceiptLogoUrl = computed(() => receiptLogoUrlFor("crew"));
const shiftReceiptLogoUrl = computed(() => receiptLogoUrlFor("shift"));
const refundReceiptLogoUrl = computed(() => receiptLogoUrlFor("refund"));

const activeView = ref("menu");
const kasirSidebarOpen = ref(false);
function setCashierView(view) {
  activeView.value = view;
  kasirSidebarOpen.value = false;
}
const menuStockDrafts = ref({});
const variantStockDrafts = ref({});
const stockActionPending = ref(false);
const stockEditorEntry = ref(null);
const stockSearchQuery = ref("");
const stockSelectedMenuGroup = ref("Semua");
const stockSelectedSubcategory = ref("Semua");
const activeReservation = ref(null);
const searchQuery = ref("");
const selectedMenuGroup = ref("Semua");
const selectedSubcategory = ref("Semua");
const bestSellerPeriod = ref("month");
const bestSellerQuantities = ref({});
const bestSellerLoading = ref(false);
const bestSellerError = ref("");
const orderType = ref("");
const customerName = ref("");
const customerDialogStep = ref("");
const customerNameDraft = ref("");
const customerDialogError = ref("");
const draftOrderType = ref("");
const showPromotionDialog = ref(false);
const products = ref([]);
const kasirCharges = ref([]);
const kasirPromotions = ref([]);
const promotionsLoading = ref(false);
const promotionsLoaded = ref(false);
const promotionsError = ref("");
const promotionCodeInput = ref("");
const appliedPromotions = ref([]);
const promotionError = ref("");
const chargesLoaded = ref(false);
const chargesLoading = ref(false);
const chargesError = ref("");
const paymentMethods = ref([]);
const cashClosingMethods = ref([]);
const paymentMethodsLoading = ref(false);
const paymentMethodsError = ref("");
const paymentMethodsLoaded = ref(false);
const selectedPaymentMethodId = ref(null);
const cashReceivedInput = ref("");
const cart = ref([]);
const cartSummaryExpanded = ref(false);
const editingCartItem = ref(null);
const editingCartProduct = ref(null);
const isAddingCartItem = ref(false);
const variantGroupDialog = ref(null);
const draftCustomizationOptions = ref([]);
const draftCustomizationNote = ref("");
const draftRecipeChoiceSelections = ref({});
const draftRecipeModifierSelections = ref({});
const recipeChoiceError = ref("");
const orders = ref([]);
const selectedOrder = ref(null);
const refunding = ref(false);
const openOrders = ref([]);
const showOpenOrders = ref(false);
const openOrdersClock = ref(Date.now());
const activeDraftOrderId = ref("");
const activeDraftOrderSnapshot = ref("");
const activeDraftOrderHasChanges = computed(() =>
  Boolean(activeDraftOrderId.value) &&
  activeDraftOrderSnapshot.value !== getCurrentDraftOrderSignature()
);
const historyDate = ref(toLocalDateInput(new Date()));
const shiftSessions = ref([]);
const selectedShiftId = ref("");
const shiftHistoryFilter = ref("today");
const shiftHistoryDate = ref(toLocalDateInput(new Date()));
const shiftHistoryFilterOpen = ref(false);
const languageMenuOpen = ref(false);
const languagePickerElement = ref(null);
const openingCashInput = ref("");
const closingCashInput = ref("");
const cashierReady = ref(false);
const cashierStartupPhase = ref("loadingShift");
const cashierStartupProgress = ref(0);
const cashierStartupStep = ref("");
const cashierStartupError = ref("");
const cashierStartupErrorType = ref("");
const cashierStartupSyncing = ref(false);
const endShiftOrders = ref([]);
const endShiftRefunds = ref([]);
const endShiftDeposits = ref([]);
const endShiftReportLoading = ref(false);
const endShiftReportLoaded = ref(false);
const endShiftReportError = ref("");
const endShiftReportShiftId = ref("");
const endingShift = ref(false);
let endShiftReportRequestId = 0;
const deviceSettings = ref({
  customerPrinterAddress: "",
  customerPrinterName: "",
  crewPrinterAddress: "",
  crewPrinterName: "",
  preparationQueueEnabled: false,
  keepPromotionsAfterCheckout: false,
  retainedPromotionCodes: [],
  printerAliases: {},
  printerConfigs: {}
});
const printerSettingsOpen = ref(false);
const printerSettingsActiveTab = ref("receipt");
const selectedPrinter = ref(null);
const printerPreviewCopyIndex = ref(0);
const printerReportPreviewType = ref("shift");
const printerTestError = ref("");
const printerTestStatus = ref("");
const printerReportTestError = ref("");
const printerReportTestStatus = ref("");
const printerPaperWidthOptions = [
  { value: 58, label: "58 mm" },
  { value: 75, label: "75 mm" },
  { value: 80, label: "80 mm" }
];
const printerCopyCountOptions = computed(() =>
  Array.from({ length: 5 }, (_, index) => ({
    value: index + 1,
    label: `${index + 1} ${translate("kali")}`
  }))
);
const printerDestinationOptions = computed(() => [
  { value: "", label: translate("Pilih tujuan cetak"), disabled: true },
  { value: "crew", label: translate("Karyawan") },
  { value: "customer", label: translate("Customer") }
]);
const printerConfigDraft = ref({
  alias: "",
  paperWidth: 58,
  copies: 1,
  printTo: "customer",
  customerCopyFormats: createDefaultCustomerReceiptCopyFormats(),
  crewCopyMenuGroups: createDefaultCrewReceiptCopyGroups(),
  copyDelays: createDefaultPrinterCopyDelays(),
  copyDelayEnabled: false,
  copyDelaySeconds: DEFAULT_PRINTER_COPY_DELAY_SECONDS,
  shiftPrintEnabled: false,
  shiftPrintCopies: 1,
  shiftPrintPaperWidth: 58,
  refundPrintEnabled: false,
  refundPrintCopies: 1,
  refundPrintPaperWidth: 58
});
const printerPreviewType = computed(() => printerConfigDraft.value.printTo || "customer");
const activePrinterPreviewCopyIndex = computed(() =>
  Math.min(
    printerPreviewCopyIndex.value,
    Math.max(0, Number(printerConfigDraft.value.copies) - 1)
  )
);
const printerPreviewCustomerCopyFormat = computed(() =>
  normalizeCustomerReceiptCopyFormats(printerConfigDraft.value.customerCopyFormats)[
    activePrinterPreviewCopyIndex.value
  ]
);
const printerPreviewCrewMenuGroups = computed(() =>
  normalizeCrewReceiptCopyGroups(
    printerConfigDraft.value.crewCopyMenuGroups,
    configuredMenuGroups.value
  )[
    activePrinterPreviewCopyIndex.value
  ]
);
const printerPreviewCrewItems = computed(() =>
  getCrewTicketItemsForGroups(printerPreviewOrder.items, printerPreviewCrewMenuGroups.value)
);
const printerPreviewWidth = computed(() =>
  Math.round(getThermalPaperFormat(printerConfigDraft.value.paperWidth).widthDots / 384 * 260)
);
const enabledShiftPrinterConfig = computed(() =>
  Object.values(deviceSettings.value.printerConfigs)
    .find(config => config.shiftPrintEnabled) || null
);
const shiftReceiptPreviewPaperWidth = computed(() =>
  printerSettingsOpen.value
    ? printerConfigDraft.value.shiftPrintPaperWidth
    : enabledShiftPrinterConfig.value?.shiftPrintPaperWidth || 58
);
const shiftReceiptPreviewMaxWidth = computed(() =>
  Math.round(getThermalPaperFormat(shiftReceiptPreviewPaperWidth.value).widthDots / 384 * 260)
);
const enabledRefundPrinterConfig = computed(() =>
  Object.values(deviceSettings.value.printerConfigs)
    .find(config => config.refundPrintEnabled) || null
);
const refundReceiptPreviewPaperWidth = computed(() =>
  printerSettingsOpen.value
    ? printerConfigDraft.value.refundPrintPaperWidth
    : enabledRefundPrinterConfig.value?.refundPrintPaperWidth || 58
);
const refundReceiptPreviewMaxWidth = computed(() =>
  Math.round(getThermalPaperFormat(refundReceiptPreviewPaperWidth.value).widthDots / 384 * 260)
);
const shiftPrintEnabled = computed(() =>
  Object.values(deviceSettings.value.printerConfigs)
    .some(config => config.shiftPrintEnabled)
);
const printerPreviewOrder = {
  displayOrderNumber: "123",
  customerName: "Contoh Pelanggan",
  orderType: "Dine In",
  createdAt: new Date().toISOString(),
  items: [
    { name: "Kopi Susu Gula Aren", quantity: 2, price: 18000, subtotal: 36000, notes: "Less ice", menu_group: "Minuman" },
    { name: "Americano", quantity: 1, price: 20000, subtotal: 20000, notes: "", menu_group: "Minuman" },
    { name: "Roti Bakar", quantity: 1, price: 15000, subtotal: 15000, notes: "", menu_group: "Makanan" }
  ],
  charges: [
    { title: "PPN (10%)", amount: 5600 },
    { title: "Tax Service (5%)", amount: 2800 }
  ],
  subtotal: 56000,
  total: 64400,
  paymentMethodTitle: "Tunai",
  cashReceived: 70000,
  changeDue: 5600
};
const refundReceiptPreviewDate = new Date().toISOString();
const refundReceiptPreviewOrder = {
  id: 123,
  displayOrderNumber: "123",
  customer_name: "Contoh Pelanggan",
  order_type: "Dine In",
  created_at: refundReceiptPreviewDate,
  subtotal: 38000,
  tax: 3800,
  additional_fee: 1900,
  order_charges: [
    { charge_type: "tax", charge_title: "PPN", percentage: 10, amount: 3800 },
    { charge_type: "additional_fee", charge_title: "Tax Service", percentage: 5, amount: 1900 }
  ],
  order_items: [
    {
      id: "refund-preview-1",
      product_name: "Kopi Susu Gula Aren",
      price: 18000,
      subtotal: 18000,
      order_item_refunds: [
        {
          id: "refund-preview-1a",
          quantity: 1,
          amount: 20700,
          reason: "Pesanan tidak sesuai",
          created_at: refundReceiptPreviewDate
        }
      ]
    },
    {
      id: "refund-preview-2",
      product_name: "Americano",
      price: 20000,
      subtotal: 20000,
      order_item_refunds: [
        {
          id: "refund-preview-2a",
          quantity: 1,
          amount: 23000,
          reason: "Pesanan tidak sesuai",
          created_at: refundReceiptPreviewDate
        }
      ]
    }
  ]
};
const SHIFT_RECEIPT_PREVIEW_SAMPLE = {
  status: "closed",
  employeeName: "Contoh Kasir",
  startedAt: "2026-11-24T08:00:00+07:00",
  endedAt: "2026-11-24T16:00:00+07:00",
  openingCash: 500000,
  closingCash: 546000,
  endShiftReport: {
    expectedClosingCash: 546000,
    cashVariance: 0,
    refundTotal: 20700,
    paymentTotals: [
      { title: "Tunai", grossAmount: 66700, refundAmount: 20700, amount: 46000 },
      { title: "QRIS", grossAmount: 69000, refundAmount: 0, amount: 69000 }
    ],
    itemSales: [
      {
        name: "Americano",
        quantity: 1,
        unitPrice: 18000,
        amount: 18000,
        refundedQuantity: 1,
        refundedAmount: 20700,
        refundCharges: [
          { title: "PPN", percentage: 10, amount: 1800 },
          { title: "Tax Service", percentage: 5, amount: 900 }
        ],
        netAmount: -2700
      },
      {
        name: "Banana Coffee Frappe",
        quantity: 2,
        unitPrice: 30000,
        amount: 60000,
        refundedQuantity: 0,
        refundedAmount: 0,
        netAmount: 60000
      },
      {
        name: "Kopi Susu Gula Aren",
        quantity: 2,
        unitPrice: 20000,
        amount: 40000,
        refundedQuantity: 0,
        refundedAmount: 0,
        netAmount: 40000
      }
    ],
    discountTotal: 5000,
    promotionTotals: [
      { code: "DISKON10%", title: "Diskon 10%", amount: 5000, orderCount: 1 }
    ],
    chargeTotals: [
      { title: "PPN", percentage: 10, grossAmount: 11800, refundAmount: 1800, amount: 10000 },
      { title: "Tax Service", percentage: 5, grossAmount: 5900, refundAmount: 900, amount: 5000 }
    ]
  }
};
const bluetoothPrinters = ref([]);
const bluetoothPrintersLoaded = ref(false);
const bluetoothPrintersLoading = ref(false);
const nearbyBluetoothPrinters = ref([]);
const unpairedBluetoothPrinters = computed(() =>
  nearbyBluetoothPrinters.value.filter(printer => !printer.paired)
);
const bluetoothScanning = ref(false);
const printerRefreshing = ref(false);
const pairingPrinterAddress = ref("");
const printerActionPending = ref("");
const nativeBluetoothPrinting = supportsBluetoothPrinting();
const webSerialPrintingAvailable = supportsWebSerialPrinting();
const selectedWebSerialPort = shallowRef(null);
const webSerialPrinterConfigured = computed(() =>
  Boolean(deviceSettings.value.printerConfigs[WEB_SERIAL_PRINTER_ADDRESS])
);
const displayedPrinters = computed(() =>
  nativeBluetoothPrinting
    ? bluetoothPrinters.value.filter(printer =>
        Boolean(deviceSettings.value.printerConfigs[printer.address])
      )
    : webSerialPrinterConfigured.value ? [WEB_SERIAL_PRINTER] : []
);
const availableBluetoothPrinters = computed(() =>
  bluetoothPrinters.value.filter(printer =>
    !deviceSettings.value.printerConfigs[printer.address]
  )
);
const webSerialPrinterSelecting = ref(false);
const syncing = ref(false);
const lastSyncAt = ref("");
const crewOrderForPrint = ref(null);
const isOnline = ref(typeof navigator !== "undefined" ? navigator.onLine : false);

const loadingProducts = ref(false);
const loadingOrders = ref(false);
const loadingTodaySales = ref(false);
const todaySalesError = ref("");
const todaySalesOrders = ref([]);
const todayRefunds = ref([]);
const todaySalesDate = ref(getJakartaDate());
const todaySalesTotal = computed(() =>
  sumDailyNetSales(todaySalesOrders.value, todayRefunds.value)
);
const checkingOut = ref(false);
const checkoutRequestId = ref("");
const reservationSaveRequest = ref({ id: "", signature: "" });
const completedOrder = ref(null);
const checkoutPreviewCreatedAt = ref("");
const receiptWarning = ref("");
const errorMessage = ref("");
const statusMessage = ref("");

watchForToast(errorMessage);
watchForToast(chargesError);
watchForToast(paymentMethodsError);
watchForToast(customerDialogError);
watchForToast(receiptWarning);
watchForToast(statusMessage, "success");
watchForToast(endShiftReportError);

const configuredMenuGroups = ref(["Makanan", "Minuman"]);
const menuGroups = computed(() => ["Semua", ...configuredMenuGroups.value, "Best Seller"]);
const UNCATEGORIZED_SUBCATEGORY = "__uncategorized__";
function menuGroupLabel(group) {
  return group === "Semua" || group === "Best Seller" ? translate(group) : group;
}

const subcategories = computed(() => {
  if (selectedMenuGroup.value === "Semua") return [];
  if (selectedMenuGroup.value === "Best Seller") return configuredMenuGroups.value;
  if (selectedMenuGroup.value === "Bundles") {
    return [...new Set(products.value
      .filter(product => product.is_bundle === true)
      .map(product => String(product.menu_group || "").trim())
      .filter(group => group && group !== "Bundles"))]
      .sort((left, right) => left.localeCompare(right, "id"));
  }
  const groupProducts = products.value.filter(product =>
    product.menu_group === selectedMenuGroup.value
  );
  const categories = [...new Set(groupProducts
    .map(product => product.category_name)
    .filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, "id"));
  if (groupProducts.some(product => !product.category_name)) {
    categories.push(UNCATEGORIZED_SUBCATEGORY);
  }
  return categories;
});
const bestSellerProducts = computed(() =>
  products.value
    .map(product => ({
      ...product,
      bestSellerQuantity: bestSellerQuantities.value[
        bestSellerProductKey(product.id, product.name)
      ] || 0
    }))
    .filter(product => product.bestSellerQuantity > 0)
    .sort((left, right) =>
      right.bestSellerQuantity - left.bestSellerQuantity ||
      left.name.localeCompare(right.name, "id")
    )
);
const visibleMenuProducts = computed(() =>
  selectedMenuGroup.value === "Best Seller" ? bestSellerProducts.value : products.value
);
const filteredProducts = computed(() => visibleMenuProducts.value.filter(product => {
  const isBestSeller = selectedMenuGroup.value === "Best Seller";
  const isBundleGroup = selectedMenuGroup.value === "Bundles";
  const matchesMenuGroup = selectedMenuGroup.value === "Semua" ||
    isBestSeller ||
    (isBundleGroup
      ? product.is_bundle === true
      : product.menu_group === selectedMenuGroup.value);
  const matchesSubcategory = selectedMenuGroup.value === "Semua" ||
    selectedSubcategory.value === "Semua" ||
    (isBestSeller
      ? product.menu_group === selectedSubcategory.value
      : isBundleGroup
        ? product.menu_group === selectedSubcategory.value
      : selectedSubcategory.value === UNCATEGORIZED_SUBCATEGORY
        ? !product.category_name
        : product.category_name === selectedSubcategory.value);
  const matchesSearch = String(product.name || "")
    .toLocaleLowerCase("id-ID")
    .includes(searchQuery.value.trim().toLocaleLowerCase("id-ID"));
  return matchesMenuGroup && matchesSubcategory && matchesSearch;
}));
const displayedMenuProducts = computed(() => {
  const groupedProducts = new Map();
  for (const product of products.value) {
    const groupName = String(product.variant_group_name || "").trim();
    if (!groupName) continue;
    const key = `${String(product.recipe_area || "").toLowerCase()}|${groupName.toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`;
    if (!groupedProducts.has(key)) groupedProducts.set(key, []);
    groupedProducts.get(key).push(product);
  }

  const emittedGroups = new Set();
  const result = [];
  for (const product of filteredProducts.value) {
    const groupName = String(product.variant_group_name || "").trim();
    const key = groupName
      ? `${String(product.recipe_area || "").toLowerCase()}|${groupName.toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`
      : "";
    const variants = groupedProducts.get(key) || [];
    if (variants.length < 2) {
      result.push(product);
      continue;
    }
    if (emittedGroups.has(key)) continue;
    emittedGroups.add(key);
    result.push({
      ...product,
      id: `variant-group:${key}`,
      name: groupName,
      is_variant_group: true,
      variant_products: variants,
      variant_group_is_sold_out: variants.some(variant => variant.variant_group_is_sold_out),
      is_sold_out: variants.some(variant => variant.variant_group_is_sold_out) ||
        variants.every(variant => variant.is_sold_out),
      menu_stock_limit: product.menu_stock_limit,
      menu_stock_remaining: product.menu_stock_remaining,
      bestSellerQuantity: variants.reduce(
        (total, variant) => total + (variant.bestSellerQuantity || 0),
        0
      )
    });
  }
  return sortKasirMenuProducts(result, selectedMenuGroup.value);
});
const stockManagementEntries = computed(() => {
  const groupedProducts = new Map();
  const entries = [];
  for (const product of products.value) {
    const groupName = String(product.variant_group_name || "").trim();
    if (!groupName) {
      entries.push({ key: `product:${product.id}`, type: "product", product });
      continue;
    }

    const key = kasirVariantGroupKey(product);
    if (!groupedProducts.has(key)) {
      groupedProducts.set(key, {
        key,
        type: "group",
        name: groupName,
        products: []
      });
    }
    groupedProducts.get(key).products.push(product);
  }
  entries.push(...groupedProducts.values());
  return entries.sort((left, right) =>
    (left.name || left.product.name).localeCompare(
      right.name || right.product.name,
      "id"
    )
  );
});
const stockSubcategories = computed(() => {
  if (stockSelectedMenuGroup.value === "Semua") return [];
  if (stockSelectedMenuGroup.value === "Best Seller") return configuredMenuGroups.value;
  const groupProducts = products.value.filter(product =>
    product.menu_group === stockSelectedMenuGroup.value
  );
  const categories = [...new Set(groupProducts
    .map(product => product.category_name)
    .filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, "id"));
  if (groupProducts.some(product => !product.category_name)) {
    categories.push(UNCATEGORIZED_SUBCATEGORY);
  }
  return categories;
});
const filteredStockManagementEntries = computed(() => {
  const query = stockSearchQuery.value.trim().toLocaleLowerCase("id-ID");
  return stockManagementEntries.value.filter(entry => {
    const entryProducts = entry.type === "group" ? entry.products : [entry.product];
    const matchesEntryName = Boolean(query && String(entry.name || "")
      .toLocaleLowerCase("id-ID")
      .includes(query));
    return entryProducts.some(product => {
      const isBestSeller = stockSelectedMenuGroup.value === "Best Seller";
      const matchesMenuGroup = stockSelectedMenuGroup.value === "Semua" ||
        isBestSeller ||
        product.menu_group === stockSelectedMenuGroup.value;
      const matchesSubcategory = stockSelectedMenuGroup.value === "Semua" ||
        stockSelectedSubcategory.value === "Semua" ||
        (isBestSeller
          ? product.menu_group === stockSelectedSubcategory.value
          : stockSelectedSubcategory.value === UNCATEGORIZED_SUBCATEGORY
            ? !product.category_name
            : product.category_name === stockSelectedSubcategory.value);
      const matchesSearch = !query || matchesEntryName ||
        String(product.name || "").toLocaleLowerCase("id-ID").includes(query);
      const matchesBestSeller = !isBestSeller ||
        (bestSellerQuantities.value[bestSellerProductKey(product.id, product.name)] || 0) > 0;
      return matchesMenuGroup && matchesSubcategory && matchesSearch && matchesBestSeller;
    });
  });
});
const menuTitle = computed(() => {
  if (selectedMenuGroup.value === "Semua") return translate("Menu");
  if (selectedMenuGroup.value === "Best Seller") {
    return selectedSubcategory.value === "Semua"
      ? translate("Best Seller")
      : `${translate("Best Seller")} · ${translate(selectedSubcategory.value)}`;
  }
  return selectedSubcategory.value === "Semua"
    ? selectedMenuGroup.value
    : selectedSubcategory.value === UNCATEGORIZED_SUBCATEGORY
      ? "-"
      : selectedSubcategory.value;
});
const subtotal = computed(() => cart.value.reduce(
  (total, item) => total + Number(item.price) * item.quantity,
  0
));
const cartQuantityTotal = computed(() => cart.value.reduce(
  (total, item) => total + Number(item.quantity || 0),
  0
));
const promotionCart = computed(() => cart.value.map(item => {
  const product = products.value.find(menuItem =>
    String(menuItem.id) === String(item.id)
  );
  return {
    ...item,
    menu_group: product?.menu_group || "",
    category_id: product?.category_id ?? null
  };
}));
const cashierVisiblePromotions = computed(() =>
  getCashierVisiblePromotions(kasirPromotions.value)
);
const promotionCalculation = computed(() =>
  calculatePromotions(appliedPromotions.value, promotionCart.value)
);
const promotionDiscountAmount = computed(() =>
  promotionCalculation.value.discountAmount
);
const promotionLineDiscounts = computed(() => promotionCalculation.value.lineDiscounts);
const netSubtotal = computed(() => Math.max(0, subtotal.value - promotionDiscountAmount.value));
const eligiblePromoGiftItems = promotion => {
  const allowedIds = new Set(
    (promotion?.reward_product_ids || []).map(id => String(id))
  );
  return cart.value.filter(item => allowedIds.has(String(item.id)));
};
const taxCharges = computed(() => kasirCharges.value.filter(charge => charge.charge_type === "tax"));
const additionalFeeCharges = computed(() =>
  kasirCharges.value.filter(charge => charge.charge_type === "additional_fee")
);
const taxTotal = computed(() => taxCharges.value.reduce(
  (total, charge) => total + chargeAmount(charge),
  0
));
const additionalFeeTotal = computed(() => additionalFeeCharges.value.reduce(
  (total, charge) => total + chargeAmount(charge),
  0
));
const grandTotal = computed(() => netSubtotal.value + taxTotal.value + additionalFeeTotal.value);
const reservationPayment = computed(() =>
  getReservationPaymentAllocation(
    grandTotal.value,
    activeReservation.value?.deposit_balance
  )
);
const activeReservationProgress = computed(() =>
  getReservationProgress(
    activeReservation.value,
    activeReservation.value?.orders || [],
    activeReservation.value?.pending_orders || []
  )
);
const activeReservationPendingTotal = computed(() =>
  (activeReservation.value?.pending_orders || [])
    .reduce((total, order) => total + (Number(order.total) || 0), 0)
);
const hasLoadedOpenBill = computed(() =>
  cart.value.some(item => Boolean(item.pendingOrderId))
);
const selectedPaymentMethod = computed(() => paymentMethods.value.find(
  method => String(method.id) === String(selectedPaymentMethodId.value)
) || null);
const isCashSelected = computed(() => isCashPaymentMethod(selectedPaymentMethod.value));
const cashReceivedAmount = computed(() => {
  const amount = Number(cashReceivedInput.value);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : 0;
});
const cashChangeDue = computed(() =>
  Math.max(0, cashReceivedAmount.value - reservationPayment.value.amountDue)
);
const paymentPreview = computed(() => completedOrder.value || {
  orderId: null,
  displayOrderNumber: getNextShiftOrderNumber(
    shiftSessions.value.find(item => item.status === "open")
  ),
  customerName: customerName.value,
  reservationName: activeReservation.value?.customer_name || "",
  orderType: orderType.value,
  createdAt: checkoutPreviewCreatedAt.value,
  items: cart.value.map(item => ({
    id: item.cartItemId,
    name: item.name,
    quantity: item.quantity,
    price: Number(item.price),
    subtotal: Number(item.price) * item.quantity -
      (promotionLineDiscounts.value.get(String(item.cartItemId)) || 0),
    discountAmount: promotionLineDiscounts.value.get(String(item.cartItemId)) || 0,
    promoFreeQuantity: Number(item.promoFreeQuantity) || 0,
    notes: cartItemNotes(item),
    bundle_components: (item.bundle_components || []).map(component => ({
      name: component.name,
      quantity: component.quantity
    }))
  })),
  charges: [
    ...taxCharges.value.map(charge => ({
      id: `tax-${charge.id}`,
      title: charge.title,
      percentage: Number(charge.percentage),
      amount: chargeAmount(charge)
    })),
    ...additionalFeeCharges.value.map(charge => ({
      id: `fee-${charge.id}`,
      title: charge.title,
      percentage: Number(charge.percentage),
      amount: chargeAmount(charge)
    }))
  ],
  subtotal: subtotal.value,
  discountAmount: promotionDiscountAmount.value,
  promoCode: promotionCalculation.value.valid
    ? appliedPromotions.value.map(promotion => promotion.code).join(", ")
    : "",
  promoTitle: promotionCalculation.value.valid
    ? appliedPromotions.value.map(promotion => promotion.title).join(", ")
    : "",
  total: grandTotal.value,
  depositApplied: reservationPayment.value.depositApplied,
  amountDue: reservationPayment.value.amountDue,
  cashReceived: cashReceivedAmount.value,
  changeDue: cashChangeDue.value,
  paymentMethodTitle: selectedPaymentMethod.value?.title || "",
  paymentMethodType: selectedPaymentMethod.value?.payment_type || ""
});
const selectedShift = computed(() =>
  shiftSessions.value.find(item => item.id === selectedShiftId.value) || null
);
const selectedShiftOrders = computed(() =>
  filterOrdersForShift(orders.value, selectedShift.value, props.employeeId)
);
const selectedShiftSales = computed(() => summarizeShiftSales(selectedShiftOrders.value));
const filteredOrders = computed(() => {
  if (activeView.value === "history") {
    return orders.value.filter(order =>
      toLocalDateInput(order.created_at) === historyDate.value
    );
  }
  if (activeView.value === "shift") return selectedShiftOrders.value;
  return orders.value;
});
const currentShift = computed(() =>
  shiftSessions.value.find(item => item.status === "open") || null
);
const currentShiftOrders = computed(() =>
  filterOrdersForShift(orders.value, currentShift.value, props.employeeId)
);
const currentShiftSales = computed(() =>
  summarizeShiftSales(currentShiftOrders.value)
);
const currentShiftRevenue = computed(() => {
  const shift = currentShift.value;
  if (!shift) return null;
  return currentShiftOrders.value.reduce(
    (total, order) => total + Math.max(
      0,
      (Number(order.total) || 0) - refundedAmountForShift(order, shift)
    ),
    0
  );
});
const currentShiftPeriod = computed(() =>
  getShiftPeriod(currentShift.value?.startedAt)
);
function getOrderShiftPeriod(order) {
  return getShiftPeriod(
    getShiftForOrder(order, shiftSessions.value, props.employeeId)?.startedAt
  );
}
const visibleShiftHistory = computed(() =>
  filterCompletedShiftSessions(
    shiftSessions.value,
    shiftHistoryFilter.value,
    shiftHistoryDate.value
  )
);
const endShiftSummary = computed(() =>
  buildShiftReport(
    endShiftOrders.value,
    paymentMethods.value,
    endShiftRefunds.value,
    endShiftDeposits.value,
    cashClosingMethods.value
  )
);
const recipeModifierGroups = computed(() => {
  const groups = new Map();
  for (const modifier of editingCartProduct.value?.recipe_modifiers || []) {
    const key = recipeModifierSelectionKey(modifier);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        area: modifier.area,
        options: []
      });
    }
    groups.get(key).options.push(modifier);
  }
  return [...groups.values()];
});
function bundleRecipeChoiceGroups(components) {
  return (Array.isArray(components) ? components : []).flatMap(component =>
    (component.recipe_choices || []).map(choice => ({
      ...choice,
      id: `${component.recipe_id}|${choice.id}`,
      source_id: choice.id,
      recipe_id: component.recipe_id,
      name: `${component.name} · ${choice.name}`
    }))
  );
}
function bundleRecipeModifierGroups(components) {
  return (Array.isArray(components) ? components : []).flatMap(component =>
    (component.recipe_modifiers || []).map(modifier => ({
      ...modifier,
      id: `${component.recipe_id}|${modifier.id}`,
      source_id: modifier.id,
      recipe_id: component.recipe_id,
      name: `${component.name} · ${modifier.name}`
    }))
  );
}
const shiftReceiptPreview = computed(() => {
  const selectedShiftForPreview = currentShift.value || selectedShift.value;
  const reportLoadedForShift =
    endShiftReportLoaded.value && endShiftReportShiftId.value === selectedShiftForPreview?.id;
  const selectedReport = reportLoadedForShift
    ? endShiftSummary.value
    : selectedShiftForPreview?.endShiftReport || {};
  const hasShiftActivity =
    selectedReport.itemSales?.length > 0 ||
    Number(selectedReport.discountTotal) > 0 ||
    selectedReport.promotionTotals?.length > 0 ||
    selectedReport.chargeTotals?.length > 0 ||
    selectedReport.paymentTotals?.some(payment =>
      Math.abs(Number(payment.grossAmount) || 0) > 0 ||
      Math.abs(Number(payment.refundAmount) || 0) > 0 ||
      Math.abs(Number(payment.amount) || 0) > 0
    );
  const hasShiftReport = Boolean(hasShiftActivity);
  const isSample = !hasShiftReport;
  const shift = isSample ? SHIFT_RECEIPT_PREVIEW_SAMPLE : selectedShiftForPreview;
  const isOpen = !isSample && shift?.status === "open";
  const report = isSample
    ? SHIFT_RECEIPT_PREVIEW_SAMPLE.endShiftReport
    : reportLoadedForShift
      ? { ...(shift?.endShiftReport || {}), ...endShiftSummary.value }
      : shift?.endShiftReport || {};
  const paymentTotals = report?.paymentTotals || [];
  const itemSales = report?.itemSales || [];
  const cashPayment = paymentTotals.reduce(
    (total, payment) => isCashPaymentTitle(payment.title, cashClosingMethods.value)
      ? total + (Number(payment.amount) || 0)
      : total,
    0
  );
  const soldQuantity = itemSales.reduce(
    (total, item) => total + (Number(item.quantity) || 0),
    0
  );
  const refundedQuantity = itemSales.reduce(
    (total, item) => total + (Number(item.refundedQuantity) || 0),
    0
  );
  const transactionTotal = sumShiftRevenue(paymentTotals);
  const totalTax = (report?.chargeTotals || []).reduce(
    (total, tax) => total + (Number(tax.amount) || 0),
    0
  );
  const expectedCash = isSample
    ? Number(report.expectedClosingCash)
    : isOpen
      ? Number(shift.openingCash || 0) + (Number(report.cashTotal) || 0)
      : Number(report.expectedClosingCash);
  const actualCash = isSample
    ? Number(shift.closingCash)
    : isOpen
      ? closingCashValue.value
      : Number(shift.closingCash);
  const cashVariance = isSample
    ? Number(report.cashVariance)
    : isOpen
    ? actualCash === null || expectedCash === null
      ? null
      : calculateShiftCashVariance(shift.openingCash, report.cashTotal, actualCash)
    : Number(report.cashVariance);

  return {
    shift,
    isOpen,
    isSample,
    loading: !isSample && Boolean(endShiftReportLoading.value),
    employeeName: shift?.employeeName || props.employeeName || "Kasir",
    startedAt: shift?.startedAt || "",
    endedAt: shift?.endedAt || "",
    soldQuantity,
    refundedQuantity,
    refundTotal: Number(report?.refundTotal) || 0,
    discountTotal: Math.max(0, Number(report?.discountTotal) || 0),
    promotionTotals: Array.isArray(report?.promotionTotals) ? report.promotionTotals : [],
    cashPayment,
    expectedCash,
    actualCash,
    cashVariance,
    transactionTotal,
    netTransactionTotal: transactionTotal - totalTax,
    totalTax,
    itemSales,
    chargeTotals: report?.chargeTotals || [],
    paymentTotals: paymentTotals.filter(payment =>
      Number(payment.amount) !== 0 || Number(payment.refundAmount) > 0
    )
  };
});
function shiftPaymentSalesTotal(payment) {
  const grossAmount = Number(payment?.grossAmount);
  return Number.isFinite(grossAmount)
    ? grossAmount
    : (Number(payment?.amount) || 0) + (Number(payment?.refundAmount) || 0);
}
const selectedShiftRevenue = computed(() => {
  const shift = selectedShift.value;
  if (!shift) return null;
  if (shift.id === endShiftReportShiftId.value && endShiftReportLoaded.value) {
    return sumShiftRevenue(endShiftSummary.value.paymentTotals);
  }
  if (Array.isArray(shift.endShiftReport?.paymentTotals)) {
    return sumShiftRevenue(shift.endShiftReport.paymentTotals);
  }
  if (shift.status === "open" && shift.id === currentShift.value?.id) return null;
  return selectedShiftOrders.value.reduce(
    (total, order) => total + Math.max(
      0,
      (Number(order.total) || 0) - refundedAmountForShift(order, shift)
    ),
    0
  );
});
const selectedShiftNetRevenue = computed(() => {
  const shift = selectedShift.value;
  if (!shift) return null;
  const report = shift.id === endShiftReportShiftId.value && endShiftReportLoaded.value
    ? endShiftSummary.value
    : shift.endShiftReport;
  if (!Array.isArray(report?.paymentTotals) || !Array.isArray(report?.chargeTotals)) {
    return null;
  }
  return sumShiftRevenueExcludingTax(report.paymentTotals, report.chargeTotals);
});
const expectedClosingCash = computed(() =>
  Number(currentShift.value?.openingCash || 0) + endShiftSummary.value.cashTotal
);
const closingCashValue = computed(() => {
  const amount = parseCashInput(closingCashInput.value);
  return amount !== null && Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
});
const closingCashVariance = computed(() =>
  closingCashValue.value === null
    ? null
    : calculateShiftCashVariance(
        currentShift.value?.openingCash || 0,
        endShiftSummary.value.cashTotal,
        closingCashValue.value
      )
);
const closingCashVarianceLabel = computed(() => {
  if (closingCashVariance.value === null) return "";
  if (closingCashVariance.value === 0) return `Sesuai (${formatRupiah(0)})`;
  const sign = closingCashVariance.value > 0 ? "+" : "-";
  return `(${sign}${formatRupiah(Math.abs(closingCashVariance.value))})`;
});

function toLocalDateInput(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString(language.value === "en" ? "en-US" : "id-ID");
}

function openOrderNumber(order) {
  const id = String(order?.id || "");
  const suffix = id.replace(/\D/g, "").slice(-3) || id.replace(/[^a-z0-9]/gi, "").slice(-3);
  return `ORD-${String(suffix || "000").toUpperCase().padStart(3, "0")}`;
}

function openOrderElapsed(createdAt) {
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return "00:00";
  const elapsedSeconds = Math.max(0, Math.floor((openOrdersClock.value - created.getTime()) / 1000));
  const hours = Math.floor(elapsedSeconds / 3600);
  const minutes = Math.floor((elapsedSeconds % 3600) / 60);
  const seconds = elapsedSeconds % 60;
  const parts = [minutes, seconds].map(value => String(value).padStart(2, "0"));
  return hours > 0 ? [hours, ...parts].map((value, index) => index === 0 ? String(value).padStart(2, "0") : value).join(":") : `${parts[0]}:${parts[1]}`;
}

function refundedQuantity(item) {
  return (item.order_item_refunds || []).reduce(
    (total, refund) => total + Number(refund.quantity || 0),
    0
  );
}

function refundedAmount(order) {
  return (order.order_items || []).reduce(
    (total, item) => total + (item.order_item_refunds || []).reduce(
      (itemTotal, refund) => itemTotal + Number(refund.amount || 0),
      0
    ),
    0
  );
}

function refundedAmountForShift(order, shift) {
  const shiftStart = new Date(shift.startedAt).getTime();
  const shiftEnd = new Date(shift.endedAt || new Date().toISOString()).getTime();
  return (order.order_items || []).reduce(
    (total, item) => total + (item.order_item_refunds || []).reduce(
      (itemTotal, refund) => {
        const refundedAt = new Date(refund.created_at).getTime();
        return refundedAt >= shiftStart && refundedAt <= shiftEnd
          ? itemTotal + (Number(refund.amount) || 0)
          : itemTotal;
      },
      0
    ),
    0
  );
}

function chargeAmount(charge) {
  return Math.round(netSubtotal.value * Number(charge.percentage) / 100);
}

async function loadKasirPromotions() {
  if (!supabase) {
    promotionsLoaded.value = false;
    promotionsError.value = "Layanan aplikasi belum tersedia.";
    return false;
  }
  promotionsLoading.value = true;
  promotionsError.value = "";
  try {
    const { data, error } = await supabase
      .from("kasir_promotions")
      .select("id, code, title, promotion_type, discount_percentage, qualifying_menu_group, qualifying_category_ids, buy_quantity, reward_quantity, qualifying_product_ids, reward_product_ids, spend_tiers, show_in_cashier")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    kasirPromotions.value = data || [];
    if (deviceSettings.value.keepPromotionsAfterCheckout) {
      const promotionsByCode = new Map(kasirPromotions.value.map(promotion => [
        normalizePromotionCode(promotion.code),
        promotion
      ]));
      appliedPromotions.value = normalizeRetainedPromotionCodes(
        deviceSettings.value.retainedPromotionCodes
      )
        .map(code => promotionsByCode.get(code))
        .filter(Boolean);
    }
    promotionsLoaded.value = true;
    return true;
  } catch (error) {
    console.error("Gagal memuat kode Diskon/Promo:", error);
    promotionsLoaded.value = false;
    promotionsError.value = `Kode Diskon/Promo gagal dimuat: ${error.message}`;
    return false;
  } finally {
    promotionsLoading.value = false;
  }
}

function applyPromotionCode() {
  const code = normalizePromotionCode(promotionCodeInput.value);
  if (!code) {
    promotionError.value = "Masukkan kode Diskon/Promo terlebih dahulu.";
    return;
  }
  if (!promotionsLoaded.value) {
    promotionError.value = promotionsError.value || "Tunggu sampai kode Diskon/Promo selesai dimuat.";
    return;
  }
  const promotion = kasirPromotions.value.find(item =>
    normalizePromotionCode(item.code) === code
  );
  if (!promotion) {
    promotionError.value = "Kode Diskon/Promo tidak ditemukan atau sedang nonaktif.";
    return;
  }
  applyPromotion(promotion);
}

function applyPromotion(promotion) {
  const promotionCode = normalizePromotionCode(promotion.code);
  if (appliedPromotions.value.some(item =>
    normalizePromotionCode(item.code) === promotionCode
  )) {
    promotionError.value = "Kode Diskon/Promo tersebut sudah diterapkan.";
    return;
  }
  const nextPromotions = [...appliedPromotions.value, promotion];
  if (
    deviceSettings.value.keepPromotionsAfterCheckout &&
    !persistRetainedPromotionCodes(nextPromotions.map(item => item.code))
  ) return;
  appliedPromotions.value = nextPromotions;
  promotionCodeInput.value = "";
  promotionError.value = "";
  checkoutRequestId.value = "";
}

function promotionQuickDescription(promotion) {
  if (promotion.promotion_type === "discount_percentage") {
    return `${translate("Diskon")} ${Number(promotion.discount_percentage)}% ${translate("seluruh transaksi")}`;
  }
  if (promotion.promotion_type === "discount_category") {
    const subcategoryCount = Array.isArray(promotion.qualifying_category_ids)
      ? promotion.qualifying_category_ids.length
      : 0;
    return `${translate("Diskon")} ${Number(promotion.discount_percentage)}% · ${promotion.qualifying_menu_group} · ${
      subcategoryCount
        ? `${subcategoryCount} ${translate("subkategori")}`
        : translate("semua subkategori")
    }`;
  }
  if (promotion.promotion_type === "buy_x_get_y") {
    return `${translate("Beli")} ${promotion.buy_quantity} · ${translate("dapat")} ${promotion.reward_quantity} ${translate("hadiah")}`;
  }
  const tierCount = Array.isArray(promotion.spend_tiers)
    ? promotion.spend_tiers.length
    : 0;
  return `${translate("Minimal belanja dapat hadiah")} · ${tierCount} ${translate("tingkat")}`;
}

function isPromotionApplied(promotion) {
  return appliedPromotions.value.some(item =>
    normalizePromotionCode(item.code) === normalizePromotionCode(promotion.code)
  );
}

function clearAppliedPromotion(promotion) {
  const code = normalizePromotionCode(promotion?.code);
  const nextPromotions = appliedPromotions.value.filter(item =>
    normalizePromotionCode(item.code) !== code
  );
  if (
    deviceSettings.value.keepPromotionsAfterCheckout &&
    !persistRetainedPromotionCodes(nextPromotions.map(item => item.code))
  ) return;
  appliedPromotions.value = nextPromotions;
  cart.value = cart.value.map(item => {
    const promoGiftQuantities = { ...(item.promoGiftQuantities || {}) };
    delete promoGiftQuantities[code];
    return {
      ...item,
      promoGiftQuantities,
      promoFreeQuantity: Object.values(promoGiftQuantities).reduce(
        (total, quantity) => total + (Number(quantity) || 0),
        0
      )
    };
  });
  promotionError.value = "";
  checkoutRequestId.value = "";
}

function resetPromotionSelection() {
  appliedPromotions.value = [];
  promotionCodeInput.value = "";
  promotionError.value = "";
  cart.value = cart.value.map(item => ({
    ...item,
    promoFreeQuantity: 0,
    promoGiftQuantities: {}
  }));
}

function setPromoFreeQuantity(item, code, value) {
  const quantity = Number(value);
  const normalizedCode = normalizePromotionCode(code);
  const otherAllocatedQuantity = Object.entries(item.promoGiftQuantities || {})
    .filter(([allocatedCode]) => normalizePromotionCode(allocatedCode) !== normalizedCode)
    .reduce((total, [, allocatedQuantity]) =>
      total + Math.max(0, Number(allocatedQuantity) || 0), 0
    );
  const nextQuantity = Number.isSafeInteger(quantity)
    ? Math.max(0, Math.min(item.quantity - otherAllocatedQuantity, quantity))
    : 0;
  const promoGiftQuantities = { ...(item.promoGiftQuantities || {}) };
  if (nextQuantity) promoGiftQuantities[normalizedCode] = nextQuantity;
  else delete promoGiftQuantities[normalizedCode];
  item.promoGiftQuantities = promoGiftQuantities;
  item.promoFreeQuantity = Object.values(promoGiftQuantities).reduce(
    (total, allocatedQuantity) => total + (Number(allocatedQuantity) || 0),
    0
  );
  checkoutRequestId.value = "";
}

function availablePromoGiftQuantity(item, code) {
  const normalizedCode = normalizePromotionCode(code);
  const otherAllocatedQuantity = Object.entries(item.promoGiftQuantities || {})
    .filter(([allocatedCode]) => normalizePromotionCode(allocatedCode) !== normalizedCode)
    .reduce((total, [, quantity]) => total + Math.max(0, Number(quantity) || 0), 0);
  return Math.max(0, Number(item.quantity) - otherAllocatedQuantity);
}

function persistRetainedPromotionCodes(codes) {
  const nextSettings = {
    ...deviceSettings.value,
    retainedPromotionCodes: normalizeRetainedPromotionCodes(codes)
  };
  if (!saveDeviceData(
    KASIR_DEVICE_SETTINGS_KEY,
    nextSettings,
    "Promo yang dipertahankan setelah checkout"
  )) return false;
  deviceSettings.value = nextSettings;
  return true;
}

function updateKeepPromotionsAfterCheckout(enabled) {
  const nextSettings = {
    ...deviceSettings.value,
    keepPromotionsAfterCheckout: enabled,
    retainedPromotionCodes: enabled
      ? normalizeRetainedPromotionCodes(
        appliedPromotions.value.map(promotion => promotion.code)
      )
      : []
  };
  if (saveDeviceData(
    KASIR_DEVICE_SETTINGS_KEY,
    nextSettings,
    "Pengaturan promo setelah checkout"
  )) {
    deviceSettings.value = nextSettings;
  }
}

function clampPromoGiftAllocations(item) {
  let remainingQuantity = Number(item.quantity) || 0;
  const promoGiftQuantities = {};
  for (const [code, quantity] of Object.entries(item.promoGiftQuantities || {})) {
    const allocatedQuantity = Math.min(
      remainingQuantity,
      Math.max(0, Math.trunc(Number(quantity) || 0))
    );
    if (allocatedQuantity > 0) promoGiftQuantities[code] = allocatedQuantity;
    remainingQuantity -= allocatedQuantity;
  }
  item.promoGiftQuantities = promoGiftQuantities;
  item.promoFreeQuantity = Object.values(promoGiftQuantities).reduce(
    (total, quantity) => total + quantity,
    0
  );
}

function getOrderDisplayNumber(order) {
  const savedNumber = Number(order.display_order_number);
  if (Number.isSafeInteger(savedNumber) && savedNumber > 0) return savedNumber;
  const shift = getShiftForOrder(order, shiftSessions.value, props.employeeId);
  const number = Number(shift?.orderNumbers?.[String(order.id)]);
  return Number.isSafeInteger(number) && number > 0 ? number : order.id;
}

function openOrderDetails(order) {
  selectedOrder.value = {
    ...order,
    displayOrderNumber: getOrderDisplayNumber(order)
  };
}

function recordShiftOrderNumber(orderId, assignedNumber) {
  const shift = currentShift.value;
  if (!shift) return null;
  const assignment = recordShiftOrderNumberInShift(shift, orderId, assignedNumber);
  if (!assignment.changed) return assignment.orderNumber;
  const nextShifts = shiftSessions.value.map(item =>
    item.id === shift.id ? assignment.shift : item
  );
  if (!saveDeviceData(KASIR_SHIFTS_KEY, nextShifts, "Nomor pesanan shift")) return null;
  shiftSessions.value = nextShifts;
  return assignment.orderNumber;
}


function formatChargePercentage(value) {
  const percentage = Number(value);
  return Number.isFinite(percentage)
    ? `${percentage.toLocaleString(language.value === "en" ? "en-US" : "id-ID", { maximumFractionDigits: 2 })}%`
    : "";
}

function applyRemoteCashierShift(remoteShift, previousShift = currentShift.value) {
  if (!remoteShift || typeof remoteShift.id !== "string") {
    throw new Error("Data shift Kasir tidak valid.");
  }
  const isClosed = Boolean(remoteShift.ended_at);
  const matchingLocalShift = shiftSessions.value.find(shift => shift.id === remoteShift.id);
  const localShift = matchingLocalShift || previousShift;
  const endShiftReport = getShiftEndReportForRemoteUpdate(
    remoteShift.id,
    matchingLocalShift,
    previousShift
  );
  const mappedShift = {
    id: remoteShift.id,
    employeeName: String(remoteShift.employee_name || "Kasir"),
    employeeId: String(remoteShift.cashier_id || props.employeeId),
    startedAt: remoteShift.started_at || localShift?.startedAt || new Date().toISOString(),
    endedAt: remoteShift.ended_at || "",
    openingCash: Number(remoteShift.opening_cash) || 0,
    closingCash: remoteShift.closing_cash === null || remoteShift.closing_cash === undefined
      ? null
      : Number(remoteShift.closing_cash),
    orderSequence: Number.isSafeInteger(Number(remoteShift.order_sequence))
      ? Number(remoteShift.order_sequence)
      : 0,
    orderNumbers: localShift?.orderNumbers || {},
    status: isClosed ? "closed" : "open",
    ...(endShiftReport ? { endShiftReport } : {})
  };
  const nextShifts = [
    mappedShift,
    ...shiftSessions.value.filter(shift =>
      shift.status === "closed" && shift.id !== mappedShift.id
    )
  ];
  if (!saveDeviceData(KASIR_SHIFTS_KEY, nextShifts, "Sinkronisasi shift Kasir")) return null;
  shiftSessions.value = nextShifts;
  selectedShiftId.value = mappedShift.id;
  return mappedShift;
}

async function syncSharedCashierShift() {
  if (!supabase || !props.employeeId) throw new Error("Sesi akun Kasir tidak tersedia.");
  const localShift = currentShift.value;
  const { data, error } = localShift
    ? await supabase.rpc("start_kasir_shift", {
      p_started_at: localShift.startedAt,
      p_opening_cash: localShift.openingCash,
      p_employee_name: localShift.employeeName || props.employeeName || "Kasir"
    })
    : await supabase.rpc("get_kasir_current_shift");
  if (error) throw error;
  if (!data) return null;
  if (data.ended_at && !localShift &&
      !shiftSessions.value.some(shift => shift.id === data.id)) {
    return null;
  }
  const mappedShift = applyRemoteCashierShift(data, localShift);
  if (!mappedShift) {
    throw new Error(errorMessage.value || "Shift Kasir gagal disimpan di perangkat.");
  }
  if (data.ended_at && localShift) {
    statusMessage.value = "Shift ini sudah diakhiri dari perangkat lain.";
  }
  return mappedShift;
}

async function syncCashierShiftHistory() {
  if (!supabase || !props.employeeId) {
    throw new Error("Sesi akun Kasir tidak tersedia untuk menyinkronkan riwayat shift.");
  }
  const request = ++cashierShiftHistorySyncRequest;
  const pageSize = 500;
  const remoteShifts = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from("kasir_shifts")
      .select("id, cashier_id, employee_name, opening_cash, closing_cash, started_at, ended_at, order_sequence")
      .eq("cashier_id", props.employeeId)
      .order("started_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    remoteShifts.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  if (request !== cashierShiftHistorySyncRequest) return shiftSessions.value;

  const nextShifts = reconcileCashierShiftHistory(
    remoteShifts,
    shiftSessions.value,
    props.employeeId
  );
  if (!saveDeviceData(KASIR_SHIFTS_KEY, nextShifts, "Sinkronisasi riwayat shift Kasir")) {
    throw new Error(errorMessage.value || "Riwayat shift Kasir gagal disimpan di perangkat.");
  }
  shiftSessions.value = nextShifts;
  if (!nextShifts.some(shift => shift.id === selectedShiftId.value)) {
    selectedShiftId.value =
      currentShift.value?.id ||
      visibleShiftHistory.value[0]?.id ||
      "";
  }
  return nextShifts;
}

function syncCashierShiftHistoryInBackground() {
  void syncCashierShiftHistory().catch(error => {
    console.error("Gagal menyinkronkan riwayat shift Kasir:", error);
    errorMessage.value = `Riwayat shift Kasir gagal disinkronkan: ${error.message}`;
  });
}

async function loadDeviceData() {
  cashierStartupPhase.value = "loadingShift";
  cashierStartupError.value = "";
  cashierStartupErrorType.value = "";
  try {
    const savedOrders = JSON.parse(localStorage.getItem(KASIR_OPEN_ORDERS_KEY) || "[]");
    const savedShifts = JSON.parse(localStorage.getItem(KASIR_SHIFTS_KEY) || "[]");
    const savedSettings = JSON.parse(localStorage.getItem(KASIR_DEVICE_SETTINGS_KEY) || "{}");
    if (
      !Array.isArray(savedOrders) ||
      savedOrders.some(order => !order || typeof order.id !== "string" || !Array.isArray(order.items)) ||
      !Array.isArray(savedShifts) ||
      savedShifts.some(shift =>
        !shift ||
        typeof shift.id !== "string" ||
        !["open", "closed"].includes(shift.status) ||
        !Number.isSafeInteger(Number(shift.openingCash))
      ) ||
      !savedSettings ||
      typeof savedSettings !== "object"
    ) {
      throw new Error("Data order atau shift lokal tidak valid.");
    }
    openOrders.value = savedOrders;
    shiftSessions.value = savedShifts;
    deviceSettings.value = {
      customerPrinterAddress: typeof savedSettings.customerPrinterAddress === "string"
        ? savedSettings.customerPrinterAddress
        : "",
      customerPrinterName: typeof savedSettings.customerPrinterName === "string"
        ? savedSettings.customerPrinterName
        : "",
      crewPrinterAddress: typeof savedSettings.crewPrinterAddress === "string"
        ? savedSettings.crewPrinterAddress
        : "",
      crewPrinterName: typeof savedSettings.crewPrinterName === "string"
        ? savedSettings.crewPrinterName
        : "",
      preparationQueueEnabled: savedSettings.preparationQueueEnabled === true,
      keepPromotionsAfterCheckout: savedSettings.keepPromotionsAfterCheckout === true,
      retainedPromotionCodes: normalizeRetainedPromotionCodes(
        savedSettings.retainedPromotionCodes
      ),
      printerAliases: normalizePrinterAliases(savedSettings.printerAliases),
      printerConfigs: normalizePrinterConfigurations(savedSettings)
    };
    selectedShiftId.value =
      shiftSessions.value.find(shift => shift.status === "open")?.id ||
      visibleShiftHistory.value[0]?.id ||
      "";
  } catch (error) {
    console.error("Gagal membaca data kasir di perangkat:", error);
    errorMessage.value = `Data kasir lokal gagal dibaca: ${error.message}`;
    cashierStartupError.value = errorMessage.value;
    cashierStartupErrorType.value = "device";
  } finally {
    if (cashierStartupErrorType.value === "device") {
      cashierStartupPhase.value = "error";
    } else {
      try {
        await syncSharedCashierShift();
        if (currentShift.value) {
          void syncCashierStartup().then(syncCashierShiftHistoryInBackground);
        } else {
          cashierStartupPhase.value = "openingCash";
          syncCashierShiftHistoryInBackground();
        }
      } catch (error) {
        console.error("Gagal menyinkronkan shift Kasir:", error);
        cashierStartupError.value = `Shift Kasir gagal disinkronkan: ${error.message}`;
        cashierStartupErrorType.value = "sync";
        cashierStartupPhase.value = "error";
      }
    }
  }
}

async function syncCashierStartup() {
  if (cashierStartupSyncing.value) return false;
  cashierReady.value = false;
  cashierStartupSyncing.value = true;
  cashierStartupPhase.value = "syncing";
  cashierStartupProgress.value = 0;
  cashierStartupError.value = "";
  cashierStartupErrorType.value = "";

  const steps = [
    { label: "Menyinkronkan menu...", load: loadProducts },
    { label: "Menyinkronkan pajak dan biaya...", load: loadKasirCharges },
    { label: "Menyinkronkan metode pembayaran...", load: loadPaymentMethods },
    { label: "Memuat transaksi terbaru...", load: loadOrders }
  ];

  try {
    let completedSteps = 0;
    const results = await Promise.all(steps.map(async step => {
      const loaded = await step.load();
      completedSteps += 1;
      cashierStartupStep.value = loaded ? step.label : `Gagal ${step.label.toLocaleLowerCase("id-ID")}`;
      cashierStartupProgress.value = Math.round((completedSteps / steps.length) * 100);
      return { step, loaded };
    }));
    const failedStep = results.find(result => !result.loaded);
    if (failedStep) {
      throw new Error(
        errorMessage.value ||
        chargesError.value ||
        paymentMethodsError.value ||
        `Gagal ${failedStep.step.label.toLocaleLowerCase("id-ID")}`
      );
    }
    cashierStartupStep.value = "Sinkronisasi selesai.";
    lastSyncAt.value = new Date().toISOString();
    cashierStartupPhase.value = "ready";
    cashierReady.value = true;
    return true;
  } catch (error) {
    console.error("Persiapan awal Kasir gagal:", error);
    cashierStartupError.value = error.message;
    cashierStartupErrorType.value = "sync";
    cashierStartupPhase.value = "error";
    return false;
  } finally {
    cashierStartupSyncing.value = false;
  }
}

async function retryCashierStartup() {
  if (cashierStartupErrorType.value === "device") {
    await loadDeviceData();
    return;
  }
  try {
    cashierStartupError.value = "";
    cashierStartupErrorType.value = "";
    const shift = await syncSharedCashierShift();
    if (shift?.status === "open" || currentShift.value) {
      await syncCashierStartup();
    } else {
      cashierStartupPhase.value = "openingCash";
    }
    syncCashierShiftHistoryInBackground();
  } catch (error) {
    console.error("Gagal menyinkronkan ulang shift Kasir:", error);
    cashierStartupError.value = `Shift Kasir gagal disinkronkan: ${error.message}`;
    cashierStartupErrorType.value = "sync";
    cashierStartupPhase.value = "error";
  }
}

function saveDeviceData(key, value, label) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    console.error(`Gagal menyimpan ${label}:`, error);
    errorMessage.value = `${label} gagal disimpan di perangkat: ${error.message}`;
    return false;
  }
}

function updatePreparationQueueSetting(event) {
  const nextSettings = {
    ...deviceSettings.value,
    preparationQueueEnabled: event.target.checked
  };
  if (saveDeviceData(
    KASIR_DEVICE_SETTINGS_KEY,
    nextSettings,
    "Pengaturan antrean pesanan digital"
  )) {
    deviceSettings.value = nextSettings;
  }
}

async function loadBluetoothPrinters() {
  if (!nativeBluetoothPrinting) {
    errorMessage.value = translate("Pilih printer Bluetooth yang tersedia pada perangkat ini.");
    return;
  }
  bluetoothPrintersLoading.value = true;
  errorMessage.value = "";
  try {
    bluetoothPrinters.value = await listPairedPrinters();
    bluetoothPrintersLoaded.value = true;
    const pairedAddresses = new Set(bluetoothPrinters.value.map(printer => printer.address));
    nearbyBluetoothPrinters.value = nearbyBluetoothPrinters.value.map(printer => ({
      ...printer,
      paired: pairedAddresses.has(printer.address)
    }));
    statusMessage.value = bluetoothPrinters.value.length
      ? `${bluetoothPrinters.value.length} perangkat Bluetooth dipasangkan.`
      : translate("Belum ada printer dipasangkan. Periksa pengaturan Bluetooth perangkat.");
  } catch (error) {
    console.error("Gagal memuat printer Bluetooth:", error);
    errorMessage.value = `Printer Bluetooth gagal dimuat: ${error.message}`;
  } finally {
    bluetoothPrintersLoading.value = false;
  }
}

async function searchNearbyBluetoothPrinters() {
  if (!nativeBluetoothPrinting) {
    errorMessage.value = translate("Pencarian printer Bluetooth tidak tersedia pada perangkat ini.");
    return;
  }
  bluetoothScanning.value = true;
  nearbyBluetoothPrinters.value = [];
  errorMessage.value = "";
  try {
    const pairedAddresses = new Set(bluetoothPrinters.value.map(printer => printer.address));
    nearbyBluetoothPrinters.value = (await scanBluetoothPrinters()).map(printer => ({
      ...printer,
      paired: Boolean(printer.paired) || pairedAddresses.has(printer.address)
    }));
    const count = nearbyBluetoothPrinters.value.length;
    statusMessage.value = count
      ? `${count} perangkat Bluetooth ditemukan. Pilih printer lalu tekan Pair.`
      : "Printer tidak ditemukan. Pastikan printer menyala dan mode pairing aktif, lalu coba lagi.";
  } catch (error) {
    console.error("Pencarian printer Bluetooth gagal:", error);
    errorMessage.value = `Pencarian printer gagal: ${error.message}`;
  } finally {
    bluetoothScanning.value = false;
  }
}

async function refreshBluetoothPrinters() {
  if (!nativeBluetoothPrinting || printerRefreshing.value) return;
  printerRefreshing.value = true;
  try {
    await loadBluetoothPrinters();
    if (errorMessage.value) return;
    await searchNearbyBluetoothPrinters();
  } finally {
    printerRefreshing.value = false;
  }
}

async function pairNearbyBluetoothPrinter(printer) {
  if (!printer?.address || printer.paired) return;
  pairingPrinterAddress.value = printer.address;
  errorMessage.value = "";
  try {
    const result = await pairBluetoothPrinter(printer.address);
    if (result?.paired) {
      statusMessage.value = `${result.name || printer.name} sudah dipasangkan.`;
      await loadBluetoothPrinters();
      const pairedPrinter = bluetoothPrinters.value.find(
        item => item.address === printer.address
      );
      if (pairedPrinter) selectBluetoothPrinter(pairedPrinter);
    } else {
      statusMessage.value = `${translate("Dialog konfirmasi printer")}: ${result?.name || printer.name}. ${translate("Selesaikan konfirmasi pada perangkat, lalu muat ulang daftar printer.")}`;
    }
  } catch (error) {
    console.error("Pairing printer Bluetooth gagal:", error);
    errorMessage.value = `Pairing printer gagal: ${error.message}`;
  } finally {
    pairingPrinterAddress.value = "";
  }
}

function selectBluetoothPrinter(printer) {
  if (!printer?.address) return;
  const printerConfigs = {
    ...deviceSettings.value.printerConfigs,
    [printer.address]: getPrinterConfiguration(printer.address)
  };
  const nextSettings = { ...deviceSettings.value, printerConfigs };
  if (!saveDeviceData(
    KASIR_DEVICE_SETTINGS_KEY,
    nextSettings,
    "Pemilihan printer Bluetooth"
  )) {
    return;
  }
  deviceSettings.value = nextSettings;
  statusMessage.value = `${printer.name || printer.address} dipilih untuk aplikasi.`;
}

function removeBluetoothPrinterSelection(printer) {
  if (!printer?.address) return;
  const printerConfigs = { ...deviceSettings.value.printerConfigs };
  delete printerConfigs[printer.address];
  const nextSettings = {
    ...deviceSettings.value,
    printerConfigs,
    customerPrinterAddress:
      deviceSettings.value.customerPrinterAddress === printer.address
        ? ""
        : deviceSettings.value.customerPrinterAddress,
    crewPrinterAddress:
      deviceSettings.value.crewPrinterAddress === printer.address
        ? ""
        : deviceSettings.value.crewPrinterAddress
  };
  if (!saveDeviceData(
    KASIR_DEVICE_SETTINGS_KEY,
    nextSettings,
    "Pembatalan pilihan printer Bluetooth"
  )) {
    return;
  }
  deviceSettings.value = nextSettings;
  statusMessage.value = `${printer.name || printer.address} dibatalkan dari aplikasi.`;
}

async function chooseWebSerialPrinter() {
  if (!webSerialPrintingAvailable || webSerialPrinterSelecting.value) return;
  webSerialPrinterSelecting.value = true;
  errorMessage.value = "";
  try {
    selectedWebSerialPort.value = await requestWebSerialPrinter();
    if (!deviceSettings.value.printerConfigs[WEB_SERIAL_PRINTER_ADDRESS]) {
      const printerConfigs = {
        ...deviceSettings.value.printerConfigs,
        [WEB_SERIAL_PRINTER_ADDRESS]: {
          ...getPrinterConfiguration(WEB_SERIAL_PRINTER_ADDRESS),
          printTo: "customer"
        }
      };
      const nextSettings = { ...deviceSettings.value, printerConfigs };
      if (!saveDeviceData(KASIR_DEVICE_SETTINGS_KEY, nextSettings, "Pengaturan printer desktop")) {
        return;
      }
      deviceSettings.value = nextSettings;
    }
    openPrinterSettings(WEB_SERIAL_PRINTER);
    statusMessage.value = "Printer Bluetooth Classic desktop dipilih. Atur tujuan cetak pada pengaturan printer.";
  } catch (error) {
    if (error?.name === "NotFoundError") {
      statusMessage.value = "Pemilihan printer dibatalkan.";
    } else {
      console.error("Pemilihan printer serial gagal:", error);
      errorMessage.value = `Printer Bluetooth Classic gagal dipilih: ${error.message}`;
    }
  } finally {
    webSerialPrinterSelecting.value = false;
  }
}

async function resolveWebSerialPrinterPort() {
  if (selectedWebSerialPort.value) return selectedWebSerialPort.value;
  const authorizedPorts = await getAuthorizedWebSerialPrinters();
  if (authorizedPorts.length === 1) {
    selectedWebSerialPort.value = authorizedPorts[0];
    return authorizedPorts[0];
  }
  if (authorizedPorts.length > 1) {
    throw new Error("Ada beberapa port serial yang diizinkan. Pilih ulang printer dari Pengaturan Kasir.");
  }
  throw new Error("Pilih printer Bluetooth Classic dari Pengaturan Kasir terlebih dahulu.");
}

async function printConfiguredPrinterBytes(address, bytes, copies = 1, copyDelaySeconds = 0) {
  if (address === WEB_SERIAL_PRINTER_ADDRESS) {
    const port = await resolveWebSerialPrinterPort();
    return printWebSerialBytes(port, bytes, copies, copyDelaySeconds);
  }
  return printBluetoothBytes(address, bytes, copies, copyDelaySeconds);
}

function normalizePrinterAliases(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([address, alias]) => address.trim() && typeof alias === "string")
    .map(([address, alias]) => [address, alias.trim().slice(0, 40)])
    .filter(([, alias]) => alias)
  );
}

function normalizePrinterConfigurations(settings) {
  const savedConfigs = settings?.printerConfigs &&
    typeof settings.printerConfigs === "object" &&
    !Array.isArray(settings.printerConfigs)
    ? settings.printerConfigs
    : {};
  const printerAliases = normalizePrinterAliases(settings?.printerAliases);
  const addresses = new Set([
    ...Object.keys(savedConfigs),
    ...Object.keys(printerAliases),
    settings?.customerPrinterAddress,
    settings?.crewPrinterAddress
  ].filter(address => typeof address === "string" && address.trim()));

  return Object.fromEntries([...addresses].map(address => {
    const saved = savedConfigs[address] &&
      typeof savedConfigs[address] === "object" &&
      !Array.isArray(savedConfigs[address])
      ? savedConfigs[address]
      : {};
    const legacyType = address === settings?.customerPrinterAddress
      ? "customer"
      : address === settings?.crewPrinterAddress ? "crew" : "";
    const paperWidth = Number(saved.paperWidth);
    const copies = Number(saved.copies);
    const printTo = ["customer", "crew"].includes(saved.printTo)
      ? saved.printTo
      : legacyType;
    const copyDelays = normalizePrinterCopyDelays(saved);
    const selectedCopyDelay = copyDelays[printTo] ||
      { enabled: false, seconds: DEFAULT_PRINTER_COPY_DELAY_SECONDS };
    return [address, {
      alias: typeof saved.alias === "string"
        ? saved.alias.trim().slice(0, 40)
        : printerAliases[address] || "",
      paperWidth: [58, 75, 80].includes(paperWidth) ? paperWidth : 58,
      copies: Number.isInteger(copies) && copies >= 1 && copies <= 5 ? copies : 1,
      printTo,
      customerCopyFormats: normalizeCustomerReceiptCopyFormats(saved.customerCopyFormats),
      crewCopyMenuGroups: normalizeCrewReceiptCopyGroups(
        saved.crewCopyMenuGroups,
        null
      ),
      copyDelays,
      copyDelayEnabled: selectedCopyDelay.enabled,
      copyDelaySeconds: selectedCopyDelay.seconds,
      shiftPrintEnabled: saved.shiftPrintEnabled === true,
      shiftPrintCopies: Number.isInteger(Number(saved.shiftPrintCopies)) &&
        Number(saved.shiftPrintCopies) >= 1 &&
        Number(saved.shiftPrintCopies) <= 5
        ? Number(saved.shiftPrintCopies)
        : 1,
      shiftPrintPaperWidth: [58, 75, 80].includes(Number(saved.shiftPrintPaperWidth))
        ? Number(saved.shiftPrintPaperWidth)
        : [58, 75, 80].includes(paperWidth) ? paperWidth : 58,
      refundPrintEnabled: saved.refundPrintEnabled === true,
      refundPrintCopies: Number.isInteger(Number(saved.refundPrintCopies)) &&
        Number(saved.refundPrintCopies) >= 1 &&
        Number(saved.refundPrintCopies) <= 5
        ? Number(saved.refundPrintCopies)
        : 1,
      refundPrintPaperWidth: [58, 75, 80].includes(Number(saved.refundPrintPaperWidth))
        ? Number(saved.refundPrintPaperWidth)
        : [58, 75, 80].includes(paperWidth) ? paperWidth : 58
    }];
  }));
}

function getPrinterConfiguration(address) {
  const saved = deviceSettings.value.printerConfigs[address];
  if (saved) return saved;
  const printTo = address === deviceSettings.value.customerPrinterAddress
    ? "customer"
    : address === deviceSettings.value.crewPrinterAddress ? "crew" : "";
  return {
    alias: deviceSettings.value.printerAliases[address] || "",
    paperWidth: 58,
    copies: 1,
    printTo,
    customerCopyFormats: createDefaultCustomerReceiptCopyFormats(),
    crewCopyMenuGroups: createDefaultCrewReceiptCopyGroups(configuredMenuGroups.value),
    copyDelays: createDefaultPrinterCopyDelays(),
    copyDelayEnabled: false,
    copyDelaySeconds: DEFAULT_PRINTER_COPY_DELAY_SECONDS,
    shiftPrintEnabled: false,
    shiftPrintCopies: 1,
    shiftPrintPaperWidth: 58,
    refundPrintEnabled: false,
    refundPrintCopies: 1,
    refundPrintPaperWidth: 58
  };
}

function printerDisplayName(printer) {
  return getPrinterConfiguration(printer.address).alias || printer.name;
}

function anotherPrinterHasShiftPrintEnabled(address) {
  return Object.entries(deviceSettings.value.printerConfigs).some(
    ([printerAddress, config]) =>
      printerAddress !== address && config.shiftPrintEnabled === true
  );
}

function anotherPrinterHasRefundPrintEnabled(address) {
  return Object.entries(deviceSettings.value.printerConfigs).some(
    ([printerAddress, config]) =>
      printerAddress !== address && config.refundPrintEnabled === true
  );
}

function openPrinterSettings(printer) {
  selectedPrinter.value = printer;
  printerSettingsActiveTab.value = "receipt";
  printerPreviewCopyIndex.value = 0;
  printerReportPreviewType.value = "shift";
  printerTestError.value = "";
  printerTestStatus.value = "";
  printerReportTestError.value = "";
  printerReportTestStatus.value = "";
  const config = getPrinterConfiguration(printer.address);
  printerConfigDraft.value = {
    ...config,
    customerCopyFormats: [...config.customerCopyFormats],
    crewCopyMenuGroups: normalizeCrewReceiptCopyGroups(
      config.crewCopyMenuGroups,
      configuredMenuGroups.value
    )
  };
  printerSettingsOpen.value = true;
}

function savePrinterConfiguration() {
  if (!selectedPrinter.value) return;
  const alias = String(printerConfigDraft.value.alias || "").trim().slice(0, 40);
  const paperWidth = Number(printerConfigDraft.value.paperWidth);
  const copies = Number(printerConfigDraft.value.copies);
  const printTo = printerConfigDraft.value.printTo;
  const customerCopyFormats = printerConfigDraft.value.customerCopyFormats;
  const crewCopyMenuGroups = printerConfigDraft.value.crewCopyMenuGroups;
  const copyDelays = printerConfigDraft.value.copyDelays;
  const shiftPrintCopies = Number(printerConfigDraft.value.shiftPrintCopies);
  const shiftPrintPaperWidth = Number(printerConfigDraft.value.shiftPrintPaperWidth);
  const refundPrintCopies = Number(printerConfigDraft.value.refundPrintCopies);
  const refundPrintPaperWidth = Number(printerConfigDraft.value.refundPrintPaperWidth);
  if (
    ![58, 75, 80].includes(paperWidth) ||
    !Number.isInteger(copies) ||
    copies < 1 ||
    copies > 5 ||
    !isValidCustomerReceiptCopyFormats(customerCopyFormats) ||
    !isValidCrewReceiptCopyGroups(crewCopyMenuGroups, configuredMenuGroups.value) ||
    !isValidPrinterCopyDelays(copyDelays) ||
    !Number.isInteger(shiftPrintCopies) ||
    shiftPrintCopies < 1 ||
    shiftPrintCopies > 5 ||
    ![58, 75, 80].includes(shiftPrintPaperWidth) ||
    !Number.isInteger(refundPrintCopies) ||
    refundPrintCopies < 1 ||
    refundPrintCopies > 5 ||
    ![58, 75, 80].includes(refundPrintPaperWidth)
  ) {
    errorMessage.value = "Periksa ukuran kertas dan jumlah salinan cetak (1–5).";
    return;
  }
  if (!["customer", "crew"].includes(printTo)) {
    errorMessage.value = "Pilih nota Customer atau Karyawan untuk printer ini.";
    return;
  }
  const shiftPrintEnabled = printerConfigDraft.value.shiftPrintEnabled === true;
  const refundPrintEnabled = printerConfigDraft.value.refundPrintEnabled === true;
  if (
    shiftPrintEnabled &&
    anotherPrinterHasShiftPrintEnabled(selectedPrinter.value.address)
  ) {
    errorMessage.value = "Printer lain sudah aktif untuk Print End Shift.";
    return;
  }
  if (
    refundPrintEnabled &&
    anotherPrinterHasRefundPrintEnabled(selectedPrinter.value.address)
  ) {
    errorMessage.value = "Printer lain sudah aktif untuk Cetak Refund.";
    return;
  }

  const printerConfigs = { ...deviceSettings.value.printerConfigs };
  if (shiftPrintEnabled) {
    for (const [printerAddress, config] of Object.entries(printerConfigs)) {
      printerConfigs[printerAddress] = { ...config, shiftPrintEnabled: false };
    }
  }
  if (refundPrintEnabled) {
    for (const [printerAddress, config] of Object.entries(printerConfigs)) {
      printerConfigs[printerAddress] = { ...config, refundPrintEnabled: false };
    }
  }
  printerConfigs[selectedPrinter.value.address] = {
      alias,
      paperWidth,
      copies,
      printTo,
      customerCopyFormats,
      crewCopyMenuGroups,
      copyDelays,
      copyDelayEnabled: copyDelays[printTo].enabled,
      copyDelaySeconds: copyDelays[printTo].seconds,
      shiftPrintEnabled,
      shiftPrintCopies,
      shiftPrintPaperWidth,
      refundPrintEnabled,
      refundPrintCopies,
      refundPrintPaperWidth
  };
  const printerAliases = { ...deviceSettings.value.printerAliases };
  if (alias) printerAliases[selectedPrinter.value.address] = alias;
  else delete printerAliases[selectedPrinter.value.address];
  const nextSettings = { ...deviceSettings.value, printerAliases, printerConfigs };
  if (saveDeviceData(KASIR_DEVICE_SETTINGS_KEY, nextSettings, "Pengaturan printer")) {
    deviceSettings.value = nextSettings;
    printerSettingsOpen.value = false;
    statusMessage.value = `Pengaturan ${printerDisplayName(selectedPrinter.value)} disimpan.`;
  }
}

function savePrinterCopyDelaySettings(type, patch) {
  if (!selectedPrinter.value) return;
  if (!PRINTER_COPY_DELAY_TYPES.some(delayType => delayType.key === type)) return;
  const address = selectedPrinter.value.address;
  const currentConfig = getPrinterConfiguration(address);
  const copyDelays = {
    ...currentConfig.copyDelays,
    [type]: {
      ...currentConfig.copyDelays[type],
      ...patch
    }
  };
  const selectedCopyDelay = copyDelays[currentConfig.printTo] ||
    { enabled: false, seconds: DEFAULT_PRINTER_COPY_DELAY_SECONDS };
  const nextConfig = {
    ...currentConfig,
    copyDelays,
    copyDelayEnabled: selectedCopyDelay.enabled,
    copyDelaySeconds: selectedCopyDelay.seconds
  };
  if (
    !isValidPrinterCopyDelays(nextConfig.copyDelays)
  ) {
    printerConfigDraft.value = {
      ...printerConfigDraft.value,
      copyDelays: currentConfig.copyDelays
    };
    errorMessage.value = `Jeda antar cetakan harus berupa bilangan bulat 1–${MAX_PRINTER_COPY_DELAY_SECONDS} detik.`;
    return;
  }
  const printerConfigs = {
    ...deviceSettings.value.printerConfigs,
    [address]: nextConfig
  };
  const nextSettings = { ...deviceSettings.value, printerConfigs };
  if (saveDeviceData(KASIR_DEVICE_SETTINGS_KEY, nextSettings, "Pengaturan delay cetakan")) {
    deviceSettings.value = nextSettings;
    printerConfigDraft.value = { ...printerConfigDraft.value, copyDelays };
    statusMessage.value = `Pengaturan delay ${printerDisplayName(selectedPrinter.value)} disimpan.`;
  }
}

function saveShiftPrintSettings(patch) {
  if (!selectedPrinter.value) return;
  const address = selectedPrinter.value.address;
  if (
    patch.shiftPrintEnabled === true &&
    anotherPrinterHasShiftPrintEnabled(address)
  ) {
    errorMessage.value = "Hanya satu printer yang dapat aktif untuk Print End Shift.";
    return;
  }
  const currentConfig = getPrinterConfiguration(address);
  const nextConfig = {
    ...currentConfig,
    printTo: printerConfigDraft.value.printTo,
    shiftPrintCopies: printerConfigDraft.value.shiftPrintCopies,
    shiftPrintPaperWidth: printerConfigDraft.value.shiftPrintPaperWidth,
    ...patch
  };
  if (
    typeof nextConfig.shiftPrintEnabled !== "boolean" ||
    !Number.isInteger(nextConfig.shiftPrintCopies) ||
    nextConfig.shiftPrintCopies < 1 ||
    nextConfig.shiftPrintCopies > 5 ||
    ![58, 75, 80].includes(nextConfig.shiftPrintPaperWidth)
  ) {
    errorMessage.value = "Periksa status, jumlah salinan, dan ukuran kertas nota End Shift.";
    return;
  }
  const printerConfigs = { ...deviceSettings.value.printerConfigs };
  if (patch.shiftPrintEnabled === true) {
    for (const [printerAddress, config] of Object.entries(printerConfigs)) {
      printerConfigs[printerAddress] = { ...config, shiftPrintEnabled: false };
    }
  }
  printerConfigs[address] = nextConfig;
  const nextSettings = { ...deviceSettings.value, printerConfigs };
  if (saveDeviceData(KASIR_DEVICE_SETTINGS_KEY, nextSettings, "Pengaturan Print End Shift")) {
    deviceSettings.value = nextSettings;
    printerConfigDraft.value = { ...printerConfigDraft.value, ...patch };
    statusMessage.value = `Pengaturan Print End Shift ${printerDisplayName(selectedPrinter.value)} disimpan.`;
  }
}

function saveRefundPrintSettings(patch) {
  if (!selectedPrinter.value) return;
  const address = selectedPrinter.value.address;
  if (
    patch.refundPrintEnabled === true &&
    anotherPrinterHasRefundPrintEnabled(address)
  ) {
    errorMessage.value = "Hanya satu printer yang dapat aktif untuk Cetak Refund.";
    return;
  }
  const currentConfig = getPrinterConfiguration(address);
  const nextConfig = {
    ...currentConfig,
    refundPrintCopies: Number(printerConfigDraft.value.refundPrintCopies),
    refundPrintPaperWidth: Number(printerConfigDraft.value.refundPrintPaperWidth),
    ...patch
  };
  if (
    typeof nextConfig.refundPrintEnabled !== "boolean" ||
    !Number.isInteger(nextConfig.refundPrintCopies) ||
    nextConfig.refundPrintCopies < 1 ||
    nextConfig.refundPrintCopies > 5 ||
    ![58, 75, 80].includes(nextConfig.refundPrintPaperWidth)
  ) {
    errorMessage.value = "Periksa status, jumlah salinan, dan ukuran kertas nota refund.";
    return;
  }
  const printerConfigs = { ...deviceSettings.value.printerConfigs };
  if (patch.refundPrintEnabled === true) {
    for (const [printerAddress, config] of Object.entries(printerConfigs)) {
      printerConfigs[printerAddress] = { ...config, refundPrintEnabled: false };
    }
  }
  printerConfigs[address] = nextConfig;
  const nextSettings = { ...deviceSettings.value, printerConfigs };
  if (saveDeviceData(KASIR_DEVICE_SETTINGS_KEY, nextSettings, "Pengaturan Cetak Refund")) {
    deviceSettings.value = nextSettings;
    printerConfigDraft.value = { ...printerConfigDraft.value, ...patch };
    statusMessage.value = `Pengaturan Cetak Refund ${printerDisplayName(selectedPrinter.value)} disimpan.`;
  }
}

async function printToBluetooth(type, order) {
  const isCrew = type === "crew";
  const printers = Object.entries(deviceSettings.value.printerConfigs)
    .filter(([, config]) => config.printTo === type)
    .map(([address, config]) => ({ address, config }));
  if (!printers.length) {
    errorMessage.value = `Atur printer untuk nota ${isCrew ? "Karyawan" : "Customer"} di Pengaturan terlebih dahulu.`;
    return false;
  }
  if (printerActionPending.value) {
    errorMessage.value = "Tunggu proses cetak sebelumnya selesai.";
    return false;
  }

  printerActionPending.value = type;
  errorMessage.value = "";
  try {
    let crewCopiesPrinted = 0;
    for (const { address, config } of printers) {
      const { widthDots } = getThermalPaperFormat(config.paperWidth);
      const copyDelaySeconds = getPrinterCopyDelaySeconds(config, type);
      if (isCrew) {
        let printerCopiesPrinted = 0;
        const crewLogoRaster = crewReceiptLogoUrl.value
          ? await rasterizeReceiptLogo(
            crewReceiptLogoUrl.value,
            Math.round(widthDots * 0.18),
            widthDots
          )
          : null;
        const copyMenuGroups = normalizeCrewReceiptCopyGroups(
          config.crewCopyMenuGroups,
          configuredMenuGroups.value
        );
        for (let copyIndex = 0; copyIndex < config.copies; copyIndex += 1) {
          const copyItems = getCrewTicketItemsForGroups(
            order.items,
            copyMenuGroups[copyIndex]
          );
          if (!copyItems.length) continue;
          if (printerCopiesPrinted > 0 && copyDelaySeconds > 0) {
            await new Promise(resolve => setTimeout(resolve, copyDelaySeconds * 1000));
          }
          await printConfiguredPrinterBytes(
            address,
            formatCrewTicketEscPos(
              { ...order, items: copyItems },
              config.paperWidth,
              resolvedOutletBranding.value,
              crewLogoRaster
            ),
            1,
            0
          );
          crewCopiesPrinted += 1;
          printerCopiesPrinted += 1;
        }
        continue;
      }

      const logoRaster = outletReceiptLogoUrl.value
        ? await rasterizeReceiptLogo(
          outletReceiptLogoUrl.value,
          Math.round(widthDots * 184 / 384),
          widthDots
        )
        : null;
      const customerCopyFormats = normalizeCustomerReceiptCopyFormats(config.customerCopyFormats);
      const feedbackQrRaster = customerCopyFormats
        .slice(0, config.copies)
        .includes(CUSTOMER_RECEIPT_COPY_FORMATS.FEEDBACK)
        && outletReceiptQrUrl.value
        ? await rasterizeReceiptImage(
          outletReceiptQrUrl.value,
          220,
          widthDots
        )
        : null;
      for (let copyIndex = 0; copyIndex < config.copies; copyIndex += 1) {
        if (copyIndex > 0 && copyDelaySeconds > 0) {
          await new Promise(resolve => setTimeout(resolve, copyDelaySeconds * 1000));
        }
        const includeFeedback =
          customerCopyFormats[copyIndex] === CUSTOMER_RECEIPT_COPY_FORMATS.FEEDBACK;
        const receipt = formatCustomerReceiptEscPos(
          order,
          logoRaster,
          config.paperWidth,
          feedbackQrRaster,
          includeFeedback,
          resolvedOutletBranding.value
        );
        await printConfiguredPrinterBytes(address, receipt, 1, 0);
      }
    }
    if (isCrew && crewCopiesPrinted === 0) {
      statusMessage.value = "Tidak ada item yang cocok dengan kelompok menu pada pengaturan salinan struk karyawan.";
      return false;
    }
    statusMessage.value = `Nota ${isCrew ? "Karyawan" : "Customer"} berhasil dikirim ke ${printers.length} printer.`;
    return true;
  } catch (error) {
    console.error(`Cetak Bluetooth ${isCrew ? "Karyawan" : "Customer"} gagal:`, error);
    errorMessage.value = `Cetak ${isCrew ? "Karyawan" : "Customer"} gagal: ${error.message}`;
    return false;
  } finally {
    printerActionPending.value = "";
  }
}

async function testPrintPrinterCopy() {
  const printer = selectedPrinter.value;
  if (!printer) {
    const message = "Pilih printer sebelum menjalankan test print.";
    printerTestError.value = message;
    errorMessage.value = message;
    return;
  }
  if (printerActionPending.value) {
    const message = "Tunggu proses cetak sebelumnya selesai.";
    printerTestError.value = message;
    errorMessage.value = message;
    return;
  }

  const config = printerConfigDraft.value;
  const copyIndex = activePrinterPreviewCopyIndex.value;
  if (config.printTo !== "customer" && config.printTo !== "crew") {
    const message = "Pilih tujuan cetak sebelum menjalankan test print.";
    printerTestError.value = message;
    errorMessage.value = message;
    return;
  }
  if (
    config.printTo === "crew" &&
    !getCrewTicketItemsForGroups(
      printerPreviewOrder.items,
      normalizeCrewReceiptCopyGroups(
        config.crewCopyMenuGroups,
        configuredMenuGroups.value
      )[copyIndex]
    ).length
  ) {
    const message = "Pilih kelompok menu untuk salinan ini sebelum menjalankan test print.";
    printerTestError.value = message;
    errorMessage.value = message;
    return;
  }

  printerTestError.value = "";
  printerTestStatus.value = "";
  errorMessage.value = "";
  printerActionPending.value = "test";
  try {
    const { widthDots } = getThermalPaperFormat(config.paperWidth);
    let receipt;
    if (config.printTo === "crew") {
      const crewLogoRaster = crewReceiptLogoUrl.value
        ? await rasterizeReceiptLogo(
          crewReceiptLogoUrl.value,
          Math.round(widthDots * 0.18),
          widthDots
        )
        : null;
      const copyItems = getCrewTicketItemsForGroups(
        printerPreviewOrder.items,
        normalizeCrewReceiptCopyGroups(
          config.crewCopyMenuGroups,
          configuredMenuGroups.value
        )[copyIndex]
      );
      receipt = formatCrewTicketEscPos(
        { ...printerPreviewOrder, items: copyItems },
        config.paperWidth,
        resolvedOutletBranding.value,
        crewLogoRaster
      );
    } else {
      const logoRaster = outletReceiptLogoUrl.value
        ? await rasterizeReceiptLogo(
          outletReceiptLogoUrl.value,
          Math.round(widthDots * 184 / 384),
          widthDots
        )
        : null;
      const includeFeedback =
        normalizeCustomerReceiptCopyFormats(config.customerCopyFormats)[copyIndex] ===
        CUSTOMER_RECEIPT_COPY_FORMATS.FEEDBACK;
      const feedbackQrRaster = includeFeedback && outletReceiptQrUrl.value
        ? await rasterizeReceiptImage(outletReceiptQrUrl.value, 220, widthDots)
        : null;
      receipt = formatCustomerReceiptEscPos(
        printerPreviewOrder,
        logoRaster,
        config.paperWidth,
        feedbackQrRaster,
        includeFeedback,
        resolvedOutletBranding.value
      );
    }

    await printConfiguredPrinterBytes(printer.address, receipt, 1, 0);
    printerTestStatus.value = `${translate("Test print salinan")} ${copyIndex + 1} ${translate("berhasil dikirim ke")} ${printerDisplayName(printer)}.`;
    statusMessage.value = printerTestStatus.value;
  } catch (error) {
    console.error("Test print printer gagal:", error);
    printerTestError.value = `Test print gagal: ${error.message}`;
    errorMessage.value = printerTestError.value;
  } finally {
    printerActionPending.value = "";
  }
}

function selectPrinterReportPreview(type) {
  printerReportPreviewType.value = type;
  printerReportTestError.value = "";
  printerReportTestStatus.value = "";
}

async function testPrintReportReceipt(type) {
  selectPrinterReportPreview(type);
  const printer = selectedPrinter.value;
  const label = type === "shift" ? "rekap shift" : "refund";
  if (!printer) {
    const message = "Pilih printer sebelum menjalankan test print.";
    printerReportTestError.value = message;
    errorMessage.value = message;
    return;
  }
  if (printerActionPending.value) {
    const message = "Tunggu proses cetak sebelumnya selesai.";
    printerReportTestError.value = message;
    errorMessage.value = message;
    return;
  }

  const config = printerConfigDraft.value;
  const paperWidth = Number(
    type === "shift" ? config.shiftPrintPaperWidth : config.refundPrintPaperWidth
  );
  if (![58, 75, 80].includes(paperWidth)) {
    const message = "Periksa ukuran kertas sebelum menjalankan test print.";
    printerReportTestError.value = message;
    errorMessage.value = message;
    return;
  }

  printerReportTestError.value = "";
  printerReportTestStatus.value = "";
  errorMessage.value = "";
  printerActionPending.value = `${type}-test`;
  try {
    const { widthDots } = getThermalPaperFormat(paperWidth);
    let receipt;
    if (type === "shift") {
      const logoRaster = shiftReceiptLogoUrl.value
        ? await rasterizeReceiptLogo(
          shiftReceiptLogoUrl.value,
          Math.round(widthDots * 184 / 384),
          widthDots
        )
        : null;
      receipt = formatShiftReceiptEscPos(
        SHIFT_RECEIPT_PREVIEW_SAMPLE,
        paperWidth,
        resolvedOutletBranding.value,
        logoRaster
      );
    } else {
      const logoRaster = refundReceiptLogoUrl.value
        ? await rasterizeReceiptLogo(
          refundReceiptLogoUrl.value,
          Math.round(widthDots * 184 / 384),
          widthDots
        )
        : null;
      receipt = formatRefundReceiptEscPos(
        refundReceiptPreviewOrder,
        logoRaster,
        paperWidth,
        resolvedOutletBranding.value
      );
    }

    await printConfiguredPrinterBytes(printer.address, receipt, 1, 0);
    printerReportTestStatus.value = `Test print ${label} berhasil dikirim ke ${printerDisplayName(printer)}.`;
    statusMessage.value = printerReportTestStatus.value;
  } catch (error) {
    console.error(`Test print ${label} gagal:`, error);
    printerReportTestError.value = `Test print ${label} gagal: ${error.message}`;
    errorMessage.value = printerReportTestError.value;
  } finally {
    printerActionPending.value = "";
  }
}

async function printShiftReceipt(shift) {
  const printers = Object.entries(deviceSettings.value.printerConfigs)
    .filter(([, config]) => config.shiftPrintEnabled)
    .map(([address, config]) => ({ address, config }));
  if (!printers.length) {
    errorMessage.value = "Shift sudah ditutup, tetapi belum ada printer yang diaktifkan untuk Print End Shift.";
    return false;
  }
  if (printerActionPending.value) {
    errorMessage.value = "Shift sudah ditutup, tetapi proses cetak lain masih berjalan. Coba cetak ulang rekap setelahnya.";
    return false;
  }

  printerActionPending.value = "shift";
  errorMessage.value = "";
  let printedCount = 0;
  try {
    let shiftToPrint = shift;
    if (
      !shiftToPrint.endShiftReport ||
      !Array.isArray(shiftToPrint.endShiftReport.promotionTotals)
    ) {
      if (shiftToPrint.status !== "closed") {
        throw new Error("Rekap hanya dapat dicetak ulang untuk shift yang sudah selesai.");
      }
      selectedShiftId.value = shiftToPrint.id;
      if (!(await loadEndShiftReport(shiftToPrint))) {
        throw new Error(endShiftReportError.value || "Rekap End Shift gagal dimuat.");
      }

      shiftToPrint = {
        ...shiftToPrint,
        endShiftReport: createClosedShiftReportSnapshot(
          shiftToPrint,
          endShiftSummary.value
        )
      };
      const nextShifts = shiftSessions.value.map(item =>
        item.id === shiftToPrint.id ? shiftToPrint : item
      );
      if (!saveDeviceData(KASIR_SHIFTS_KEY, nextShifts, "Rekap End Shift")) {
        return false;
      }
      shiftSessions.value = nextShifts;
    }

    for (const { address, config } of printers) {
      const { widthDots } = getThermalPaperFormat(config.shiftPrintPaperWidth);
      const logoRaster = shiftReceiptLogoUrl.value
        ? await rasterizeReceiptLogo(
          shiftReceiptLogoUrl.value,
          Math.round(widthDots * 184 / 384),
          widthDots
        )
        : null;
      const receipt = formatShiftReceiptEscPos(
        shiftToPrint,
        config.shiftPrintPaperWidth,
        resolvedOutletBranding.value,
        logoRaster
      );
      await printConfiguredPrinterBytes(
        address,
        receipt,
        config.shiftPrintCopies,
        getPrinterCopyDelaySeconds(config, "shift")
      );
      printedCount += 1;
    }
    statusMessage.value = `Rekap shift berhasil dicetak ke ${printedCount} printer.`;
    return true;
  } catch (error) {
    console.error("Cetak rekap shift gagal:", error);
    const partialPrint = printedCount
      ? ` Berhasil dicetak ke ${printedCount} printer sebelumnya.`
      : "";
    errorMessage.value = `Shift sudah ditutup, tetapi cetak rekap gagal: ${error.message}.${partialPrint} Gunakan Cetak ulang rekap untuk mencoba lagi.`;
    return false;
  } finally {
    printerActionPending.value = "";
  }
}

async function printRefundOrder(order) {
  const printer = Object.entries(deviceSettings.value.printerConfigs)
    .find(([, config]) => config.refundPrintEnabled);
  if (!printer) {
    errorMessage.value = "Aktifkan Cetak Refund pada satu printer di Pengaturan printer terlebih dahulu.";
    return false;
  }
  if (printerActionPending.value) {
    errorMessage.value = "Tunggu proses cetak sebelumnya selesai.";
    return false;
  }

  const [address, config] = printer;
  printerActionPending.value = "refund";
  errorMessage.value = "";
  try {
    const { widthDots } = getThermalPaperFormat(config.refundPrintPaperWidth);
    const refundLogoRaster = refundReceiptLogoUrl.value
      ? await rasterizeReceiptLogo(
        refundReceiptLogoUrl.value,
        Math.round(widthDots * 184 / 384),
        widthDots
      )
      : null;
    const receipt = formatRefundReceiptEscPos(
      order,
      refundLogoRaster,
      config.refundPrintPaperWidth,
      resolvedOutletBranding.value
    );
    await printConfiguredPrinterBytes(
      address,
      receipt,
      config.refundPrintCopies,
      getPrinterCopyDelaySeconds(config, "refund")
    );
    statusMessage.value = `Nota refund berhasil dikirim ke ${printerDisplayName({ address, name: address })}.`;
    return true;
  } catch (error) {
    console.error("Cetak refund Bluetooth gagal:", error);
    errorMessage.value = `Cetak refund gagal: ${error.message}`;
    return false;
  } finally {
    printerActionPending.value = "";
  }
}

async function updateCashInput(event, field) {
  const input = event.target;
  const cursor = input.selectionStart ?? input.value.length;
  const digitsBeforeCursor = input.value.slice(0, cursor).replace(/\D/g, "").length;
  const formatted = formatCashInputValue(input.value);
  if (field === "opening") openingCashInput.value = formatted;
  if (field === "closing") closingCashInput.value = formatted;
  input.value = formatted;

  let nextCursor = 0;
  let digitsAtCursor = 0;
  while (nextCursor < formatted.length && digitsAtCursor < digitsBeforeCursor) {
    if (/\d/.test(formatted[nextCursor])) digitsAtCursor += 1;
    nextCursor += 1;
  }
  input.setSelectionRange(nextCursor, nextCursor);
}

async function startShift() {
  const openingCash = parseCashInput(openingCashInput.value);
  if (openingCash === null || !Number.isSafeInteger(openingCash) || openingCash < 0) {
    errorMessage.value = "Kas awal harus berupa angka bulat nol atau lebih.";
    return;
  }
  if (currentShift.value) {
    errorMessage.value = "Shift masih berjalan. Selesaikan shift aktif terlebih dahulu.";
    return;
  }
  const pendingShift = {
    id: crypto.randomUUID(),
    employeeName: props.employeeName.trim() || "Kasir",
    employeeId: props.employeeId,
    startedAt: new Date().toISOString(),
    endedAt: "",
    openingCash,
    closingCash: null,
    orderSequence: 0,
    orderNumbers: {},
    status: "open"
  };
  cashierStartupPhase.value = "syncing";
  cashierStartupStep.value = "Membuka shift bersama...";
  try {
    const { data, error } = await supabase.rpc("start_kasir_shift", {
      p_started_at: null,
      p_opening_cash: openingCash,
      p_employee_name: pendingShift.employeeName
    });
    if (error) throw error;
    if (!data || data.ended_at) throw new Error("Shift Kasir tidak berhasil dibuka.");
    const shift = applyRemoteCashierShift(data, pendingShift);
    if (!shift) throw new Error(errorMessage.value || "Shift Kasir gagal disimpan di perangkat.");
    const startedHere = Math.abs(
      new Date(data.started_at).getTime() - Date.now()
    ) < 5000;
    openingCashInput.value = "";
    endShiftOrders.value = [];
    endShiftRefunds.value = [];
    endShiftDeposits.value = [];
    endShiftReportLoaded.value = false;
    cashierReady.value = false;
    activeView.value = "menu";
    if (await syncCashierStartup()) {
      statusMessage.value = startedHere
        ? "Shift Kasir dimulai."
        : "Shift Kasir yang sudah aktif di perangkat lain disinkronkan.";
    }
    syncCashierShiftHistoryInBackground();
  } catch (error) {
    console.error("Gagal memulai shift Kasir:", error);
    cashierStartupError.value = `Shift Kasir gagal dimulai: ${error.message}`;
    cashierStartupErrorType.value = "sync";
    cashierStartupPhase.value = "error";
  }
}

async function endShift() {
  const closingCash = parseCashInput(closingCashInput.value);
  if (closingCash === null || !Number.isSafeInteger(closingCash) || closingCash < 0) {
    errorMessage.value = "Kas akhir harus berupa angka bulat nol atau lebih.";
    return;
  }
  if (!currentShift.value) return;
  if (endingShift.value) return;
  if (printerActionPending.value) {
    errorMessage.value = "Tunggu proses cetak sebelumnya selesai sebelum mengakhiri shift.";
    return;
  }
  endingShift.value = true;
  try {
    if (!(await loadEndShiftReport())) return;
    const shift = currentShift.value;
    if (!shift) return;
    const endedAt = new Date().toISOString();
    const endShiftReport = {
      paymentTotals: endShiftSummary.value.paymentTotals,
      itemSales: endShiftSummary.value.itemSales,
      discountTotal: endShiftSummary.value.discountTotal,
      promotionTotals: endShiftSummary.value.promotionTotals,
      chargeTotals: endShiftSummary.value.chargeTotals,
      expectedClosingCash: expectedClosingCash.value,
      cashVariance: closingCashVariance.value,
      refundTotal: endShiftSummary.value.refundTotal
    };
    const { data, error } = await supabase.rpc("end_kasir_shift", {
      p_shift_id: shift.id,
      p_closing_cash: closingCash
    });
    if (error) throw error;
    if (!data || !data.ended_at) throw new Error("Penutupan shift belum dapat dikonfirmasi.");
    const closedShift = applyRemoteCashierShift(data, {
      ...shift,
      endedAt: data.ended_at || endedAt,
      closingCash: Number(data.closing_cash ?? closingCash),
      endShiftReport,
      status: "closed"
    });
    if (!closedShift) {
      throw new Error(errorMessage.value || "Shift berakhir tetapi gagal disimpan di perangkat.");
    }
    selectedShiftId.value = shift.id;
    closingCashInput.value = "";
    cashierReady.value = false;
    cashierStartupPhase.value = "openingCash";
    cashierStartupError.value = "";
    cashierStartupErrorType.value = "";
    openingCashInput.value = "";
    statusMessage.value = "Shift berhasil diakhiri.";
    if (shiftPrintEnabled.value) {
      await printShiftReceipt(closedShift);
    }
  } catch (error) {
    console.error("Gagal mengakhiri shift Kasir:", error);
    errorMessage.value = `Shift gagal diakhiri: ${error.message}`;
  } finally {
    endingShift.value = false;
  }
}

function saveOpenOrders(nextOrders) {
  if (!saveDeviceData(KASIR_OPEN_ORDERS_KEY, nextOrders, "Order berjalan")) return false;
  openOrders.value = nextOrders;
  return true;
}

function getCurrentDraftOrderSignature() {
  return JSON.stringify({
    customerName: customerName.value,
    orderType: orderType.value,
    items: cart.value
  });
}

function clearCurrentOrder() {
  cart.value = [];
  if (!deviceSettings.value.keepPromotionsAfterCheckout) {
    appliedPromotions.value = [];
  }
  promotionCodeInput.value = "";
  promotionError.value = "";
  customerName.value = "";
  orderType.value = activeReservation.value ? "Dine In" : "";
  activeDraftOrderId.value = "";
  activeDraftOrderSnapshot.value = "";
  checkoutRequestId.value = "";
  cashReceivedInput.value = "";
}

function selectReservation(reservation) {
  if (cart.value.length || activeDraftOrderId.value) {
    activeView.value = "menu";
    errorMessage.value = "Selesaikan atau simpan order berjalan sebelum memilih reservasi.";
    return;
  }
  activeReservation.value = {
    ...reservation,
    deposit_balance: Number(reservation.deposit_balance) || 0,
    pending_orders: reservation.pending_orders ||
      reservation.kasir_reservation_pending_orders ||
      []
  };
  customerName.value = "";
  orderType.value = "Dine In";
  activeView.value = "menu";
  statusMessage.value = `Keranjang terhubung ke reservasi ${reservation.customer_name}.`;
}

function resetCancelledReservation(reservationId) {
  if (activeReservation.value?.id !== reservationId) return;
  activeReservation.value = null;
  clearCurrentOrder();
  selectedPaymentMethodId.value = null;
  completedOrder.value = null;
  receiptWarning.value = "";
  customerDialogStep.value = "";
  activeView.value = "menu";
  errorMessage.value = "";
  statusMessage.value = "Reservasi dibatalkan. Keranjang dikosongkan.";
}

function getSavedReservationCartItems() {
  const pendingOrders = activeReservation.value?.pending_orders || [];
  return pendingOrders.flatMap(order => (order.items || []).map((savedItem, index) => {
    const productId = Number(savedItem.product_id);
    const product = products.value.find(item => Number(item.id) === productId);
    if (!product) {
      throw new Error(`Menu ID ${savedItem.product_id} tidak tersedia untuk bill ini.`);
    }

    const recipeChoices = [];
    const recipeModifiers = [];
    for (const selection of savedItem.recipe_choices || []) {
      if (selection.choice_id) {
        const group = (product.recipe_choices || [])
          .find(choice =>
            String(choice.source_id || choice.id) === String(selection.choice_id) &&
            (!selection.recipe_id || String(choice.recipe_id) === String(selection.recipe_id))
          );
        const option = group?.options?.find(item =>
          String(item.id) === String(selection.option_id)
        );
        if (!group || !option) {
          throw new Error(`Pilihan bahan untuk menu ${product.name} sudah berubah.`);
        }
        recipeChoices.push({
          choiceId: selection.choice_id,
          recipeId: selection.recipe_id || "",
          optionId: selection.option_id,
          optionName: option.name || ""
        });
      } else if (selection.modifier_id) {
        const modifier = (product.recipe_modifiers || [])
          .find(item =>
            String(item.source_id || item.id) === String(selection.modifier_id) &&
            (!selection.recipe_id || String(item.recipe_id) === String(selection.recipe_id))
          );
        if (!modifier) {
          throw new Error(`Modifier untuk menu ${product.name} sudah berubah.`);
        }
        recipeModifiers.push({
          ...modifier,
          id: modifier.source_id || modifier.id,
          selectionId: modifier.id,
          recipeId: selection.recipe_id || ""
        });
      } else {
        throw new Error(`Pilihan menu ${product.name} tidak valid.`);
      }
    }

    return {
      cartItemId: savedItem.cart_item_id || `pending-${order.id}-${index}`,
      pendingOrderId: order.id,
      id: product.id,
      name: product.name,
      price: Number(product.price),
      quantity: Number(savedItem.quantity),
      promoFreeQuantity: 0,
      promoGiftQuantities: {},
      customizationOptions: Array.isArray(savedItem.customization_options)
        ? [...savedItem.customization_options]
        : [],
      customizationNote: savedItem.customization_note || "",
      recipeChoices,
      recipeModifiers
    };
  }));
}

function loadSavedReservationBill() {
  if (!activeReservation.value || hasLoadedOpenBill.value) return false;
  const pendingOrders = activeReservation.value.pending_orders || [];
  if (!pendingOrders.length) return false;
  if (activeDraftOrderId.value) {
    errorMessage.value = "Selesaikan order berjalan sebelum membuka bill reservasi.";
    return false;
  }
  try {
    cart.value = [...getSavedReservationCartItems(), ...cart.value];
    checkoutRequestId.value = "";
    statusMessage.value = "Pesanan tersimpan digabungkan ke keranjang untuk checkout.";
    return true;
  } catch (error) {
    console.error("Gagal membuka bill reservasi:", error);
    errorMessage.value = `Bill reservasi gagal dibuka: ${error.message}`;
    return false;
  }
}

function clearReservation() {
  if (!activeReservation.value || checkingOut.value || activeDraftOrderId.value) return;
  const hadLoadedBill = hasLoadedOpenBill.value;
  if (hadLoadedBill) {
    cart.value = removePendingReservationCartItems(cart.value);
    checkoutRequestId.value = "";
  }
  activeReservation.value = null;
  customerName.value = "";
  orderType.value = "";
  statusMessage.value = hadLoadedBill
    ? "Reservasi dilepas. Bill tetap tersimpan pada reservasi."
    : "Reservasi dilepas dari keranjang.";
}

async function saveReservationCart() {
  if (!activeReservation.value || activeReservation.value.bill_mode !== "open_bill") return;
  if (!cart.value.length || checkingOut.value) return;
  if (activeDraftOrderId.value) {
    errorMessage.value = "Selesaikan atau batalkan order berjalan sebelum menyimpan ke reservasi.";
    return;
  }
  if (hasLoadedOpenBill.value) {
    errorMessage.value = "Checkout bill yang sudah dimuat sebelum menyimpan pesanan baru.";
    return;
  }
  if (appliedPromotions.value.length) {
    errorMessage.value = "Simpan keranjang tanpa promo. Promo dapat dipilih saat checkout akhir.";
    return;
  }

  checkingOut.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const items = cart.value.map(item => ({
      cart_item_id: item.cartItemId,
      product_id: item.id,
      quantity: item.quantity,
      promo_free_quantity: 0,
      notes: cartItemNotes(item),
      recipe_choices: serializeRecipeSelections(
        item.recipeChoices || [],
        item.recipeModifiers || []
      ),
      customization_options: [...(item.customizationOptions || [])],
      customization_note: item.customizationNote || ""
    }));
    const signature = `${activeReservation.value.id}:${JSON.stringify(items)}`;
    if (reservationSaveRequest.value.signature !== signature) {
      reservationSaveRequest.value = {
        id: crypto.randomUUID(),
        signature
      };
    }
    const { data, error } = await supabase.rpc("save_kasir_reservation_order", {
      p_reservation_id: activeReservation.value.id,
      p_save_id: reservationSaveRequest.value.id,
      p_items: items
    });
    if (error) throw error;
    if (!data?.id || !Array.isArray(data.items)) {
      throw new Error("Data Open Bill tidak valid.");
    }
    activeReservation.value = {
      ...activeReservation.value,
      status: "in_progress",
      pending_orders: [
        ...(activeReservation.value.pending_orders || [])
          .filter(order => String(order.id) !== String(data.id)),
        data
      ]
    };
    reservationSaveRequest.value = { id: "", signature: "" };
    clearCurrentOrder();
    statusMessage.value = `Keranjang tersimpan ke reservasi · progres bertambah ${formatRupiah(data.total)}.`;
  } catch (error) {
    console.error("Gagal menyimpan keranjang reservasi:", error);
    errorMessage.value = `Keranjang reservasi gagal disimpan: ${error.message}`;
  } finally {
    checkingOut.value = false;
  }
}

function parkCurrentOrder() {
  if (!cart.value.length) {
    errorMessage.value = "Tambahkan item sebelum menyimpan order berjalan.";
    return;
  }
  const draft = {
    id: activeDraftOrderId.value || crypto.randomUUID(),
    customerName: customerName.value,
    orderType: orderType.value,
    createdAt: new Date().toISOString(),
    items: cart.value.map(item => ({
      ...item,
      promoFreeQuantity: 0,
      promoGiftQuantities: {},
      customizationOptions: [...item.customizationOptions],
      recipeChoices: (item.recipeChoices || []).map(choice => ({ ...choice })),
      recipeModifiers: (item.recipeModifiers || []).map(modifier => ({ ...modifier }))
    }))
  };
  const nextOrders = [
    draft,
    ...openOrders.value.filter(order => order.id !== draft.id)
  ];
  if (!saveOpenOrders(nextOrders)) return;
  clearCurrentOrder();
  showOpenOrders.value = false;
  statusMessage.value = `Order ${draft.customerName || "berjalan"} disimpan.`;
}

function startNewOrder() {
  if (checkingOut.value) return;
  clearCurrentOrder();
  customerNameDraft.value = "";
  customerDialogError.value = "";
  customerDialogStep.value = "";
  showOpenOrders.value = false;
  errorMessage.value = "";
  statusMessage.value = translate("Pesanan baru dimulai. Keranjang dan nama pelanggan sudah dikosongkan.");
}

async function removeOpenOrder(orderId) {
  const confirmed = await requestConfirmation("Hapus order berjalan ini?", {
    confirmLabel: "Hapus order",
    tone: "danger"
  });
  if (!confirmed) return;
  saveOpenOrders(openOrders.value.filter(order => order.id !== orderId));
}

function saveOrCancelCurrentOrder() {
  if (activeDraftOrderId.value && !activeDraftOrderHasChanges.value) {
    cancelCurrentOrder();
    return;
  }
  parkCurrentOrder();
}

async function resumeOpenOrder(order, openBill = false) {
  if (cart.value.length) {
    const confirmed = await requestConfirmation("Ganti keranjang saat ini dengan order yang dipilih?", {
      confirmLabel: "Ganti keranjang"
    });
    if (!confirmed) return;
  }
  const productsById = new Map(products.value.map(product => [String(product.id), product]));
  cart.value = order.items.map(item => ({
    ...item,
    promoFreeQuantity: 0,
    promoGiftQuantities: {},
    name: productsById.get(String(item.id))?.name || item.name,
    customizationOptions: Array.isArray(item.customizationOptions) ? [...item.customizationOptions] : [],
    recipeChoices: Array.isArray(item.recipeChoices)
      ? item.recipeChoices.map(choice => ({ ...choice }))
      : [],
    recipeModifiers: Array.isArray(item.recipeModifiers)
      ? item.recipeModifiers.map(modifier => ({ ...modifier }))
      : []
  }));
  customerName.value = order.customerName || "";
  orderType.value = order.orderType || "";
  activeDraftOrderId.value = order.id;
  activeDraftOrderSnapshot.value = getCurrentDraftOrderSignature();
  checkoutRequestId.value = "";
  activeView.value = "menu";
  showOpenOrders.value = false;
  if (openBill) {
    if (!customerName.value || !orderType.value) {
      openCustomerDialog();
      statusMessage.value = "Lengkapi pelanggan dan jenis pesanan untuk membuka bill.";
      return;
    }
    checkout();
  }
}

async function cancelCurrentOrder() {
  if (!cart.value.length || !activeDraftOrderId.value) return;
  const confirmed = await requestConfirmation("Batalkan order berjalan ini dan hapus seluruh itemnya?", {
    confirmLabel: "Batalkan order",
    tone: "danger"
  });
  if (!confirmed) return;
  if (!saveOpenOrders(openOrders.value.filter(order => order.id !== activeDraftOrderId.value))) return;
  clearCurrentOrder();
  customerDialogStep.value = "";
  activeView.value = "menu";
  statusMessage.value = "Order dibatalkan.";
}

function getProductImageUrl(imageReference) {
  const reference = String(imageReference || "").trim();
  if (!reference) return "";
  if (/^https?:\/\//i.test(reference)) return reference;
  return supabase?.storage.from(KASIR_MENU_IMAGE_BUCKET).getPublicUrl(reference).data.publicUrl || "";
}

function selectMenuGroup(group) {
  selectedMenuGroup.value = group;
  selectedSubcategory.value = "Semua";
  if (group === "Best Seller") void loadBestSellerStats();
}

async function loadBestSellerStats() {
  const requestId = ++bestSellerRequestId;
  bestSellerLoading.value = true;
  bestSellerError.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const range = getBestSellerPeriodRange(bestSellerPeriod.value);
    const { data, error } = await supabase.rpc("get_kasir_best_sellers", {
      p_period_start: range.start,
      p_period_end: range.end
    });
    if (error) throw error;
    if (requestId !== bestSellerRequestId) return false;
    bestSellerQuantities.value = buildBestSellerQuantities(data);
    return true;
  } catch (error) {
    if (requestId !== bestSellerRequestId) return false;
    console.error("Gagal memuat peringkat Best Seller:", error);
    bestSellerError.value = `Peringkat Best Seller gagal dimuat: ${error.message}`;
    errorMessage.value = bestSellerError.value;
    return false;
  } finally {
    if (requestId === bestSellerRequestId) bestSellerLoading.value = false;
  }
}

async function refreshMenu() {
  const requests = [loadProducts(), loadTodaySales()];
  if (selectedMenuGroup.value === "Best Seller") requests.push(loadBestSellerStats());
  const results = await Promise.all(requests);
  return results.every(Boolean);
}

function selectStockMenuGroup(group) {
  stockSelectedMenuGroup.value = group;
  stockSelectedSubcategory.value = "Semua";
  if (group === "Best Seller") void loadBestSellerStats();
}

function openStockEditor(entry) {
  errorMessage.value = "";
  stockEditorEntry.value = entry;
}

function closeStockEditor() {
  if (stockActionPending.value) return;
  stockEditorEntry.value = null;
  errorMessage.value = "";
}

function stockEntryStatus(entry) {
  if (entry.type === "group") {
    if (entry.products[0].variant_group_is_sold_out) return "Sold Out stok bersama";
    return entry.products.every(product =>
      product.is_sold_out ||
      (product.menu_stock_limit > 0 && product.menu_stock_remaining <= 0) ||
      (product.variant_stock_limit > 0 && product.variant_stock_remaining <= 0)
    ) ? "Stok habis" : "";
  }
  if (entry.product.is_sold_out) return "Sold Out";
  if (entry.product.menu_stock_limit > 0 && entry.product.menu_stock_remaining <= 0) return "Stok habis";
  return "";
}

function kasirVariantGroupKey(product) {
  const groupName = String(product.variant_group_name || "").trim();
  return `${String(product.recipe_area || "").toLowerCase()}|${groupName.toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`;
}

function parseMenuStockDraft(value) {
  const rawStock = String(value ?? "").trim();
  if (!rawStock) return 0;
  const stock = Number(rawStock);
  return Number.isSafeInteger(stock) && stock >= 0 && stock <= MAX_KASIR_MENU_STOCK
    ? stock
    : null;
}

function menuStockGroupProducts(product) {
  if (!product.variant_group_name) {
    return products.value.filter(item => String(item.id) === String(product.id));
  }
  const groupKey = kasirVariantGroupKey(product);
  return products.value.filter(item =>
    item.variant_group_name && kasirVariantGroupKey(item) === groupKey
  );
}

async function saveKasirMenuStock(product, isVariant = false) {
  const draftCollection = isVariant ? variantStockDrafts : menuStockDrafts;
  const draft = draftCollection.value[String(product.id)];
  const stock = parseMenuStockDraft(draft);
  if (stock === null) {
    errorMessage.value = `Stok ${isVariant ? "varian " : ""}${product.name} harus berupa bilangan bulat antara 0 dan ${MAX_KASIR_MENU_STOCK}.`;
    return;
  }
  if (stockActionPending.value || !supabase) return;

  errorMessage.value = "";
  stockActionPending.value = true;
  try {
    const { error } = await supabase.rpc("manage_barista_menu_availability", {
      p_product_id: product.id,
      p_action: isVariant ? "set_variant_stock" : "set_stock",
      p_stock: stock
    });
    if (error) throw error;

    const affectedProducts = isVariant ? [product] : menuStockGroupProducts(product);
    for (const item of affectedProducts) {
      if (isVariant) {
        item.variant_stock_limit = stock;
        item.variant_stock_remaining = stock;
        item.is_sold_out = false;
        item.variant_group_is_sold_out = false;
        delete variantStockDrafts.value[String(item.id)];
      } else {
        item.menu_stock_limit = stock;
        item.menu_stock_remaining = stock;
        item.is_sold_out = false;
        item.variant_group_is_sold_out = false;
        delete menuStockDrafts.value[String(item.id)];
      }
    }
    await loadProducts();
    statusMessage.value = stock === 0
      ? `Stok ${isVariant ? "varian " : ""}${product.name} diatur unlimited.`
      : `Stok ${isVariant ? "varian " : ""}${product.name} diatur menjadi ${stock}.`;
  } catch (error) {
    errorMessage.value = `Gagal mengatur stok ${product.name}: ${error.message}`;
  } finally {
    stockActionPending.value = false;
  }
}

async function setKasirMenuSoldOut(product, soldOut, isGroup = false) {
  if (stockActionPending.value || !supabase) return;
  errorMessage.value = "";
  stockActionPending.value = true;
  try {
    const action = isGroup
      ? soldOut ? "group_sold_out" : "group_cancel_sold_out"
      : soldOut ? "sold_out" : "cancel_sold_out";
    const { error } = await supabase.rpc("manage_barista_menu_availability", {
      p_product_id: product.id,
      p_action: action
    });
    if (error) throw error;

    const affectedProducts = isGroup ? menuStockGroupProducts(product) : [product];
    for (const item of affectedProducts) {
      if (isGroup) {
        item.variant_group_is_sold_out = soldOut;
      } else {
        item.is_sold_out = soldOut;
        if (!soldOut) delete menuStockDrafts.value[String(item.id)];
      }
    }
    await loadProducts();
    statusMessage.value = isGroup
      ? soldOut
        ? `Semua varian dalam grup ${product.variant_group_name} ditandai Sold Out.`
        : `Sold Out grup ${product.variant_group_name} dibatalkan.`
      : soldOut
        ? `${product.name} ditandai Sold Out di Kasir.`
        : `${product.name} tersedia kembali.`;
  } catch (error) {
    errorMessage.value = `Gagal mengubah status stok ${product.name}: ${error.message}`;
  } finally {
    stockActionPending.value = false;
  }
}

async function loadProducts() {
  loadingProducts.value = true;
  errorMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const [productsResult, categoriesResult, menuGroupsResult] = await Promise.all([
      supabase
        .from("products")
        .select("id, name, description, price, category_id, recipe_area, menu_group, shared_recipe_id, variant_group_name, variant_group_is_sold_out, image_url, is_active, is_sold_out, menu_stock_limit, menu_stock_remaining, variant_stock_limit, variant_stock_remaining, is_bundle, bundle_components")
        .eq("is_active", true)
        .order("id", { ascending: true }),
      supabase
        .from("categories")
        .select("id, name, menu_group")
        .order("name", { ascending: true }),
      supabase
        .from("kasir_menu_groups")
        .select("name")
        .order("name", { ascending: true })
    ]);
    const { data: productRows, error: productsError } = productsResult;
    if (productsError) throw productsError;
    const { data: categoryRows, error: categoriesError } = categoriesResult;
    if (categoriesError) throw categoriesError;
    if (menuGroupsResult.error) throw menuGroupsResult.error;
    const defaultGroupOrder = new Map([["Makanan", 0], ["Minuman", 1]]);
    configuredMenuGroups.value = (menuGroupsResult.data || [])
      .map(group => group.name)
      .sort((left, right) =>
        (defaultGroupOrder.get(left) ?? 2) - (defaultGroupOrder.get(right) ?? 2) ||
        left.localeCompare(right, "id")
      );
    if (!configuredMenuGroups.value.length) {
      configuredMenuGroups.value = ["Makanan", "Minuman"];
    }
    if (!menuGroups.value.includes(selectedMenuGroup.value)) {
      selectedMenuGroup.value = "Semua";
      selectedSubcategory.value = "Semua";
    }
    if (!menuGroups.value.includes(stockSelectedMenuGroup.value)) {
      stockSelectedMenuGroup.value = "Semua";
      stockSelectedSubcategory.value = "Semua";
    }

    const recipeAreas = [...new Set(productRows
      .map(product => String(product.recipe_area || "barista").trim().toLowerCase())
      .filter(area => ["barista", "kitchen"].includes(area)))];
    let recipeByName = new Map();
    const recipeById = new Map();
    if (recipeAreas.length) {
      const productRecipeNames = new Set(productRows.map(product =>
        `${String(product.recipe_area || "barista").toLowerCase()}|${String(product.name || "").toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`
      ));
      const recipeResults = await Promise.all(recipeAreas.map(async recipeArea => {
        const { data, error } = await supabase.rpc("get_kasir_recipe_choices", {
          p_recipe_area: recipeArea,
          p_recipe_names: productRows
            .filter(product => String(product.recipe_area || "barista").toLowerCase() === recipeArea)
            .map(product => product.name)
        });
        if (error) throw error;
        return data || [];
      }));
      const activeRecipes = recipeResults.flat().filter(recipe =>
        productRecipeNames.has(
          `${String(recipe.recipe_area || "").toLowerCase()}|${String(recipe.recipe_name || "").toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`
        )
      ).map(recipe => ({
        ...recipe,
        ingredients: normalizeRecipeChoiceGroups(recipe.choices, recipe.recipe_name),
        kasir_modifiers: normalizeRecipeModifiers(recipe.modifiers, recipe.recipe_name)
      }));
      for (const recipe of activeRecipes) {
        recipeById.set(recipe.recipe_id, recipe);
        const key = `${recipe.recipe_area}|${recipe.recipe_name.toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`;
        recipeByName.set(key, recipeByName.has(key) ? null : recipe);
      }
    }

    const categoryById = new Map(categoryRows.map(category => [
      String(category.id),
      category
    ]));
    const productsByRecipeId = new Map(productRows
      .filter(product => product.shared_recipe_id)
      .map(product => [String(product.shared_recipe_id), product]));
    const loadedProducts = productRows.map(product => {
      const components = product.is_bundle === true && Array.isArray(product.bundle_components)
        ? product.bundle_components.map(component => {
          const recipeId = String(component.recipe_id || "");
          const componentProduct = productsByRecipeId.get(recipeId);
          const componentRecipe = recipeById.get(recipeId);
          return {
            ...component,
            name: componentProduct?.name || recipeByName.get(
              `${String(component.recipe_area || "").toLowerCase()}|${String(component.name || "").toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`
            )?.recipe_name || component.name || recipeId,
            component_product: componentProduct || null,
            recipe_choices: componentRecipe?.ingredients || [],
            recipe_modifiers: componentRecipe?.kasir_modifiers || []
          };
        })
        : [];
      const componentsAvailable = components.every(component => {
        const item = component.component_product;
        const quantity = Number(component.quantity) || 1;
        return item && item.is_active &&
          !item.is_sold_out &&
          !item.variant_group_is_sold_out &&
          !(Number(item.menu_stock_limit) > 0 && Number(item.menu_stock_remaining) < quantity) &&
          !(Number(item.variant_stock_limit) > 0 && Number(item.variant_stock_remaining) < quantity);
      });
      return {
        ...product,
        is_bundle: product.is_bundle === true,
        variant_group_is_sold_out: product.is_bundle === true
          ? false
          : product.variant_group_is_sold_out,
        is_sold_out: product.is_bundle === true ? false : product.is_sold_out,
        menu_stock_limit: product.is_bundle === true ? 0 : product.menu_stock_limit,
        menu_stock_remaining: product.is_bundle === true ? 0 : product.menu_stock_remaining,
        variant_stock_limit: product.is_bundle === true ? 0 : product.variant_stock_limit,
        variant_stock_remaining: product.is_bundle === true ? 0 : product.variant_stock_remaining,
        bundle_components: components,
        bundle_components_available: product.is_bundle !== true || componentsAvailable,
        recipe_choices: product.is_bundle
          ? bundleRecipeChoiceGroups(components)
          : recipeByName.get(
            `${String(product.recipe_area || "barista").toLowerCase()}|${String(product.name || "").toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`
          )?.ingredients || [],
        recipe_modifiers: product.is_bundle
          ? bundleRecipeModifierGroups(components)
          : recipeByName.get(
            `${String(product.recipe_area || "barista").toLowerCase()}|${String(product.name || "").toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`
          )?.kasir_modifiers || [],
        category_name: categoryById.get(String(product.category_id))?.name || null,
        menu_group: categoryById.get(String(product.category_id))?.menu_group || product.menu_group || "Minuman",
        description: product.is_bundle === true
          ? components.map(component => `${component.quantity || 1}× ${component.name}`).join(" + ")
          : product.description,
        price: Number(product.price),
        image_url: getProductImageUrl(product.image_url),
        is_sold_out: Boolean(product.is_sold_out),
        variant_group_is_sold_out: Boolean(product.variant_group_is_sold_out),
        menu_stock_limit: Number(product.menu_stock_limit),
        menu_stock_remaining: Number(product.menu_stock_remaining),
        variant_stock_limit: Number(product.variant_stock_limit || 0),
        variant_stock_remaining: Number(product.variant_stock_remaining || 0)
      };
    });
    products.value = loadedProducts;
    const productsById = new Map(loadedProducts.map(product => [String(product.id), product]));
    cart.value = cart.value.map(item => {
      const currentProduct = productsById.get(String(item.id));
      return currentProduct ? { ...item, name: currentProduct.name } : item;
    });
    return true;
  } catch (error) {
    console.error("Gagal memuat menu Kasir:", error);
    errorMessage.value = `Menu gagal dimuat: ${error.message}`;
    return false;
  } finally {
    loadingProducts.value = false;
  }
}

async function loadKasirCharges() {
  if (!supabase) {
    chargesLoaded.value = false;
    chargesError.value = "Layanan aplikasi belum tersedia.";
    return false;
  }

  chargesLoading.value = true;
  chargesError.value = "";
  try {
    const { data, error } = await supabase
      .from("kasir_charges")
      .select("id, charge_type, title, percentage, is_active, sort_order")
      .eq("is_active", true)
      .order("charge_type", { ascending: true })
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    kasirCharges.value = (data || []).map(charge => {
      const percentage = Number(charge.percentage);
      if (
        !["tax", "additional_fee"].includes(charge.charge_type) ||
        !String(charge.title || "").trim() ||
        !Number.isFinite(percentage) ||
        percentage < 0 ||
        percentage > 100
      ) {
        throw new Error("Data Tax atau Additional Fee tidak valid.");
      }
      return { ...charge, percentage };
    });
    chargesLoaded.value = true;
    return true;
  } catch (error) {
    console.error("Gagal memuat Tax dan Additional Fee:", error);
    chargesLoaded.value = false;
    chargesError.value = `Tarif Kasir gagal dimuat: ${error.message}`;
    return false;
  } finally {
    chargesLoading.value = false;
  }
}

async function loadPaymentMethods() {
  if (!supabase) {
    paymentMethodsError.value = "Layanan aplikasi belum tersedia.";
    paymentMethods.value = [];
    cashClosingMethods.value = [];
    paymentMethodsLoaded.value = false;
    selectedPaymentMethodId.value = null;
    return false;
  }

  paymentMethodsLoading.value = true;
  paymentMethodsLoaded.value = false;
  paymentMethodsError.value = "";
  try {
    const { data, error } = await supabase
      .from("payment_methods")
      .select("id, title, is_active, sort_order, payment_type, include_in_cash_closing, cash_quick_amounts, icon_key, qr_image_path")
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    const configuredMethods = (data || []).map(method => {
      const id = Number(method.id);
      const title = String(method.title || "").trim();
      if (!Number.isSafeInteger(id) || id <= 0 || !title) {
        throw new Error("Data metode pembayaran tidak valid.");
      }
      const qrImagePath = String(method.qr_image_path || "");
      const qrImageUrl = qrImagePath
        ? supabase.storage.from("cti-payment-methods").getPublicUrl(qrImagePath).data.publicUrl
        : "";
      return {
        ...method,
        id,
        title,
        icon_key: resolvePaymentMethodIcon(method),
        payment_type: resolvePaymentMethodType(method),
        include_in_cash_closing: typeof method.include_in_cash_closing === "boolean"
          ? method.include_in_cash_closing
          : resolvePaymentMethodType(method) === "cash",
        cash_quick_amounts: normalizeCashQuickAmounts(method.cash_quick_amounts),
        qr_image_url: qrImageUrl
      };
    });
    const loadedMethods = configuredMethods.filter(method => method.is_active);
    cashClosingMethods.value = configuredMethods;
    paymentMethods.value = loadedMethods;
    paymentMethodsLoaded.value = true;
    if (!loadedMethods.some(method => String(method.id) === String(selectedPaymentMethodId.value))) {
      const nextMethodId = loadedMethods[0]?.id || null;
      if (String(nextMethodId) !== String(selectedPaymentMethodId.value)) {
        cashReceivedInput.value = "";
      }
      selectedPaymentMethodId.value = nextMethodId;
    }
    return true;
  } catch (error) {
    console.error("Gagal memuat metode pembayaran:", error);
    paymentMethodsError.value = `Metode pembayaran gagal dimuat: ${error.message}`;
    return false;
  } finally {
    paymentMethodsLoading.value = false;
  }
}

function addToCart(product) {
  if (product.is_variant_group) {
    variantGroupDialog.value = product;
    return;
  }
  const requestedQuantity = cartQuantityForStockGroup(product) + 1;
  if (product.is_sold_out) {
    errorMessage.value = `${product.name} sedang Sold Out.`;
    return;
  }
  const stockLimit = getKasirStockLimitExceeded(
    product,
    cartQuantityForProduct(product) + 1,
    requestedQuantity
  );
  if (stockLimit) {
    errorMessage.value = kasirStockLimitMessage(product, stockLimit);
    return;
  }
  errorMessage.value = "";
  checkoutRequestId.value = "";
  if (product.recipe_choices?.length || product.recipe_modifiers?.length) {
    editingCartItem.value = {
      cartItemId: "",
      id: product.id,
      name: product.name,
      price: Number(product.price),
      quantity: 1,
      customizationOptions: [],
      customizationNote: "",
      recipeChoices: [],
      recipeModifiers: []
    };
    editingCartProduct.value = product;
    isAddingCartItem.value = true;
    draftCustomizationOptions.value = [];
    draftCustomizationNote.value = "";
    draftRecipeChoiceSelections.value = {};
    draftRecipeModifierSelections.value = {};
    recipeChoiceError.value = "";
    return;
  }
  addProductToCart(product);
}

function kasirStockLimitMessage(product, stockLimit) {
  const limitName = stockLimit === "variant" ? "Stok varian" : "Stok bersama";
  const remaining = stockLimit === "variant"
    ? product.variant_stock_remaining
    : product.menu_stock_remaining;
  return `${limitName} ${product.name} tidak mencukupi. Tersisa ${remaining}.`;
}

function cartQuantityForProduct(product) {
  return cart.value.reduce((total, item) =>
    String(item.id) === String(product.id) ? total + item.quantity : total,
  0);
}

function cartQuantityForStockGroup(product) {
  const groupName = String(product.variant_group_name || "").trim();
  const groupKey = groupName
    ? `${String(product.recipe_area || "").toLowerCase()}|${groupName.toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`
    : "";
  if (!groupKey) return cartQuantityForProduct(product);
  return cart.value.reduce((total, item) => {
    const cartProduct = products.value.find(candidate =>
      String(candidate.id) === String(item.id)
    );
    if (!cartProduct) return total;
    const cartGroupName = String(cartProduct.variant_group_name || "").trim();
    const cartGroupKey = cartGroupName
      ? `${String(cartProduct.recipe_area || "").toLowerCase()}|${cartGroupName.toLocaleLowerCase("id-ID").replace(/\s+/g, " ")}`
      : "";
    return cartGroupKey === groupKey ? total + item.quantity : total;
  }, 0);
}

function variantGroupPriceLabel(product) {
  const prices = (product.variant_products || [])
    .map(variant => Number(variant.price))
    .filter(price => price > 0);
  if (!prices.length) return translate("Harga belum diatur");
  const minimum = Math.min(...prices);
  const maximum = Math.max(...prices);
  return minimum === maximum
    ? formatRupiah(minimum)
    : `${formatRupiah(minimum)} - ${formatRupiah(maximum)}`;
}

function selectVariantProduct(product) {
  variantGroupDialog.value = null;
  addToCart(product);
}

function addProductToCart(
  product,
  recipeChoices = [],
  recipeModifiers = [],
  customizationOptions = [],
  customizationNote = ""
) {
  const requestedQuantity = cartQuantityForStockGroup(product) + 1;
  if (product.is_sold_out) {
    errorMessage.value = `${product.name} sedang Sold Out.`;
    return false;
  }
  if (product.bundle_components_available === false) {
    errorMessage.value = `Salah satu menu dalam ${product.name} sedang Sold Out atau stoknya habis.`;
    return false;
  }
  const stockLimit = getKasirStockLimitExceeded(
    product,
    cartQuantityForProduct(product) + 1,
    requestedQuantity
  );
  if (stockLimit) {
    errorMessage.value = kasirStockLimitMessage(product, stockLimit);
    return false;
  }
  errorMessage.value = "";
  const existingItem = cart.value.find(item =>
    item.id === product.id &&
    JSON.stringify(item.recipeChoices || []) === JSON.stringify(recipeChoices) &&
    JSON.stringify(item.recipeModifiers || []) === JSON.stringify(recipeModifiers) &&
    JSON.stringify(item.customizationOptions || []) === JSON.stringify(customizationOptions) &&
    (item.customizationNote || "") === customizationNote
  );
  if (existingItem) {
    existingItem.quantity += 1;
  } else {
    cart.value.push({
      cartItemId: crypto.randomUUID(),
      id: product.id,
      name: product.name,
      price: Number(product.price),
      quantity: 1,
      promoFreeQuantity: 0,
      promoGiftQuantities: {},
      customizationOptions: [...customizationOptions],
      customizationNote,
      recipeChoices: [...recipeChoices],
      recipeModifiers: recipeModifiers.map(modifier => ({ ...modifier })),
      bundle_components: product.is_bundle
        ? product.bundle_components.map(component => ({
          name: component.name,
          quantity: component.quantity
        }))
        : []
    });
  }
  checkoutRequestId.value = "";
  return true;
}

function cartItemNotes(item) {
  const recipeChoiceNotes = (item.recipeChoices || []).map(choice =>
    choice.optionName
  );
  const recipeModifierNotes = (item.recipeModifiers || []).map(modifier => modifier.name);
  return [
    ...recipeChoiceNotes,
    ...recipeModifierNotes,
    ...item.customizationOptions,
    item.customizationNote
  ].map(normalizeOrderItemNote).filter(Boolean).join(" · ");
}

function openCartItemCustomization(item) {
  if (item.pendingOrderId) {
    errorMessage.value = "Item bill tersimpan tidak dapat diedit sebelum pembayaran.";
    return;
  }
  editingCartItem.value = item;
  editingCartProduct.value = products.value.find(product => product.id === item.id) || null;
  isAddingCartItem.value = false;
  draftCustomizationOptions.value = [...item.customizationOptions];
  draftCustomizationNote.value = item.customizationNote;
  draftRecipeChoiceSelections.value = Object.fromEntries(
    (item.recipeChoices || []).map(choice => [
      choice.recipeId ? `${choice.recipeId}|${choice.choiceId}` : choice.choiceId,
      choice.optionId
    ])
  );
  draftRecipeModifierSelections.value = Object.fromEntries(
    (item.recipeModifiers || []).map(modifier => [
      recipeModifierSelectionKey({
        ...modifier,
        area: modifier.area,
        component_recipe_id: modifier.componentRecipeId,
        ingredient_name: modifier.ingredientName,
        recipe_id: modifier.recipeId
      }),
      modifier.selectionId || modifier.id
    ])
  );
  recipeChoiceError.value = "";
}

function toggleRecipeModifierSelection(groupKey, modifierId, checked) {
  const selectedModifierId = draftRecipeModifierSelections.value[groupKey];
  draftRecipeModifierSelections.value[groupKey] = checked
    ? modifierId
    : selectedModifierId === modifierId ? "" : selectedModifierId;
}

function closeCartItemCustomization() {
  editingCartItem.value = null;
  editingCartProduct.value = null;
  isAddingCartItem.value = false;
  draftRecipeModifierSelections.value = {};
  recipeChoiceError.value = "";
}

function saveCartItemCustomization() {
  if (!editingCartItem.value || (isAddingCartItem.value && !editingCartProduct.value)) return;
  const recipeChoices = editingCartProduct.value?.recipe_choices || [];
  const selectedChoices = [];
  for (const choice of recipeChoices) {
    const option = choice.options.find(item =>
      item.id === draftRecipeChoiceSelections.value[choice.id]
    );
    if (!option) {
      recipeChoiceError.value = `Pilih ${choice.name} terlebih dahulu.`;
      return;
    }
    selectedChoices.push({
      choiceId: choice.source_id || choice.id,
      choiceName: choice.name,
      recipeId: choice.recipe_id || "",
      optionId: option.id,
      optionName: option.name
    });
  }
  const choicesToSave = editingCartProduct.value
    ? selectedChoices
    : (editingCartItem.value.recipeChoices || []);
  const selectedModifiers = Object.entries(draftRecipeModifierSelections.value)
    .map(([targetKey, modifierId]) =>
      (editingCartProduct.value?.recipe_modifiers || []).find(modifier =>
        recipeModifierSelectionKey(modifier) === targetKey &&
        modifier.id === modifierId
      )
    )
    .filter(Boolean)
    .map(modifier => ({
      id: modifier.source_id || modifier.id,
      selectionId: modifier.id,
      name: modifier.name,
      recipeId: modifier.recipe_id || "",
      area: modifier.area,
      ingredientName: modifier.ingredient_name || modifier.name,
      componentRecipeId: modifier.component_recipe_id || "",
      amount: modifier.amount,
      unit: modifier.unit,
      scaleMode: modifier.scale_mode || "proportional"
    }));
  const modifiersToSave = editingCartProduct.value
    ? selectedModifiers
    : (editingCartItem.value.recipeModifiers || []);
  const customizationOptions = [...draftCustomizationOptions.value];
  const customizationNote = draftCustomizationNote.value.trim();
  if (isAddingCartItem.value) {
    const added = addProductToCart(
      editingCartProduct.value,
      selectedChoices,
      modifiersToSave,
      customizationOptions,
      customizationNote
    );
    if (!added) return;
    closeCartItemCustomization();
    return;
  }
  editingCartItem.value.customizationOptions = [...draftCustomizationOptions.value];
  editingCartItem.value.customizationNote = draftCustomizationNote.value.trim();
  editingCartItem.value.recipeChoices = choicesToSave;
  editingCartItem.value.recipeModifiers = modifiersToSave;
  checkoutRequestId.value = "";
  cart.value = [...cart.value];
  closeCartItemCustomization();
}

function changeQuantity(cartItemId, amount) {
  const item = cart.value.find(cartItem => cartItem.cartItemId === cartItemId);
  if (!item) return;
  if (item.pendingOrderId) {
    errorMessage.value = "Item bill tersimpan tidak dapat diedit sebelum pembayaran.";
    return;
  }
  const nextQuantity = item.quantity + amount;
  const product = products.value.find(menuItem => menuItem.id === item.id);
  if (nextQuantity > item.quantity && product?.is_sold_out) {
    errorMessage.value = `${product.name} sedang Sold Out.`;
    return;
  }
  const stockLimit = product && nextQuantity > item.quantity
    ? getKasirStockLimitExceeded(
        product,
        cartQuantityForProduct(product) + amount,
        cartQuantityForStockGroup(product) + amount
      )
    : null;
  if (stockLimit) {
    errorMessage.value = kasirStockLimitMessage(product, stockLimit);
    return;
  }
  errorMessage.value = "";
  checkoutRequestId.value = "";
  if (nextQuantity <= 0) {
    cart.value = cart.value.filter(cartItem => cartItem.cartItemId !== cartItemId);
  } else {
    item.quantity = nextQuantity;
    clampPromoGiftAllocations(item);
  }
}

function removeFromCart(cartItemId) {
  if (cart.value.some(item =>
    item.cartItemId === cartItemId && item.pendingOrderId
  )) {
    errorMessage.value = "Item bill tersimpan tidak dapat dihapus sebelum pembayaran.";
    return;
  }
  checkoutRequestId.value = "";
  cart.value = cart.value.filter(item => item.cartItemId !== cartItemId);
}

function openCustomerDialog() {
  customerNameDraft.value = customerName.value;
  draftOrderType.value = orderType.value;
  customerDialogError.value = "";
  customerDialogStep.value = "name";
}

function continueToOrderType() {
  const name = customerNameDraft.value.trim();
  if (!name || name.length > 100) {
    customerDialogError.value = "Nama pelanggan wajib diisi (maksimal 100 karakter).";
    return;
  }
  customerNameDraft.value = name;
  customerDialogError.value = "";
  if (activeReservation.value) {
    draftOrderType.value = "Dine In";
    saveCustomerDetails();
    return;
  }
  customerDialogStep.value = "orderType";
}

function saveCustomerDetails() {
  if (!draftOrderType.value) {
    customerDialogError.value = "Pilih Dine In atau Take Away.";
    return;
  }
  const name = customerNameDraft.value.trim();
  if (activeDraftOrderId.value) {
    if (!openOrders.value.some(order => order.id === activeDraftOrderId.value)) {
      customerDialogError.value = "Order berjalan yang dipilih tidak ditemukan.";
      return;
    }
    const updatedOrders = openOrders.value.map(order =>
      order.id === activeDraftOrderId.value
        ? { ...order, customerName: name, orderType: draftOrderType.value }
        : order
    );
    if (!saveOpenOrders(updatedOrders)) return;
  }
  customerName.value = name;
  orderType.value = draftOrderType.value;
  checkoutRequestId.value = "";
  customerDialogError.value = "";
  customerDialogStep.value = "";
}

function checkout() {
  if (!isOnline.value) {
    errorMessage.value = "Kasir sedang offline. Simpan order sementara dan checkout setelah tersambung kembali.";
    return;
  }
  if (
    activeReservation.value?.bill_mode === "open_bill" &&
    activeReservation.value.pending_orders?.length &&
    !hasLoadedOpenBill.value &&
    !loadSavedReservationBill()
  ) return;
  if (!cart.value.length || checkingOut.value) return;
  if (chargesLoading.value || !chargesLoaded.value || chargesError.value) return;
  if (appliedPromotions.value.length && !promotionCalculation.value.valid) {
    promotionError.value = promotionCalculation.value.reason;
    return;
  }
  if (!customerName.value || !orderType.value) {
    errorMessage.value = "Tambahkan pelanggan dan pilih jenis pesanan sebelum checkout.";
    return;
  }
  errorMessage.value = "";
  statusMessage.value = "";
  paymentMethodsError.value = "";
  receiptWarning.value = "";
  completedOrder.value = null;
  checkoutPreviewCreatedAt.value = new Date().toISOString();
  cashReceivedInput.value = "";
  activeView.value = "payment";
  if (
    reservationPayment.value.amountDue > 0 &&
    !paymentMethods.value.length &&
    !paymentMethodsLoading.value
  ) {
    void loadPaymentMethods();
  } else if (
    reservationPayment.value.amountDue > 0 &&
    !selectedPaymentMethodId.value &&
    paymentMethods.value.length
  ) {
    selectedPaymentMethodId.value = paymentMethods.value[0].id;
  }
}

function checkoutSavedReservationBill() {
  if (!loadSavedReservationBill()) return;
  checkout();
}

function selectPaymentMethod(methodId) {
  if (!paymentMethods.value.some(method => String(method.id) === String(methodId))) return;
  if (String(selectedPaymentMethodId.value) !== String(methodId)) {
    cashReceivedInput.value = "";
  }
  selectedPaymentMethodId.value = methodId;
  errorMessage.value = "";
}

function addCashDigit(digit) {
  if (!isCashSelected.value || !/^\d$/.test(String(digit))) return;
  const next = `${cashReceivedInput.value}${digit}`.replace(/^0+(?=\d)/, "");
  if (next.length > 12) return;
  cashReceivedInput.value = next;
}

function removeCashDigit() {
  if (!isCashSelected.value) return;
  cashReceivedInput.value = cashReceivedInput.value.slice(0, -1);
}

function clearCashAmount() {
  cashReceivedInput.value = "";
}

function returnToCart() {
  if (checkingOut.value) return;
  activeView.value = "menu";
  cashReceivedInput.value = "";
  errorMessage.value = "";
}

function upsertShiftSummaryOrder(order) {
  orders.value = [
    order,
    ...orders.value.filter(existing => String(existing.id) !== String(order.id))
  ];
}

async function loadSavedOrderDetails(orderId, requestId, fallbackReceipt) {
  try {
    const { data: savedOrder, error } = await supabase
      .from("orders")
      .select("id, kasir_shift_id, created_by, display_order_number, customer_name, reservation_name, order_type, payment_method_title, subtotal, discount_amount, total, deposit_applied, cash_received, change_due, created_at, order_items(id, product_name, quantity, price, subtotal, discount_amount, promo_free_quantity, notes, bundle_components, order_item_refunds(id, quantity, amount, reservation_deposit_refund, reason, created_at)), order_charges(id, charge_type, charge_title, percentage, amount), order_promotions(code, title, discount_amount)")
      .eq("id", orderId)
      .single();
    if (error) throw error;
    upsertShiftSummaryOrder({
      ...savedOrder,
      created_by: savedOrder.created_by || props.employeeId
    });
    upsertTodaySalesOrder(savedOrder);
    if (checkoutRequestId.value !== requestId || completedOrder.value?.orderId !== orderId) return;
    completedOrder.value = {
      ...fallbackReceipt,
      orderId: savedOrder.id,
      displayOrderNumber: Number(savedOrder.display_order_number) || fallbackReceipt.displayOrderNumber,
      customerName: savedOrder.customer_name || "—",
      orderType: savedOrder.order_type || "—",
      paymentMethodTitle: savedOrder.payment_method_title || fallbackReceipt.paymentMethodTitle,
      createdAt: savedOrder.created_at || fallbackReceipt.createdAt,
      subtotal: Number(savedOrder.subtotal),
      discountAmount: Number(savedOrder.discount_amount) || 0,
      promoCode: savedOrder.order_promotions?.map(promotion => promotion.code).join(", ") ||
        fallbackReceipt.promoCode || "",
      promoTitle: savedOrder.order_promotions?.map(promotion => promotion.title).join(", ") ||
        fallbackReceipt.promoTitle || "",
      total: Number(savedOrder.total),
      reservationName: savedOrder.reservation_name || "",
      depositApplied: Number(savedOrder.deposit_applied) || 0,
      amountDue: Math.max(0, Number(savedOrder.total) - (Number(savedOrder.deposit_applied) || 0)),
      cashReceived: Number(savedOrder.cash_received),
      changeDue: Number(savedOrder.change_due),
      items: (savedOrder.order_items || []).map(item => ({
        id: item.id,
        name: item.product_name,
        quantity: Number(item.quantity),
        price: Number(item.price),
        subtotal: Number(item.subtotal),
        discountAmount: Number(item.discount_amount) || 0,
        promoFreeQuantity: Number(item.promo_free_quantity) || 0,
        notes: item.notes || "",
        bundle_components: item.bundle_components || []
      })),
      charges: (savedOrder.order_charges || []).map(charge => ({
        id: charge.id,
        title: charge.charge_title,
        percentage: Number(charge.percentage),
        amount: Number(charge.amount)
      }))
    };
  } catch (error) {
    console.error("Pesanan tersimpan, tetapi detail nota gagal dimuat:", error);
    if (checkoutRequestId.value !== requestId || completedOrder.value?.orderId !== orderId) return;
    receiptWarning.value = [
      receiptWarning.value,
      `Pesanan tersimpan, tetapi rincian nota gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`
    ].filter(Boolean).join(" ");
  }
}

async function confirmPayment() {
  if (!isOnline.value) {
    errorMessage.value = "Kasir sedang offline. Pembayaran belum disimpan. Kembali ke keranjang dan simpan order sementara.";
    return;
  }
  if (
    !cart.value.length ||
    checkingOut.value ||
    (reservationPayment.value.amountDue > 0 &&
      (!paymentMethods.value.length || !selectedPaymentMethod.value))
  ) return;
  if (
    selectedPaymentMethod.value?.payment_type === "qr_static" &&
    !selectedPaymentMethod.value.qr_image_url
  ) {
    errorMessage.value = "Gambar QR untuk metode ini belum tersedia. Pilih metode lain atau perbarui gambar QR sebelum checkout.";
    return;
  }
  if (appliedPromotions.value.length && !promotionCalculation.value.valid) {
    errorMessage.value = promotionCalculation.value.reason;
    activeView.value = "menu";
    return;
  }
  const invalidChoiceItem = cart.value.find(item => {
    const product = products.value.find(menuItem => menuItem.id === item.id);
    const groups = product?.recipe_choices || [];
    const selections = item.recipeChoices || [];
    return !areRecipeChoiceSelectionsValid(groups, selections);
  });
  if (invalidChoiceItem) {
    errorMessage.value = `Pilih semua opsi bahan untuk ${invalidChoiceItem.name} sebelum checkout.`;
    activeView.value = "menu";
    openCartItemCustomization(invalidChoiceItem);
    return;
  }
  const invalidModifierItem = cart.value.find(item => {
    const product = products.value.find(menuItem => menuItem.id === item.id);
    const availableModifiers = product?.recipe_modifiers || [];
    const selections = item.recipeModifiers || [];
    return !areRecipeModifierSelectionsValid(availableModifiers, selections);
  });
  if (invalidModifierItem) {
    errorMessage.value = `Opsi takaran untuk ${invalidModifierItem.name} sudah berubah. Atur ulang sebelum checkout.`;
    activeView.value = "menu";
    openCartItemCustomization(invalidModifierItem);
    return;
  }
  if (
    isCashSelected.value &&
    cashReceivedAmount.value < reservationPayment.value.amountDue
  ) {
    errorMessage.value =
      `Nominal tunai kurang ${formatRupiah(reservationPayment.value.amountDue - cashReceivedAmount.value)}.`;
    return;
  }
  checkingOut.value = true;
  errorMessage.value = "";
  receiptWarning.value = "";
  let savedCheckoutResult = null;
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    if (!checkoutRequestId.value) checkoutRequestId.value = crypto.randomUUID();
    const checkoutArguments = {
      p_checkout_id: checkoutRequestId.value,
      p_customer_name: customerName.value,
      p_order_type: orderType.value,
      p_items: cart.value.map(item => ({
        cart_item_id: item.cartItemId,
        ...(item.pendingOrderId
          ? { pending_order_id: item.pendingOrderId }
          : {}),
        product_id: item.id,
        quantity: item.quantity,
        promo_free_quantity: Number(item.promoFreeQuantity) || 0,
        promo_gift_allocations: Object.entries(item.promoGiftQuantities || {})
          .filter(([, quantity]) => Number(quantity) > 0)
          .map(([code, quantity]) => ({
            code,
            quantity: Number(quantity)
          })),
        notes: cartItemNotes(item),
        recipe_choices: serializeRecipeSelections(
          item.recipeChoices || [],
          item.recipeModifiers || []
        )
      })),
      p_payment_method_id: reservationPayment.value.amountDue > 0
        ? selectedPaymentMethod.value.id
        : null,
      p_cash_received: reservationPayment.value.amountDue > 0 && isCashSelected.value
        ? cashReceivedAmount.value
        : null,
      p_promo_code: appliedPromotions.value.length
        ? appliedPromotions.value.map(promotion => promotion.code).join(",")
        : null,
      p_preparation_queue_enabled: deviceSettings.value.preparationQueueEnabled === true
    };
    const { data: result, error } = activeReservation.value
      ? await supabase.rpc("checkout_kasir_reservation_order", {
        ...checkoutArguments,
        p_reservation_id: activeReservation.value.id
      })
      : await supabase.rpc("checkout_kasir_order", checkoutArguments);
    if (error) throw error;
    if (!result?.order_id) throw new Error("Data checkout tidak valid.");
    savedCheckoutResult = result;

    const assignedNumber = Number(result.display_order_number);
    let displayOrderNumber = Number.isSafeInteger(assignedNumber) && assignedNumber > 0
      ? assignedNumber
      : result.order_id;
    const preview = paymentPreview.value;
    const resultCreatedAt = new Date(result.created_at);
    const fallbackReceipt = {
      ...preview,
      orderId: result.order_id,
      displayOrderNumber,
      customerName: result.customer_name || customerName.value,
      reservationName: result.reservation_name || activeReservation.value?.customer_name || "",
      orderType: result.order_type || orderType.value,
      createdAt: result.created_at && !Number.isNaN(resultCreatedAt.getTime())
        ? resultCreatedAt.toISOString()
        : new Date().toISOString(),
      subtotal: Number(result.subtotal ?? subtotal.value),
      discountAmount: Number(result.discount_amount ?? promotionDiscountAmount.value),
      promoCode: result.promo_code || (promotionCalculation.value.valid
        ? appliedPromotions.value.map(promotion => promotion.code).join(", ")
        : ""),
      promoTitle: result.promo_title || (promotionCalculation.value.valid
        ? appliedPromotions.value.map(promotion => promotion.title).join(", ")
        : ""),
      total: Number(result.total ?? grandTotal.value),
      depositApplied: Number(result.deposit_applied ?? reservationPayment.value.depositApplied),
      amountDue: Number(result.amount_due ?? reservationPayment.value.amountDue),
      cashReceived: Number(result.cash_received ?? cashReceivedAmount.value),
      changeDue: Number(result.change_due ?? cashChangeDue.value),
      paymentMethodTitle: result.payment_method_title ||
        selectedPaymentMethod.value?.title ||
        "DP Reservasi",
      recipeMismatchCount: Number(result.recipe_mismatch_count) || 0
    };
    completedOrder.value = fallbackReceipt;
    if (Number.isSafeInteger(assignedNumber) && assignedNumber > 0) {
      const savedNumber = recordShiftOrderNumber(result.order_id, assignedNumber);
      if (savedNumber === null) {
        receiptWarning.value = "Pembayaran tersimpan, tetapi nomor urut shift tidak dapat disimpan di perangkat.";
      }
    } else if (role.value === "Kasir") {
      receiptWarning.value =
        "Pembayaran tersimpan, tetapi nomor urut shift belum tersedia. Muat ulang data sebelum transaksi berikutnya.";
    }

    if (activeReservation.value && result.reservation_id === activeReservation.value.id) {
      activeReservation.value = {
        ...activeReservation.value,
        deposit_balance: Number(result.deposit_remaining) || 0,
        status: result.reservation_status || activeReservation.value.status,
        pending_orders: [],
        orders: [
          ...(activeReservation.value.orders || []),
          { total: Number(result.total) || 0, order_items: [] }
        ]
      };
    }
    if (fallbackReceipt.recipeMismatchCount > 0) {
      receiptWarning.value = [
        receiptWarning.value,
        `Ada ${fallbackReceipt.recipeMismatchCount} bagian resep yang belum cocok. Checkout tetap berhasil; bahan yang cocok tetap dicatat ke Out inventory, sedangkan bagian yang tidak cocok dilewati.`
      ].filter(Boolean).join(" ");
    }
    upsertTodaySalesOrder({
      id: fallbackReceipt.orderId,
      created_at: fallbackReceipt.createdAt,
      total: fallbackReceipt.total
    });
    upsertShiftSummaryOrder({
      id: fallbackReceipt.orderId,
      created_by: props.employeeId,
      created_at: fallbackReceipt.createdAt,
      total: fallbackReceipt.total,
      order_items: fallbackReceipt.items.map(item => ({
        product_name: item.name,
        quantity: item.quantity,
        subtotal: item.subtotal,
        order_item_refunds: []
      }))
    });
    if (!deviceSettings.value.keepPromotionsAfterCheckout) {
      resetPromotionSelection();
    }
    void loadSavedOrderDetails(result.order_id, checkoutRequestId.value, fallbackReceipt);
  } catch (error) {
    if (savedCheckoutResult) {
      console.error("Pembayaran tersimpan, tetapi pemrosesan pasca-checkout gagal:", error);
      errorMessage.value = "";
      receiptWarning.value = [
        receiptWarning.value,
        `Pembayaran tersimpan, tetapi pembaruan nota atau ringkasan gagal: ${error.message}`
      ].filter(Boolean).join(" ");
    } else {
      console.error("Checkout Kasir gagal:", error);
      errorMessage.value = `Pembayaran gagal disimpan: ${error.message}`;
    }
  } finally {
    checkingOut.value = false;
  }
}

async function finishPayment() {
  if (!completedOrder.value) return;
  statusMessage.value =
    `Transaksi #${completedOrder.value.displayOrderNumber ?? completedOrder.value.orderId} berhasil · ${formatRupiah(completedOrder.value.total)}.`;
  const draftRemoved = !activeDraftOrderId.value ||
    saveOpenOrders(openOrders.value.filter(order => order.id !== activeDraftOrderId.value));
  clearCurrentOrder();
  selectedPaymentMethodId.value = null;
  completedOrder.value = null;
  receiptWarning.value = "";
  activeView.value = "menu";
  if (selectedMenuGroup.value === "Best Seller") void loadBestSellerStats();
  if (!draftRemoved) {
    await nextTick();
    errorMessage.value = "Pembayaran berhasil, tetapi order lokal tidak dapat dihapus. Hapus order tersebut dari daftar Order.";
  }
}

async function loadAllPages(request) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await request.range(offset, offset + 499);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < 500) break;
  }
  return rows;
}

async function loadOrders() {
  const requestId = ++orderLoadRequestId;
  loadingOrders.value = true;
  errorMessage.value = "";
  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    let request = supabase
      .from("orders")
      .select("id, kasir_shift_id, display_order_number, created_by, customer_name, reservation_name, order_type, payment_method_title, subtotal, discount_amount, tax, additional_fee, total, reservation_id, deposit_applied, cash_received, change_due, created_at, order_items(id, product_name, quantity, price, subtotal, discount_amount, promo_free_quantity, notes, bundle_components, order_item_refunds(id, quantity, amount, reservation_deposit_refund, reason, created_at)), order_charges(id, charge_type, charge_title, percentage, amount), order_promotions(code, title, discount_amount)")
      .order("id", { ascending: false });
    if (activeView.value === "history" && historyDate.value) {
      const start = new Date(`${historyDate.value}T00:00:00`);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      request = request.gte("created_at", start.toISOString()).lt("created_at", end.toISOString());
    } else if (activeView.value === "shift" && selectedShift.value) {
      request = request
        .gte("created_at", selectedShift.value.startedAt)
        .lte("created_at", selectedShift.value.endedAt || new Date().toISOString());
      const employeeId = selectedShift.value.employeeId || props.employeeId;
      if (employeeId) request = request.eq("created_by", employeeId);
    } else {
      request = request.limit(100);
    }

    const loadedOrders = await loadAllPages(request);
    if (requestId !== orderLoadRequestId) return true;
    orders.value = loadedOrders;
    return true;
  } catch (error) {
    if (requestId !== orderLoadRequestId) return false;
    console.error("Gagal memuat transaksi Kasir:", error);
    errorMessage.value = `Daftar transaksi gagal dimuat: ${error.message}`;
    return false;
  } finally {
    if (requestId === orderLoadRequestId) loadingOrders.value = false;
  }
}

async function loadTodaySales() {
  const requestId = ++todaySalesRequestId;
  loadingTodaySales.value = true;
  todaySalesError.value = "";

  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    const date = getJakartaDate();
    const range = getBookkeepingDateRange(date, date);
    const ordersRequest = supabase
      .from("orders")
      .select("id, total")
      .gte("created_at", range.start)
      .lt("created_at", range.end)
      .order("created_at", { ascending: true });
    const refundsRequest = supabase
      .from("order_item_refunds")
      .select("id, amount")
      .gte("created_at", range.start)
      .lt("created_at", range.end)
      .order("created_at", { ascending: true });
    const [loadedOrders, loadedRefunds] = await Promise.all([
      loadAllPages(ordersRequest),
      loadAllPages(refundsRequest)
    ]);
    if (requestId !== todaySalesRequestId) return false;

    todaySalesDate.value = date;
    todaySalesOrders.value = loadedOrders;
    todayRefunds.value = loadedRefunds;
    return true;
  } catch (error) {
    if (requestId !== todaySalesRequestId) return false;
    console.error("Gagal memuat total penjualan hari ini:", error);
    todaySalesError.value = `Total penjualan hari ini gagal dimuat: ${error.message}`;
    return false;
  } finally {
    if (requestId === todaySalesRequestId) loadingTodaySales.value = false;
  }
}

function upsertTodaySalesOrder(order) {
  const orderDate = getJakartaDate(order.created_at);
  if (!orderDate) {
    console.error("Waktu transaksi tidak valid untuk ringkasan penjualan.", order.created_at);
    void loadTodaySales();
    return;
  }
  if (orderDate !== todaySalesDate.value) {
    void loadTodaySales();
    return;
  }
  todaySalesOrders.value = [
    order,
    ...todaySalesOrders.value.filter(existing => String(existing.id) !== String(order.id))
  ];
}

function scheduleTodaySalesRefresh() {
  if (todaySalesRefreshTimer !== null) {
    window.clearTimeout(todaySalesRefreshTimer);
  }
  const date = getJakartaDate();
  const { end } = getBookkeepingDateRange(date, date);
  const delay = Math.max(1000, Date.parse(end) - Date.now() + 100);
  todaySalesRefreshTimer = window.setTimeout(() => {
    void loadTodaySales();
    scheduleTodaySalesRefresh();
  }, delay);
}

async function loadEndShiftReport(reportShift = currentShift.value) {
  const requestId = ++endShiftReportRequestId;
  const shift = reportShift;
  endShiftReportLoading.value = true;
  endShiftReportLoaded.value = false;
  endShiftReportShiftId.value = "";
  endShiftOrders.value = [];
  endShiftRefunds.value = [];
  endShiftDeposits.value = [];
  endShiftReportError.value = "";
  if (!shift) {
    endShiftReportLoading.value = false;
    endShiftReportError.value = "Tidak ada shift aktif untuk dibuatkan rekap.";
    return false;
  }

  try {
    if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
    if (!paymentMethodsLoaded.value && !(await loadPaymentMethods())) {
      throw new Error(paymentMethodsError.value || "Metode pembayaran belum tersedia.");
    }
    const employeeId = shift.employeeId || props.employeeId;
    if (!employeeId) throw new Error("ID akun kasir tidak tersedia untuk rekap shift.");
    const reportEndedAt = shift.status === "open"
      ? new Date().toISOString()
      : shift.endedAt || new Date().toISOString();
    const orderFields = "id, kasir_shift_id, payment_method_title, subtotal, discount_amount, total, deposit_applied, created_at, order_items(product_name, quantity, price, subtotal, discount_amount), order_charges(charge_type, charge_title, percentage, amount), order_promotions(code, title, discount_amount)";
    const ordersRequest = supabase
      .from("orders")
      .select(orderFields)
      .eq("created_by", employeeId)
      .gte("created_at", shift.startedAt)
      .lte("created_at", reportEndedAt)
      .order("created_at", { ascending: true });
    const linkedOrdersRequest = supabase
      .from("orders")
      .select(orderFields)
      .eq("kasir_shift_id", shift.id)
      .order("created_at", { ascending: true });
    const refundsRequest = supabase
      .from("order_item_refunds")
      .select("quantity, amount, reservation_deposit_refund, order_item:order_items!inner(product_name, order_id, price, quantity, subtotal)")
      .eq("refunded_by", employeeId)
      .gte("created_at", shift.startedAt)
      .lte("created_at", reportEndedAt)
      .order("created_at", { ascending: true });
    const depositsRequest = supabase
      .from("reservation_deposits")
      .select("amount, payment_method_title")
      .eq("kasir_shift_id", shift.id)
      .order("created_at", { ascending: true });

    const [timeBasedOrders, linkedOrders, loadedRefundRows, loadedDeposits] = await Promise.all([
      loadAllPages(ordersRequest),
      loadAllPages(linkedOrdersRequest),
      loadAllPages(refundsRequest),
      loadAllPages(depositsRequest)
    ]);
    const loadedOrders = mergeShiftReportOrders(timeBasedOrders, linkedOrders);

    const orderIds = [...new Set(loadedRefundRows.map(row => {
      const item = Array.isArray(row.order_item) ? row.order_item[0] : row.order_item;
      return item?.order_id === null || item?.order_id === undefined
        ? ""
        : String(item.order_id);
    }).filter(Boolean))];
    const refundOrdersById = new Map();
    for (let offset = 0; offset < orderIds.length; offset += 500) {
      const batch = orderIds.slice(offset, offset + 500);
      const { data, error } = await supabase
        .from("orders")
        .select("id, payment_method_title, subtotal, discount_amount, order_charges(charge_type, charge_title, percentage, amount)")
        .in("id", batch);
      if (error) throw error;
      for (const order of data || []) {
        refundOrdersById.set(String(order.id), order);
      }
    }

    const refunds = loadedRefundRows.map(row => {
      const item = Array.isArray(row.order_item) ? row.order_item[0] : row.order_item;
      const order = refundOrdersById.get(String(item?.order_id));
      if (!item || !order) {
        throw new Error("Data pesanan untuk refund tidak lengkap.");
      }
      const orderSubtotal = Math.max(
        0,
        (Number(order.subtotal) || 0) - (Number(order.discount_amount) || 0)
      );
      const refundedItemSubtotal =
        Number(item.subtotal) * (Number(row.quantity) || 0) /
        Math.max(1, Number(item.quantity) || 1);
      const refundRatio = orderSubtotal > 0
        ? refundedItemSubtotal / orderSubtotal
        : 0;
      return {
        quantity: row.quantity,
        amount: row.amount,
        deposit_refund_amount: row.reservation_deposit_refund,
        product_name: item.product_name,
        payment_method_title: order.payment_method_title,
        chargeRefunds: (order.order_charges || [])
          .filter(isShiftSummaryCharge)
          .map(charge => ({
            title: charge.charge_title,
            percentage: charge.percentage,
            amount: Math.round((Number(charge.amount) || 0) * refundRatio * 100) / 100
          }))
      };
    });
    const reportShiftIsStillSelected =
      currentShift.value?.id === shift.id || selectedShift.value?.id === shift.id;
    if (requestId !== endShiftReportRequestId || !reportShiftIsStillSelected) return false;
    endShiftOrders.value = loadedOrders;
    endShiftRefunds.value = refunds;
    endShiftDeposits.value = loadedDeposits || [];
    endShiftReportLoaded.value = true;
    endShiftReportShiftId.value = shift.id;
    return true;
  } catch (error) {
    if (requestId !== endShiftReportRequestId) return false;
    console.error("Gagal memuat rekap End Shift:", error);
    endShiftReportError.value = `Rekap End Shift gagal dimuat: ${error.message}`;
    return false;
  } finally {
    if (requestId === endShiftReportRequestId) endShiftReportLoading.value = false;
  }
}

async function refreshOrders() {
  const requests = [loadOrders()];
  if (activeView.value === "shift" && selectedShift.value?.status === "open") {
    requests.push(loadEndShiftReport());
  }
  await Promise.all(requests);
}

async function refundSelectedItems(payload) {
  const items = payload?.items;
  const reason = typeof payload?.reason === "string" ? payload.reason.trim() : "";
  if (!supabase || !selectedOrder.value || !Array.isArray(items) || !items.length || refunding.value) return;
  if (!reason || reason.length > 500) {
    errorMessage.value = "Alasan refund wajib diisi dan maksimal 500 karakter.";
    return;
  }
  const labels = items.map(({ item_id, quantity }) => {
    const item = selectedOrder.value.order_items.find(row => row.id === item_id);
    return `${item?.product_name || "Item"} × ${quantity}`;
  });
  const confirmed = await requestConfirmation(
    `Catat refund untuk ${labels.join(", ")}? Alasan: ${reason}. Refund yang tercatat tidak dapat dibatalkan.`,
    { title: "Konfirmasi refund", confirmLabel: "Catat refund", tone: "danger" }
  );
  if (!confirmed) return;
  refunding.value = true;
  try {
    const { data, error } = await supabase.rpc("refund_kasir_order_items", {
      p_order_id: selectedOrder.value.id,
      p_items: items.map(item => ({ ...item, reason }))
    });
    if (error) throw error;
    if (!data || !Array.isArray(data.items)) throw new Error("Data refund tidak valid.");
    statusMessage.value = data.deposit_credit_restored > 0
      ? `Refund tercatat sebesar ${formatRupiah(data.total_amount)}. DP ${formatRupiah(data.deposit_credit_restored)} kembali ke saldo reservasi.`
      : `Refund tercatat sebesar ${formatRupiah(data.total_amount)}.`;
    const selectedId = selectedOrder.value.id;
    await loadOrders();
    const refreshedOrder = orders.value.find(order => order.id === selectedId);
    selectedOrder.value = refreshedOrder
      ? { ...refreshedOrder, displayOrderNumber: getOrderDisplayNumber(refreshedOrder) }
      : null;
  } catch (error) {
    console.error("Refund transaksi Kasir gagal:", error);
    errorMessage.value = `Refund gagal dicatat: ${error.message}`;
  } finally {
    refunding.value = false;
  }
}

async function syncKasirData() {
  if (syncing.value) return;
  syncing.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const results = await Promise.all([
      loadProducts(),
      loadKasirCharges(),
      loadKasirPromotions(),
      loadPaymentMethods(),
      loadOrders()
    ]);
    if (results.some(success => !success)) {
      throw new Error("Sebagian data gagal dimuat. Periksa pesan kesalahan dan coba lagi.");
    }
    isOnline.value = true;
    lastSyncAt.value = new Date().toISOString();
    statusMessage.value = `Sinkronisasi selesai · ${formatTimestamp(lastSyncAt.value)}.`;
  } catch (error) {
    console.error("Sinkronisasi Kasir gagal:", error);
    isOnline.value = false;
    errorMessage.value = `Sinkronisasi gagal: ${error.message}`;
  } finally {
    syncing.value = false;
  }
}

async function printCrewOrder() {
  if (!cart.value.length) return;
  const savedOrder = activeDraftOrderId.value
    ? openOrders.value.find(order => order.id === activeDraftOrderId.value)
    : null;
  if (activeDraftOrderId.value && !savedOrder) {
    errorMessage.value = "Order tersimpan yang sedang dibuka tidak ditemukan.";
    return;
  }
  const itemsToPrint = getOrderItemsForCrewPrint(
    cart.value,
    savedOrder?.items
  );
  if (!itemsToPrint.length) {
    statusMessage.value = "Tidak ada item baru untuk dicetak. Item order ini sudah tersimpan.";
    return;
  }
  const crewOrder = {
    displayOrderNumber: getNextShiftOrderNumber(currentShift.value),
    customerName: customerName.value,
    reservationName: activeReservation.value?.customer_name || "",
    orderType: orderType.value,
    createdAt: new Date().toISOString(),
    items: itemsToPrint.map(item => ({
      name: item.name,
      quantity: item.quantity,
      menuGroup: item.menuGroup || item.menu_group ||
        products.value.find(product => String(product.id) === String(item.id))?.menu_group ||
        "Minuman",
      notes: cartItemNotes(item),
      bundle_components: (item.bundle_components || []).map(component => ({
        name: component.name,
        quantity: component.quantity
      }))
    }))
  };
  if (nativeBluetoothPrinting || webSerialPrinterConfigured.value) {
    await printToBluetooth("crew", crewOrder);
    return;
  }
  const crewPrinterConfig = Object.values(deviceSettings.value.printerConfigs)
    .find(config => config.printTo === "crew");
  const copyCount = crewPrinterConfig?.copies || 1;
  const copyMenuGroups = normalizeCrewReceiptCopyGroups(
    crewPrinterConfig?.crewCopyMenuGroups,
    configuredMenuGroups.value
  );
  const crewCopies = Array.from({ length: copyCount }, (_, copyIndex) => ({
    ...crewOrder,
    items: getCrewTicketItemsForGroups(
      crewOrder.items,
      copyMenuGroups[copyIndex]
    )
  })).filter(copy => copy.items.length);
  if (!crewCopies.length) {
    statusMessage.value = "Tidak ada item yang cocok dengan kelompok menu pada pengaturan salinan struk karyawan.";
    return;
  }
  crewOrderForPrint.value = crewCopies;
  await nextTick();
  document.body.classList.add("kasir-crew-printing");
  window.print();
}

async function printCustomerOrder(order) {
  await printToBluetooth("customer", order);
}

async function printCompletedCustomerOrder() {
  if (!completedOrder.value) return;
  if (nativeBluetoothPrinting || webSerialPrinterConfigured.value) {
    await printToBluetooth("customer", completedOrder.value);
    return;
  }

  document.body.classList.add("kasir-payment-receipt-printing");
  try {
    window.print();
  } finally {
    document.body.classList.remove("kasir-payment-receipt-printing");
  }
}

function finishCrewPrint() {
  document.body.classList.remove("kasir-crew-printing");
  crewOrderForPrint.value = null;
}

function onSharedDataUpdated(event) {
  if (["orders", "order_item_refunds"].includes(event.detail?.table)) {
    void loadTodaySales();
  }
  if (event.detail?.table === "kasir_shifts") {
    const hadOpenShift = Boolean(currentShift.value);
    void syncSharedCashierShift()
      .then(async shift => {
        await syncCashierShiftHistory();
        if (shift?.status === "open" && !cashierReady.value && !cashierStartupSyncing.value) {
          void syncCashierStartup();
        } else if (shift?.status === "closed" && hadOpenShift) {
          cashierReady.value = false;
          cashierStartupPhase.value = "openingCash";
        }
      })
      .catch(error => {
        console.error("Gagal memperbarui shift Kasir:", error);
        errorMessage.value = `Pembaruan shift Kasir gagal: ${error.message}`;
      });
  }
  if (["products", "categories", "barista_recipes_shared", "kasir_menu_groups"].includes(event.detail?.table)) {
    void loadProducts();
  }
  if (
    event.detail?.table === "orders" &&
    activeView.value === "menu" &&
    selectedMenuGroup.value === "Best Seller"
  ) {
    void loadBestSellerStats();
  }
  if (event.detail?.table === "kasir_charges") void loadKasirCharges();
  if (event.detail?.table === "kasir_promotions") void loadKasirPromotions();
  if (
    event.detail?.table === "kasir_reservations" &&
    supabase &&
    activeReservation.value
  ) {
    const reservationId = activeReservation.value.id;
    void supabase
      .from("kasir_reservations")
      .select("status")
      .eq("id", reservationId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) throw error;
        if (data?.status === "cancelled") {
          resetCancelledReservation(reservationId);
        }
      })
      .catch(error => {
        console.error("Gagal memeriksa status reservasi aktif:", error);
        errorMessage.value = `Status reservasi gagal diperiksa: ${error.message}`;
      });
  }
  if (
    event.detail?.table === "kasir_reservation_pending_orders" &&
    supabase &&
    activeReservation.value &&
    !hasLoadedOpenBill.value
  ) {
    const reservationId = activeReservation.value.id;
    void supabase
      .from("kasir_reservation_pending_orders")
      .select("id, items, total, created_at")
      .eq("reservation_id", reservationId)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (error) throw error;
        if (activeReservation.value?.id !== reservationId || hasLoadedOpenBill.value) return;
        activeReservation.value = {
          ...activeReservation.value,
          pending_orders: data || []
        };
      })
      .catch(error => {
        console.error("Gagal memperbarui bill reservasi:", error);
        errorMessage.value = `Bill reservasi gagal diperbarui: ${error.message}`;
      });
  }
  if (event.detail?.table === "payment_methods" && !completedOrder.value) {
    void loadPaymentMethods();
  }
  if (["orders", "order_items", "order_item_refunds"].includes(event.detail?.table) &&
    ["history", "shift"].includes(activeView.value)) {
    void loadOrders();
  }
  if (
    ["orders", "order_items", "order_item_refunds"].includes(event.detail?.table) &&
    activeView.value === "shift" &&
    selectedShift.value?.status === "open"
  ) {
    void loadEndShiftReport();
  }
  if (["orders", "order_items", "order_item_refunds"].includes(event.detail?.table) &&
    activeView.value === "endShift") {
    void loadEndShiftReport();
  }
}

watch(activeView, view => {
  kasirSidebarOpen.value = false;
  errorMessage.value = "";
  statusMessage.value = "";
  if (view === "settings" && nativeBluetoothPrinting) void loadBluetoothPrinters();
  if (view === "shift") {
    void syncCashierShiftHistory().catch(error => {
      console.error("Gagal menyinkronkan riwayat shift Kasir:", error);
      errorMessage.value = `Riwayat shift Kasir gagal disinkronkan: ${error.message}`;
    });
  }
  if (view === "history" || view === "shift") void loadOrders();
  if (view === "endShift") {
    void loadEndShiftReport();
  } else if (view === "shift" && selectedShift.value) {
    const report = selectedShift.value.endShiftReport;
    if (
      selectedShift.value.status === "open" ||
      !Array.isArray(report?.paymentTotals) ||
      !Array.isArray(report?.chargeTotals)
    ) {
      void loadEndShiftReport(selectedShift.value);
    }
  }
});

watch(promotionCalculation, calculation => {
  if (calculation.valid) promotionError.value = "";
});

onMounted(() => {
  loadDeviceData();
  void loadKasirPromotions();
  void loadTodaySales();
  scheduleTodaySalesRefresh();
  openOrdersClockTimer = window.setInterval(() => {
    openOrdersClock.value = Date.now();
  }, 1000);
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  window.addEventListener("afterprint", finishCrewPrint);
  window.addEventListener("online", updateOnlineStatus);
  window.addEventListener("offline", updateOnlineStatus);
  document.addEventListener("pointerdown", closeLanguageMenuOnOutsidePointerDown);
});

onUnmounted(() => {
  if (todaySalesRefreshTimer !== null) {
    window.clearTimeout(todaySalesRefreshTimer);
    todaySalesRefreshTimer = null;
  }
  if (openOrdersClockTimer !== null) {
    window.clearInterval(openOrdersClockTimer);
    openOrdersClockTimer = null;
  }
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  window.removeEventListener("afterprint", finishCrewPrint);
  window.removeEventListener("online", updateOnlineStatus);
  window.removeEventListener("offline", updateOnlineStatus);
  document.removeEventListener("pointerdown", closeLanguageMenuOnOutsidePointerDown);
  document.body.classList.remove("kasir-crew-printing");
});

function closeLanguageMenuOnOutsidePointerDown(event) {
  if (
    languagePickerElement.value &&
    event.target instanceof Node &&
    !languagePickerElement.value.contains(event.target)
  ) {
    languageMenuOpen.value = false;
  }
}

function updateOnlineStatus() {
  isOnline.value = false;
  if (navigator.onLine) void syncKasirData();
}

function toggleShiftSelection(shiftId) {
  selectedShiftId.value = getNextShiftSelection(
    selectedShiftId.value,
    shiftId,
    currentShift.value?.id || ""
  );
}

watch(historyDate, () => {
  if (activeView.value === "history") void loadOrders();
});

watch(bestSellerPeriod, () => {
  if (activeView.value === "menu" && selectedMenuGroup.value === "Best Seller") {
    void loadBestSellerStats();
  }
  if (activeView.value === "stock" && stockSelectedMenuGroup.value === "Best Seller") {
    void loadBestSellerStats();
  }
});

watch(selectedShiftId, () => {
  if (activeView.value === "shift") {
    void loadOrders();
    const report = selectedShift.value?.endShiftReport;
    if (
      selectedShift.value &&
      (
        selectedShift.value.status === "open" ||
        !Array.isArray(report?.paymentTotals) ||
        !Array.isArray(report?.chargeTotals)
      )
    ) {
      void loadEndShiftReport(selectedShift.value);
    }
  }
});

watch([shiftHistoryFilter, shiftHistoryDate], () => {
  selectedShiftId.value =
    currentShift.value?.id ||
    visibleShiftHistory.value[0]?.id ||
    "";
});
</script>

<template>
  <main v-if="!cashierReady" class="kasir-startup-page kasir-startup-entry">
    <header class="kasir-startup-header">
      <img
        :src="outletAppLogoUrl"
        :alt="resolvedOutletBranding.name"
        class="kasir-startup-logo"
        :class="{ 'kasir-default-logo': !props.websiteLogoUrl }"
      />
      <button class="kasir-logout" type="button" @click="emit('logout')">{{ translate("Keluar") }}</button>
    </header>

    <section class="kasir-startup-card">
      <form v-if="cashierStartupPhase === 'openingCash'" @submit.prevent="startShift">
        <div class="kasir-startup-heading">
          <span class="kasir-startup-currency-badge" aria-hidden="true">{{ getOutletCurrencySymbol() }}</span>
          <div>
            <p class="kasir-startup-eyebrow">{{ translate("Persiapan shift") }}</p>
            <h2>{{ translate("Kas Awal") }}</h2>
          </div>
        </div>
        <p>{{ translate("Hitung dan masukkan total uang fisik di mesin kasir sebelum memulai shift.") }}</p>
        <p v-if="errorMessage" class="kasir-notice error">{{ translate(errorMessage) }}</p>
        <label>
        {{ translate("Total Kas Awal") }}
          <div class="kasir-currency-field">
            <span>{{ getOutletCurrencySymbol() }}</span>
            <input
              :value="openingCashInput"
              type="text"
              inputmode="numeric"
              autocomplete="off"
              placeholder="0"
              autofocus
              required
              @input="updateCashInput($event, 'opening')"
            />
          </div>
        </label>
        <button class="kasir-checkout" type="submit" :disabled="cashierStartupSyncing">
          {{ translate("Mulai shift dan sinkronkan") }}
        </button>
      </form>

      <div v-else-if="cashierStartupPhase === 'syncing'" class="kasir-startup-progress">
        <div class="kasir-startup-spinner" aria-hidden="true"></div>
        <h2>{{ translate("Menyiapkan Kasir") }}</h2>
        <p>{{ translate(cashierStartupStep) }}</p>
        <div
          class="kasir-progress-track"
          role="progressbar"
          :aria-valuenow="cashierStartupProgress"
          aria-valuemin="0"
          aria-valuemax="100"
          :aria-label="translate('Sinkronisasi data Kasir')"
        >
          <span :style="{ width: `${cashierStartupProgress}%` }"></span>
        </div>
        <strong>{{ cashierStartupProgress }}%</strong>
      </div>

      <div v-else-if="cashierStartupPhase === 'error'" class="kasir-startup-error">
        <h2>{{ translate("Kasir belum siap") }}</h2>
        <p>{{ translate(cashierStartupError) }}</p>
        <button class="kasir-checkout" type="button" @click="retryCashierStartup">
          {{ translate(cashierStartupErrorType === "device" ? "Coba lagi" : "Coba sinkron lagi") }}
        </button>
      </div>

      <div v-else class="kasir-startup-progress">
        <div class="kasir-startup-spinner" aria-hidden="true"></div>
        <h2>{{ translate("Menyiapkan shift") }}</h2>
        <p>{{ translate("Memeriksa data shift di perangkat...") }}</p>
      </div>
    </section>
  </main>

  <main
    v-else
    class="kasir-page"
    :class="{
      'kasir-menu-view': activeView === 'menu',
      'kasir-payment-view': activeView === 'payment',
      'kasir-view-reservations': activeView === 'reservations',
      'kasir-view-history': activeView === 'history',
      'kasir-view-shift': activeView === 'shift',
      'kasir-view-settings': activeView === 'settings'
    }"
  >
    <header class="kasir-topbar">
      <div class="kasir-topbar-brand">
        <button
          class="kasir-mobile-nav-toggle"
          type="button"
          :aria-label="translate('Navigasi Kasir')"
          :aria-expanded="kasirSidebarOpen"
          aria-controls="kasir-sidebar"
          @click="kasirSidebarOpen = !kasirSidebarOpen"
        >
          <Menu aria-hidden="true" />
        </button>
        <img
          :src="outletAppLogoUrl"
          alt=""
          aria-hidden="true"
          class="kasir-topbar-logo"
          :class="{ 'kasir-default-logo': !props.websiteLogoUrl }"
        />
        <div class="kasir-topbar-copy">
          <strong>{{ resolvedOutletBranding.name }}</strong>
          <span v-if="currentShiftPeriod" class="kasir-shift-chip" role="status">
            <Clock3 aria-hidden="true" />
            <span>{{ translate("Shift") }}: {{ translate(currentShiftPeriod) }}</span>
          </span>
        </div>
      </div>
      <div
        v-if="currentShift"
        class="kasir-topbar-summary"
        :aria-label="translate('Ringkasan penjualan')"
      >
        <div class="kasir-topbar-summary-item">
          <ReceiptText aria-hidden="true" />
          <span>
            <small>{{ translate("Transaksi") }}</small>
            <strong>{{ loadingOrders ? translate("Memuat...") : currentShiftSales.orderCount }}</strong>
          </span>
        </div>
        <span class="kasir-topbar-summary-divider" aria-hidden="true"></span>
        <div class="kasir-topbar-summary-item">
          <span>
            <small>{{ translate("Penjualan shift") }}</small>
            <strong>{{ loadingOrders ? translate("Memuat...") : formatRupiah(currentShiftRevenue || 0) }}</strong>
          </span>
        </div>
        <span class="kasir-topbar-summary-divider" aria-hidden="true"></span>
        <div class="kasir-topbar-summary-item">
          <span>
            <small>{{ translate("Total penjualan hari ini") }}</small>
            <strong>{{ loadingTodaySales ? translate("Memuat...") : todaySalesError ? "—" : formatRupiah(todaySalesTotal) }}</strong>
            <small v-if="todaySalesError" class="kasir-topbar-summary-error" role="alert">
              {{ translate("Gagal memuat") }}
            </small>
          </span>
        </div>
      </div>
      <div class="kasir-topbar-actions">
        <span class="kasir-topbar-status" :class="{ offline: !isOnline }" role="status">
          <span class="kasir-topbar-status-dot" aria-hidden="true"></span>
          {{ isOnline ? "Online" : "Offline" }}
        </span>
        <button
          class="kasir-topbar-refresh"
          type="button"
          :disabled="loadingProducts || bestSellerLoading || loadingTodaySales"
          :aria-label="translate('Muat ulang')"
          @click="refreshMenu"
        >
          <RefreshCw aria-hidden="true" />
          <span>{{ translate("Muat ulang") }}</span>
        </button>
      </div>
    </header>

    <button
      v-if="kasirSidebarOpen"
      class="kasir-sidebar-backdrop"
      type="button"
      :aria-label="translate('Tutup navigasi')"
      @click="kasirSidebarOpen = false"
    ></button>

    <aside
      id="kasir-sidebar"
      class="kasir-sidebar"
      :class="{ open: kasirSidebarOpen }"
    >
      <nav class="kasir-sidebar-nav" :aria-label="translate('Navigasi Kasir')">
        <button
          type="button"
          class="kasir-sidebar-link"
          :class="{ active: activeView === 'menu' || activeView === 'payment' }"
          :aria-label="translate('Menu')"
          :aria-current="activeView === 'menu' || activeView === 'payment' ? 'page' : undefined"
          @click="setCashierView('menu')"
        >
          <Coffee class="kasir-sidebar-icon" aria-hidden="true" />
          <span>{{ translate("Menu") }}</span>
        </button>
        <button
          type="button"
          class="kasir-sidebar-link"
          :class="{ active: activeView === 'stock' }"
          :aria-label="translate('Stok Menu')"
          :aria-current="activeView === 'stock' ? 'page' : undefined"
          @click="setCashierView('stock')"
        >
          <Package class="kasir-sidebar-icon" aria-hidden="true" />
          <span>{{ translate("Stok Menu") }}</span>
        </button>
        <button
          type="button"
          class="kasir-sidebar-link"
          :class="{ active: activeView === 'reservations' }"
          :aria-label="translate('Reservasi')"
          :aria-current="activeView === 'reservations' ? 'page' : undefined"
          @click="setCashierView('reservations')"
        >
          <CalendarDays class="kasir-sidebar-icon" aria-hidden="true" />
          <span>{{ translate("Reservasi") }}</span>
        </button>
        <button
          type="button"
          class="kasir-sidebar-link"
          :class="{ active: activeView === 'history' }"
          :aria-label="translate('Transaksi')"
          :aria-current="activeView === 'history' ? 'page' : undefined"
          @click="setCashierView('history')"
        >
          <ReceiptText class="kasir-sidebar-icon" aria-hidden="true" />
          <span>{{ translate("Transaksi") }}</span>
        </button>
        <button
          type="button"
          class="kasir-sidebar-link"
          :class="{ active: activeView === 'shift' }"
          :aria-label="translate('Shift karyawan')"
          :aria-current="activeView === 'shift' ? 'page' : undefined"
          @click="setCashierView('shift')"
        >
          <Clock3 class="kasir-sidebar-icon" aria-hidden="true" />
          <span>{{ translate("Shift karyawan") }}</span>
        </button>
        <button
          type="button"
          class="kasir-sidebar-link"
          :class="{ active: activeView === 'settings' }"
          :aria-label="translate('Pengaturan')"
          :aria-current="activeView === 'settings' ? 'page' : undefined"
          @click="setCashierView('settings')"
        >
          <Settings class="kasir-sidebar-icon" aria-hidden="true" />
          <span>{{ translate("Pengaturan") }}</span>
        </button>
      </nav>
      <button
        class="kasir-sidebar-end-shift"
        type="button"
        :disabled="!currentShift"
        @click="setCashierView('endShift')"
      >
        <Power class="kasir-sidebar-icon" aria-hidden="true" />
        {{ translate("Akhiri Shift") }}
      </button>
    </aside>

    <div class="kasir-main-content">
      <div v-if="activeView === 'payment'" class="kasir-payment-toolbar">
        <button
          class="kasir-payment-header-back"
          type="button"
          :disabled="checkingOut || Boolean(completedOrder)"
          @click="returnToCart"
        >
          ← {{ translate("Kembali ke keranjang") }}
        </button>
      </div>

      <div v-if="!isOnline" class="kasir-offline-notice" role="status" aria-live="polite">
        <div>
          <strong>{{ translate("Kasir sedang offline") }}</strong>
          <span>{{ translate("Checkout butuh koneksi. Tekan Simpan order agar keranjang ini tersimpan di perangkat sebelum melayani pelanggan lain.") }}</span>
        </div>
        <button type="button" :disabled="syncing" @click="syncKasirData">
          {{ translate(syncing ? "Menyambungkan..." : "Coba sambungkan & sinkronkan") }}
        </button>
      </div>

    <KasirPaymentPage
      v-if="activeView === 'payment'"
      :outlet-branding="resolvedOutletBranding"
      :receipt="paymentPreview"
      :payment-methods="paymentMethods"
      :selected-payment-method-id="selectedPaymentMethodId"
      :cash-received="cashReceivedInput"
      :amount-due="paymentPreview.amountDue"
      :deposit-applied="paymentPreview.depositApplied"
      :methods-loading="paymentMethodsLoading"
      :methods-error="paymentMethodsError"
      :processing="checkingOut"
      :can-checkout="isOnline"
      :completed="Boolean(completedOrder)"
      :native-printing="nativeBluetoothPrinting"
      :printing="printerActionPending === 'customer'"
      @select-method="selectPaymentMethod"
      @cash-digit="addCashDigit"
      @cash-backspace="removeCashDigit"
      @cash-clear="clearCashAmount"
      @confirm="confirmPayment"
      @back="returnToCart"
      @finish="finishPayment"
      @print="printCompletedCustomerOrder"
      @retry="loadPaymentMethods"
    />

    <ReservationsPage
      v-else-if="activeView === 'reservations'"
      :shift-id="currentShift?.id || ''"
      @select="selectReservation"
      @cancelled="resetCancelledReservation"
    />

    <section v-else-if="activeView === 'stock'" class="kasir-orders kasir-stock-page">
      <div class="kasir-subheading">
        <div>
          <h2>{{ translate("Stok Menu") }}</h2>
          <p>{{ translate("Atur stok menu dan status Sold Out yang tampil di Kasir.") }}</p>
        </div>
        <button class="kasir-refresh" type="button" :disabled="loadingProducts || stockActionPending" @click="loadProducts">
          {{ loadingProducts ? translate("Memuat...") : translate("Muat ulang") }}
        </button>
      </div>
      <p v-if="errorMessage" class="kasir-notice error" role="alert">{{ translate(errorMessage) }}</p>
      <div class="kasir-search">
        <label class="sr-only" for="kasir-stock-search">{{ translate("Cari menu") }}</label>
        <input
          id="kasir-stock-search"
          v-model="stockSearchQuery"
          type="search"
          :placeholder="translate('Cari menu...')"
        />
      </div>
      <div class="kasir-categories" :aria-label="translate('Kelompok menu')">
        <button
          v-for="group in menuGroups"
          :key="group"
          type="button"
          :class="{ active: stockSelectedMenuGroup === group }"
          @click="selectStockMenuGroup(group)"
        >
          {{ menuGroupLabel(group) }}
        </button>
      </div>
      <div
        v-if="stockSubcategories.length"
        class="kasir-categories kasir-subcategories"
        :aria-label="translate('Subkategori menu')"
      >
        <button
          type="button"
          :class="{ active: stockSelectedSubcategory === 'Semua' }"
          @click="stockSelectedSubcategory = 'Semua'"
        >
          {{ translate("Semua") }} {{ stockSelectedMenuGroup }}
        </button>
        <button
          v-for="subcategory in stockSubcategories"
          :key="subcategory"
          type="button"
          :class="{ active: stockSelectedSubcategory === subcategory }"
          @click="stockSelectedSubcategory = subcategory"
        >
          {{ subcategory === UNCATEGORIZED_SUBCATEGORY ? "-" : subcategory }}
        </button>
      </div>
      <div
        v-if="stockSelectedMenuGroup === 'Best Seller'"
        class="kasir-categories kasir-best-seller-period"
        :aria-label="translate('Periode Best Seller')"
      >
        <button
          type="button"
          :class="{ active: bestSellerPeriod === 'month' }"
          @click="bestSellerPeriod = 'month'"
        >
          {{ translate("Bulan ini") }}
        </button>
        <button
          type="button"
          :class="{ active: bestSellerPeriod === 'all' }"
          @click="bestSellerPeriod = 'all'"
        >
          {{ translate("Sepanjang waktu") }}
        </button>
      </div>
      <p v-if="loadingProducts && !products.length" class="kasir-empty">{{ translate("Memuat menu...") }}</p>
      <p v-else-if="stockSelectedMenuGroup === 'Best Seller' && bestSellerLoading" class="kasir-empty">
        {{ translate("Memuat peringkat Best Seller...") }}
      </p>
      <p v-else-if="stockSelectedMenuGroup === 'Best Seller' && bestSellerError" class="kasir-empty">
        {{ translate(bestSellerError) }}
      </p>
      <p v-else-if="!stockManagementEntries.length" class="kasir-empty">{{ translate("Menu belum tersedia.") }}</p>
      <p v-else-if="!filteredStockManagementEntries.length" class="kasir-empty">{{ translate("Menu tidak ditemukan.") }}</p>
      <div v-else class="kasir-stock-list">
        <button
          v-for="entry in filteredStockManagementEntries"
          :key="entry.key"
          class="kasir-product kasir-stock-product"
          type="button"
          :aria-label="`${translate('Atur stok')} ${entry.name || entry.product.name}`"
          @click="openStockEditor(entry)"
        >
          <template v-if="entry.type === 'group'">
            <img
              v-if="entry.products[0].image_url"
              class="kasir-product-image"
              :src="entry.products[0].image_url"
              :alt="entry.name"
              loading="lazy"
              decoding="async"
            />
            <div v-else class="kasir-product-image kasir-product-placeholder">
              {{ entry.products[0].is_bundle ? "🎁" : entry.products[0].menu_group === "Makanan" ? "🍽️" : "☕" }}
            </div>
            <span v-if="stockEntryStatus(entry)" class="kasir-product-stock-status">
              {{ translate(stockEntryStatus(entry)) }}
            </span>
            <div class="kasir-product-info">
              <h3>{{ entry.name }}</h3>
              <p>{{ entry.products[0].recipe_area === "kitchen" ? "Kitchen" : "Barista" }}</p>
              <strong>{{ entry.products.length }} {{ translate("varian") }}</strong>
              <small>
                {{ entry.products[0].menu_stock_limit > 0
                  ? `${translate("Stok bersama")}: ${entry.products[0].menu_stock_remaining} ${translate("dari")} ${entry.products[0].menu_stock_limit}`
                  : translate("Stok bersama unlimited") }}
              </small>
              <small>{{ translate("Ketuk untuk atur stok") }}</small>
            </div>
          </template>
          <template v-else>
            <img
              v-if="entry.product.image_url"
              class="kasir-product-image"
              :src="entry.product.image_url"
              :alt="entry.product.name"
              loading="lazy"
              decoding="async"
            />
            <div v-else class="kasir-product-image kasir-product-placeholder">
              {{ entry.product.is_bundle ? "🎁" : entry.product.menu_group === "Makanan" ? "🍽️" : "☕" }}
            </div>
            <span v-if="stockEntryStatus(entry)" class="kasir-product-stock-status">
              {{ translate(stockEntryStatus(entry)) }}
            </span>
            <div class="kasir-product-info">
              <h3>{{ entry.product.name }}</h3>
              <p>
                {{ entry.product.recipe_area === "kitchen" ? "Kitchen" : "Barista" }}
                · {{ entry.product.category_name || translate("Tanpa subkategori") }}
              </p>
              <strong>
                {{ entry.product.menu_stock_limit > 0
                  ? `${translate("Stok")}: ${entry.product.menu_stock_remaining} ${translate("dari")} ${entry.product.menu_stock_limit}`
                  : translate("Stok unlimited") }}
              </strong>
              <small>{{ translate("Ketuk untuk atur stok") }}</small>
            </div>
          </template>
        </button>
      </div>

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div
          v-if="stockEditorEntry"
          class="kasir-customization-overlay"
          @click.self="closeStockEditor"
        >
          <section
            class="kasir-customization-dialog kasir-stock-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kasir-stock-dialog-title"
          >
            <header class="kasir-stock-dialog-heading">
              <div>
                <h2 id="kasir-stock-dialog-title">
                  {{ translate("Atur Stok") }} {{ stockEditorEntry.name || stockEditorEntry.product.name }}
                </h2>
                <p>{{ translate("Atur jumlah stok dan status ketersediaan menu.") }}</p>
              </div>
              <button type="button" :aria-label="translate('Tutup')" :disabled="stockActionPending" @click="closeStockEditor">
                ×
              </button>
            </header>
            <p v-if="errorMessage" class="kasir-notice error" role="alert">{{ translate(errorMessage) }}</p>
            <template v-if="stockEditorEntry.type === 'group'">
              <div class="kasir-stock-dialog-actions">
                <label class="kasir-customization-note">
                  {{ translate("Stok bersama") }}
                  <input
                    v-model="menuStockDrafts[String(stockEditorEntry.products[0].id)]"
                    type="number"
                    min="0"
                    :max="MAX_KASIR_MENU_STOCK"
                    step="1"
                    :placeholder="translate('Kosong/0 = unlimited')"
                    :disabled="stockActionPending"
                  />
                </label>
                <button class="kasir-checkout" type="button" :disabled="stockActionPending" @click="saveKasirMenuStock(stockEditorEntry.products[0])">
                  {{ translate("Atur Stok") }}
                </button>
                <button
                  class="kasir-stock-action"
                  :class="{ danger: !stockEditorEntry.products[0].variant_group_is_sold_out }"
                  type="button"
                  :disabled="stockActionPending"
                  @click="setKasirMenuSoldOut(stockEditorEntry.products[0], !stockEditorEntry.products[0].variant_group_is_sold_out, true)"
                >
                  {{ translate(stockEditorEntry.products[0].variant_group_is_sold_out ? "Batalkan Sold Out stok bersama" : "Sold Out stok bersama") }}
                </button>
              </div>
              <div class="kasir-stock-variants">
                <div v-for="product in stockEditorEntry.products" :key="product.id" class="kasir-stock-variant">
                  <div>
                    <strong>{{ product.name }}</strong>
                    <small>
                      {{ product.is_sold_out ? translate("Sold Out") : translate("Tersedia") }}
                      · {{ product.variant_stock_limit > 0
                        ? `${translate("Stok varian")}: ${product.variant_stock_remaining} ${translate("dari")} ${product.variant_stock_limit}`
                        : translate("Stok varian unlimited") }}
                    </small>
                  </div>
                  <div class="kasir-stock-controls">
                    <label>
                      {{ translate("Stok varian") }}
                      <input
                        v-model="variantStockDrafts[String(product.id)]"
                        type="number"
                        min="0"
                        :max="MAX_KASIR_MENU_STOCK"
                        step="1"
                        :placeholder="translate('Kosong/0 = unlimited')"
                        :disabled="stockActionPending"
                      />
                    </label>
                    <button class="kasir-stock-action" type="button" :disabled="stockActionPending" @click="saveKasirMenuStock(product, true)">
                      {{ translate("Atur Stok Varian") }}
                    </button>
                    <button
                      class="kasir-stock-action"
                      :class="{ danger: !product.is_sold_out }"
                      type="button"
                      :disabled="stockActionPending"
                      @click="setKasirMenuSoldOut(product, !product.is_sold_out)"
                    >
                      {{ translate(product.is_sold_out ? "Cancel Sold Out" : "Sold Out") }}
                    </button>
                  </div>
                </div>
              </div>
            </template>
            <template v-else>
              <div class="kasir-stock-dialog-actions">
                <label class="kasir-customization-note">
                  {{ translate("Atur Stok") }}
                  <input
                    v-model="menuStockDrafts[String(stockEditorEntry.product.id)]"
                    type="number"
                    min="0"
                    :max="MAX_KASIR_MENU_STOCK"
                    step="1"
                    :placeholder="translate('Kosong/0 = unlimited')"
                    :disabled="stockActionPending"
                  />
                </label>
                <button class="kasir-checkout" type="button" :disabled="stockActionPending" @click="saveKasirMenuStock(stockEditorEntry.product)">
                  {{ translate("Atur Stok") }}
                </button>
                <button
                  class="kasir-stock-action"
                  :class="{ danger: !stockEditorEntry.product.is_sold_out }"
                  type="button"
                  :disabled="stockActionPending"
                  @click="setKasirMenuSoldOut(stockEditorEntry.product, !stockEditorEntry.product.is_sold_out)"
                >
                  {{ translate(stockEditorEntry.product.is_sold_out ? "Cancel Sold Out" : "Sold Out") }}
                </button>
              </div>
            </template>
            <div class="kasir-customization-actions">
              <button type="button" :disabled="stockActionPending" @click="closeStockEditor">{{ translate("Tutup") }}</button>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>
    </section>

    <div v-else-if="activeView === 'menu'" class="kasir-layout">
      <main class="kasir-menu">
        <div class="kasir-search">
          <label class="sr-only" for="kasir-search">{{ translate("Cari menu") }}</label>
          <input id="kasir-search" v-model="searchQuery" type="search" :placeholder="translate('Cari menu...')" />
        </div>
        <div class="kasir-categories" :aria-label="translate('Kelompok menu')">
          <button
            v-for="group in menuGroups"
            :key="group"
            type="button"
            :class="{ active: selectedMenuGroup === group }"
            @click="selectMenuGroup(group)"
          >
            {{ menuGroupLabel(group) }}
          </button>
        </div>
        <div
          v-if="selectedMenuGroup !== 'Semua'"
          class="kasir-categories kasir-subcategories"
          :aria-label="`${translate('Subkategori')} ${selectedMenuGroup}`"
        >
          <button
            type="button"
            :class="{ active: selectedSubcategory === 'Semua' }"
            @click="selectedSubcategory = 'Semua'"
          >
            {{ translate("Semua") }} {{ selectedMenuGroup }}
          </button>
          <button
            v-for="subcategory in subcategories"
            :key="subcategory"
            type="button"
            :class="{ active: selectedSubcategory === subcategory }"
            @click="selectedSubcategory = subcategory"
          >
            {{ subcategory === UNCATEGORIZED_SUBCATEGORY ? "-" : subcategory }}
          </button>
        </div>
        <div
          v-if="selectedMenuGroup === 'Best Seller'"
          class="kasir-categories kasir-best-seller-period"
          :aria-label="translate('Periode Best Seller')"
        >
          <button
            type="button"
            :class="{ active: bestSellerPeriod === 'month' }"
            @click="bestSellerPeriod = 'month'"
          >
            {{ translate("Bulan ini") }}
          </button>
          <button
            type="button"
            :class="{ active: bestSellerPeriod === 'all' }"
            @click="bestSellerPeriod = 'all'"
          >
            {{ translate("Sepanjang waktu") }}
          </button>
        </div>
        <div class="kasir-menu-title">
          <h2>{{ menuTitle }}</h2>
          <button class="kasir-refresh" type="button" :disabled="loadingProducts || bestSellerLoading" @click="refreshMenu">
            {{ loadingProducts || bestSellerLoading ? translate("Memuat...") : translate("Muat ulang") }}
          </button>
        </div>
        <p v-if="loadingProducts && !products.length" class="kasir-empty">{{ translate("Memuat menu...") }}</p>
        <p v-else-if="selectedMenuGroup === 'Best Seller' && bestSellerLoading" class="kasir-empty">
          {{ translate("Memuat peringkat Best Seller...") }}
        </p>
        <p v-else-if="selectedMenuGroup === 'Best Seller' && bestSellerError" class="kasir-empty">
          {{ translate(bestSellerError) }}
        </p>
        <p v-else-if="!products.length" class="kasir-empty">
          {{ translate("Menu belum tersedia. Pastikan resep telah disinkronkan, lalu muat ulang.") }}
        </p>
        <p v-else-if="selectedMenuGroup === 'Best Seller' && !bestSellerProducts.length" class="kasir-empty">
          {{ translate("Belum ada data penjualan untuk periode ini.") }}
        </p>
        <p v-else-if="!filteredProducts.length" class="kasir-empty">{{ translate("Menu tidak ditemukan.") }}</p>
        <div v-else class="kasir-products">
          <button
            v-for="product in displayedMenuProducts"
            :key="product.id"
            class="kasir-product"
            :class="{ 'kasir-product-variant-group': product.is_variant_group }"
            type="button"
            :disabled="product.is_variant_group
              ? !product.variant_products.some(isKasirProductAvailable)
            : !isKasirProductAvailable(product)"
            :aria-label="product.is_variant_group
              ? `${translate('Pilih varian')} ${product.name}`
              : `${translate('Tambah')} ${product.name} ${translate('ke keranjang')}`"
            @click="addToCart(product)"
          >
            <img
              v-if="product.image_url"
              class="kasir-product-image"
              :src="product.image_url"
              :alt="product.name"
              loading="lazy"
              decoding="async"
            />
            <div v-else class="kasir-product-image kasir-product-placeholder">
              {{ product.is_bundle ? "🎁" : product.menu_group === "Makanan" ? "🍽️" : "☕" }}
            </div>
            <span
              v-if="product.is_sold_out || product.bundle_components_available === false || (product.menu_stock_limit > 0 && product.menu_stock_remaining <= 0)"
              class="kasir-product-stock-status"
            >
              {{ product.is_sold_out
                ? translate("Sold Out")
                : product.bundle_components_available === false
                  ? translate("Komponen bundling tidak tersedia")
                  : translate("Stok habis") }}
            </span>
            <div class="kasir-product-info">
              <h3>{{ product.name }}</h3>
              <p>{{ product.is_variant_group ? translate("Pilih rasa/varian") : product.description || product.category_name || "-" }}</p>
              <strong>{{ product.is_variant_group
                ? variantGroupPriceLabel(product)
                : Number(product.price) > 0 ? formatRupiah(product.price) : translate("Harga belum diatur") }}</strong>
              <small v-if="product.is_variant_group" class="kasir-product-variant-count">
                {{ product.variant_products.length }} {{ translate("varian") }}
              </small>
              <small v-if="product.is_variant_group && !product.variant_products.some(isKasirProductAvailable)">
                {{ translate("Tidak ada varian tersedia") }}
              </small>
              <small v-if="product.is_bundle && product.bundle_components_available === false">
                {{ translate("Salah satu menu dalam paket sedang Sold Out atau stoknya habis.") }}
              </small>
              <small v-if="selectedMenuGroup === 'Best Seller'">
                {{ translate("Terjual bersih:") }} {{ product.bestSellerQuantity }}
              </small>
              <small v-if="!product.is_sold_out && !(product.menu_stock_limit > 0 && product.menu_stock_remaining <= 0) && Number(product.price) <= 0">
                {{ translate("Harga belum diatur") }}
              </small>
              <small
                v-if="product.menu_stock_limit > 0"
              >
                {{ product.is_variant_group ? translate("Stok bersama:") : translate("Stok:") }}
                {{ product.menu_stock_remaining }} {{ translate("dari") }} {{ product.menu_stock_limit }}
                <template v-if="!product.is_variant_group && product.menu_stock_remaining > 0"> · {{ translate("klik untuk tambah") }}</template>
              </small>
            </div>
          </button>
        </div>
      </main>

      <aside class="kasir-cart" :aria-label="translate('Keranjang')">
        <div class="kasir-cart-actions">
          <button
            v-if="activeReservation"
            class="kasir-customer-trigger"
            type="button"
            :aria-label="customerName
              ? `Ubah nama pelanggan ${customerName} untuk reservasi ${activeReservation.customer_name}`
              : `Isi nama pelanggan untuk reservasi ${activeReservation.customer_name}`"
            @click="openCustomerDialog"
          >
            {{ customerName
              ? `${activeReservation.customer_name} - ${customerName}`
              : `Reservasi · ${activeReservation.customer_name} · + Nama pelanggan` }}
          </button>
          <button
            v-else
            class="kasir-customer-trigger"
            type="button"
            :aria-label="customerName ? `${translate('Ubah pelanggan')} ${customerName}` : translate('Tambah pelanggan')"
            @click="openCustomerDialog"
          >
            <template v-if="customerName">{{ customerName }} · {{ orderType }}</template>
            <template v-else>+ {{ translate("Pelanggan") }}</template>
          </button>
          <button
            v-if="activeReservation"
            class="kasir-orders-trigger"
            type="button"
            :disabled="checkingOut || Boolean(activeDraftOrderId)"
            @click="clearReservation"
          >
            {{ translate("Lepas") }}
          </button>
          <button
            v-else
            class="kasir-orders-trigger"
            type="button"
            @click="showOpenOrders = true"
          >
            <span>{{ translate("Order") }}</span>
            <span class="kasir-orders-count" :aria-label="`${openOrders.length} ${translate('order tersimpan')}`">
              {{ openOrders.length }}
            </span>
          </button>
          <button
            class="kasir-promo-trigger"
            :class="{ active: appliedPromotions.length }"
            type="button"
            :disabled="checkingOut"
            :aria-label="appliedPromotions.length
              ? `Diskon/Promo diterapkan: ${appliedPromotions.map(promotion => promotion.title).join(', ')}. Buka pengaturan promo`
              : 'Buka Diskon/Promo'"
            @click="showPromotionDialog = true"
          >
            {{ translate("Diskon/Promo") }}
          </button>
        </div>
        <div v-if="activeReservation" class="kasir-reservation-context">
          <strong>{{ activeReservation.room_name }} · {{ activeReservation.party_size }} {{ translate("orang") }}</strong>
          <span>
            {{ translate("Minimal") }} {{ formatRupiah(activeReservationProgress.minimumOrder) }} ·
            {{ formatRupiah(activeReservationProgress.orderValue) }} {{ translate("terpakai") }} ·
            {{ translate("kurang") }} {{ formatRupiah(activeReservationProgress.remaining) }}
          </span>
          <span v-if="Number(activeReservation.deposit_balance) > 0">
            {{ translate("Saldo DP") }} {{ formatRupiah(activeReservation.deposit_balance) }} {{ translate("akan dipakai untuk mengurangi tagihan checkout.") }}
          </span>
          <div
            v-if="activeReservation.bill_mode === 'open_bill' && activeReservation.pending_orders?.length"
            class="kasir-open-bill"
          >
            <strong>
              {{ activeReservation.pending_orders.length }} {{ translate("keranjang tersimpan") }} ·
              {{ formatRupiah(activeReservationPendingTotal) }}
            </strong>
            <span>{{ translate("Keranjang aktif akan digabung dan dibayar sekali saat checkout.") }}</span>
            <button
              type="button"
              :disabled="checkingOut || hasLoadedOpenBill"
              @click="checkoutSavedReservationBill"
            >
              {{ translate(hasLoadedOpenBill ? "Bill sudah dimuat" : "Bayar bill tersimpan") }}
            </button>
          </div>
        </div>
        <div class="kasir-cart-items">
          <p v-if="!cart.length" class="kasir-empty">{{ translate("Belum ada menu dipilih.") }}</p>
          <article v-for="item in cart" :key="item.cartItemId" class="kasir-cart-item">
            <button
              class="kasir-cart-item-customize"
              type="button"
              :disabled="Boolean(item.pendingOrderId)"
              :aria-label="`${translate('Catatan untuk')} ${item.name}`"
              @click="openCartItemCustomization(item)"
            >
              <strong>{{ item.name }}</strong>
              <small>{{ formatRupiah(item.price) }}</small>
              <span>{{ cartItemNotes(item) || translate("Tambah catatan atau pilihan") }}</span>
              <span v-if="item.pendingOrderId" class="kasir-pending-item-label">{{ translate("Tersimpan di Open Bill") }}</span>
              <span v-if="item.promoFreeQuantity" class="kasir-promo-gift-label">
                {{ item.promoFreeQuantity }} {{ translate("gratis") }}
              </span>
            </button>
            <div class="kasir-quantity">
              <button type="button" :disabled="Boolean(item.pendingOrderId)" :aria-label="`${translate('Kurangi')} ${item.name}`" @click="changeQuantity(item.cartItemId, -1)">−</button>
              <span>{{ item.quantity }}</span>
              <button type="button" :disabled="Boolean(item.pendingOrderId)" :aria-label="`${translate('Tambah')} ${item.name}`" @click="changeQuantity(item.cartItemId, 1)">+</button>
              <strong class="kasir-cart-line-total">{{ formatRupiah(item.price * item.quantity) }}</strong>
              <button class="remove" type="button" :disabled="Boolean(item.pendingOrderId)" :aria-label="`${translate('Hapus')} ${item.name}`" @click="removeFromCart(item.cartItemId)">×</button>
            </div>
          </article>
        </div>
        <div
          class="kasir-cart-order-tools"
          :class="{ 'kasir-cart-order-tools-open-bill': activeReservation?.bill_mode === 'open_bill' }"
        >
          <button
            v-if="!activeReservation"
            type="button"
            :class="{ cancel: activeDraftOrderId && !activeDraftOrderHasChanges }"
            :disabled="!cart.length || checkingOut"
            @click="saveOrCancelCurrentOrder"
          >
            <Bookmark v-if="!activeDraftOrderId || activeDraftOrderHasChanges" aria-hidden="true" />
            {{ translate(activeDraftOrderId && !activeDraftOrderHasChanges ? "Batalkan order" : "Simpan order") }}
          </button>
          <button
            v-if="activeReservation?.bill_mode === 'open_bill'"
            type="button"
            :disabled="!cart.length || checkingOut || hasLoadedOpenBill"
            @click="saveReservationCart"
          >
            {{ translate("Simpan Reservasi") }}
          </button>
          <button type="button" :disabled="!cart.length || checkingOut || printerActionPending === 'crew'" @click="printCrewOrder">
            <Printer aria-hidden="true" />
            {{ translate(printerActionPending === "crew" ? "Mencetak order..." : "Cetak order") }}
          </button>
        </div>
        <div class="kasir-summary">
          <Transition name="kasir-summary-breakdown">
            <div v-show="cartSummaryExpanded" id="kasir-cart-summary-details" class="kasir-summary-breakdown">
              <div class="kasir-summary-breakdown-inner">
                <div class="kasir-summary-row"><span>Subtotal</span><span>{{ formatRupiah(subtotal) }}</span></div>
                <template v-for="result in promotionCalculation.results" :key="`promo-summary-${result.promotion.code}`">
                  <div
                    v-if="result.valid && result.discountAmount > 0"
                    class="kasir-summary-row kasir-promo-summary"
                  >
                    <span>Diskon/Promo · {{ result.promotion.code }}</span>
                    <span>−{{ formatRupiah(result.discountAmount) }}</span>
                  </div>
                </template>
                <div v-for="charge in taxCharges" :key="`tax-${charge.id}`" class="kasir-summary-row">
                  <span>{{ charge.title }} ({{ Math.trunc(charge.percentage) }}%)</span>
                  <span>{{ formatRupiah(chargeAmount(charge)) }}</span>
                </div>
                <div v-for="charge in additionalFeeCharges" :key="`fee-${charge.id}`" class="kasir-summary-row">
                  <span>{{ charge.title }} ({{ Math.trunc(charge.percentage) }}%)</span>
                  <span>{{ formatRupiah(chargeAmount(charge)) }}</span>
                </div>
              </div>
            </div>
          </Transition>
          <div v-if="chargesError" class="kasir-charge-error">
            <button class="kasir-charge-retry" type="button" :disabled="chargesLoading" @click="loadKasirCharges">
              {{ translate("Coba lagi") }}
            </button>
          </div>
          <p v-else-if="chargesLoading" class="kasir-charge-loading">{{ translate("Memuat tarif...") }}</p>
          <div class="kasir-summary-row total">
            <button
              class="kasir-summary-toggle"
              type="button"
              :aria-expanded="cartSummaryExpanded"
              aria-controls="kasir-cart-summary-details"
              @click="cartSummaryExpanded = !cartSummaryExpanded"
            >
              <span class="kasir-summary-total-copy">
                <strong>{{ translate("Total Tagihan") }}</strong>
                <small>{{ cartQuantityTotal }} {{ cartQuantityTotal === 1 ? "item" : translate("item") }}</small>
              </span>
              <svg
                class="kasir-summary-toggle-caret"
                :class="{ expanded: cartSummaryExpanded }"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path d="M3 10 8 5l5 5" />
              </svg>
            </button>
            <strong>{{ formatRupiah(grandTotal) }}</strong>
          </div>
          <button
            class="kasir-checkout"
            type="button"
            :disabled="!isOnline || !cart.length || !customerName || !orderType || !chargesLoaded || chargesLoading || Boolean(chargesError) || checkingOut || (Boolean(appliedPromotions.length) && !promotionCalculation.valid)"
            @click="checkout"
          >
            {{ !isOnline ? translate("Checkout setelah online") : checkingOut ? "Memproses..." : "Checkout" }}
            <ArrowRight aria-hidden="true" />
          </button>
        </div>
      </aside>
    </div>

    <section v-else-if="activeView === 'history' || activeView === 'shift'" class="kasir-orders">
      <div class="kasir-subheading">
        <div>
          <h2>{{ translate(activeView === "history" ? "Transaksi" : "Shift karyawan") }}</h2>
          <p>{{ translate(activeView === "history" ? "Pilih tanggal untuk melihat transaksi." : "Ringkasan transaksi dan kas per shift di perangkat ini.") }}</p>
        </div>
        <button
          class="kasir-refresh"
          type="button"
          :disabled="loadingOrders || (activeView === 'shift' && endShiftReportLoading)"
          @click="refreshOrders"
        >
          {{ loadingOrders || endShiftReportLoading ? translate("Memuat...") : translate("Muat ulang") }}
        </button>
      </div>
      <SingleDatePicker
        v-if="activeView === 'history'"
        v-model="historyDate"
        :label="translate('Tanggal transaksi')"
        :max="toLocalDateInput(new Date())"
      />
      <div v-if="activeView === 'shift'" class="kasir-shift-management">
        <form v-if="!currentShift" class="kasir-shift-start" @submit.prevent="startShift">
          <label>{{ translate("Kas awal") }}
            <div class="kasir-currency-field">
              <span>{{ getOutletCurrencySymbol() }}</span>
              <input :value="openingCashInput" type="text" inputmode="numeric" autocomplete="off" placeholder="0" @input="updateCashInput($event, 'opening')" />
            </div>
          </label>
          <button class="kasir-checkout" type="submit">{{ translate("Mulai shift") }}</button>
        </form>
        <div v-else class="kasir-shift-started">
          <strong>{{ translate("Shift") }} {{ currentShift.employeeName || translate("Kasir") }} {{ translate("sedang berjalan · dimulai") }} {{ formatTimestamp(currentShift.startedAt) }}</strong>
          <p>{{ translate("Gunakan tombol Akhiri Shift di menu navigasi untuk mencatat kas akhir dan melihat rekap.") }}</p>
        </div>
        <section class="kasir-shift-history">
          <div class="kasir-shift-history-heading">
            <div class="kasir-shift-history-title">
              <h3>{{ translate("Riwayat shift") }}</h3>
              <p>{{ translate("Daftar shift yang sudah selesai sesuai periode pilihan.") }}</p>
            </div>
            <div class="kasir-shift-period">
              <span>{{ translate("Periode") }}</span>
              <button
                type="button"
                class="kasir-shift-period-trigger"
                aria-haspopup="listbox"
                :aria-expanded="shiftHistoryFilterOpen"
                @click="shiftHistoryFilterOpen = !shiftHistoryFilterOpen"
              >
                {{ translate({
                  today: "Hari ini",
                  yesterday: "Kemarin",
                  last7days: "7 hari terakhir",
                  date: "Pilih tanggal"
                }[shiftHistoryFilter]) }}
                <span aria-hidden="true">▾</span>
              </button>
              <div v-if="shiftHistoryFilterOpen" class="kasir-shift-period-menu" role="listbox">
                <button
                  v-for="option in [
                    { value: 'today', label: 'Hari ini' },
                    { value: 'yesterday', label: 'Kemarin' },
                    { value: 'last7days', label: '7 hari terakhir' },
                    { value: 'date', label: 'Pilih tanggal' }
                  ]"
                  :key="option.value"
                  type="button"
                  role="option"
                  :aria-selected="shiftHistoryFilter === option.value"
                  :class="{ active: shiftHistoryFilter === option.value }"
                  @click="shiftHistoryFilter = option.value; shiftHistoryFilterOpen = false"
                >
                  {{ translate(option.label) }}
                </button>
              </div>
            </div>
            <SingleDatePicker
              v-if="shiftHistoryFilter === 'date'"
              v-model="shiftHistoryDate"
              :label="translate('Tanggal riwayat')"
              :max="toLocalDateInput(new Date())"
            />
          </div>
          <div class="kasir-shift-list">
            <div
              v-for="shift in visibleShiftHistory"
              :key="shift.id"
              class="kasir-shift-option"
              :class="{ selected: selectedShiftId === shift.id }"
            >
              <div class="kasir-shift-option-row" @click="toggleShiftSelection(shift.id)">
                <label class="kasir-shift-option-select" @click.stop.prevent="toggleShiftSelection(shift.id)">
                  <input :checked="selectedShiftId === shift.id" type="radio" />
                  <span>
                    <strong>{{ shift.employeeName || "Kasir" }} · {{ formatTimestamp(shift.startedAt) }}</strong>
                    <small>{{ translate("Shift berakhir") }} {{ formatTimestamp(shift.endedAt) }} · {{ translate("Kas awal") }} {{ formatRupiah(shift.openingCash) }}</small>
                  </span>
                </label>
                <button
                  v-if="shift.status === 'closed'"
                  class="kasir-shift-reprint"
                  type="button"
                  :aria-label="`${translate('Cetak ulang rekap End Shift')} ${shift.employeeName || translate('Kasir')} ${formatTimestamp(shift.endedAt)}`"
                  :disabled="Boolean(printerActionPending)"
                  @click.stop="printShiftReceipt(shift)"
                >
                  {{ translate(printerActionPending === "shift" ? "Mencetak..." : "Cetak ulang rekap End Shift") }}
                </button>
              </div>
              <div
                v-if="selectedShiftId === shift.id && selectedShift"
                class="kasir-shift-option-details"
              >
                <div class="kasir-shift-cash">
                  <span><Activity class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Status") }}</em><strong>{{ translate(selectedShift.status === "open" ? "Berjalan" : "Selesai") }}</strong></span>
                  <span><UserRound class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Karyawan") }}</em><strong>{{ selectedShift.employeeName || translate("Kasir") }}</strong></span>
                  <span><WalletCards class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Kas awal") }}</em><strong>{{ formatRupiah(selectedShift.openingCash) }}</strong></span>
                  <span v-if="selectedShift.closingCash !== null"><WalletCards class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Kas akhir") }}</em><strong>{{ formatRupiah(selectedShift.closingCash) }}</strong></span>
                  <span><CalendarDays class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Waktu") }}</em><strong>{{ formatTimestamp(selectedShift.startedAt) }} – {{ selectedShift.endedAt ? formatTimestamp(selectedShift.endedAt) : translate("Sekarang") }}</strong></span>
                </div>
                <div v-if="!loadingOrders" class="kasir-shift-stats" :aria-label="translate('Jumlah penjualan pada shift')">
                  <div>
                    <span>{{ translate("Jumlah pesanan") }}</span>
                    <strong>{{ selectedShiftSales.orderCount }}</strong>
                  </div>
                  <div>
                    <span>{{ translate("Total semua item terjual") }}</span>
                    <strong>{{ selectedShiftSales.itemCount }}</strong>
                  </div>
                  <div>
                    <span>{{ translate("Nominal penjualan kotor") }}</span>
                    <strong>{{ selectedShiftRevenue === null ? (endShiftReportLoading ? translate("Memuat...") : "—") : formatRupiah(selectedShiftRevenue) }}</strong>
                  </div>
                  <div>
                    <span>{{ translate("Nominal penjualan bersih") }}</span>
                    <strong>{{ selectedShiftNetRevenue === null ? (endShiftReportLoading ? translate("Memuat...") : "—") : formatRupiah(selectedShiftNetRevenue) }}</strong>
                  </div>
                </div>
                <p v-if="!loadingOrders" class="kasir-shift-stats-note">
                  {{ translate("Penjualan kotor sudah termasuk pajak; penjualan bersih sebelum pajak. Keduanya dihitung setelah refund.") }}
                </p>
                <div v-if="selectedShift.endShiftReport" class="kasir-saved-shift-report">
                  <section>
                    <h3>{{ translate("Rekap pembayaran") }}</h3>
                    <div v-for="payment in selectedShift.endShiftReport.paymentTotals" :key="payment.title" class="kasir-summary-row">
                      <span>{{ payment.title }} <small v-if="payment.refundAmount">{{ translate("refund") }} {{ formatRupiah(payment.refundAmount) }}</small></span>
                      <strong>{{ formatRupiah(payment.amount) }}</strong>
                    </div>
                    <div v-if="selectedShift.endShiftReport.refundTotal" class="kasir-summary-row">
                      <span>{{ translate("Total refund tercatat") }}</span><strong>{{ formatRupiah(selectedShift.endShiftReport.refundTotal) }}</strong>
                    </div>
                    <div class="kasir-summary-row total">
                      <strong>{{ translate("Kas akhir seharusnya") }}</strong>
                      <strong>{{ formatRupiah(selectedShift.endShiftReport.expectedClosingCash) }}</strong>
                    </div>
                    <p>{{ translate("Selisih kas:") }} {{ selectedShift.endShiftReport.cashVariance > 0 ? "+" : "" }}{{ formatRupiah(selectedShift.endShiftReport.cashVariance) }}</p>
                  </section>
                  <section>
                    <h3>{{ translate("Data penjualan per item") }}</h3>
                    <ul>
                      <li v-for="item in selectedShift.endShiftReport.itemSales" :key="item.name">
                        {{ item.name }}: {{ item.quantity }}
                        <small v-if="item.refundedQuantity">· {{ translate("refund") }} {{ item.refundedQuantity }}, {{ translate("bersih") }} {{ item.netQuantity }}</small>
                      </li>
                      <li v-if="!selectedShift.endShiftReport.itemSales.length">{{ translate("Tidak ada item terjual.") }}</li>
                    </ul>
                  </section>
                </div>
                <section class="kasir-shift-orders">
                  <h3>{{ translate("Riwayat transaksi shift") }}</h3>
                  <p v-if="loadingOrders" class="kasir-empty">{{ translate("Memuat transaksi...") }}</p>
                  <div v-else class="kasir-table-wrap">
                    <table class="kasir-table">
                      <thead><tr><th>{{ translate("No. Pesanan") }}</th><th>{{ translate("Pelanggan") }}</th><th>{{ translate("Jenis") }}</th><th>{{ translate("Total") }}</th><th>{{ translate("Refund") }}</th><th>{{ translate("Waktu") }}</th><th>{{ translate("Aksi") }}</th></tr></thead>
                      <tbody>
                        <tr v-for="order in filteredOrders" :key="order.id">
                          <td>#{{ getOrderDisplayNumber(order) }}</td>
                          <td>{{ order.customer_name || "—" }}</td>
                          <td>{{ order.order_type }}</td>
                          <td>{{ formatRupiah(order.total) }}</td>
                          <td>{{ refundedAmount(order) ? formatRupiah(refundedAmount(order)) : "—" }}</td>
                          <td>
                            <span class="kasir-transaction-time">
                              <span>{{ formatTimestamp(order.created_at) }}</span>
                              <span
                                v-if="getOrderShiftPeriod(order)"
                                class="kasir-transaction-shift-badge"
                                :class="`kasir-transaction-shift-badge--${getOrderShiftPeriod(order).toLowerCase()}`"
                              >
                                <Clock3 aria-hidden="true" />
                                {{ translate("Shift") }}: {{ translate(getOrderShiftPeriod(order)) }}
                              </span>
                            </span>
                          </td>
                          <td>
                            <button
                              class="kasir-order-detail"
                              type="button"
                              @click="openOrderDetails(order)"
                            >
                              {{ translate("Detail Nota") }}
                            </button>
                          </td>
                        </tr>
                        <tr v-if="!filteredOrders.length && !loadingOrders">
                          <td colspan="7" class="kasir-empty">{{ translate("Belum ada transaksi pada pilihan ini.") }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            </div>
            <div v-if="!visibleShiftHistory.length" class="kasir-shift-history-empty" role="status">
              <CalendarDays aria-hidden="true" />
              <p>{{ translate("Tidak ada shift selesai pada periode ini.") }}</p>
            </div>
          </div>
        </section>
        <template v-if="selectedShift?.status === 'open'">
        <div class="kasir-shift-cash">
            <span><Activity class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Status") }}</em><strong>{{ translate(selectedShift.status === "open" ? "Berjalan" : "Selesai") }}</strong></span>
            <span><UserRound class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Karyawan") }}</em><strong>{{ selectedShift.employeeName || translate("Kasir") }}</strong></span>
            <span><WalletCards class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Kas awal") }}</em><strong>{{ formatRupiah(selectedShift.openingCash) }}</strong></span>
            <span v-if="selectedShift.closingCash !== null"><WalletCards class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Kas akhir") }}</em><strong>{{ formatRupiah(selectedShift.closingCash) }}</strong></span>
            <span><CalendarDays class="kasir-shift-card-icon" aria-hidden="true" /><em>{{ translate("Waktu") }}</em><strong>{{ formatTimestamp(selectedShift.startedAt) }} – {{ selectedShift.endedAt ? formatTimestamp(selectedShift.endedAt) : translate("Sekarang") }}</strong></span>
        </div>
        <div v-if="!loadingOrders" class="kasir-shift-stats" :aria-label="translate('Jumlah penjualan pada shift')">
          <div>
              <span>{{ translate("Jumlah pesanan") }}</span>
            <strong>{{ selectedShiftSales.orderCount }}</strong>
          </div>
          <div>
              <span>{{ translate("Total semua item terjual") }}</span>
            <strong>{{ selectedShiftSales.itemCount }}</strong>
          </div>
          <div>
              <span>{{ translate("Nominal penjualan kotor") }}</span>
            <strong>{{ selectedShiftRevenue === null ? (endShiftReportLoading ? translate("Memuat...") : "—") : formatRupiah(selectedShiftRevenue) }}</strong>
          </div>
          <div>
              <span>{{ translate("Nominal penjualan bersih") }}</span>
            <strong>{{ selectedShiftNetRevenue === null ? (endShiftReportLoading ? translate("Memuat...") : "—") : formatRupiah(selectedShiftNetRevenue) }}</strong>
          </div>
        </div>
        <p v-if="!loadingOrders" class="kasir-shift-stats-note">
          {{ translate("Penjualan kotor sudah termasuk pajak; penjualan bersih sebelum pajak. Keduanya dihitung setelah refund.") }}
        </p>
        <div v-if="selectedShift.endShiftReport" class="kasir-saved-shift-report">
          <section>
            <h3>{{ translate("Rekap pembayaran") }}</h3>
            <div v-for="payment in selectedShift.endShiftReport.paymentTotals" :key="payment.title" class="kasir-summary-row">
              <span>{{ payment.title }} <small v-if="payment.refundAmount">{{ translate("refund") }} {{ formatRupiah(payment.refundAmount) }}</small></span>
              <strong>{{ formatRupiah(payment.amount) }}</strong>
            </div>
            <div v-if="selectedShift.endShiftReport.refundTotal" class="kasir-summary-row">
              <span>{{ translate("Total refund tercatat") }}</span><strong>{{ formatRupiah(selectedShift.endShiftReport.refundTotal) }}</strong>
            </div>
            <div class="kasir-summary-row total">
              <strong>{{ translate("Kas akhir seharusnya") }}</strong>
              <strong>{{ formatRupiah(selectedShift.endShiftReport.expectedClosingCash) }}</strong>
            </div>
            <p>{{ translate("Selisih kas:") }} {{ selectedShift.endShiftReport.cashVariance > 0 ? "+" : "" }}{{ formatRupiah(selectedShift.endShiftReport.cashVariance) }}</p>
          </section>
          <section>
            <h3>{{ translate("Data penjualan per item") }}</h3>
            <ul>
              <li v-for="item in selectedShift.endShiftReport.itemSales" :key="item.name">
                {{ item.name }}: {{ item.quantity }}
                <small v-if="item.refundedQuantity">· {{ translate("refund") }} {{ item.refundedQuantity }}, {{ translate("bersih") }} {{ item.netQuantity }}</small>
              </li>
              <li v-if="!selectedShift.endShiftReport.itemSales.length">{{ translate("Tidak ada item terjual.") }}</li>
            </ul>
          </section>
        </div>
        </template>
      </div>
      <template v-if="selectedShift?.status === 'open'">
      <p v-if="loadingOrders" class="kasir-empty">{{ translate("Memuat transaksi...") }}</p>
      <div v-else class="kasir-table-wrap">
        <table class="kasir-table">
          <thead><tr><th>{{ translate("No. Pesanan") }}</th><th>{{ translate("Pelanggan") }}</th><th>{{ translate("Jenis") }}</th><th>{{ translate("Total") }}</th><th>{{ translate("Refund") }}</th><th>{{ translate("Waktu") }}</th><th>{{ translate("Aksi") }}</th></tr></thead>
          <tbody>
            <tr v-for="order in filteredOrders" :key="order.id">
              <td>#{{ getOrderDisplayNumber(order) }}</td>
              <td>{{ order.customer_name || "—" }}</td>
              <td>{{ order.order_type }}</td>
              <td>{{ formatRupiah(order.total) }}</td>
              <td>{{ refundedAmount(order) ? formatRupiah(refundedAmount(order)) : "—" }}</td>
              <td>
                <span class="kasir-transaction-time">
                  <span>{{ formatTimestamp(order.created_at) }}</span>
                  <span
                    v-if="getOrderShiftPeriod(order)"
                    class="kasir-transaction-shift-badge"
                    :class="`kasir-transaction-shift-badge--${getOrderShiftPeriod(order).toLowerCase()}`"
                  >
                    <Clock3 aria-hidden="true" />
                    {{ translate("Shift") }}: {{ translate(getOrderShiftPeriod(order)) }}
                  </span>
                </span>
              </td>
              <td>
                <button
                  class="kasir-order-detail"
                  type="button"
                  @click="openOrderDetails(order)"
                >
                  {{ translate("Detail Nota") }}
                </button>
              </td>
            </tr>
            <tr v-if="!filteredOrders.length && !loadingOrders">
              <td colspan="7" class="kasir-empty">{{ translate("Belum ada transaksi pada pilihan ini.") }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      </template>
    </section>

    <section v-else-if="activeView === 'endShift'" class="kasir-orders kasir-end-shift">
      <div class="kasir-subheading">
        <div>
          <h2>{{ translate("Akhiri Shift") }}</h2>
          <p v-if="currentShift">{{ translate("Rekap sejak shift dimulai") }} {{ formatTimestamp(currentShift.startedAt) }}.</p>
          <p v-else-if="selectedShift?.status === 'closed'">{{ translate("Shift ditutup") }} {{ formatTimestamp(selectedShift.endedAt) }}.</p>
          <p v-else>{{ translate("Tidak ada shift yang sedang berjalan.") }}</p>
        </div>
        <button
          v-if="currentShift"
          class="kasir-refresh"
          type="button"
          :disabled="endShiftReportLoading || endingShift"
          @click="loadEndShiftReport"
        >
          {{ translate(endShiftReportLoading ? "Memuat..." : "Muat ulang rekap") }}
        </button>
        <button
          v-else-if="shiftPrintEnabled && selectedShift?.status === 'closed' && selectedShift.endShiftReport"
          class="kasir-refresh"
          type="button"
          :disabled="endingShift || printerActionPending === 'shift'"
          @click="printShiftReceipt(selectedShift)"
        >
          {{ translate(printerActionPending === "shift" ? "Mencetak..." : "Cetak ulang rekap") }}
        </button>
      </div>
      <p v-if="endShiftReportError" class="kasir-notice error">{{ translate(endShiftReportError) }}</p>
      <form v-if="currentShift" class="kasir-end-shift-form" @submit.prevent="endShift">
        <section class="kasir-end-shift-card">
          <h3>{{ translate("Rekap kas") }}</h3>
          <div class="kasir-summary-row">
            <span>{{ translate("Kas Awal") }}</span><strong>{{ formatRupiah(currentShift.openingCash) }}</strong>
          </div>
          <div v-for="payment in endShiftSummary.paymentTotals" :key="payment.title" class="kasir-summary-row">
            <span>{{ payment.title }} <small v-if="payment.refundAmount">{{ translate("refund") }} {{ formatRupiah(payment.refundAmount) }}</small></span>
            <strong>{{ formatRupiah(payment.amount) }}</strong>
          </div>
          <div v-if="endShiftSummary.refundTotal" class="kasir-summary-row">
            <span>{{ translate("Total refund tercatat") }}</span><strong>{{ formatRupiah(endShiftSummary.refundTotal) }}</strong>
          </div>
          <div class="kasir-summary-row total">
            <strong>{{ translate("Kas Akhir seharusnya (Kas Awal + Tunai)") }}</strong>
            <strong>{{ formatRupiah(expectedClosingCash) }}</strong>
          </div>
          <label>{{ translate("Kas Akhir aktual") }}
            <div class="kasir-currency-field">
              <span>{{ getOutletCurrencySymbol() }}</span>
              <input
                :value="closingCashInput"
                type="text"
                inputmode="numeric"
                autocomplete="off"
                placeholder="0"
                @input="updateCashInput($event, 'closing')"
              />
            </div>
          </label>
          <p
            v-if="closingCashVariance !== null"
            class="kasir-cash-variance"
            :class="{ positive: closingCashVariance > 0, negative: closingCashVariance < 0 }"
          >
            {{ translate("Selisih:") }} {{ closingCashVarianceLabel }}
          </p>
        </section>
        <section class="kasir-end-shift-card">
          <h3>{{ translate("Data Penjualan Per Item") }}</h3>
          <p v-if="endShiftReportLoading" class="kasir-empty">{{ translate("Memuat transaksi sejak shift dimulai...") }}</p>
          <ul v-else-if="endShiftSummary.itemSales.length" class="kasir-item-sales">
            <li v-for="item in endShiftSummary.itemSales" :key="item.name">
              <span>
                {{ item.name }}
                <small v-if="item.refundedQuantity">{{ translate("refund") }} {{ item.refundedQuantity }} · {{ translate("bersih") }} {{ item.netQuantity }}</small>
              </span>
              <strong>{{ item.quantity }}</strong>
            </li>
          </ul>
          <p v-else class="kasir-empty">{{ translate("Belum ada item terjual pada shift ini.") }}</p>
        </section>
        <p class="kasir-end-shift-refund-note">{{ translate("Nominal per metode adalah bersih setelah refund; total refund ditampilkan terpisah. Jumlah item menunjukkan total terjual, beserta kuantitas refund dan penjualan bersihnya.") }}</p>
        <button
          class="kasir-checkout kasir-end-shift-submit"
          type="submit"
          :disabled="!endShiftReportLoaded || endShiftReportLoading || endingShift || printerActionPending || closingCashValue === null"
        >
          {{ translate(endingShift ? "Memproses End Shift..." : "Akhiri Shift") }}
        </button>
      </form>
      <section
        v-else-if="selectedShift?.status === 'closed' && selectedShift.endShiftReport"
        class="kasir-end-shift-card"
      >
        <h3>{{ translate("Rekap shift tersimpan") }}</h3>
        <p v-if="shiftPrintEnabled">{{ translate("Gunakan tombol Cetak ulang rekap jika ingin mencetaknya lagi.") }}</p>
        <p v-else>{{ translate("Print End Shift dinonaktifkan untuk semua printer di perangkat ini.") }}</p>
      </section>
    </section>

    <section v-else class="kasir-orders kasir-settings">
      <div class="kasir-subheading">
        <div>
          <h2>{{ translate("Pengaturan") }}</h2>
          <p>{{ translate("Pengaturan printer dan sinkronisasi data kasir.") }}</p>
        </div>
        <span class="kasir-settings-online">
          <i aria-hidden="true"></i>
          {{ isOnline ? translate("Online") : translate("Offline") }}
        </span>
      </div>
      <section class="kasir-setting-card kasir-setting-language">
        <header class="kasir-setting-card-heading">
          <Languages class="kasir-setting-icon" aria-hidden="true" />
          <div>
            <h3>{{ translate("Bahasa") }}</h3>
            <p>{{ translate("Pilih bahasa tampilan aplikasi kasir di perangkat ini.") }}</p>
          </div>
        </header>
        <div ref="languagePickerElement" class="kasir-language-picker">
          <span>{{ translate("Pemilih bahasa") }}</span>
          <button
            type="button"
            class="kasir-language-trigger"
            :disabled="languageSaving"
            aria-haspopup="listbox"
            :aria-expanded="languageMenuOpen"
            @click="languageMenuOpen = !languageMenuOpen"
          >
            {{ language === "id" ? "ID — Bahasa Indonesia" : "EN — English" }}
            <span aria-hidden="true">▾</span>
          </button>
          <div v-if="languageMenuOpen" class="kasir-language-menu" role="listbox" :aria-label="translate('Pemilih bahasa')">
            <button
              v-for="option in [
                { value: 'id', label: 'ID — Bahasa Indonesia' },
                { value: 'en', label: 'EN — English' }
              ]"
              :key="option.value"
              type="button"
              role="option"
              :aria-selected="language === option.value"
              :class="{ active: language === option.value }"
              @click="languageMenuOpen = false; emit('language-change', option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </div>
      </section>
      <section class="kasir-setting-card kasir-setting-printer">
        <header class="kasir-setting-card-heading">
          <Printer class="kasir-setting-icon" aria-hidden="true" />
          <div>
            <h3>{{ translate("Printer nota") }}</h3>
            <h4>{{ translate(nativeBluetoothPrinting ? "PRINTER YANG TER CONNECT" : "PRINTER DESKTOP TERSIMPAN") }}</h4>
          </div>
          <span class="kasir-setting-status" :class="{ active: displayedPrinters.length }">
            {{ displayedPrinters.length ? translate("Sudah dipilih") : translate("Belum dipilih") }}
          </span>
        </header>
        <div v-if="displayedPrinters.length" class="kasir-printer-connected">
          <article v-for="printer in displayedPrinters" :key="printer.address">
            <span>
              <strong>{{ printerDisplayName(printer) }}</strong>
              <small v-if="printer.address === WEB_SERIAL_PRINTER_ADDRESS">
                {{ translate(selectedWebSerialPort ? "Port serial siap dipakai pada sesi ini." : "Pilih ulang port serial untuk mengaktifkan printer.") }}
              </small>
              <small v-else>{{ printer.name }}</small>
            </span>
            <div class="kasir-printer-actions">
              <button
                type="button"
                :aria-label="`${translate('Pengaturan')} ${printerDisplayName(printer)}`"
                @click="openPrinterSettings(printer)"
              >
                ⚙
              </button>
              <button
                v-if="nativeBluetoothPrinting"
                class="kasir-printer-remove"
                type="button"
                :aria-label="`${translate('Batal pilih')} ${printerDisplayName(printer)}`"
                @click="removeBluetoothPrinterSelection(printer)"
              >
                ×
              </button>
            </div>
          </article>
        </div>
        <p v-else-if="nativeBluetoothPrinting && bluetoothPrintersLoaded" class="kasir-setting-empty">{{ translate("Belum ada printer Bluetooth yang dipilih untuk aplikasi.") }}</p>
        <p v-else-if="webSerialPrintingAvailable" class="kasir-setting-empty">{{ translate("Belum ada printer serial desktop yang dipilih.") }}</p>
        <p v-else-if="!nativeBluetoothPrinting" class="kasir-setting-empty">{{ translate("Daftar printer Bluetooth tidak tersedia pada perangkat ini.") }}</p>
        <div v-if="webSerialPrintingAvailable" class="kasir-printer-refresh">
          <button
            type="button"
            class="kasir-printer-select-button"
            :disabled="webSerialPrinterSelecting || Boolean(printerActionPending)"
            @click="chooseWebSerialPrinter"
          >
            <Bluetooth class="kasir-printer-bluetooth-icon" aria-hidden="true" />
            {{ translate(webSerialPrinterSelecting ? "Memilih printer..." : "Pilih printer Bluetooth Classic") }}
          </button>
          <small>{{ translate("Pasangkan printer melalui Bluetooth Windows, lalu pilih port COM pada dialog browser.") }}</small>
        </div>
        <div v-if="nativeBluetoothPrinting" class="kasir-printer-refresh">
          <button
            type="button"
            :disabled="printerRefreshing || bluetoothScanning || bluetoothPrintersLoading || Boolean(pairingPrinterAddress)"
            @click="refreshBluetoothPrinters"
          >
            {{ printerRefreshing ? translate("Mencari printer...") : `↻ ${translate("Muat ulang")}` }}
          </button>
        </div>
        <h4 v-if="nativeBluetoothPrinting">{{ translate("PRINTER YANG TERSEDIA") }}</h4>
        <template v-if="nativeBluetoothPrinting">
          <p v-if="bluetoothScanning" role="status">{{ translate("Memindai perangkat Bluetooth sekitar, tunggu hingga 20 detik...") }}</p>
          <div v-if="availableBluetoothPrinters.length" class="kasir-printer-discovery-list">
            <article v-for="printer in availableBluetoothPrinters" :key="printer.address">
              <span>
                <strong>{{ printer.name }}</strong>
                <small>{{ printer.address }}</small>
              </span>
              <button type="button" @click="selectBluetoothPrinter(printer)">
                {{ translate("Pilih") }}
              </button>
            </article>
          </div>
          <div v-if="unpairedBluetoothPrinters.length" class="kasir-printer-discovery-list">
            <article v-for="printer in unpairedBluetoothPrinters" :key="printer.address">
              <span>
                <strong>{{ printer.name }}</strong>
                <small>{{ printer.address }}</small>
              </span>
              <button
                type="button"
                :disabled="Boolean(pairingPrinterAddress)"
                @click="pairNearbyBluetoothPrinter(printer)"
              >
                {{ translate(pairingPrinterAddress === printer.address ? "Memasangkan..." : "Sambungkan") }}
              </button>
            </article>
          </div>
          <p v-else-if="bluetoothPrintersLoaded && !bluetoothScanning && !availableBluetoothPrinters.length">
            {{ translate(nearbyBluetoothPrinters.length ? "Semua printer yang ditemukan sudah terhubung." : "Belum ada printer lain yang tersedia.") }}
          </p>
        </template>
      </section>
      <section class="kasir-setting-card kasir-setting-preparation">
        <header class="kasir-setting-card-heading">
          <MonitorSmartphone class="kasir-setting-icon" aria-hidden="true" />
          <div>
            <h3>{{ translate("Antrean pesanan digital") }}</h3>
            <p>{{ translate("Kirim pesanan ke Barista dan Kitchen saat checkout. Cetak struk karyawan tetap tersedia.") }}</p>
          </div>
          <span class="kasir-setting-status" :class="{ active: deviceSettings.preparationQueueEnabled }">
            {{ deviceSettings.preparationQueueEnabled ? "ON" : "OFF" }}
          </span>
        </header>
        <label class="kasir-preparation-setting">
          <input
            type="checkbox"
            role="switch"
            :checked="deviceSettings.preparationQueueEnabled"
            :aria-checked="deviceSettings.preparationQueueEnabled"
            :aria-label="translate('Antrean pesanan digital')"
            @change="updatePreparationQueueSetting"
          />
          <span>{{ deviceSettings.preparationQueueEnabled ? "On" : "Off" }}</span>
        </label>
      </section>
      <section class="kasir-setting-card kasir-setting-sync">
        <header class="kasir-setting-card-heading">
          <Wifi class="kasir-setting-icon" aria-hidden="true" />
          <div>
            <h3>{{ translate("Sinkronisasi") }}</h3>
            <p>
              {{ translate("Status jaringan:") }} <strong>{{ isOnline ? "Online" : "Offline" }}</strong>
              <template v-if="lastSyncAt"> · {{ translate("Sinkron terakhir:") }} {{ formatTimestamp(lastSyncAt) }}</template>
            </p>
          </div>
          <button class="kasir-checkout" type="button" :disabled="syncing" @click="syncKasirData">
            {{ translate(syncing ? "Menyambungkan..." : isOnline ? "Sinkronkan sekarang" : "Coba sambungkan & sinkronkan") }}
          </button>
        </header>
      </section>
    </section>

    <OrderDetailsDialog
      :outlet-branding="resolvedOutletBranding"
      :order="selectedOrder"
      :print-copies="1"
      :native-printing="nativeBluetoothPrinting || webSerialPrinterConfigured"
      :refunding="refunding"
      @close="selectedOrder = null"
      @print-order="printCustomerOrder"
      @print-refund="printRefundOrder"
      @refund-items="refundSelectedItems"
    />

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div
          v-if="printerSettingsOpen && selectedPrinter"
          class="kasir-customization-overlay kasir-printer-settings-overlay"
          @click.self="printerSettingsOpen = false"
        >
          <section
            class="kasir-printer-settings-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kasir-printer-settings-title"
          >
            <header class="kasir-printer-settings-heading">
              <div>
                <h2 id="kasir-printer-settings-title">{{ translate("Pengaturan Printer") }}</h2>
                <p>{{ printerDisplayName(selectedPrinter) }}</p>
              </div>
              <button type="button" :aria-label="translate('Tutup pengaturan printer')" @click="printerSettingsOpen = false">×</button>
            </header>
            <nav class="kasir-printer-settings-tabs" role="tablist" :aria-label="translate('Kategori pengaturan printer')">
              <button
                id="kasir-printer-receipt-tab"
                type="button"
                role="tab"
                :aria-selected="printerSettingsActiveTab === 'receipt'"
                :class="{ active: printerSettingsActiveTab === 'receipt' }"
                @click="printerSettingsActiveTab = 'receipt'"
              >{{ translate("Cetak Struk") }}</button>
              <button
                id="kasir-printer-reports-tab"
                type="button"
                role="tab"
                :aria-selected="printerSettingsActiveTab === 'reports'"
                :class="{ active: printerSettingsActiveTab === 'reports' }"
                @click="printerSettingsActiveTab = 'reports'"
              >{{ translate("Rekap Shift & Refund") }}</button>
              <button
                id="kasir-printer-delay-tab"
                type="button"
                role="tab"
                :aria-selected="printerSettingsActiveTab === 'delay'"
                :class="{ active: printerSettingsActiveTab === 'delay' }"
                @click="printerSettingsActiveTab = 'delay'"
              >{{ translate("Delay Cetak") }}</button>
            </nav>
            <section
              v-if="printerSettingsActiveTab === 'receipt'"
              class="kasir-printer-output-section"
              role="tabpanel"
              aria-labelledby="kasir-printer-receipt-tab"
            >
              <div class="kasir-printer-settings-content">
                <div class="kasir-printer-config-column">
                  <header class="kasir-printer-section-heading">
                    <h3 id="kasir-printer-output-title">{{ translate("Konfigurasi Dasar") }}</h3>
                    <p>{{ translate("Atur tujuan, format, salinan, dan jenis struk yang dicetak.") }}</p>
                  </header>
                  <div class="kasir-printer-settings-fields">
                    <label>{{ translate("Nama printer") }}
                      <input type="text" :value="selectedPrinter.name" disabled />
                    </label>
                    <label>{{ translate("Alias") }}
                      <input
                        v-model="printerConfigDraft.alias"
                        type="text"
                        maxlength="40"
                        :placeholder="translate('Nama tampilan printer')"
                      />
                    </label>
                    <div class="kasir-printer-setting-field">
                      <label for="kasir-printer-paper-width">{{ translate("Ukuran kertas") }}</label>
                      <PrinterSettingsSelect
                        id="kasir-printer-paper-width"
                        v-model="printerConfigDraft.paperWidth"
                        :options="printerPaperWidthOptions"
                        :aria-label="translate('Ukuran kertas')"
                      />
                    </div>
                    <div class="kasir-printer-setting-field">
                      <label for="kasir-printer-copy-count">{{ translate("Salinan cetakan") }}</label>
                      <PrinterSettingsSelect
                        id="kasir-printer-copy-count"
                        v-model="printerConfigDraft.copies"
                        :options="printerCopyCountOptions"
                        :aria-label="translate('Salinan cetakan')"
                      />
                    </div>
                    <div class="kasir-printer-setting-field">
                      <label for="kasir-printer-output-target">{{ translate("Print ke") }}</label>
                      <PrinterSettingsSelect
                        id="kasir-printer-output-target"
                        v-model="printerConfigDraft.printTo"
                        :options="printerDestinationOptions"
                        :aria-label="translate('Print ke')"
                      />
                    </div>
                    <section
                      v-if="printerConfigDraft.printTo === 'customer'"
                      class="kasir-printer-copy-formats"
                    >
                      <div>
                        <h3>{{ translate("Format struk per salinan") }}</h3>
                        <p>{{ translate("Atur apakah tiap salinan Customer menyertakan QR kritik & saran.") }}</p>
                      </div>
                      <div
                        v-for="copyIndex in printerConfigDraft.copies"
                        :key="copyIndex"
                        class="kasir-crew-copy-groups"
                        role="group"
                        :aria-label="`${translate('Salinan')} ${copyIndex}`"
                      >
                        <div class="kasir-crew-copy-groups-title">
                          <span class="kasir-crew-copy-groups-number">{{ copyIndex }}</span>
                          <span>{{ translate("Salinan") }} {{ copyIndex }}</span>
                        </div>
                        <div
                          class="kasir-crew-copy-groups-options"
                          role="radiogroup"
                          :aria-label="translate('Format struk customer')"
                        >
                          <label
                            v-for="format in customerReceiptCopyFormatOptions"
                            :key="format.value"
                            :class="{ active: printerConfigDraft.customerCopyFormats[copyIndex - 1] === format.value }"
                          >
                            <input
                              v-model="printerConfigDraft.customerCopyFormats[copyIndex - 1]"
                              type="radio"
                              :name="`customer-copy-format-${copyIndex}`"
                              :value="format.value"
                            />
                            <span>{{ translate(format.label) }}</span>
                          </label>
                        </div>
                      </div>
                    </section>
                    <section
                      v-if="printerConfigDraft.printTo === 'crew'"
                      class="kasir-printer-copy-formats"
                    >
                      <div>
                        <h3>{{ translate("Kelompok menu per salinan") }}</h3>
                        <p>{{ translate("Pilih kategori yang dicetak pada tiap salinan (boleh keduanya).") }}</p>
                      </div>
                      <div
                        v-for="copyIndex in printerConfigDraft.copies"
                        :key="copyIndex"
                        class="kasir-crew-copy-groups"
                        role="group"
                        :aria-label="`${translate('Salinan')} ${copyIndex}`"
                      >
                        <div class="kasir-crew-copy-groups-title">
                          <span class="kasir-crew-copy-groups-number">{{ copyIndex }}</span>
                          <span>{{ translate("Salinan") }} {{ copyIndex }}</span>
                        </div>
                        <div class="kasir-crew-copy-groups-options">
                          <label
                            v-for="menuGroup in configuredMenuGroups"
                            :key="menuGroup"
                            :class="{ active: printerConfigDraft.crewCopyMenuGroups[copyIndex - 1].includes(menuGroup) }"
                          >
                            <input
                              v-model="printerConfigDraft.crewCopyMenuGroups[copyIndex - 1]"
                              type="checkbox"
                              :value="menuGroup"
                            />
                            <span>
                              {{ translate(menuGroup) }}
                            </span>
                          </label>
                        </div>
                      </div>
                    </section>
                  </div>
                </div>
                <div class="kasir-printer-settings-preview">
                  <h3>{{ translate("Preview") }} {{ translate(printerPreviewType === "crew" ? "Karyawan" : "Customer") }}</h3>
                  <div class="kasir-printer-preview-controls">
                    <div class="kasir-printer-preview-copy-tabs" role="group" :aria-label="translate('Pilih salinan preview')">
                      <button
                        v-for="copyIndex in printerConfigDraft.copies"
                        :key="copyIndex"
                        type="button"
                        :aria-label="`${translate('Salinan')} ${copyIndex}`"
                        :aria-pressed="activePrinterPreviewCopyIndex === copyIndex - 1"
                        :class="{ active: activePrinterPreviewCopyIndex === copyIndex - 1 }"
                        @click="printerPreviewCopyIndex = copyIndex - 1"
                      >#{{ copyIndex }}</button>
                    </div>
                    <button
                      class="kasir-printer-test-button"
                      type="button"
                      :disabled="Boolean(printerActionPending) || (printerConfigDraft.printTo !== 'customer' && printerConfigDraft.printTo !== 'crew')"
                      @click="testPrintPrinterCopy"
                    >
                      {{ translate(printerActionPending === "test" ? "Mencetak test print..." : "Test Print Salinan") }}
                    </button>
                  </div>
                  <p v-if="printerTestError" class="kasir-printer-test-message error" role="alert">
                    {{ printerTestError }}
                  </p>
                  <p v-else-if="printerTestStatus" class="kasir-printer-test-message" role="status">
                    {{ printerTestStatus }}
                  </p>
                  <article
                    class="kasir-printer-preview-paper"
                    :class="{ 'kasir-printer-customer-preview-paper': printerPreviewType === 'customer' }"
                    :style="{ width: `${printerPreviewWidth}px` }"
                  >
                    <header
                      v-if="printerPreviewType === 'customer' || printerPreviewType === 'crew'"
                      class="kasir-printer-preview-header"
                      :class="{ 'kasir-printer-preview-crew-brand': printerPreviewType === 'crew' }"
                    >
                      <b
                        v-if="printerPreviewType === 'crew'"
                        class="kasir-printer-preview-order-number"
                      >#{{ printerPreviewOrder.displayOrderNumber }}</b>
                      <img
                        v-if="printerPreviewType === 'crew' ? crewReceiptLogoUrl : outletReceiptLogoUrl"
                        class="kasir-printer-preview-logo"
                        :src="printerPreviewType === 'crew' ? crewReceiptLogoUrl : outletReceiptLogoUrl"
                        :alt="resolvedOutletBranding.name"
                      />
                      <strong>{{ resolvedOutletBranding.name }}</strong>
                      <template
                        v-if="printerPreviewType === 'customer'"
                      >
                        <span v-if="resolvedOutletBranding.tagline">{{ resolvedOutletBranding.tagline }}</span>
                        <span v-if="resolvedOutletBranding.address">{{ resolvedOutletBranding.address }}</span>
                        <span v-if="resolvedOutletBranding.phone">{{ resolvedOutletBranding.phone }}</span>
                        <span>{{ translate("NOTA PEMBAYARAN") }}</span>
                        <b>{{ translate("Nomor Pesanan:") }} #{{ printerPreviewOrder.displayOrderNumber }}</b>
                      </template>
                    </header>
                    <dl class="kasir-printer-preview-meta">
                      <template v-if="printerPreviewType === 'customer'">
                        <div><dt>{{ translate("Tanggal") }}</dt><dd>{{ formatReceiptDate(printerPreviewOrder.createdAt) }}</dd></div>
                        <div><dt>{{ translate("Waktu") }}</dt><dd>{{ formatReceiptTime(printerPreviewOrder.createdAt) }}</dd></div>
                        <div><dt>{{ translate("Pelanggan") }}</dt><dd>{{ printerPreviewOrder.customerName }}</dd></div>
                        <div><dt>{{ translate("Jenis pesanan") }}</dt><dd>{{ translate(printerPreviewOrder.orderType) }}</dd></div>
                      </template>
                      <template v-else>
                        <div><dd>{{ translate(printerPreviewOrder.orderType) }}</dd></div>
                        <div><dd>{{ printerPreviewOrder.customerName }}</dd></div>
                        <div><dd>{{ crewReceiptDateTime(printerPreviewOrder) }}</dd></div>
                      </template>
                    </dl>
                    <div class="kasir-printer-preview-items">
                      <article
                        v-for="item in printerPreviewType === 'crew' ? printerPreviewCrewItems : printerPreviewOrder.items"
                        :key="item.name"
                      >
                        <template v-if="printerPreviewType === 'customer'">
                          <div class="kasir-printer-preview-line">
                            <span>{{ item.name }} × {{ item.quantity }}</span>
                            <strong>{{ formatRupiah(item.subtotal) }}</strong>
                          </div>
                          <small>@{{ formatRupiah(item.price) }}</small>
                          <small v-if="formatOrderItemNote(item.notes)">{{ formatOrderItemNote(item.notes) }}</small>
                        </template>
                        <template v-else>
                          <div class="kasir-printer-preview-line kasir-printer-preview-crew-item">
                            <span>{{ item.name }}</span>
                            <strong>x {{ item.quantity }}</strong>
                          </div>
                          <small v-if="formatOrderItemNote(item.notes)">{{ formatOrderItemNote(item.notes) }}</small>
                        </template>
                      </article>
                    </div>
                    <p v-if="printerPreviewType === 'crew'" class="kasir-printer-preview-crew-footer">
                      **{{ translate("INI BUKAN STRUK") }}**
                    </p>
                    <template v-if="printerPreviewType === 'customer'">
                      <div class="kasir-printer-preview-totals">
                        <div><span>{{ translate("Subtotal") }}</span><strong>{{ formatRupiah(printerPreviewOrder.subtotal) }}</strong></div>
                        <div v-for="charge in printerPreviewOrder.charges" :key="charge.title">
                          <span>{{ charge.title }}</span><strong>{{ formatRupiah(charge.amount) }}</strong>
                        </div>
                        <div class="kasir-printer-preview-total">
                          <span>{{ translate("Total") }}</span><strong>{{ formatRupiah(printerPreviewOrder.total) }}</strong>
                        </div>
                        <div><span>{{ translate("Metode") }}</span><strong>{{ printerPreviewOrder.paymentMethodTitle }}</strong></div>
                        <div><span>{{ translate("Uang diterima") }}</span><strong>{{ formatRupiah(printerPreviewOrder.cashReceived) }}</strong></div>
                        <div><span>{{ translate("Kembalian") }}</span><strong>{{ formatRupiah(printerPreviewOrder.changeDue) }}</strong></div>
                      </div>
                      <footer class="kasir-printer-preview-footer kasir-customer-qr-preview-footer">
                        <span v-if="resolvedOutletBranding.footer">{{ resolvedOutletBranding.footer }}</span>
                        <span v-if="resolvedOutletBranding.wifi">{{ translate("Kata sandi Wi-Fi:") }} {{ resolvedOutletBranding.wifi }}</span>
                        <span v-if="resolvedOutletBranding.instagram">Instagram: {{ resolvedOutletBranding.instagram }}</span>
                        <template v-if="printerPreviewCustomerCopyFormat === CUSTOMER_RECEIPT_COPY_FORMATS.FEEDBACK">
                          <img
                            v-if="outletReceiptQrUrl"
                            :src="outletReceiptQrUrl"
                            :alt="translate('QR code Saran & Kritik')"
                          />
                          <strong>{{ translate("Saran & Kritik") }}</strong>
                          <p>{{ translate("Pendapat anda sangat berarti bagi kami ^_^") }}</p>
                        </template>
                        <b>**{{ translate("BERHASIL") }}**</b>
                        <span v-if="resolvedOutletBranding.receiptLayouts.customer.customText">
                          {{ resolvedOutletBranding.receiptLayouts.customer.customText }}
                        </span>
                      </footer>
                    </template>
                  </article>
                </div>
              </div>
            </section>
            <section
              v-else-if="printerSettingsActiveTab === 'reports'"
              class="kasir-printer-reports-panel"
              role="tabpanel"
              aria-labelledby="kasir-printer-reports-tab"
            >
              <div class="kasir-printer-reports-layout">
                <div class="kasir-printer-report-settings">
                  <section class="kasir-printer-report-card kasir-printer-shift-section">
                    <header class="kasir-printer-report-heading">
                      <span class="kasir-printer-report-icon shift" aria-hidden="true">
                        <ReceiptText />
                      </span>
                      <div>
                        <h4>{{ translate("Cetak Rekap Shift") }}</h4>
                        <p>{{ translate("Aktifkan pada printer ini untuk mencetak rekap shift.") }}</p>
                      </div>
                      <label class="kasir-printer-toggle" :aria-label="translate('Cetak Rekap Shift')">
                        <input
                          type="checkbox"
                          role="switch"
                          :checked="printerConfigDraft.shiftPrintEnabled"
                          :aria-checked="printerConfigDraft.shiftPrintEnabled"
                          :disabled="!nativeBluetoothPrinting || (!printerConfigDraft.shiftPrintEnabled && anotherPrinterHasShiftPrintEnabled(selectedPrinter.address))"
                          @change="saveShiftPrintSettings({ shiftPrintEnabled: $event.target.checked })"
                        />
                        <span aria-hidden="true"></span>
                      </label>
                    </header>
                    <p v-if="!nativeBluetoothPrinting" class="kasir-shift-preview-error">
                      {{ translate("Cetak End Shift hanya tersedia pada perangkat ini.") }}
                    </p>
                    <p
                      v-else-if="!printerConfigDraft.shiftPrintEnabled && anotherPrinterHasShiftPrintEnabled(selectedPrinter.address)"
                      class="kasir-shift-preview-error"
                    >
                      {{ translate("Printer lain sudah aktif. Nonaktifkan printer tersebut sebelum mengaktifkan printer ini.") }}
                    </p>
                    <div v-if="printerConfigDraft.shiftPrintEnabled" class="kasir-shift-preview-section">
                      <div class="kasir-shift-print-fields">
                        <label>{{ translate("Salinan cetakan") }}
                          <select
                            v-model.number="printerConfigDraft.shiftPrintCopies"
                            @change="saveShiftPrintSettings({ shiftPrintCopies: Number($event.target.value) })"
                          >
                            <option v-for="copies in 5" :key="copies" :value="copies">{{ copies }} {{ translate("kali") }}</option>
                          </select>
                        </label>
                        <label>{{ translate("Ukuran kertas") }}
                          <select
                            v-model.number="printerConfigDraft.shiftPrintPaperWidth"
                            @change="saveShiftPrintSettings({ shiftPrintPaperWidth: Number($event.target.value) })"
                          >
                            <option :value="58">58 mm</option>
                            <option :value="75">75 mm</option>
                            <option :value="80">80 mm</option>
                          </select>
                        </label>
                      </div>
                    </div>
                  </section>
                  <section class="kasir-printer-report-card kasir-printer-refund-section">
                    <header class="kasir-printer-report-heading">
                      <span class="kasir-printer-report-icon refund" aria-hidden="true">
                        <RefreshCw />
                      </span>
                      <div>
                        <h4>{{ translate("Cetak Refund") }}</h4>
                        <p>{{ translate("Pilih satu printer untuk mencetak nota refund.") }}</p>
                      </div>
                      <label class="kasir-printer-toggle" :aria-label="translate('Cetak Refund')">
                        <input
                          type="checkbox"
                          role="switch"
                          :checked="printerConfigDraft.refundPrintEnabled"
                          :aria-checked="printerConfigDraft.refundPrintEnabled"
                          :disabled="!nativeBluetoothPrinting || (!printerConfigDraft.refundPrintEnabled && anotherPrinterHasRefundPrintEnabled(selectedPrinter.address))"
                          @change="saveRefundPrintSettings({ refundPrintEnabled: $event.target.checked })"
                        />
                        <span aria-hidden="true"></span>
                      </label>
                    </header>
                    <p v-if="!nativeBluetoothPrinting" class="kasir-shift-preview-error">
                      {{ translate("Cetak Refund hanya tersedia pada perangkat ini.") }}
                    </p>
                    <p
                      v-else-if="!printerConfigDraft.refundPrintEnabled && anotherPrinterHasRefundPrintEnabled(selectedPrinter.address)"
                      class="kasir-shift-preview-error"
                    >
                      {{ translate("Printer lain sudah aktif. Nonaktifkan printer tersebut sebelum mengaktifkan printer ini.") }}
                    </p>
                    <div v-if="printerConfigDraft.refundPrintEnabled" class="kasir-shift-preview-section">
                      <div class="kasir-shift-print-fields">
                        <label>{{ translate("Salinan cetakan") }}
                          <select
                            v-model.number="printerConfigDraft.refundPrintCopies"
                            @change="saveRefundPrintSettings({ refundPrintCopies: Number($event.target.value) })"
                          >
                            <option v-for="copies in 5" :key="copies" :value="copies">{{ copies }} kali</option>
                          </select>
                        </label>
                        <label>{{ translate("Ukuran kertas") }}
                          <select
                            v-model.number="printerConfigDraft.refundPrintPaperWidth"
                            @change="saveRefundPrintSettings({ refundPrintPaperWidth: Number($event.target.value) })"
                          >
                            <option :value="58">58 mm</option>
                            <option :value="75">75 mm</option>
                            <option :value="80">80 mm</option>
                          </select>
                        </label>
                      </div>
                    </div>
                  </section>
                </div>
                <aside class="kasir-printer-report-previews">
                  <div
                    class="kasir-printer-preview-copy-tabs kasir-printer-report-preview-type-tabs"
                    role="tablist"
                    :aria-label="translate('Pilih jenis preview')"
                  >
                    <button
                      id="kasir-printer-shift-preview-tab"
                      type="button"
                      role="tab"
                      aria-controls="kasir-printer-shift-preview-panel"
                      :aria-selected="printerReportPreviewType === 'shift'"
                      :class="{ active: printerReportPreviewType === 'shift' }"
                      @click="selectPrinterReportPreview('shift')"
                    >{{ translate("Rekap Shift") }}</button>
                    <button
                      id="kasir-printer-refund-preview-tab"
                      type="button"
                      role="tab"
                      aria-controls="kasir-printer-refund-preview-panel"
                      :aria-selected="printerReportPreviewType === 'refund'"
                      :class="{ active: printerReportPreviewType === 'refund' }"
                      @click="selectPrinterReportPreview('refund')"
                    >{{ translate("Refund") }}</button>
                  </div>
                  <header class="kasir-printer-report-preview-heading">
                    <div>
                      <h4>{{ translate(printerReportPreviewType === "shift" ? "Preview Nota Rekap Shift" : "Preview Nota Refund") }}</h4>
                      <p>{{ translate(printerReportPreviewType === "shift"
                        ? (shiftReceiptPreview.isSample ? "Contoh lengkap dengan data simulasi, bukan transaksi sebenarnya." : "Contoh menggunakan data shift yang dipilih.")
                        : "Contoh nota refund dengan format dan ukuran kertas printer ini.") }}</p>
                    </div>
                    <button
                      class="kasir-printer-test-button"
                      type="button"
                      :disabled="Boolean(printerActionPending)"
                      @click="testPrintReportReceipt(printerReportPreviewType)"
                    >
                      {{ translate(printerActionPending
                        ? "Mencetak..."
                        : printerReportPreviewType === "shift" ? "Test Print Rekap Shift" : "Test Print Refund") }}
                    </button>
                  </header>
                  <p v-if="printerReportTestError" class="kasir-printer-report-test-message error" role="alert">
                    {{ printerReportTestError }}
                  </p>
                  <p v-else-if="printerReportTestStatus" class="kasir-printer-report-test-message" role="status">
                    {{ printerReportTestStatus }}
                  </p>
                  <section
                    v-if="printerReportPreviewType === 'shift'"
                    id="kasir-printer-shift-preview-panel"
                    class="kasir-printer-report-preview-panel"
                    role="tabpanel"
                    aria-labelledby="kasir-printer-shift-preview-tab"
                  >
                    <ShiftReceiptPreview
                      :outlet-branding="resolvedOutletBranding"
                      :receipt="shiftReceiptPreview"
                      :max-width="shiftReceiptPreviewMaxWidth"
                      :format-rupiah="formatRupiah"
                      :format-timestamp="formatTimestamp"
                      :shift-payment-sales-total="shiftPaymentSalesTotal"
                    />
                  </section>
                  <section
                    v-else
                    id="kasir-printer-refund-preview-panel"
                    class="kasir-printer-report-preview-panel"
                    role="tabpanel"
                    aria-labelledby="kasir-printer-refund-preview-tab"
                  >
                    <RefundReceiptPreview
                      :outlet-branding="resolvedOutletBranding"
                      :order="refundReceiptPreviewOrder"
                      :max-width="refundReceiptPreviewMaxWidth"
                      :format-rupiah="formatRupiah"
                      :show-item-charges="true"
                    />
                  </section>
                </aside>
              </div>
            </section>
            <section
              v-else
              class="kasir-printer-delay-section"
              role="tabpanel"
              aria-labelledby="kasir-printer-delay-tab"
            >
              <div class="kasir-printer-section-heading">
                <h3 id="kasir-printer-delay-title">{{ translate("Delay Cetak") }}</h3>
                <p>{{ translate("Atur jeda secara terpisah untuk setiap jenis struk.") }}</p>
              </div>
              <div
                v-for="delayType in PRINTER_COPY_DELAY_TYPES"
                :key="delayType.key"
                class="kasir-printer-delay-type"
              >
                <div class="kasir-shift-print-heading">
                  <div>
                    <h4>{{ translate(delayType.label) }}</h4>
                    <p>{{ translate("Jeda hanya berlaku di antara salinan struk ini.") }}</p>
                  </div>
                  <label class="kasir-printer-toggle" :aria-label="translate(delayType.label)">
                    <input
                      type="checkbox"
                      role="switch"
                      :checked="printerConfigDraft.copyDelays[delayType.key].enabled"
                      :aria-checked="printerConfigDraft.copyDelays[delayType.key].enabled"
                      @change="savePrinterCopyDelaySettings(delayType.key, { enabled: $event.target.checked })"
                    />
                    <span aria-hidden="true"></span>
                  </label>
                </div>
                <div
                  v-if="printerConfigDraft.copyDelays[delayType.key].enabled"
                  class="kasir-shift-preview-section"
                >
                  <div class="kasir-shift-print-fields">
                    <label>{{ translate("Jeda antar cetakan (detik)") }}
                      <input
                        :value="printerConfigDraft.copyDelays[delayType.key].seconds"
                        type="number"
                        min="1"
                        :max="MAX_PRINTER_COPY_DELAY_SECONDS"
                        step="1"
                        @change="savePrinterCopyDelaySettings(delayType.key, { seconds: Number($event.target.value) })"
                      />
                    </label>
                  </div>
                  <p class="kasir-printer-delay-note">
                    {{ translate("Jeda diterapkan hanya di antara salinan (maksimal") }} {{ MAX_PRINTER_COPY_DELAY_SECONDS }} {{ translate("detik).") }}
                  </p>
                </div>
              </div>
            </section>
            <div class="kasir-printer-settings-actions">
              <button type="button" @click="printerSettingsOpen = false">{{ translate("Batal") }}</button>
              <button class="kasir-checkout" type="button" @click="savePrinterConfiguration">{{ translate("Simpan") }}</button>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div
          v-if="variantGroupDialog"
          class="kasir-customization-overlay"
          @click.self="variantGroupDialog = null"
        >
          <section
            class="kasir-customization-dialog kasir-variant-group-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kasir-variant-group-title"
          >
            <h2 id="kasir-variant-group-title">{{ translate("Pilih varian") }} {{ variantGroupDialog.name }}</h2>
            <p>{{ translate("Pilih rasa/varian. Stok grup dipakai bersama, batas tiap varian terpisah.") }}</p>
            <div class="kasir-variant-list">
              <button
                v-for="variant in variantGroupDialog.variant_products"
                :key="variant.id"
                class="kasir-product kasir-variant-product"
                type="button"
                :disabled="!isKasirProductAvailable(variant)"
                @click="selectVariantProduct(variant)"
              >
                <img
                  v-if="variant.image_url"
                  class="kasir-product-image"
                  :src="variant.image_url"
                  :alt="variant.name"
                  loading="lazy"
                  decoding="async"
                />
                <div v-else class="kasir-product-image kasir-product-placeholder">
                  {{ variant.is_bundle ? "🎁" : variant.menu_group === "Makanan" ? "🍽️" : "☕" }}
                </div>
                <span
                  v-if="variant.variant_group_is_sold_out || variant.is_sold_out ||
                    (variant.variant_stock_limit > 0 && variant.variant_stock_remaining <= 0) ||
                    (variant.menu_stock_limit > 0 && variant.menu_stock_remaining <= 0)"
                  class="kasir-product-stock-status"
                >
                  {{ variant.variant_group_is_sold_out
                    ? translate("Stok bersama Sold Out")
                    : variant.is_sold_out
                      ? translate("Sold Out")
                      : translate("Stok habis") }}
                </span>
                <div class="kasir-product-info">
                  <h3>{{ variant.name }}</h3>
                  <p>{{ variant.description || variant.category_name || "-" }}</p>
                  <strong>
                    {{ Number(variant.price) > 0 ? formatRupiah(variant.price) : translate("Harga belum diatur") }}
                  </strong>
                  <small v-if="variant.variant_stock_limit > 0" class="kasir-variant-stock">
                    {{ translate("Stok:") }} {{ variant.variant_stock_remaining }}
                  </small>
                  <small v-if="variant.menu_stock_limit > 0" class="kasir-variant-stock">
                    {{ translate("Stok bersama:") }} {{ variant.menu_stock_remaining }}
                  </small>
                </div>
              </button>
            </div>
            <button
              class="kasir-variant-group-cancel"
              type="button"
              @click="variantGroupDialog = null"
            >
              {{ translate("Batal") }}
            </button>
          </section>
        </div>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div v-if="showOpenOrders" class="kasir-customization-overlay" @click.self="showOpenOrders = false">
          <section class="kasir-customization-dialog kasir-open-orders-dialog" role="dialog" aria-modal="true" aria-labelledby="kasir-open-orders-title">
            <header class="kasir-open-orders-heading">
              <span class="kasir-open-orders-heading-icon" aria-hidden="true">
                <Bookmark :size="24" :stroke-width="2" />
              </span>
              <div>
                <h2 id="kasir-open-orders-title">{{ translate("Daftar Pesanan Tersimpan") }}</h2>
                <p>{{ translate("Pilih pesanan untuk dilanjutkan atau hapus jika dibatalkan.") }}</p>
              </div>
              <button type="button" :aria-label="translate('Tutup daftar order')" @click="showOpenOrders = false">×</button>
            </header>
            <button
              v-if="cart.length"
              type="button"
              class="kasir-open-orders-save"
              :disabled="checkingOut"
              @click="parkCurrentOrder"
            >
              {{ translate("Simpan keranjang sebagai order berjalan") }}
            </button>
            <div class="kasir-open-orders-list">
              <p v-if="!openOrders.length" class="kasir-empty">{{ translate("Belum ada order berjalan di perangkat ini.") }}</p>
              <article v-for="order in openOrders" :key="order.id" class="kasir-open-order">
                <div class="kasir-open-order-topline">
                  <span class="kasir-open-order-number">{{ openOrderNumber(order) }}</span>
                  <span class="kasir-open-order-type">{{ order.orderType || translate("Belum ada jenis") }}</span>
                  <span class="kasir-open-order-clock">
                    <Clock3 :size="15" :stroke-width="1.8" />
                    {{ openOrderElapsed(order.createdAt) }}
                  </span>
                </div>
                <strong class="kasir-open-order-customer">{{ order.customerName || "-" }}</strong>
                <div class="kasir-open-order-items">
                  <div v-for="(item, itemIndex) in order.items" :key="`${order.id}-${item.cartItemId || item.id || itemIndex}`">
                    <span>{{ item.quantity }}x {{ item.name }}</span>
                    <strong>{{ formatRupiah(item.price * item.quantity) }}</strong>
                  </div>
                </div>
                <div class="kasir-open-order-total">
                  <span>{{ translate("Total Tagihan") }}</span>
                  <strong>{{ formatRupiah(order.items.reduce((sum, item) => sum + item.price * item.quantity, 0)) }}</strong>
                </div>
                <div class="kasir-open-order-actions">
                  <button type="button" class="cancel" @click="removeOpenOrder(order.id)">{{ translate("Hapus") }}</button>
                  <button type="button" class="kasir-open-order-open-bill" @click="resumeOpenOrder(order, true)">{{ translate("Open bill") }}</button>
                  <button type="button" class="kasir-open-order-resume" @click="resumeOpenOrder(order)">{{ translate("Muat ke Kasir") }}</button>
                </div>
              </article>
            </div>
            <footer class="kasir-open-orders-footer">
              <button
                type="button"
                class="kasir-new-order"
                :disabled="checkingOut"
                @click="startNewOrder"
              >
                + {{ translate("Pesanan Pelanggan Baru") }}
              </button>
              <button type="button" class="kasir-open-orders-close" @click="showOpenOrders = false">{{ translate("Tutup") }}</button>
            </footer>
          </section>
        </div>
      </Transition>
    </Teleport>

    <div v-if="crewOrderForPrint?.length" class="kasir-crew-print" aria-hidden="true">
      <article
        v-for="(crewCopy, copyIndex) in crewOrderForPrint"
        :key="copyIndex"
        class="kasir-crew-print-copy"
      >
        <header
          v-if="crewReceiptSectionVisible('branding')"
          class="kasir-crew-print-brand"
          :style="crewReceiptSectionStyle('branding')"
        >
          <img
            v-if="crewReceiptLogoUrl"
            :src="crewReceiptLogoUrl"
            :alt="resolvedOutletBranding.name"
          />
          <strong>{{ resolvedOutletBranding.name }}</strong>
        </header>
        <dl
          v-if="crewReceiptSectionVisible('orderNumber')"
          class="kasir-crew-print-meta kasir-crew-print-order-number"
          :style="crewReceiptSectionStyle('orderNumber')"
        ><div><dd>#{{ crewCopy.displayOrderNumber ?? crewCopy.orderId ?? "—" }}</dd></div></dl>
        <dl
          v-if="crewReceiptSectionVisible('orderType')"
          class="kasir-crew-print-meta"
          :style="crewReceiptSectionStyle('orderType')"
        ><div><dd>{{ crewCopy.orderType || translate("Jenis belum dipilih") }}</dd></div></dl>
        <dl
          v-if="crewReceiptSectionVisible('customer')"
          class="kasir-crew-print-meta"
          :style="crewReceiptSectionStyle('customer')"
        ><div><dd>{{ formatReceiptCustomerName(crewCopy) || translate("Pelanggan") }}</dd></div></dl>
        <dl
          v-if="crewReceiptSectionVisible('date') || crewReceiptSectionVisible('time')"
          class="kasir-crew-print-meta"
          :style="crewReceiptSectionStyle('dateTime')"
        ><div><dd>{{ crewReceiptDateTime(crewCopy) }}</dd></div></dl>
        <section
          v-if="crewReceiptSectionVisible('items')"
          class="kasir-crew-print-items"
          :style="crewReceiptSectionStyle('items')"
        >
          <hr />
          <div
            v-for="group in getCrewTicketItemGroups(crewCopy.items)"
            :key="group.title"
            class="kasir-crew-print-group"
          >
            <h2>{{ group.title }}:</h2>
            <div v-for="(item, index) in group.items" :key="`${index}-${item.name}`" class="kasir-crew-print-item">
              <div class="kasir-crew-print-item-line">
                <strong>{{ item.name }}</strong>
                <strong>x {{ item.quantity }}</strong>
              </div>
              <small v-if="getCrewBundleContents(item).length">
                {{ translate("Isi paket:") }}
                {{ getCrewBundleContents(item).map(component => `${component.quantity}× ${component.name}`).join(" + ") }}
              </small>
              <small v-if="formatOrderItemNote(item.notes)">{{ formatOrderItemNote(item.notes) }}</small>
            </div>
          </div>
        </section>
        <p
          v-if="crewReceiptSectionVisible('notice')"
          class="kasir-crew-print-footer"
          :style="crewReceiptSectionStyle('notice')"
        >**{{ translate("INI BUKAN STRUK") }}**</p>
        <p
          v-if="crewReceiptSectionVisible('message') && crewReceiptLayout.customText"
          class="kasir-crew-print-custom-text"
          :style="crewReceiptSectionStyle('message')"
        >{{ crewReceiptLayout.customText }}</p>
      </article>
    </div>

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div
          v-if="showPromotionDialog"
          class="kasir-customization-overlay"
          @click.self="showPromotionDialog = false"
        >
          <section
            class="kasir-customization-dialog kasir-promo-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kasir-promo-dialog-title"
          >
            <header class="kasir-promo-dialog-heading">
              <h2 id="kasir-promo-dialog-title">{{ translate("Diskon/Promo") }}</h2>
              <button
                type="button"
                :aria-label="translate('Tutup Diskon/Promo')"
                @click="showPromotionDialog = false"
              >
                ×
              </button>
            </header>
            <section class="kasir-promo-entry" :aria-label="translate('Masukkan kode Diskon/Promo')">
              <label for="kasir-promo-code">{{ translate("Kode Diskon/Promo") }}</label>
              <form class="kasir-promo-code-form" @submit.prevent="applyPromotionCode">
                <input
                  id="kasir-promo-code"
                  v-model="promotionCodeInput"
                  type="text"
                  autocomplete="off"
                  :disabled="promotionsLoading || checkingOut"
                />
                <button type="submit" :disabled="promotionsLoading || checkingOut">
                  {{ translate("Terapkan") }}
                </button>
              </form>
              <div class="kasir-promo-retain-setting">
                <div>
                  <strong>{{ translate("Pertahankan Diskon/Promo") }}</strong>
                </div>
                <div class="kasir-promo-retain-control">
                  <span>{{ translate(deviceSettings.keepPromotionsAfterCheckout ? "Aktif" : "Nonaktif") }}</span>
                  <button
                    class="kasir-promo-retain-toggle"
                    :class="{ enabled: deviceSettings.keepPromotionsAfterCheckout }"
                    type="button"
                    role="switch"
                    :aria-checked="deviceSettings.keepPromotionsAfterCheckout"
                    :aria-label="translate('Pertahankan Diskon/Promo')"
                    :disabled="checkingOut"
                    @click="updateKeepPromotionsAfterCheckout(!deviceSettings.keepPromotionsAfterCheckout)"
                  >
                    <span></span>
                  </button>
                </div>
              </div>
              <section
                v-if="promotionsLoaded"
                class="kasir-promo-shortcuts"
                :aria-label="translate('Promo tersedia')"
              >
                <div class="kasir-promo-shortcuts-heading">
                  <h3>{{ translate("Promo tersedia") }}</h3>
                  <span>{{ cashierVisiblePromotions.length }}</span>
                </div>
                <p v-if="!cashierVisiblePromotions.length" class="kasir-promo-shortcuts-empty">
                  {{ translate("Belum ada promo yang ditampilkan di Kasir. Kode aktif tetap dapat dimasukkan secara manual.") }}
                </p>
                <article
                  v-for="promotion in cashierVisiblePromotions"
                  :key="`cashier-promo-${promotion.id}`"
                  class="kasir-promo-shortcut"
                >
                  <div class="kasir-promo-shortcut-copy">
                    <strong>{{ promotion.title }}</strong>
                    <span class="kasir-promo-shortcut-code">{{ promotion.code }}</span>
                    <small>{{ promotionQuickDescription(promotion) }}</small>
                  </div>
                  <button
                    type="button"
                    :aria-label="`${translate('Terapkan promo')} ${promotion.code}`"
                    :disabled="checkingOut || isPromotionApplied(promotion)"
                    @click="applyPromotion(promotion)"
                  >
                    {{ translate(isPromotionApplied(promotion) ? "Sudah diterapkan" : "Terapkan") }}
                  </button>
                </article>
              </section>
              <p v-if="promotionsLoading" class="kasir-promo-message">{{ translate("Memuat kode promo...") }}</p>
              <p v-if="promotionsError" class="kasir-promo-message error" role="alert">
                {{ translate(promotionsError) }}
                <button type="button" :disabled="promotionsLoading" @click="loadKasirPromotions">
                  Coba lagi
                </button>
              </p>
              <p v-if="promotionError" class="kasir-promo-message error" role="alert">
                {{ translate(promotionError) }}
              </p>
              <div
                v-for="result in promotionCalculation.results"
                :key="`applied-promo-${result.promotion.code}`"
                class="kasir-promo-applied"
              >
                <div class="kasir-promo-applied-heading">
                  <strong>{{ result.promotion.title }} · {{ result.promotion.code }}</strong>
                  <button
                    type="button"
                    :disabled="checkingOut"
                    @click="clearAppliedPromotion(result.promotion)"
                  >
                    {{ translate("Hapus") }}
                  </button>
                </div>
                <p v-if="result.valid" class="kasir-promo-message">
                  {{ translate("Promo diterapkan · potongan") }} {{ formatRupiah(result.discountAmount) }}
                </p>
                <p v-else class="kasir-promo-message error" role="status">
                  {{ result.reason }}
                </p>
                <div
                  v-if="!['discount_percentage', 'discount_category'].includes(result.promotion.promotion_type)"
                  class="kasir-promo-gifts"
                >
                  <p v-if="!eligiblePromoGiftItems(result.promotion).length">
                    {{ translate("Tambahkan produk hadiah yang memenuhi syarat ke keranjang.") }}
                  </p>
                  <label v-for="item in eligiblePromoGiftItems(result.promotion)" :key="item.cartItemId">
                    {{ item.name }} · {{ translate("jumlah gratis") }}
                    <input
                      :value="Number(item.promoGiftQuantities?.[normalizePromotionCode(result.promotion.code)]) || 0"
                      type="number"
                      min="0"
                      :max="availablePromoGiftQuantity(item, result.promotion.code)"
                      step="1"
                      :disabled="checkingOut"
                      @change="setPromoFreeQuantity(item, result.promotion.code, $event.target.value)"
                    />
                  </label>
                </div>
              </div>
            </section>
          </section>
        </div>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div
          v-if="customerDialogStep"
          class="kasir-customization-overlay"
          @click.self="customerDialogStep = ''"
        >
          <section
            class="kasir-customization-dialog"
            role="dialog"
            aria-modal="true"
            :aria-labelledby="customerDialogStep === 'name' ? 'kasir-customer-name-title' : 'kasir-order-type-title'"
          >
            <template v-if="customerDialogStep === 'name'">
              <h2 id="kasir-customer-name-title">{{ translate(activeReservation ? "Nama Pelanggan" : "Tambah Pelanggan") }}</h2>
              <p v-if="activeReservation">
                {{ translate("Reservasi") }} {{ activeReservation.customer_name }}. {{ translate("Masukkan nama pelanggan yang dicetak di struk.") }}
              </p>
              <p v-else>{{ translate("Tulis nama pelanggan untuk transaksi ini.") }}</p>
              <label class="kasir-customization-note">
                {{ translate("Nama pelanggan") }}
                <input
                  v-model="customerNameDraft"
                  type="text"
                  maxlength="100"
                  autocomplete="off"
                  :placeholder="translate('Nama pelanggan')"
                  @keydown.enter.prevent="continueToOrderType"
                />
              </label>
            </template>
            <template v-else>
              <h2 id="kasir-order-type-title">{{ translate("Jenis Pesanan") }}</h2>
              <p>{{ translate("Pesanan atas nama") }} {{ customerNameDraft }}.</p>
              <div class="kasir-customer-order-types" role="group" :aria-label="translate('Pilih jenis pesanan')">
                <button
                  type="button"
                  :class="{ active: draftOrderType === 'Dine In' }"
                  :aria-pressed="draftOrderType === 'Dine In'"
                  @click="draftOrderType = 'Dine In'; customerDialogError = ''"
                >
                  {{ translate("Dine In") }}
                </button>
                <button
                  type="button"
                  :class="{ active: draftOrderType === 'Take Away' }"
                  :aria-pressed="draftOrderType === 'Take Away'"
                  @click="draftOrderType = 'Take Away'; customerDialogError = ''"
                >
                  {{ translate("Take Away") }}
                </button>
              </div>
            </template>
            <div class="kasir-customization-actions">
              <template v-if="customerDialogStep === 'name'">
                <button type="button" @click="customerDialogStep = ''">{{ translate("Batal") }}</button>
                <button class="kasir-checkout" type="button" @click="continueToOrderType">
                  {{ translate(activeReservation ? "Simpan nama" : "Lanjut") }}
                </button>
              </template>
              <template v-else>
                <button type="button" @click="customerDialogStep = 'name'">{{ translate("Kembali") }}</button>
                <button
                  class="kasir-checkout"
                  type="button"
                  :disabled="!draftOrderType"
                  @click="saveCustomerDetails"
                >
                  {{ translate("Lanjut transaksi") }}
                </button>
              </template>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div
          v-if="editingCartItem"
          class="kasir-customization-overlay"
          @click.self="closeCartItemCustomization"
        >
          <section
            class="kasir-customization-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kasir-customization-title"
          >
            <h2 id="kasir-customization-title">{{ translate(isAddingCartItem ? "Pilih menu" : "Atur menu") }} {{ editingCartItem.name }}</h2>
            <p>{{ translate("Pilih opsi menu dan penyesuaian yang diperlukan.") }}</p>
            <fieldset
              v-for="choice in editingCartProduct?.recipe_choices || []"
              :key="choice.id"
              class="kasir-customization-choice-group"
            >
              <legend>{{ choice.name }}</legend>
              <label
                v-for="option in choice.options"
                :key="option.id"
                class="kasir-customization-option"
                :class="{ selected: draftRecipeChoiceSelections[choice.id] === option.id }"
              >
                <input
                  v-model="draftRecipeChoiceSelections[choice.id]"
                  type="radio"
                  :name="`recipe-choice-${choice.id}`"
                  :value="option.id"
                  @change="recipeChoiceError = ''"
                />
                <span>{{ option.name }}</span>
              </label>
            </fieldset>
            <fieldset
              v-if="recipeModifierGroups.length"
              class="kasir-customization-modifier-section"
            >
              <legend>{{ translate("Opsi Kasir") }}</legend>
              <div
                v-for="group in recipeModifierGroups"
                :key="group.key"
                class="kasir-customization-modifier-group"
              >
                <label
                  v-for="modifier in group.options"
                  :key="modifier.id"
                  class="kasir-customization-option"
                  :class="{ selected: draftRecipeModifierSelections[group.key] === modifier.id }"
                >
                  <input
                    type="checkbox"
                    :checked="draftRecipeModifierSelections[group.key] === modifier.id"
                    :aria-label="modifier.name"
                    @change="toggleRecipeModifierSelection(group.key, modifier.id, $event.target.checked)"
                  />
                  <span>{{ modifier.name }}</span>
                </label>
              </div>
            </fieldset>
            <p v-if="recipeChoiceError" class="kasir-choice-error" role="alert">
              {{ translate(recipeChoiceError) }}
            </p>
            <label class="kasir-customization-note">
              {{ translate("Catatan tambahan") }}
              <textarea
                v-model="draftCustomizationNote"
                maxlength="300"
                rows="3"
                :placeholder="translate('Contoh: es dipisah')"
              ></textarea>
            </label>
            <div class="kasir-customization-actions">
              <button type="button" @click="closeCartItemCustomization">{{ translate("Batal") }}</button>
              <button class="kasir-checkout" type="button" @click="saveCartItemCustomization">
                {{ translate(isAddingCartItem ? "Tambah ke keranjang" : "Simpan") }}
              </button>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>

    </div>
  </main>
</template>

<style scoped> .kasir-startup-page {   --kasir-primary: #16735f;   --kasir-primary-dark: #105d4d;   --kasir-soft: #e8f4f0;   --kasir-border: #dfe7e6;   --kasir-ink: #172a33;   --kasir-muted: #6b7b82;   display: flex;   min-height: 100vh;   flex-direction: column;   padding: clamp(16px, 2.4vw, 36px);   background: linear-gradient(160deg, rgba(216, 238, 230, .65), transparent 34rem), #f6f8f7;   color: var(--kasir-ink); } .kasir-startup-header { display: flex; width: min(100%, 1100px); align-items: center; justify-content: space-between; gap: 16px; margin: 0 auto; } .kasir-startup-logo { width: 72px; height: 52px; flex: 0 0 auto; object-fit: contain; } .kasir-default-logo { object-fit: cover; object-position: center; } .kasir-startup-card { width: min(100%, 460px); margin: auto; padding: clamp(22px, 5vw, 36px); border: 1px solid var(--kasir-border); border-radius: 16px; background: #fff; box-shadow: 0 18px 55px rgb(23 42 51 / 9%); } .kasir-startup-card form, .kasir-startup-progress, .kasir-startup-error { display: grid; gap: 14px; } .kasir-startup-card h2 { margin: 0; font-size: 23px; } .kasir-startup-card p { margin: 0; color: var(--kasir-muted); font-size: 14px; line-height: 1.5; } .kasir-startup-card label { display: grid; gap: 7px; color: var(--kasir-ink); font-size: 13px; font-weight: 700; } .kasir-startup-card input { min-height: 46px; padding: 9px 12px; border: 1px solid var(--kasir-border); border-radius: 9px; color: var(--kasir-ink); font: inherit; } .kasir-startup-card .kasir-currency-field:focus-within { outline: 3px solid rgb(22 115 95 / 22%); border-color: var(--kasir-primary); } .kasir-startup-card .kasir-currency-field input:focus-visible { outline: none; } .kasir-startup-card .kasir-checkout { width: 100%; } .kasir-startup-progress { justify-items: center; text-align: center; } .kasir-startup-progress p { min-height: 21px; } .kasir-progress-track { width: 100%; height: 10px; overflow: hidden; border-radius: 99px; background: #e8eeec; } .kasir-progress-track span { display: block; height: 100%; border-radius: inherit; background: var(--kasir-primary); transition: width .25s ease; } .kasir-startup-progress > strong { color: var(--kasir-primary-dark); font-size: 13px; } .kasir-startup-spinner { width: 34px; height: 34px; border: 3px solid var(--kasir-soft); border-top-color: var(--kasir-primary); border-radius: 50%; animation: kasir-startup-spin .8s linear infinite; } .kasir-startup-error .kasir-checkout { margin-top: 4px; } @keyframes kasir-startup-spin { to { transform: rotate(360deg); } }  .kasir-page {   --kasir-primary: #16735f;   --kasir-primary-dark: #105d4d;   --kasir-soft: #e8f4f0;   --kasir-border: #dfe7e6;   --kasir-ink: #172a33;   --kasir-muted: #6b7b82;   display: grid;   grid-template-columns: 92px minmax(0, 1fr);   min-height: 100vh;   padding: 0;   background:     linear-gradient(160deg, rgba(216, 238, 230, 0.65), transparent 34rem),     #f3f6f7;   color: var(--kasir-ink); }  .kasir-subheading, .kasir-menu-title {   display: flex;   align-items: center;   justify-content: space-between;   gap: 16px; }  .kasir-sidebar {   position: sticky;   top: 8px;   align-self: start;   display: flex;   height: calc(100vh - 16px);   height: calc(100dvh - 16px);   min-height: 0;   flex-direction: column;   align-items: center;   gap: 14px;   padding: 16px 10px;   margin: 8px 0 8px 8px;   border: 1px solid var(--kasir-border);   border-radius: 16px;   background: #fff;   overflow: hidden; }  .kasir-sidebar-logo {   width: 68px;   height: 60px;   flex: 0 0 auto;   object-fit: contain; } .kasir-sidebar-nav {   display: grid;   width: 100%;   min-width: 0;   min-height: 0;   flex: 1 1 auto;   grid-template-columns: minmax(0, 1fr);   align-content: start;   gap: 10px;   overflow-y: auto;   overscroll-behavior: contain;   scrollbar-width: none; } .kasir-sidebar-nav::-webkit-scrollbar { display: none; } .kasir-sidebar-link {   position: relative;   display: flex;   width: 100%;   min-width: 0;   min-height: 62px;   flex-direction: column;   align-items: center;   justify-content: center;   gap: 4px;   padding: 5px 3px;   border: 1px solid transparent;   border-radius: 14px;   background: transparent;   color: var(--kasir-ink);   cursor: pointer;   font: inherit;   font-size: 10px;   font-weight: 700;   line-height: 1.15;   text-align: center; } .kasir-sidebar-link::before {   position: absolute;   top: 50%;   left: -7px;   width: 3px;   height: 24px;   border-radius: 99px;   background: transparent;   content: "";   transform: translateY(-50%); } .kasir-sidebar-link > span:last-child { max-width: 100%; overflow-wrap: anywhere; } .kasir-sidebar-icon { font-size: 19px; line-height: 1; } .kasir-sidebar-link:hover, .kasir-sidebar-link.active { color: var(--kasir-primary-dark); } .kasir-sidebar-link.active::before { background: var(--kasir-primary); } .kasir-sidebar-link:focus-visible { outline: 2px solid var(--kasir-primary); outline-offset: 2px; } .kasir-sidebar-end-shift {   width: 100%;   min-height: 56px;   margin-top: auto;   padding: 6px 3px;   border: 1px solid #f0c9c6;   border-radius: 9px;   background: #fff0ef;   color: #9f3430;   cursor: pointer;   font: inherit;   font-size: 10px;   font-weight: 800;   line-height: 1.2;   overflow-wrap: anywhere; } .kasir-sidebar-end-shift:disabled { cursor: not-allowed; opacity: .55; } .kasir-sidebar .kasir-language-control { margin-top: 2px; } .kasir-main-content {   display: flex;   min-width: 0;   min-height: 100vh;   flex-direction: column;   padding: clamp(10px, 1.5vw, 20px); } .kasir-payment-toolbar { flex: 0 0 auto; margin-bottom: 12px; } .kasir-language-control { position: relative; display: inline-flex; align-items: center; color: #33464d; } .kasir-language-control::after { position: absolute; right: 3px; width: 6px; height: 6px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; content: ""; pointer-events: none; transform: translateY(-2px) rotate(45deg); } .kasir-language-control select { min-height: 34px; padding: 4px 17px 4px 2px; appearance: none; border: 0; background: transparent; color: inherit; cursor: pointer; font: inherit; font-weight: 700; transition: color 150ms ease; } .kasir-language-control:hover { color: var(--kasir-primary); } .kasir-language-control select:focus-visible { outline: 0; text-decoration: underline; text-underline-offset: 4px; } .kasir-language-control select:disabled { cursor: wait; opacity: .6; } .kasir-payment-header-back { min-height: 38px; padding: 8px 13px; border: 1px solid var(--kasir-border); border-radius: 20px; background: #fff; color: var(--kasir-ink); font-weight: 700; } .kasir-payment-header-back:disabled { cursor: not-allowed; opacity: .55; } .kasir-categories { display: flex; flex-wrap: wrap; gap: 8px; } .kasir-categories {   width: 100%;   flex-wrap: nowrap;   overflow-x: auto;   overflow-y: hidden;   overscroll-behavior-x: contain;   scrollbar-width: thin; } .kasir-categories button { flex: 0 0 auto; white-space: nowrap; } .kasir-categories button, .kasir-refresh, .kasir-logout {   min-height: 38px;   padding: 8px 13px;   border: 1px solid var(--kasir-border);   border-radius: 20px;   background: #fff;   color: var(--kasir-ink); } .kasir-categories button.active, .kasir-order-type button.active {   border-color: var(--kasir-primary);   background: var(--kasir-primary);   color: white; } .kasir-logout { border-color: transparent; background: var(--kasir-soft); color: var(--kasir-primary-dark); font-weight: 700; } .kasir-logout:hover { background: #d7eee6; } .kasir-notice { margin: 12px 0; padding: 11px 13px; border-radius: 9px; font-size: 13px; } .kasir-notice.error { background: #fff0ef; color: #9f3430; } .kasir-notice.success { background: #eff6f4; color: #31574e; } .kasir-offline-notice { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin: -6px 0 16px; padding: 12px 14px; border: 1px solid #efcf9b; border-radius: 10px; background: #fff8e9; color: #73531b; } .kasir-offline-notice > div { display: grid; gap: 3px; } .kasir-offline-notice span { font-size: 13px; line-height: 1.4; } .kasir-offline-notice button { flex: 0 0 auto; min-height: 38px; padding: 8px 12px; border: 1px solid #d5b875; border-radius: 8px; background: #fff; color: #634714; cursor: pointer; font: inherit; font-size: 13px; font-weight: 700; } .kasir-offline-notice button:disabled { cursor: wait; opacity: .6; } .kasir-layout { display: grid; min-height: calc(100vh - 145px); grid-template-columns: minmax(0, 1fr) 340px; gap: 18px; align-items: stretch; } .kasir-menu, .kasir-cart, .kasir-orders {   min-width: 0;   padding: 18px;   border: 1px solid var(--kasir-border);   border-radius: 14px;   background: #fff; } .kasir-stock-page { display: grid; align-content: start; gap: 16px; } .kasir-stock-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); grid-auto-rows: max-content; align-content: start; align-items: start; column-gap: 16px; row-gap: 24px; } .kasir-stock-product { width: 100%; } .kasir-stock-controls { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; } .kasir-stock-controls label { display: grid; min-width: min(190px, 100%); gap: 5px; color: var(--kasir-ink); font-size: 12px; font-weight: 700; } .kasir-stock-controls input { width: 100%; min-height: 38px; padding: 8px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; font: inherit; } .kasir-stock-action { min-height: 38px; padding: 8px 12px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; } .kasir-stock-action:hover:not(:disabled) { border-color: var(--kasir-primary); background: var(--kasir-soft); } .kasir-stock-action.danger { border-color: #efc7c4; color: #a12621; } .kasir-stock-action:disabled { cursor: wait; opacity: .6; } .kasir-stock-dialog { width: min(100%, 560px); max-height: min(90vh, 760px); overflow-y: auto; } .kasir-stock-dialog-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; } .kasir-stock-dialog-heading > div { display: grid; gap: 6px; } .kasir-stock-dialog-heading > button { width: 34px; height: 34px; flex: 0 0 34px; border: 1px solid var(--kasir-border); border-radius: 50%; background: #fff; color: var(--kasir-ink); cursor: pointer; font-size: 20px; line-height: 1; } .kasir-stock-dialog-heading > button:disabled { cursor: wait; opacity: .6; } .kasir-stock-dialog-actions { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; } .kasir-stock-dialog-actions .kasir-customization-note { min-width: min(190px, 100%); flex: 1 1 190px; } .kasir-stock-dialog-actions .kasir-customization-note input { min-width: 0; } .kasir-stock-variants { display: grid; max-height: min(36vh, 300px); gap: 10px; overflow-y: auto; padding-top: 12px; border-top: 1px solid var(--kasir-border); } .kasir-stock-variant { display: flex; min-width: 0; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; } .kasir-stock-variant > div:first-child { display: grid; min-width: 0; flex: 1 1 140px; gap: 4px; } .kasir-search { margin-bottom: 15px; } .kasir-search input { border-radius: 22px; } .kasir-categories { margin-bottom: 20px; } .kasir-subcategories { margin-top: -12px; flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; } .kasir-subcategories button { min-height: 32px; padding: 5px 9px; font-size: 12px; } .kasir-best-seller-period { margin-top: -12px; } .kasir-menu-title { margin-bottom: 12px; } .kasir-menu-title h2, .kasir-cart h2, .kasir-subheading h2 { margin: 0; font-size: 19px; } .kasir-refresh { min-height: 34px; padding: 6px 11px; } .kasir-products { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); grid-auto-rows: max-content; align-items: start; column-gap: 16px; row-gap: 24px; } .kasir-product { position: relative; isolation: isolate; display: flex; min-width: 0; min-height: 210px; aspect-ratio: 1; flex-direction: column; overflow: hidden; padding: 0; border: 1px solid var(--kasir-border); border-radius: 12px; background: #fff; color: inherit; cursor: pointer; font: inherit; text-align: left; transition: border-color .15s, background .15s, transform .15s; } .kasir-product::after { position: absolute; z-index: 1; inset: 32% 0 0; background: linear-gradient(180deg, transparent, rgba(0, 0, 0, .8)); content: ""; pointer-events: none; } .kasir-product:hover:not(:disabled) { transform: translateY(-2px); border-color: var(--kasir-primary); background: #f7fbf9; } .kasir-product:focus-visible { outline: 3px solid var(--kasir-primary); outline-offset: 2px; } .kasir-product:disabled { cursor: not-allowed; opacity: .65; } .kasir-product-image { position: absolute; z-index: 0; inset: 0; display: block; width: 100%; height: 100%; border-radius: 0; object-fit: cover; background: var(--kasir-soft); } .kasir-product-placeholder { display: grid; place-items: center; background: linear-gradient(145deg, #dcefe9, #f1e7db); font-size: 72px; } .kasir-product-stock-status { position: absolute; z-index: 3; top: 8px; left: 50%; width: max-content; transform: translateX(-50%); border-radius: 6px; background: #dc2626; color: #fff; font-size: 12px; font-weight: 700; line-height: 1.2; padding: 5px 8px; text-shadow: none; white-space: nowrap; } .kasir-product-info { position: relative; z-index: 2; display: grid; width: 100%; flex: 1; align-content: end; gap: 6px; padding: 14px; color: #fff; text-shadow: 0 1px 3px rgba(0, 0, 0, .55); } .kasir-product-info h3 { margin: 0; color: #fff; font-size: 14px; } .kasir-product-info p, .kasir-product-info small { margin: 0; color: rgba(255, 255, 255, .9); font-size: 12px; } .kasir-subheading p { margin: 0; color: var(--kasir-muted); font-size: 12px; } .kasir-product-info strong { color: #fff; font-size: 13px; } .kasir-checkout { min-height: 40px; padding: 9px 13px; border: 0; border-radius: 22px; background: var(--kasir-primary); color: #fff; font-weight: 700; } .kasir-checkout:hover:not(:disabled) { background: var(--kasir-primary-dark); } .kasir-checkout:disabled { cursor: not-allowed; opacity: .55; } .kasir-order-detail { min-height: 32px; padding: 6px 11px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #f3f8f6; color: var(--kasir-primary-dark); font-weight: 700; white-space: nowrap; } .kasir-order-detail:hover { background: #d7eee6; } .kasir-cart { display: flex; flex-direction: column; } .kasir-cart h2 { margin-bottom: 16px; } .kasir-cart-items { flex: 1; min-height: 100px; } .kasir-empty { padding: 22px 8px; color: #9a9088; text-align: center; font-size: 13px; } .kasir-cart-item { display: grid; gap: 9px; margin-bottom: 10px; padding: 11px; border-radius: 9px; background: #f3f8f6; } .kasir-cart-item-customize { display: grid; gap: 4px; padding: 0; border: 0; background: transparent; color: inherit; cursor: pointer; font: inherit; text-align: left; } .kasir-cart-item-customize strong { font-size: 13px; } .kasir-cart-item-customize small { color: var(--kasir-primary-dark); } .kasir-cart-item-customize span { color: var(--kasir-muted); font-size: 11px; } .kasir-cart-item-customize .kasir-promo-gift-label { color: #17684f; font-weight: 800; } .kasir-cart-actions { display: grid; grid-template-columns: minmax(0, 1fr) 64px 104px; gap: 8px; margin-bottom: 10px; } .kasir-reservation-context { display: grid; gap: 4px; margin: 0 0 12px; padding: 10px 12px; border: 1px solid #c5e1d6; border-radius: 10px; background: #eff8f3; color: #275b48; font-size: 12px; } .kasir-reservation-context span { color: #4a6b60; line-height: 1.4; } .kasir-open-bill { display: grid; gap: 5px; margin-top: 6px; padding-top: 8px; border-top: 1px solid #c5e1d6; } .kasir-open-bill button { justify-self: start; min-height: 32px; padding: 6px 10px; border: 0; border-radius: 7px; background: #087e72; color: #fff; cursor: pointer; font-size: 11px; font-weight: 750; } .kasir-open-bill button:disabled { cursor: not-allowed; opacity: .55; } .kasir-pending-item-label { color: #087e72 !important; font-size: 10px; font-weight: 800; } .kasir-customer-trigger { width: 100%; min-height: 40px; padding: 9px 12px; border: 1px dashed var(--kasir-primary); border-radius: 9px; background: var(--kasir-soft); color: var(--kasir-primary-dark); cursor: pointer; font: inherit; font-size: 13px; font-weight: 700; overflow-wrap: anywhere; } .kasir-customer-trigger:hover { background: #d7eee6; } .kasir-orders-trigger { display: inline-flex; min-height: 40px; align-items: center; justify-content: center; gap: 7px; border: 1px solid var(--kasir-primary); border-radius: 9px; background: #fff; color: var(--kasir-primary-dark); cursor: pointer; font: inherit; font-weight: 750; } .kasir-orders-count { display: inline-grid; min-width: 22px; height: 22px; place-items: center; padding: 0 6px; border-radius: 999px; background: var(--kasir-primary); color: #fff; font-size: 11px; line-height: 1; font-variant-numeric: tabular-nums; } .kasir-promo-trigger { min-height: 40px; padding: 6px 8px; border: 1px solid var(--kasir-primary); border-radius: 9px; background: #fff; color: var(--kasir-primary-dark); cursor: pointer; font: inherit; font-size: 12px; font-weight: 750; } .kasir-promo-trigger.active { background: var(--kasir-soft); } .kasir-promo-trigger:disabled { cursor: not-allowed; opacity: .55; } .kasir-cart-order-tools { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin-bottom: 10px; } .kasir-cart-order-tools-open-bill { grid-template-columns: repeat(3, minmax(0, 1fr)); } .kasir-cart-order-tools button { min-height: 34px; padding: 6px; border: 1px solid var(--kasir-border); border-radius: 7px; background: #fff; color: var(--kasir-ink); cursor: pointer; font-size: 11px; font-weight: 700; } .kasir-cart-order-tools button.cancel, .kasir-open-order-actions button.cancel { color: #a33; background: #fff5f4; } .kasir-cart-order-tools button:disabled { cursor: not-allowed; opacity: .55; } .kasir-promo-entry { display: grid; gap: 7px; margin: 0 0 12px; padding: 11px; border: 1px solid var(--kasir-border); border-radius: 9px; background: #fff; } .kasir-promo-entry > label { color: var(--kasir-ink); font-size: 12px; font-weight: 800; } .kasir-promo-code-form { display: flex; gap: 6px; } .kasir-promo-code-form input { min-width: 0; flex: 1; padding: 8px; border: 1px solid var(--kasir-border); border-radius: 7px; font: inherit; text-transform: uppercase; } .kasir-promo-code-form button, .kasir-promo-applied-heading button { padding: 7px 9px; border: 1px solid var(--kasir-border); border-radius: 7px; background: #f3f8f6; color: var(--kasir-primary-dark); cursor: pointer; font-size: 11px; font-weight: 800; } .kasir-promo-code-form button:disabled { cursor: not-allowed; opacity: .55; } .kasir-promo-message, .kasir-promo-gifts p { margin: 0; color: var(--kasir-primary-dark); font-size: 11px; line-height: 1.4; } .kasir-promo-message.error { color: #9f3430; } .kasir-promo-message button { margin-left: 4px; padding: 0; border: 0; background: transparent; color: inherit; font: inherit; font-weight: 800; text-decoration: underline; } .kasir-promo-applied { display: grid; gap: 6px; padding-top: 7px; border-top: 1px solid var(--kasir-border); } .kasir-promo-applied-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; color: var(--kasir-ink); font-size: 11px; } .kasir-promo-applied-heading button { flex: 0 0 auto; padding: 4px 7px; color: #9f3430; } .kasir-promo-gifts { display: grid; gap: 6px; } .kasir-promo-gifts label { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--kasir-ink); font-size: 11px; } .kasir-promo-gifts input { width: 70px; padding: 5px; border: 1px solid var(--kasir-border); border-radius: 6px; background: #fff; font: inherit; } .kasir-promo-dialog { width: min(100%, 420px); max-height: min(90vh, 680px); overflow-y: auto; } .kasir-promo-dialog-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; } .kasir-promo-dialog-heading h2 { margin: 0; } .kasir-promo-dialog-heading button { width: 34px; height: 34px; border: 1px solid var(--kasir-border); border-radius: 50%; background: #fff; color: var(--kasir-ink); cursor: pointer; font-size: 20px; } .kasir-quantity { display: flex; align-items: center; gap: 8px; } .kasir-quantity button { width: 27px; height: 27px; border: 0; border-radius: 6px; background: var(--kasir-soft); color: var(--kasir-primary-dark); } .kasir-quantity button.remove { margin-left: auto; background: #f1dede; color: #a33; } .kasir-summary { max-height: 55%; margin-top: 15px; overflow-y: auto; padding: 14px; border-radius: 11px; background: #f3f8f6; } .kasir-summary-row { display: flex; justify-content: space-between; margin-bottom: 12px; color: #75675e; font-size: 13px; } .kasir-summary-row > span:first-child { min-width: 0; overflow-wrap: anywhere; } .kasir-summary-row > span:last-child { flex: 0 0 auto; white-space: nowrap; } .kasir-summary-row.kasir-promo-summary { color: #17684f; font-weight: 800; } .kasir-summary-row.total { margin: 0 0 15px; padding-top: 13px; border-top: 1px solid var(--kasir-border); color: var(--kasir-ink); font-size: 15px; } .kasir-summary-toggle { display: inline-flex; align-items: center; gap: 5px; padding: 0; border: 0; background: transparent; color: inherit; cursor: pointer; font: inherit; font-weight: 800; } .kasir-summary-toggle:hover { color: var(--kasir-primary-dark); } .kasir-summary-toggle:focus-visible { border-radius: 3px; outline: 2px solid var(--kasir-primary); outline-offset: 3px; } .kasir-summary-toggle-caret { width: 14px; height: 14px; flex: 0 0 auto; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; transition: transform .22s ease; } .kasir-summary-toggle-caret.expanded { transform: rotate(180deg); } .kasir-summary-breakdown { display: grid; grid-template-rows: 1fr; opacity: 1; transform: translateY(0); transition: grid-template-rows .24s ease, opacity .2s ease, transform .24s ease; } .kasir-summary-breakdown-enter-from, .kasir-summary-breakdown-leave-to { grid-template-rows: 0fr; opacity: 0; transform: translateY(8px); } .kasir-summary-breakdown-inner { min-height: 0; overflow: hidden; } .kasir-summary .kasir-checkout { width: 100%; } .kasir-charge-error, .kasir-charge-loading { margin: 0 0 10px; font-size: 11px; } .kasir-charge-error { color: #9f3430; } .kasir-charge-retry { margin-left: 4px; padding: 2px 6px; border: 1px solid currentColor; border-radius: 5px; background: transparent; color: inherit; font: inherit; font-weight: 700; } .kasir-charge-loading { color: var(--kasir-muted); } .kasir-subheading { margin-bottom: 18px; } .kasir-subheading p { margin-top: 5px; } .kasir-table-wrap { overflow-x: auto; border: 1px solid var(--kasir-border); border-radius: 10px; } .kasir-table { width: 100%; border-collapse: collapse; background: white; } .kasir-table th, .kasir-table td { padding: 12px; border-bottom: 1px solid var(--kasir-border); text-align: left; } .kasir-table th { background: #f3f8f6; font-size: 12px; } .kasir-date-filter, .kasir-setting-card label, .kasir-shift-start label, .kasir-shift-started label { display: grid; gap: 6px; color: var(--kasir-muted); font-size: 12px; font-weight: 700; } .kasir-date-filter { width: min(100%, 260px); margin: 0 0 14px; } .kasir-date-filter input, .kasir-setting-card select, .kasir-shift-start input, .kasir-shift-started input { min-height: 38px; padding: 7px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); font: inherit; } .kasir-shift-management { display: grid; gap: 14px; margin-bottom: 16px; } .kasir-shift-start, .kasir-shift-started { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; padding: 13px; border: 1px solid var(--kasir-border); border-radius: 10px; background: #f7faf8; } .kasir-shift-start label, .kasir-shift-started label { min-width: 180px; } .kasir-shift-started { align-items: center; justify-content: space-between; } .kasir-shift-started strong { flex: 1 1 100%; } .kasir-shift-started p { flex: 1 1 100%; margin: 0; color: var(--kasir-muted); font-size: 13px; } .kasir-shift-started button, .kasir-shift-start button:not(.kasir-checkout) { min-height: 38px; padding: 8px 12px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); cursor: pointer; font-weight: 700; } .kasir-shift-history { display: grid; gap: 10px; } .kasir-shift-history-heading { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; } .kasir-shift-history-heading h3 { flex: 1 1 100%; margin: 0; font-size: 15px; } .kasir-shift-history-heading label { display: grid; gap: 6px; color: var(--kasir-muted); font-size: 12px; font-weight: 700; } .kasir-shift-history-heading select, .kasir-shift-history-heading input { min-height: 38px; padding: 7px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); font: inherit; } .kasir-shift-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; } .kasir-shift-option { display: grid; width: 100%; min-width: 0; gap: 10px; padding: 10px; border: 1px solid var(--kasir-border); border-radius: 8px; } .kasir-shift-option.selected { border-color: var(--kasir-primary); background: #fbfdfc; } .kasir-shift-option-row { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; } .kasir-shift-option-select { display: flex; min-width: 0; flex: 1 1 320px; align-items: center; gap: 8px; cursor: pointer; } .kasir-shift-option-select input[type="radio"] { width: 18px; height: 18px; min-height: 0; flex: 0 0 18px; margin: 0; padding: 0; accent-color: var(--kasir-primary); } .kasir-shift-option-select span { display: grid; min-width: 0; gap: 4px; } .kasir-shift-option-select small { color: var(--kasir-muted); } .kasir-shift-reprint { max-width: 100%; min-height: 34px; margin-left: auto; padding: 6px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-primary-dark); cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; } .kasir-shift-reprint:disabled { cursor: not-allowed; opacity: .6; } .kasir-shift-option-details { display: grid; gap: 12px; padding-top: 12px; border-top: 1px solid var(--kasir-border); } .kasir-shift-cash { display: flex; flex-wrap: wrap; gap: 14px; padding: 12px; border-radius: 8px; background: var(--kasir-soft); font-size: 12px; } .kasir-shift-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; } .kasir-shift-stats > div { display: grid; gap: 6px; padding: 14px; border: 1px solid var(--kasir-border); border-radius: 9px; background: #f7faf8; } .kasir-shift-stats span { color: var(--kasir-muted); font-size: 12px; font-weight: 700; } .kasir-shift-stats strong { color: var(--kasir-primary-dark); font-size: 23px; } .kasir-shift-stats-note { margin: -7px 0 0; color: var(--kasir-muted); font-size: 11px; } .kasir-shift-orders { display: grid; min-width: 0; gap: 8px; } .kasir-shift-orders h3 { margin: 0; font-size: 15px; } .kasir-saved-shift-report { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 14px; padding: 14px; border: 1px solid var(--kasir-border); border-radius: 10px; } .kasir-saved-shift-report h3, .kasir-end-shift-card h3 { margin: 0 0 12px; font-size: 15px; } .kasir-saved-shift-report .kasir-summary-row { margin-bottom: 8px; } .kasir-saved-shift-report small, .kasir-item-sales small { display: block; margin-top: 3px; color: var(--kasir-muted); font-size: 11px; font-weight: 400; } .kasir-saved-shift-report .kasir-summary-row.total { margin-top: 10px; } .kasir-saved-shift-report p { margin: 8px 0 0; font-size: 12px; font-weight: 700; } .kasir-saved-shift-report ul { margin: 0; padding-left: 18px; color: var(--kasir-ink); font-size: 13px; } .kasir-end-shift { display: grid; align-content: start; gap: 14px; } .kasir-end-shift .kasir-subheading { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0; } .kasir-end-shift-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr)); gap: 14px; } .kasir-end-shift-card { min-width: 0; padding: 16px; border: 1px solid var(--kasir-border); border-radius: 11px; background: #f7faf8; } .kasir-end-shift-card .kasir-summary-row { gap: 12px; margin-bottom: 10px; } .kasir-end-shift-card .kasir-summary-row.total { align-items: flex-start; } .kasir-end-shift-card .kasir-summary-row.total strong:first-child { max-width: 65%; } .kasir-end-shift-card label { display: grid; gap: 6px; color: var(--kasir-muted); font-size: 12px; font-weight: 700; } .kasir-end-shift-card input { min-height: 42px; padding: 8px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); font: inherit; } .kasir-currency-field { display: flex; width: 100%; min-width: 0; align-items: center; gap: 8px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; } .kasir-currency-field > span { flex: 0 0 auto; padding-left: 11px; color: var(--kasir-muted); font-weight: 800; } .kasir-currency-field input { width: 100%; min-width: 0; flex: 1 1 auto; border: 0 !important; border-radius: 8px; background: transparent !important; text-align: right; font-variant-numeric: tabular-nums; } .kasir-currency-field input:focus-visible { outline: none; } .kasir-currency-field:focus-within { border-color: var(--kasir-primary); box-shadow: 0 0 0 2px rgb(22 115 95 / 16%); } .kasir-cash-variance { margin: 10px 0 0; color: var(--kasir-primary-dark); font-size: 14px; font-weight: 800; } .kasir-cash-variance.positive { color: #28634e; } .kasir-cash-variance.negative { color: #a33; } .kasir-item-sales { display: grid; gap: 9px; margin: 0; padding: 0; list-style: none; } .kasir-item-sales li { display: flex; justify-content: space-between; gap: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--kasir-border); font-size: 13px; } .kasir-end-shift-refund-note { grid-column: 1 / -1; margin: 0; color: var(--kasir-muted); font-size: 12px; } .kasir-end-shift-submit { grid-column: 1 / -1; justify-self: end; min-width: min(100%, 190px); } .kasir-settings { display: grid; align-content: start; gap: 14px; } .kasir-setting-card { display: grid; justify-items: start; gap: 10px; padding: 15px; border: 1px solid var(--kasir-border); border-radius: 10px; background: #f7faf8; } .kasir-setting-card h3, .kasir-setting-card p { margin: 0; } .kasir-setting-card p { color: var(--kasir-muted); font-size: 13px; } .kasir-setting-card label { display: grid; width: min(100%, 360px); gap: 6px; font-size: 13px; font-weight: 700; } .kasir-setting-card .kasir-preparation-setting { display: flex; width: auto; align-items: center; gap: 9px; color: var(--kasir-ink); cursor: pointer; } .kasir-preparation-setting input { display: block; box-sizing: border-box; position: relative; width: 44px; min-width: 44px; height: 26px; min-height: 26px; flex: 0 0 44px; margin: 0; padding: 0; appearance: none; border: 1px solid var(--kasir-border); border-radius: 999px; background: #d7dfdb; cursor: pointer; transition: background .18s ease, border-color .18s ease; } .kasir-preparation-setting input::before { position: absolute; top: 2px; left: 2px; width: 20px; height: 20px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px #0002; content: ""; transition: transform .18s ease; } .kasir-preparation-setting input:checked { border-color: var(--kasir-primary); background: var(--kasir-primary); } .kasir-preparation-setting input:checked::before { transform: translateX(18px); } .kasir-preparation-setting input:focus-visible { outline: 2px solid var(--kasir-primary); outline-offset: 3px; } .kasir-preparation-setting input + span { min-width: 24px; color: var(--kasir-muted); font-weight: 700; } .kasir-preparation-setting input:checked + span { color: var(--kasir-primary); } .kasir-setting-card select { min-height: 38px; padding: 8px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); font: inherit; } .kasir-setting-card button { min-height: 38px; padding: 8px 13px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); cursor: pointer; font-weight: 700; } .kasir-setting-card button.kasir-checkout { border: 0; background: var(--kasir-primary); color: #fff; } .kasir-setting-card button:disabled { cursor: not-allowed; opacity: .55; } .kasir-setting-card h4 { width: 100%; margin: 8px 0 0; font-size: 13px; } .kasir-printer-connected { display: grid; width: 100%; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: 12px; } .kasir-printer-connected article { display: flex; min-width: 0; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--kasir-border); border-radius: 10px; background: #fff; } .kasir-printer-connected article > span { display: grid; min-width: 0; gap: 3px; } .kasir-printer-connected article strong { overflow-wrap: anywhere; } .kasir-printer-connected article small { color: var(--kasir-muted); } .kasir-setting-card .kasir-printer-connected article button { width: 42px; min-width: 42px; height: 42px; padding: 0; border-radius: 50%; font-size: 22px; } .kasir-customer-qr-preview-footer img { display: block; width: min(100%, 148px); aspect-ratio: 1; margin-bottom: -4px; object-fit: contain; } .kasir-printer-preview-footer.kasir-customer-qr-preview-footer > strong { margin-top: 0; color: #23332d; font-size: 13px; letter-spacing: normal; } .kasir-customer-qr-preview-footer > p { margin: 0; color: #64746d; line-height: 1.4; } .kasir-customer-qr-preview-footer > b { margin-top: 10px; color: #23332d; font-size: 12px; letter-spacing: 0.08em; } .kasir-printer-tests { display: flex; flex-wrap: wrap; gap: 8px; } .kasir-printer-refresh { display: flex; width: 100%; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; } .kasir-printer-refresh small { color: var(--kasir-muted); font-size: 11px; } .kasir-printer-aliases { display: grid; width: min(100%, 520px); gap: 8px; } .kasir-printer-aliases > div { display: grid; gap: 3px; } .kasir-printer-aliases > div small { color: var(--kasir-muted); font-size: 11px; } .kasir-printer-aliases input { width: 100%; min-height: 38px; padding: 8px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); font: inherit; font-weight: 400; } .kasir-printer-preview-tabs { display: flex; flex-wrap: wrap; gap: 8px; } .kasir-printer-preview-tabs button.active { border-color: var(--kasir-primary); background: var(--kasir-primary); color: #fff; } .kasir-printer-preview-paper { box-sizing: border-box; display: grid; width: min(100%, 310px); padding: 20px 17px; background: #fff; color: #23332d; box-shadow: 0 8px 26px rgb(26 55 42 / 10%); font-size: 12px; } .kasir-printer-settings-dialog { display: grid; width: min(100%, 1040px); max-height: 92vh; gap: 16px; overflow-y: auto; padding: 20px; border-radius: 14px; background: #fff; box-shadow: 0 20px 60px rgba(0, 0, 0, .2); } .kasir-printer-settings-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; } .kasir-printer-settings-heading h2, .kasir-printer-settings-heading p { margin: 0; } .kasir-printer-settings-heading p { margin-top: 5px; color: var(--kasir-muted); font-size: 13px; } .kasir-printer-settings-heading button { width: 34px; min-width: 34px; height: 34px; border: 1px solid var(--kasir-border); border-radius: 50%; background: #fff; cursor: pointer; font-size: 20px; } .kasir-printer-settings-content { display: grid; grid-template-columns: minmax(220px, .8fr) minmax(0, 1.2fr); align-items: start; gap: 20px; } .kasir-printer-settings-fields { display: grid; gap: 12px; } .kasir-printer-settings-fields label { display: grid; gap: 6px; color: var(--kasir-muted); font-size: 12px; font-weight: 700; } .kasir-printer-settings-fields input, .kasir-printer-settings-fields select { box-sizing: border-box; width: 100%; min-height: 40px; padding: 8px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); font: inherit; } .kasir-printer-settings-fields input:disabled { background: #f3f6f4; color: var(--kasir-muted); } .kasir-printer-copy-formats { display: grid; gap: 9px; margin-top: 4px; padding-top: 12px; border-top: 1px solid var(--kasir-border); } .kasir-printer-copy-formats h3, .kasir-printer-copy-formats p { margin: 0; } .kasir-printer-copy-formats h3 { font-size: 13px; } .kasir-printer-copy-formats p { color: var(--kasir-muted); font-size: 12px; } .kasir-printer-settings-preview { min-width: 0; } .kasir-printer-settings-preview h3 { margin: 0 0 10px; font-size: 14px; } .kasir-printer-settings-preview .kasir-printer-preview-paper { max-width: 100%; margin: 0 auto; } .kasir-printer-output-section, .kasir-printer-delay-section { display: grid; width: 100%; gap: 14px; padding: 14px; border: 1px solid var(--kasir-border); border-radius: 12px; background: #f7faf8; } .kasir-printer-section-heading { display: grid; gap: 4px; padding-bottom: 10px; border-bottom: 1px solid var(--kasir-border); } .kasir-printer-section-heading h3, .kasir-printer-section-heading p { margin: 0; } .kasir-printer-section-heading h3 { font-size: 15px; } .kasir-printer-section-heading p { color: var(--kasir-muted); font-size: 12px; } .kasir-printer-delay-note { margin: 0; color: var(--kasir-muted); font-size: 12px; } .kasir-printer-shift-section { display: grid; width: 100%; gap: 10px; grid-column: 1 / -1; margin-top: 4px; padding-top: 14px; border-top: 1px solid var(--kasir-border); } .kasir-printer-settings-actions { display: flex; justify-content: flex-end; gap: 8px; } .kasir-printer-settings-actions button { min-height: 40px; padding: 8px 14px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); cursor: pointer; font-weight: 700; } .kasir-printer-settings-actions button.kasir-checkout { border: 0; background: var(--kasir-primary); color: #fff; } .kasir-printer-preview-header { display: grid; justify-items: center; gap: 4px; padding-bottom: 12px; border-bottom: 1px dashed #b8c5bd; text-align: center; } .kasir-printer-preview-logo { display: block; width: min(100%, 150px); max-height: 76px; object-fit: contain; } .kasir-printer-preview-header strong { font-size: 15px; letter-spacing: 0.08em; } .kasir-printer-preview-crew-brand { gap: 2px; padding-bottom: 6px; } .kasir-printer-preview-crew-brand .kasir-printer-preview-logo { width: 42px; max-height: 28px; } .kasir-printer-preview-crew-brand strong { font-size: 11px; letter-spacing: normal; } .kasir-printer-preview-header span { color: #64746d; font-size: 10px; letter-spacing: 0.1em; } .kasir-printer-preview-header .kasir-printer-preview-address { max-width: 100%; font-size: 9px; letter-spacing: normal; line-height: 1.35; } .kasir-printer-preview-header b { font-size: 11px; } .kasir-printer-preview-meta { display: grid; gap: 7px; margin: 0; padding: 11px 0; border-bottom: 1px dashed #b8c5bd; } .kasir-printer-preview-meta div, .kasir-printer-preview-totals > div { display: flex; justify-content: space-between; gap: 10px; } .kasir-printer-preview-meta dt { color: #64746d; } .kasir-printer-preview-meta dd { margin: 0; font-weight: 650; text-align: right; } .kasir-printer-preview-items { display: grid; gap: 10px; padding: 12px 0; } .kasir-printer-preview-items article { display: grid; gap: 3px; } .kasir-printer-preview-items small { color: #64746d; white-space: pre-wrap; } .kasir-setting-card .kasir-printer-preview-crew-footer { margin: 32px 0 0; font-weight: 700; text-align: center; } .kasir-printer-preview-line { display: flex; justify-content: space-between; gap: 10px; } .kasir-printer-preview-line span { overflow-wrap: anywhere; } .kasir-printer-preview-crew-item { font-weight: 700; } .kasir-printer-preview-totals { display: grid; gap: 8px; padding-top: 11px; border-top: 1px dashed #b8c5bd; } .kasir-printer-preview-totals > div > span { min-width: 0; overflow-wrap: anywhere; } .kasir-printer-preview-totals > div > strong { flex: 0 0 auto; text-align: right; } .kasir-printer-preview-total { padding-top: 9px; border-top: 1px solid #dfe7e2; font-size: 14px; } .kasir-printer-preview-footer { display: grid; justify-items: center; gap: 4px; margin-top: 12px; padding-top: 10px; border-top: 1px dashed #b8c5bd; color: #64746d; font-size: 10px; font-weight: 700; text-align: center; } .kasir-printer-preview-footer strong { margin-top: 16px; color: #23332d; font-size: 12px; letter-spacing: 0.08em; } .kasir-printer-discovery-list { display: grid; width: min(100%, 520px); gap: 7px; } .kasir-printer-discovery-list article { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; } .kasir-printer-discovery-list article > span { display: grid; min-width: 0; gap: 3px; } .kasir-printer-discovery-list small { color: var(--kasir-muted); font-size: 11px; } .kasir-shift-print-heading { display: flex; width: 100%; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding-top: 12px; border-top: 1px solid var(--kasir-border); } .kasir-shift-print-heading h4, .kasir-shift-print-heading p { width: auto; margin: 0; } .kasir-shift-print-heading p { margin-top: 4px; color: var(--kasir-muted); font-size: 12px; } .kasir-shift-print-toggles, .kasir-shift-print-fields { display: flex; flex-wrap: wrap; gap: 8px; } .kasir-shift-print-toggles button.active { border-color: var(--kasir-primary); background: var(--kasir-primary); color: #fff; } .kasir-shift-print-content { display: grid; max-height: min(72vh, 760px); gap: 12px; overflow-y: auto; overscroll-behavior: contain; padding: 0 4px 8px 0; } .kasir-shift-print-fields label { width: min(100%, 220px); } .kasir-shift-print-fields select, .kasir-shift-print-fields input { box-sizing: border-box; width: 100%; min-height: 38px; padding: 7px 10px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; color: var(--kasir-ink); font: inherit; } .kasir-printer-delay-type { display: grid; gap: 8px; padding: 12px; border: 1px solid var(--kasir-border); border-radius: 9px; background: #fff; } .kasir-shift-preview-section { display: grid; width: 100%; gap: 10px; margin-top: 8px; padding-top: 14px; border-top: 1px solid var(--kasir-border); } .kasir-shift-preview-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; } .kasir-shift-preview-heading h4, .kasir-shift-preview-heading p { margin: 0; } .kasir-shift-preview-heading p { margin-top: 4px; color: var(--kasir-muted); font-size: 12px; } .kasir-shift-preview-heading button { flex: 0 0 auto; } .kasir-shift-preview-error { margin: 0; color: #a33 !important; } .kasir-open-orders-dialog { width: min(100%, 560px); max-height: 90vh; overflow-y: auto; } .kasir-open-orders-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; } .kasir-open-orders-heading h2, .kasir-open-orders-heading p { margin: 0; } .kasir-open-orders-heading p { margin-top: 5px; } .kasir-open-orders-heading button { width: 34px; height: 34px; border: 1px solid var(--kasir-border); border-radius: 50%; background: #fff; cursor: pointer; font-size: 20px; } .kasir-open-orders-primary-actions { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; } .kasir-new-order { min-height: 40px; padding: 9px 13px; border: 1px solid var(--kasir-border); border-radius: 22px; background: #fff; color: var(--kasir-primary-dark); cursor: pointer; font-weight: 700; } .kasir-new-order:hover:not(:disabled) { background: var(--kasir-soft); } .kasir-new-order:disabled { cursor: not-allowed; opacity: .55; } .kasir-open-order { display: grid; gap: 10px; padding: 12px; border: 1px solid var(--kasir-border); border-radius: 9px; } .kasir-open-order > div:first-child { display: grid; gap: 4px; } .kasir-open-order small { color: var(--kasir-muted); } .kasir-open-order-actions { display: flex; flex-wrap: wrap; gap: 6px; } .kasir-open-order-actions button { min-height: 32px; padding: 6px 9px; border: 1px solid var(--kasir-border); border-radius: 7px; background: #fff; color: var(--kasir-ink); cursor: pointer; font-weight: 700; } .kasir-crew-print { display: none; } .kasir-crew-print-copy { width: 72mm; padding: 3mm; color: #111; background: #fff; font: 10pt/1.35 Arial, sans-serif; } .kasir-crew-print-brand { display: grid; justify-items: center; gap: 2px; margin-bottom: 5px; text-align: center; } .kasir-crew-print-brand img { width: 18mm; height: 12mm; object-fit: contain; } .kasir-crew-print-brand strong { font-size: 9pt; } .kasir-crew-print-copy h1 { margin: 0 0 6px; font-size: 14pt; text-align: center; } .kasir-crew-print-group h2 { margin: 8px 0 4px; font-size: 10pt; } .kasir-crew-print-group + .kasir-crew-print-group { margin-top: 12px; } .kasir-crew-print-meta { display: grid; gap: 3px; margin: 3px 0; font-size: 9pt; } .kasir-crew-print-meta > div { display: flex; justify-content: space-between; gap: 10px; } .kasir-crew-print-meta dd { margin: 0; text-align: right; } .kasir-crew-print-copy p { display: block; margin: 3px 0; font-size: 9pt; } .kasir-crew-print-item { display: grid; gap: 3px; margin: 8px 0; } .kasir-crew-print-item small { white-space: pre-wrap; } .kasir-crew-print-item-line { display: flex; justify-content: space-between; gap: 10px; } .kasir-crew-print-item-line strong:first-child { overflow-wrap: anywhere; } .kasir-crew-print-footer { margin-top: 32px !important; font-weight: 700; text-align: center; } .kasir-crew-print-items { display: block; } .kasir-crew-print-custom-text { margin-top: 8px !important; text-align: center; white-space: pre-wrap; overflow-wrap: anywhere; } .kasir-customization-overlay { --kasir-primary: #16735f; --kasir-primary-dark: #105d4d; --kasir-border: #dfe7e6; --kasir-ink: #172a33; --kasir-muted: #6b7b82; position: fixed; z-index: 1000; inset: 0; display: grid; place-items: center; padding: 16px; background: rgba(15, 30, 27, .48); } .kasir-customization-dialog { display: grid; width: min(100%, 380px); gap: 12px; padding: 20px; border-radius: 14px; background: #fff; box-shadow: 0 20px 60px rgba(0, 0, 0, .2); } .kasir-variant-list { display: grid; width: 100%; min-width: 0; grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr)); max-height: min(62vh, 520px); gap: 12px; overflow-x: hidden; overflow-y: auto; padding: 3px; } .kasir-variant-group-dialog { width: min(100%, 760px); max-height: 90vh; overflow-y: auto; } .kasir-variant-product { width: 100%; min-width: 0; min-height: 180px; aspect-ratio: auto; } .kasir-variant-product .kasir-product-info { min-width: 0; gap: 5px; padding: 10px; overflow-wrap: anywhere; } .kasir-variant-product .kasir-product-info h3 { font-size: 13px; } .kasir-variant-product .kasir-product-info p, .kasir-variant-product .kasir-product-info small { font-size: 11px; } .kasir-variant-product .kasir-variant-stock { font-size: 11px; line-height: 1.2; } .kasir-variant-product .kasir-product-stock-status { max-width: calc(100% - 16px); white-space: normal; text-align: center; } .kasir-variant-product:disabled { cursor: not-allowed; opacity: .65; } .kasir-variant-group-cancel { width: 100%; min-height: 42px; padding: 10px 14px; border: 1px solid var(--kasir-border); border-radius: 10px; background: #f8faf9; color: var(--kasir-ink); cursor: pointer; font: inherit; font-weight: 700; transition: background .15s ease, border-color .15s ease; } .kasir-variant-group-cancel:hover { border-color: var(--kasir-primary); background: #edf6f3; } .kasir-variant-group-cancel:focus-visible { outline: 3px solid rgb(22 115 95 / 25%); outline-offset: 2px; } .kasir-popup-enter-active, .kasir-popup-leave-active { transition: opacity .18s ease; } .kasir-popup-enter-active .kasir-customization-dialog, .kasir-popup-leave-active .kasir-customization-dialog { transition: opacity .18s ease, transform .18s cubic-bezier(.2, .8, .2, 1); } .kasir-popup-enter-from, .kasir-popup-leave-to { opacity: 0; } .kasir-popup-enter-from .kasir-customization-dialog, .kasir-popup-leave-to .kasir-customization-dialog { opacity: 0; transform: translateY(12px) scale(.96); } .kasir-customization-dialog h2, .kasir-customization-dialog p { margin: 0; } .kasir-customization-dialog h2 { font-size: 18px; } .kasir-customization-dialog p { color: var(--kasir-muted); font-size: 13px; } .kasir-customization-choice-group { display: grid; min-width: 0; gap: 8px; margin: 0; padding: 0; border: 0; } .kasir-customization-choice-group legend { margin-bottom: 2px; padding: 0; font-size: 13px; font-weight: 700; } .kasir-customization-modifier-section { display: grid; min-width: 0; gap: 8px; margin: 0; padding: 10px 0 0; border: 0; border-top: 1px solid var(--kasir-border); } .kasir-customization-modifier-section legend { padding: 0; font-size: 13px; font-weight: 700; } .kasir-customization-modifier-group { display: grid; gap: 8px; } .kasir-customization-option { display: flex; min-height: 48px; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--kasir-border); border-radius: 9px; background: #fff; color: var(--kasir-ink); cursor: pointer; font-size: 14px; font-weight: 700; transition: background .15s ease, border-color .15s ease; } .kasir-customization-option.selected { border-color: var(--kasir-primary); background: #e8f4f0; color: var(--kasir-primary-dark); } .kasir-customization-option input { box-sizing: border-box; display: grid; width: 20px; min-width: 20px; height: 20px; min-height: 20px; flex: 0 0 20px; padding: 0; place-content: center; appearance: none; margin: 0; border: 2px solid #aebbb8; border-radius: 4px; background: #fff; cursor: pointer; } .kasir-customization-option input:checked { border-color: var(--kasir-primary); background: var(--kasir-primary); } .kasir-customization-option input:checked::after { content: "✓"; color: #fff; font-size: 14px; font-weight: 900; line-height: 1; } .kasir-customization-option input:focus-visible { outline: 3px solid rgb(22 115 95 / 25%); outline-offset: 2px; } .kasir-customization-option span { flex: 1; } .kasir-customization-note { display: grid; gap: 6px; font-size: 13px; font-weight: 700; } .kasir-customization-note input, .kasir-customization-note select { width: 100%; min-height: 40px; padding: 9px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #fff; font: inherit; font-weight: 400; } .kasir-customization-note textarea { width: 100%; resize: vertical; padding: 9px; border: 1px solid var(--kasir-border); border-radius: 8px; font: inherit; } .kasir-choice-error { color: #b42318 !important; } .kasir-customer-order-types { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; } .kasir-customer-order-types button { min-height: 42px; padding: 9px; border: 1px solid var(--kasir-border); border-radius: 9px; background: #fff; color: var(--kasir-ink); cursor: pointer; font: inherit; font-weight: 700; } .kasir-customer-order-types button.active { border-color: var(--kasir-primary); background: var(--kasir-primary); color: #fff; } .kasir-customization-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; } .kasir-customization-actions button { min-height: 38px; padding: 8px 14px; border: 1px solid var(--kasir-border); border-radius: 20px; background: #fff; color: var(--kasir-ink); font-weight: 700; } .kasir-customization-actions button:disabled { cursor: not-allowed; opacity: .55; } .kasir-customization-actions .kasir-checkout { border: 0; background: var(--kasir-primary); color: #fff; } .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }  @media (prefers-reduced-motion: reduce) {   .kasir-popup-enter-active,   .kasir-popup-leave-active,   .kasir-popup-enter-active .kasir-customization-dialog,   .kasir-popup-leave-active .kasir-customization-dialog {     transition-duration: .01ms;   } }  @media (max-width: 900px) {   .kasir-layout { grid-template-columns: minmax(0, 1fr); }   .kasir-cart { min-height: 320px; } }  @media (min-width: 761px) {   .kasir-page.kasir-menu-view {     display: grid;     grid-template-columns: 92px minmax(0, 1fr);     height: 100vh;     height: 100dvh;     min-height: 0;     overflow: hidden;   }    .kasir-page.kasir-payment-view {     display: grid;     grid-template-columns: 92px minmax(0, 1fr);     height: 100vh;     height: 100dvh;     min-height: 0;     overflow: hidden;   }    .kasir-page.kasir-menu-view .kasir-sidebar,   .kasir-page.kasir-payment-view .kasir-sidebar {     min-height: 0;   }    .kasir-page.kasir-menu-view .kasir-main-content,   .kasir-page.kasir-payment-view .kasir-main-content {     min-height: 0;     overflow: hidden;   }    .kasir-page.kasir-menu-view .kasir-main-content {     padding-left: 8px;     padding-right: 8px;   }    .kasir-page.kasir-payment-view .kasir-payment-layout {     flex: 1 1 auto;   }    .kasir-page.kasir-menu-view .kasir-layout {     flex: 1 1 auto;     min-height: 0;     grid-template-columns: minmax(0, 1fr) clamp(330px, 35vw, 390px);   }    .kasir-page.kasir-menu-view .kasir-menu {     display: flex;     min-height: 0;     flex-direction: column;   }    .kasir-page.kasir-menu-view .kasir-search,   .kasir-page.kasir-menu-view .kasir-categories,   .kasir-page.kasir-menu-view .kasir-menu-title {     flex: 0 0 auto;   }    .kasir-page.kasir-menu-view .kasir-products {     min-height: 0;     flex: 1 1 auto;     align-content: start;     overflow-y: auto;     overscroll-behavior: contain;   }    .kasir-page.kasir-menu-view .kasir-cart {     min-height: 0;     overflow: hidden;   }    .kasir-page.kasir-menu-view .kasir-cart-items {     min-height: 110px;     flex: 1 1 0;     overflow-y: auto;     overscroll-behavior: contain;   } }  @media (min-width: 761px) and (max-width: 1300px) {   .kasir-page.kasir-menu-view .kasir-layout {     grid-template-columns: minmax(0, 1fr) clamp(300px, 26vw, 340px);     gap: 8px;   }    .kasir-page.kasir-menu-view .kasir-menu,   .kasir-page.kasir-menu-view .kasir-cart {     padding: 10px;   }    .kasir-page.kasir-menu-view .kasir-reservation-context {     gap: 3px;     margin-bottom: 8px;     padding: 8px 10px;     font-size: 11px;   }    .kasir-page.kasir-menu-view .kasir-summary {     max-height: 45%;     margin-top: 8px;     padding: 10px;   }    .kasir-page.kasir-menu-view .kasir-summary-row {     margin-bottom: 8px;     font-size: 12px;   }    .kasir-page.kasir-menu-view .kasir-summary-row.total {     margin-bottom: 10px;     padding-top: 9px;   }    .kasir-page.kasir-menu-view .kasir-cart-items {     min-height: 110px;   }    .kasir-page.kasir-menu-view .kasir-products {     grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));     column-gap: 14px;     row-gap: 24px;   }    .kasir-page.kasir-menu-view .kasir-product {     min-height: 160px;   }    .kasir-page.kasir-menu-view .kasir-product-info {     gap: 4px;     padding: 8px;   }    .kasir-page.kasir-menu-view .kasir-product-info h3 {     font-size: 12px;   }    .kasir-page.kasir-menu-view .kasir-product-info p,   .kasir-page.kasir-menu-view .kasir-product-info small {     font-size: 10px;     line-height: 1.2;   }    .kasir-page.kasir-menu-view .kasir-product-info strong {     font-size: 11px;   } }  @media (min-width: 1050px) {   .kasir-page.kasir-menu-view .kasir-products {     grid-template-columns: repeat(4, minmax(0, 1fr));   } }  @media (min-width: 1050px) and (max-width: 1400px) {   .kasir-page.kasir-menu-view .kasir-products {     grid-template-columns: repeat(4, minmax(0, 1fr));     column-gap: 18px;     row-gap: 24px;     justify-content: stretch;   }    .kasir-page.kasir-menu-view .kasir-product {     min-height: 0;     aspect-ratio: 1.2;   } }  @media (prefers-reduced-motion: reduce) {   .kasir-summary-toggle-caret, .kasir-summary-breakdown { transition: none; } }  @media (min-width: 761px) and (max-width: 900px) {   .kasir-page.kasir-menu-view {     height: auto;     min-height: 100vh;     min-height: 100dvh;     overflow: visible;   }    .kasir-page.kasir-menu-view .kasir-main-content {     min-height: 0;     overflow: visible;   }    .kasir-page.kasir-menu-view .kasir-layout {     flex: 0 0 auto;     grid-template-columns: minmax(0, 1fr);   }    .kasir-page.kasir-menu-view .kasir-products {     min-width: 0;     width: 100%;     grid-template-columns: repeat(4, minmax(0, 1fr));     column-gap: 18px;     row-gap: 24px;   }    .kasir-page.kasir-menu-view .kasir-product {     min-height: 0;     aspect-ratio: 1;   } }  @media (max-width: 760px) {   .kasir-page { grid-template-columns: 76px minmax(0, 1fr); }   .kasir-sidebar { gap: 10px; padding: 12px 7px; }   .kasir-sidebar-logo { width: 58px; height: 52px; }   .kasir-sidebar-nav { gap: 7px; }   .kasir-sidebar-link { min-height: 56px; font-size: 9px; }   .kasir-sidebar-icon { font-size: 17px; }   .kasir-sidebar-end-shift { min-height: 50px; font-size: 9px; }   .kasir-main-content { padding: 10px; } }  @media (max-width: 600px) {   .kasir-printer-settings-overlay { padding: 8px; }   .kasir-printer-settings-dialog { gap: 12px; padding: 14px; }   .kasir-printer-settings-content { grid-template-columns: minmax(0, 1fr); gap: 14px; }   .kasir-offline-notice { align-items: stretch; flex-direction: column; }   .kasir-offline-notice button { width: 100%; }   .kasir-subheading { align-items: flex-start; flex-direction: column; }   .kasir-logout { min-height: 32px; padding: 5px 9px; }   .kasir-menu, .kasir-cart, .kasir-orders { padding: 13px; }   .kasir-products { grid-template-columns: repeat(2, minmax(0, 1fr)); } }  @media (max-width: 420px) {   .kasir-page { grid-template-columns: 58px minmax(0, 1fr); }   .kasir-sidebar { gap: 8px; padding: 10px 4px; }   .kasir-sidebar-logo { width: 48px; height: 44px; }   .kasir-sidebar-link { min-height: 48px; padding: 4px 1px; }   .kasir-sidebar-link > span:last-child { display: none; }   .kasir-sidebar-end-shift { min-height: 44px; padding: 4px 1px; font-size: 8px; }   .kasir-main-content { padding: 8px; } }  @media print {   @page { margin: 4mm; }    :global(body.kasir-crew-printing *) {     visibility: hidden !important;   }    :global(body.kasir-crew-printing .kasir-crew-print),   :global(body.kasir-crew-printing .kasir-crew-print *) {     visibility: visible !important;   }    :global(body.kasir-crew-printing .kasir-crew-print) {     position: absolute;     top: 0;     left: 0;     display: block;     width: 72mm;     background: #fff;   }    .kasir-crew-print-copy { display: flex; flex-direction: column; page-break-after: always; }   .kasir-crew-print-copy:last-child { page-break-after: auto; } } .kasir-printer-actions { display: flex; align-items: center; gap: 7px; } .kasir-setting-card .kasir-printer-connected article button.kasir-printer-remove { border-color: #fecaca; background: #fff1f2; color: #b91c1c; font-size: 20px; } </style>

<style scoped>
.kasir-customization-overlay:has(.kasir-open-orders-dialog) {
  background: color-mix(in srgb, var(--kasir-ink, #172a33) 58%, transparent);
  backdrop-filter: blur(2px);
}

.kasir-open-orders-dialog {
  width: min(calc(100% - 32px), 920px);
  max-height: min(88vh, 760px);
  gap: 14px;
  padding: 26px 28px 22px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, .72);
  border-radius: 28px;
  background: #f9f7f3;
  box-shadow: 0 24px 80px rgba(23, 42, 51, .28);
  grid-template-rows: auto auto minmax(0, 1fr) auto;
}

.kasir-open-orders-heading {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) 34px;
  align-items: center;
  gap: 14px;
  padding: 0 0 18px;
  border-bottom: 1px solid #ddd9d2;
}

.kasir-open-orders-heading-icon {
  display: grid;
  width: 52px;
  height: 52px;
  place-items: center;
  border-radius: 15px;
  background: color-mix(in srgb, var(--kasir-primary, #16735f) 78%, #fff);
  color: #fff;
}

.kasir-open-orders-heading h2 {
  margin: 0;
  color: var(--kasir-ink, #172a33);
  font-size: 21px;
  line-height: 1.15;
}

.kasir-open-orders-heading p {
  margin: 5px 0 0;
  color: #766f67;
  font-size: 13px;
}

.kasir-open-orders-heading button {
  width: 34px;
  height: 34px;
  border: 0;
  background: transparent;
  color: #766f67;
  cursor: pointer;
  font-size: 28px;
  line-height: 1;
}

.kasir-open-orders-save {
  justify-self: start;
  min-height: 36px;
  padding: 8px 12px;
  border: 1px solid color-mix(in srgb, var(--kasir-primary, #16735f) 35%, #fff);
  border-radius: 18px;
  background: color-mix(in srgb, var(--kasir-primary, #16735f) 10%, #fff);
  color: var(--kasir-primary-dark, #105d4d);
  cursor: pointer;
  font: inherit;
  font-size: 12px;
  font-weight: 800;
}

.kasir-open-orders-save:disabled {
  cursor: not-allowed;
  opacity: .55;
}

.kasir-open-orders-list {
  min-height: 0;
  overflow-y: auto;
  padding: 2px 6px 2px 2px;
}

.kasir-open-order {
  display: grid;
  gap: 16px;
  margin-bottom: 14px;
  padding: 20px 22px 18px;
  border: 1px solid #dedbd5;
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 4px 16px rgba(23, 42, 51, .04);
}

.kasir-open-order:last-child {
  margin-bottom: 0;
}

.kasir-open-order-topline {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}

.kasir-open-order-number,
.kasir-open-order-type {
  min-height: 28px;
  display: inline-flex;
  align-items: center;
  padding: 5px 10px;
  border: 1px solid #ded8cb;
  border-radius: 9px;
  background: #fffdf8;
  color: #6a604f;
  font-size: 12px;
  font-weight: 800;
}

.kasir-open-order-type {
  background: #f3eee4;
  color: #736249;
}

.kasir-open-order-clock {
  justify-self: end;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #7a746d;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.kasir-open-order-customer {
  color: var(--kasir-ink, #172a33);
  font-size: 15px;
}

.kasir-open-order-items {
  display: grid;
  gap: 10px;
  min-height: 62px;
  padding: 16px 0;
  border-top: 1px dashed #d5d0c8;
  border-bottom: 1px dashed #d5d0c8;
}

.kasir-open-order-items > div {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 12px;
  color: #2f2d29;
  font-size: 14px;
}

.kasir-open-order-items strong {
  color: #9c3f3a;
  font-variant-numeric: tabular-nums;
}

.kasir-open-order-total {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 12px;
  color: var(--kasir-ink, #172a33);
  font-size: 16px;
  font-weight: 800;
}

.kasir-open-order-total strong {
  font-size: 20px;
  font-variant-numeric: tabular-nums;
}

.kasir-open-order-actions {
  display: grid;
  grid-template-columns: auto auto minmax(180px, 1fr);
  gap: 8px;
}

.kasir-open-order-actions button,
.kasir-open-orders-footer button {
  min-height: 42px;
  padding: 9px 15px;
  border-radius: 12px;
  cursor: pointer;
  font: inherit;
  font-weight: 800;
}

.kasir-open-order-actions button.cancel {
  border: 1px solid #edc8c5;
  background: #fff;
  color: #a83b35;
}

.kasir-open-order-actions .kasir-open-order-open-bill {
  border: 1px solid #d8d3c9;
  background: #fff;
  color: var(--kasir-primary-dark, #105d4d);
}

.kasir-open-order-actions .kasir-open-order-resume {
  border: 0;
  background: var(--kasir-primary, #16735f);
  color: #fff;
}

.kasir-open-order-actions .kasir-open-order-resume:hover {
  background: var(--kasir-primary-dark, #105d4d);
}

.kasir-open-orders-footer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  padding-top: 14px;
  border-top: 1px solid #dedbd5;
}

.kasir-open-orders-footer .kasir-new-order {
  justify-self: start;
  min-width: 260px;
  border: 2px solid var(--kasir-primary-dark, #105d4d);
  background: var(--kasir-primary, #16735f);
  color: #fff;
  border-radius: 14px;
}

.kasir-open-orders-footer .kasir-new-order:hover:not(:disabled),
.kasir-open-orders-footer .kasir-new-order:active:not(:disabled),
.kasir-open-orders-footer .kasir-new-order:focus-visible {
  border: 2px solid #0d594a;
  background: var(--kasir-primary-dark, #105d4d);
  color: #fff;
  box-shadow: 0 5px 14px rgb(20 118 95 / 24%);
  opacity: 1;
  transform: none;
}

.kasir-open-orders-footer .kasir-open-orders-close {
  border: 1px solid #d8d3c9;
  background: #fff;
  color: var(--kasir-ink, #172a33);
  border-radius: 14px;
}

@media (max-width: 640px) {
  .kasir-open-orders-dialog {
    width: calc(100% - 20px);
    max-height: 92vh;
    padding: 18px 16px 16px;
    border-radius: 22px;
  }

  .kasir-open-orders-heading {
    grid-template-columns: 44px minmax(0, 1fr) 34px;
    gap: 10px;
  }

  .kasir-open-orders-heading-icon {
    width: 44px;
    height: 44px;
  }

  .kasir-open-order {
    padding: 16px;
  }

  .kasir-open-order-topline {
    grid-template-columns: auto minmax(0, 1fr);
  }

  .kasir-open-order-clock {
    grid-column: 1 / -1;
    justify-self: start;
  }

  .kasir-open-order-actions {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .kasir-open-order-actions .kasir-open-order-resume {
    grid-column: 1 / -1;
  }

  .kasir-open-orders-footer {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .kasir-open-orders-footer .kasir-new-order {
    min-width: 0;
  }
}

  .kasir-printer-settings-dialog {
    display: flex;
    width: min(100%, 1240px);
    height: min(92vh, 900px);
    max-height: 92vh;
    flex-direction: column;
    gap: 0;
    overflow: hidden;
    padding: 0;
    border: 1px solid #e0e8e3;
    border-radius: 18px;
    background: #f7faf8;
  }

  .kasir-printer-settings-heading {
    flex: 0 0 auto;
    align-items: center;
    padding: 20px 26px 16px;
    border-bottom: 1px solid #e7ede9;
    background: #fff;
  }

  .kasir-printer-settings-heading h2 {
    color: #18372b;
    font-size: 20px;
    font-weight: 800;
  }

  .kasir-printer-settings-heading p {
    margin-top: 6px;
    font-size: 13px;
  }

  .kasir-printer-settings-heading button {
    flex: 0 0 auto;
    border-radius: 9px;
    background: #f7faf8;
    font-size: 22px;
  }

  .kasir-printer-settings-tabs {
    display: flex;
    flex: 0 0 auto;
    gap: 8px;
    overflow-x: auto;
    padding: 0 26px;
    border-bottom: 1px solid #e1e9e4;
    background: #fff;
  }

  .kasir-printer-settings-tabs button {
    position: relative;
    min-height: 52px;
    flex: 0 0 auto;
    padding: 0 14px;
    border: 0;
    border-bottom: 3px solid transparent;
    background: transparent;
    color: #718078;
    cursor: pointer;
    font: inherit;
    font-size: 13px;
    font-weight: 700;
    white-space: nowrap;
  }

  .kasir-printer-settings-tabs button.active {
    color: #12684f;
  }

  .kasir-printer-settings-tabs button.active::after {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    height: 3px;
    border-radius: 999px;
    background: #168265;
    content: "";
  }

  .kasir-printer-settings-tabs button:focus-visible,
  .kasir-printer-settings-heading button:focus-visible,
  .kasir-printer-settings-actions button:focus-visible {
    outline: 3px solid rgb(22 130 101 / 24%);
    outline-offset: 2px;
  }

  .kasir-printer-output-section,
  .kasir-printer-reports-panel,
  .kasir-printer-delay-section {
    box-sizing: border-box;
    min-height: 0;
    flex: 1 1 auto;
    overflow-y: auto;
    align-content: start;
    gap: 18px;
    padding: 20px 26px;
    border: 0;
    border-radius: 0;
    background: #f7faf8;
  }

  .kasir-printer-section-heading {
    gap: 5px;
    padding: 0 0 14px;
    border-bottom: 1px solid #e2eae5;
  }

  .kasir-printer-section-heading h3 {
    color: #19392c;
    font-size: 17px;
    font-weight: 800;
  }

  .kasir-printer-section-heading p {
    font-size: 12px;
  }

  .kasir-printer-settings-content {
    grid-template-columns: minmax(0, 1.25fr) minmax(260px, .75fr);
    align-items: start;
    gap: 20px;
  }

  .kasir-printer-settings-fields {
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 14px 12px;
    padding: 18px;
    border: 1px solid #e2eae5;
    border-radius: 14px;
    background: #fff;
  }

  .kasir-printer-settings-fields > label:nth-child(1),
  .kasir-printer-settings-fields > label:nth-child(2) {
    grid-column: span 3;
  }

  .kasir-printer-setting-field {
    grid-column: span 2;
    min-width: 0;
  }

  .kasir-printer-settings-fields label,
  .kasir-printer-setting-field > label {
    color: #55675e;
    font-size: 12px;
  }

  .kasir-printer-settings-fields input,
  .kasir-printer-settings-fields select {
    min-height: 42px;
    border-color: #dce6df;
    border-radius: 9px;
    background-color: #fff;
  }

  .kasir-printer-copy-formats {
    grid-column: 1 / -1;
    gap: 12px;
    margin-top: 2px;
    padding-top: 16px;
    border-top-color: #e5ece7;
  }

  .kasir-printer-copy-formats h3 {
    color: #203b30;
    font-size: 14px;
  }

  .kasir-crew-copy-groups {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin: 0;
    padding: 9px 14px;
    border: 1px solid #dce5ef;
    border-radius: 14px;
    background: #fff;
    transition: background-color .15s ease, border-color .15s ease;
  }

  .kasir-crew-copy-groups-title {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 0;
    color: #334155;
    font-size: 12px;
    font-weight: 800;
  }

  .kasir-crew-copy-groups-options {
    display: flex;
    min-width: 0;
    flex: 0 1 auto;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }

  .kasir-crew-copy-groups-number {
    display: grid;
    width: 28px;
    height: 28px;
    flex: 0 0 auto;
    place-items: center;
    border: 1px solid #cbd5e1;
    border-radius: 8px;
    background: #fff;
    color: #475569;
  }

  .kasir-crew-copy-groups label {
    position: relative;
    display: block;
    min-width: 0;
    cursor: pointer;
  }

  .kasir-crew-copy-groups input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
  }

  .kasir-crew-copy-groups label span {
    display: inline-flex;
    min-width: 102px;
    min-height: 36px;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 6px 12px;
    border: 1px solid #cbd5e1;
    border-radius: 999px;
    background: #fff;
    color: #475569;
    font-size: 12px;
    font-weight: 700;
    text-align: center;
    transition: background-color .15s ease, border-color .15s ease, color .15s ease;
  }

  .kasir-crew-copy-groups label span svg {
    width: 14px;
    height: 14px;
    flex: 0 0 auto;
    stroke-width: 2;
  }

  .kasir-crew-copy-groups label.active span {
    border-color: #059669;
    background: #059669;
    color: #fff;
  }

  .kasir-crew-copy-groups input:focus-visible + span {
    outline: 3px solid rgb(22 130 101 / 24%);
    outline-offset: 2px;
  }

  .kasir-printer-settings-preview {
    padding: 16px;
    border: 1px solid #e2eae5;
    border-radius: 14px;
    background: #fff;
  }

  .kasir-printer-settings-preview h3 {
    margin-bottom: 14px;
    color: #203b30;
    font-size: 14px;
    font-weight: 800;
  }

  .kasir-printer-settings-preview .kasir-printer-preview-paper {
    max-height: 560px;
    overflow-y: auto;
    padding-bottom: 8px;
    border: 1px solid #e5e9e6;
    border-radius: 8px;
    box-shadow: 0 6px 18px rgb(31 58 44 / 9%);
  }

  .kasir-printer-preview-paper.kasir-printer-customer-preview-paper {
    padding-bottom: 16px;
  }

  .kasir-printer-report-previews :deep(.kasir-refund-receipt-preview) {
    padding-bottom: 16px;
  }

  .kasir-crew-print .kasir-crew-print-copy {
    padding-bottom: 1.5mm;
  }

  .kasir-printer-reports-panel,
  .kasir-printer-delay-section {
    display: grid;
  }

  .kasir-printer-shift-section,
  .kasir-printer-delay-type {
    display: grid;
    gap: 14px;
    padding: 18px;
    border: 1px solid #e2eae5;
    border-radius: 14px;
    background: #fff;
  }

  .kasir-printer-settings-actions {
    flex: 0 0 auto;
    gap: 10px;
    margin: 0;
    padding: 14px 26px;
    border-top: 1px solid #e3ebe6;
    background: #fff;
  }

  .kasir-printer-settings-actions button {
    min-width: 110px;
    border-radius: 9px;
  }

  @media (max-width: 900px) {
    .kasir-printer-settings-content {
      grid-template-columns: minmax(0, 1fr);
    }

    .kasir-printer-settings-fields {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }

  }

  @media (max-width: 600px) {
    .kasir-printer-settings-overlay {
      padding: 0;
    }

    .kasir-printer-settings-dialog {
      width: 100%;
      height: 100vh;
      max-height: 100vh;
      border: 0;
      border-radius: 0;
    }

    .kasir-printer-settings-heading {
      padding: 16px;
    }

    .kasir-printer-settings-tabs {
      gap: 0;
      padding: 0 12px;
    }

    .kasir-printer-settings-tabs button {
      padding: 0 10px;
      font-size: 12px;
    }

    .kasir-printer-output-section,
    .kasir-printer-reports-panel,
    .kasir-printer-delay-section {
      padding: 16px;
    }

    .kasir-printer-settings-fields {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      padding: 14px;
    }

    .kasir-crew-copy-groups label span {
      min-width: 0;
      padding: 6px 8px;
    }

    .kasir-printer-settings-fields > label:nth-child(1),
    .kasir-printer-settings-fields > label:nth-child(2) {
      grid-column: span 1;
    }

    .kasir-printer-setting-field {
      grid-column: span 1;
    }

    .kasir-printer-settings-actions {
      padding: 12px 16px;
    }

    .kasir-printer-settings-actions button {
      flex: 1;
    }
  }

  .kasir-printer-settings-dialog {
    border-width: 2px;
  }

  .kasir-printer-settings-heading,
  .kasir-printer-settings-tabs,
  .kasir-printer-section-heading {
    border-bottom-width: 2px;
  }

  .kasir-printer-settings-heading button,
  .kasir-printer-settings-actions button,
  .kasir-printer-settings-fields input:not([type="checkbox"]),
  .kasir-printer-settings-fields select,
  .kasir-crew-copy-groups,
  .kasir-crew-copy-groups label span,
  .kasir-printer-settings-fields,
  .kasir-printer-settings-preview,
  .kasir-printer-settings-preview .kasir-printer-preview-paper,
  .kasir-printer-shift-section,
  .kasir-printer-delay-type,
  .kasir-printer-settings-dialog .kasir-shift-print-fields select,
  .kasir-printer-settings-dialog .kasir-shift-print-toggles button {
    border-width: 2px;
  }

  .kasir-printer-settings-tabs button.active {
    border-bottom-width: 4px;
  }

  .kasir-printer-settings-actions {
    border-top-width: 2px;
  }

  .kasir-printer-settings-dialog :deep(.printer-settings-select-trigger),
  .kasir-printer-settings-dialog :deep(.printer-settings-select-menu) {
    border-width: 2px;
  }

  .kasir-printer-settings-dialog :deep(.printer-settings-select-chevron) {
    border-width: 2px;
  }

  .kasir-printer-output-section {
    display: flex;
    flex-direction: column;
    overflow-x: hidden;
    overflow-y: auto;
  }

  .kasir-printer-settings-content {
    min-height: auto;
    flex: 0 0 auto;
    grid-template-rows: auto;
    overflow: visible;
    align-items: start;
  }

  .kasir-printer-config-column {
    display: flex;
    min-width: 0;
    min-height: 0;
    max-height: none;
    flex-direction: column;
    gap: 14px;
    overflow: visible;
  }

  .kasir-printer-config-column .kasir-printer-section-heading {
    position: static;
    flex: 0 0 auto;
    background: #f7faf8;
  }

  .kasir-printer-settings-fields {
    max-height: none;
    flex: 0 0 auto;
    overflow: visible;
    align-content: start;
  }

  .kasir-printer-settings-preview {
    position: sticky;
    top: 0;
    display: flex;
    max-height: calc(92vh - 220px);
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
    align-self: start;
  }

  .kasir-printer-settings-preview h3 {
    margin: 0;
  }

  .kasir-printer-preview-controls {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: 8px;
  }

  .kasir-printer-preview-copy-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .kasir-printer-preview-copy-tabs button {
    min-width: 36px;
    min-height: 34px;
    padding: 4px 7px;
    border: 2px solid #dce6df;
    border-radius: 8px;
    background: #fff;
    color: #54675c;
    cursor: pointer;
    font-size: 12px;
    font-weight: 700;
  }

  .kasir-printer-preview-copy-tabs button.active {
    border-color: #168265;
    background: #e9f6f0;
    color: #11684e;
  }

  .kasir-printer-test-button {
    min-height: 36px;
    justify-self: end;
    padding: 7px 10px;
    border: 2px solid #168265;
    border-radius: 8px;
    background: #168265;
    color: #fff;
    cursor: pointer;
    font: inherit;
    font-size: 12px;
    font-weight: 700;
  }

  .kasir-printer-test-button:disabled {
    border-color: #cbd7d0;
    background: #e8edea;
    color: #819087;
    cursor: not-allowed;
  }

  .kasir-printer-test-message {
    margin: 0;
    color: #12684f;
    font-size: 12px;
    font-weight: 700;
  }

  .kasir-printer-test-message.error {
    color: #b42318;
  }

  .kasir-printer-settings-preview .kasir-printer-preview-paper {
    min-height: 0;
    max-height: min(560px, calc(100vh - 340px));
    flex: 1 1 auto;
  }

  @media (max-width: 900px) {
    .kasir-printer-output-section {
      display: grid;
      overflow-y: auto;
    }

    .kasir-printer-settings-content {
      min-height: auto;
      flex: 0 0 auto;
      grid-template-rows: auto;
      overflow: visible;
    }

    .kasir-printer-config-column {
      max-height: none;
      overflow: visible;
    }

    .kasir-printer-config-column .kasir-printer-section-heading {
      position: static;
    }

    .kasir-printer-settings-fields {
      max-height: none;
      overflow: visible;
    }

    .kasir-printer-settings-preview {
      z-index: 2;
      max-height: none;
      overflow: visible;
      background: #fff;
    }

    .kasir-printer-settings-preview .kasir-printer-preview-paper {
      max-height: min(560px, 60vh);
    }
  }

  .kasir-printer-reports-panel {
    display: block;
    overflow-y: auto;
  }

  .kasir-printer-reports-layout {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(300px, .9fr);
    align-items: start;
    gap: 22px;
  }

  .kasir-printer-report-settings {
    display: grid;
    align-content: start;
    gap: 16px;
  }

  .kasir-printer-report-card {
    display: grid;
    min-width: 0;
    gap: 14px;
    padding: 18px 20px;
    border: 2px solid #dfe7ee;
    border-radius: 16px;
    background: #fff;
  }

  .kasir-printer-report-heading {
    display: grid;
    grid-template-columns: 42px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
  }

  .kasir-printer-report-heading h4,
  .kasir-printer-report-heading p {
    margin: 0;
  }

  .kasir-printer-report-heading h4 {
    color: #172a33;
    font-size: 15px;
    font-weight: 800;
  }

  .kasir-printer-report-heading p {
    margin-top: 3px;
    color: #718078;
    font-size: 12px;
  }

  .kasir-printer-report-icon {
    display: grid;
    width: 40px;
    height: 40px;
    place-items: center;
    border: 2px solid #ffdf89;
    border-radius: 12px;
    background: #fff8e8;
    color: #d97706;
  }

  .kasir-printer-report-icon svg {
    width: 20px;
    height: 20px;
    stroke-width: 2;
  }

  .kasir-printer-report-icon.refund {
    border-color: #ffc4ca;
    background: #fff0f1;
    color: #ef4444;
  }

  .kasir-printer-toggle {
    position: relative;
    display: inline-flex;
    width: 46px;
    height: 26px;
    flex: 0 0 auto;
    align-items: center;
    cursor: pointer;
  }

  .kasir-printer-toggle input {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    opacity: 0;
  }

  .kasir-printer-toggle > span {
    position: relative;
    display: block;
    width: 46px;
    height: 26px;
    border: 2px solid #cbd5e1;
    border-radius: 999px;
    background: #cbd5e1;
    transition: background-color .16s ease, border-color .16s ease;
  }

  .kasir-printer-toggle > span::after {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 1px 3px rgb(15 23 42 / 20%);
    content: "";
    transition: transform .16s ease;
  }

  .kasir-printer-toggle input:checked + span {
    border-color: #059669;
    background: #059669;
  }

  .kasir-printer-toggle input:checked + span::after {
    transform: translateX(20px);
  }

  .kasir-printer-toggle input:focus-visible + span {
    outline: 3px solid rgb(5 150 105 / 24%);
    outline-offset: 2px;
  }

  .kasir-printer-toggle input:disabled + span {
    cursor: not-allowed;
    opacity: .65;
  }

  .kasir-printer-report-card .kasir-shift-preview-error {
    margin: 0;
    padding: 8px 12px;
    border: 2px solid #ffd5dc;
    border-radius: 9px;
    background: #fff1f3;
    color: #e11d48 !important;
    font-size: 11px;
  }

  .kasir-printer-report-previews {
    position: sticky;
    top: 0;
    display: grid;
    min-width: 0;
    max-height: 100%;
    align-content: start;
    gap: 12px;
    overflow-y: auto;
    padding: 16px;
    border: 2px solid #dce5ef;
    border-radius: 16px;
    background: #f1f5f9;
  }

  .kasir-printer-report-preview-heading {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    gap: 10px;
  }

  .kasir-printer-report-previews h4,
  .kasir-printer-report-previews p {
    margin: 0;
  }

  .kasir-printer-report-previews h4 {
    color: #334155;
    font-size: 13px;
    font-weight: 800;
  }

  .kasir-printer-report-previews p {
    margin-top: 3px;
    color: #718096;
    font-size: 11px;
  }

  .kasir-printer-report-preview-type-tabs button {
    flex: 1 1 0;
  }

  .kasir-printer-report-preview-panel {
    display: grid;
    gap: 12px;
  }

  .kasir-printer-report-test-message {
    margin: 0;
    color: #12684f;
    font-size: 12px;
    font-weight: 700;
  }

  .kasir-printer-report-test-message.error {
    color: #b42318;
  }

  @media (max-width: 900px) {
    .kasir-printer-reports-layout {
      grid-template-columns: minmax(0, 1fr);
    }

    .kasir-printer-report-previews {
      position: static;
      max-height: none;
      overflow: visible;
    }

    .kasir-printer-report-preview-heading {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .kasir-printer-output-section {
    overflow-x: hidden;
    overflow-y: auto;
  }

  .kasir-printer-settings-content {
    min-height: auto;
    flex: 0 0 auto;
    grid-template-rows: auto;
    overflow: visible;
    align-items: start;
  }

  .kasir-printer-config-column {
    max-height: calc(100vh - 230px);
  }

  .kasir-printer-settings-preview {
    position: static;
    max-height: none;
    overflow: visible;
  }

  .kasir-printer-settings-preview .kasir-printer-preview-paper {
    max-height: none;
    flex: 0 0 auto;
    overflow: visible;
  }

  .kasir-printer-report-previews {
    position: static;
    max-height: none;
    overflow: visible;
  }

  @media (max-width: 900px) {
    .kasir-printer-config-column {
      max-height: none;
    }
  }
</style>
