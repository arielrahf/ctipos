<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import packageMetadata from "../package.json";
import {
  LayoutDashboard,
  BookOpen,
  Package,
  ShoppingCart,
  History,
  UserRoundCheck,
  Utensils,
  Percent,
  ReceiptText,
  CreditCard,
  CalendarDays,
  FileSpreadsheet,
  Settings,
  Store,
  Bell,
  DollarSign,
  Banknote,
  Calculator,
  Coffee,
  Medal,
  UtensilsCrossed,
  PackageOpen,
  Box,
  Users,
  Crown,
  LogOut,
  UserRound
} from "@lucide/vue";
import { supabase, supabaseConfigMissing } from "./supabase";
import {
  getAttendanceCompletion,
  isAttendanceActive
} from "./domain/attendance.js";
import { requestConfirmation } from "./domain/confirmation.js";
import { formatRupiah, setOutletCurrencyCode } from "./domain/currency.js";
import {
  getLoginSessionTimeRemaining,
  LOGIN_SESSION_WARNING_MS
} from "./domain/loginSession.js";
import {
  language,
  normalizeLanguage,
  setLanguage,
  translate
} from "./domain/language.js";
import { getPageIdFromPath, getPagePath } from "./domain/pageNavigation.js";
import { findScheduleEmployee } from "./domain/scheduleIdentity.js";
import { claimPreparationOrderNotice } from "./domain/preparationOrders.js";
import { getInventoryCatalogManagedAreas } from "./domain/inventoryCatalogPermissions.js";
import {
  filterInventoryItemEntries,
  inventoryMonthStart,
  resolveInventoryPeriodMode
} from "./domain/inventory.js";
import {
  createInventoryRecipeUsageSet,
  isInventoryRecipeUsed
} from "./domain/inventoryRecipeUsage.js";
import { normalizeOutletBranding } from "./domain/outletBranding.js";
import {
  EMPTY_OUTLET_SCHEDULE_SETTINGS,
  isOutletClosedDate,
  loadOutletScheduleSettings,
  normalizeOutletScheduleSettings
} from "./domain/scheduleSettings.js";
import { generateReceiptQrDataUrl } from "./domain/receiptQr.js";
import {
  canOfferWebPush,
  connectPushNotifications,
  disableWebPushNotifications,
  dismissPreparationOrderNotification,
  disconnectPushNotifications,
  enableWebPushNotifications,
  getWebPushPermission,
  initializePushNotificationListeners
} from "./domain/pushNotifications.js";
import { showToast, watchForToast } from "./domain/toast.js";
import { setCashierLandscapeLock } from "./screenOrientation.js";
import ConfirmationHost from "./components/ConfirmationHost.vue";
import ToastHost from "./components/ToastHost.vue";

const ExportPage = defineAsyncComponent(() => import("./components/ExportPage.vue"));
const HistoryPage = defineAsyncComponent(() => import("./components/HistoryPage.vue"));
const InventoryPage = defineAsyncComponent(() => import("./components/InventoryPage.vue"));
const CategoriesPage = defineAsyncComponent(() => import("./components/CategoriesPage.vue"));
const ChargesPage = defineAsyncComponent(() => import("./components/ChargesPage.vue"));
const DiscountPromoPage = defineAsyncComponent(() => import("./components/DiscountPromoPage.vue"));
const PaymentMethodsPage = defineAsyncComponent(() => import("./components/PaymentMethodsPage.vue"));
const RecipesSalesPage = defineAsyncComponent(() => import("./components/RecipesSalesPage.vue"));
const RequestOrderPage = defineAsyncComponent(() => import("./components/RequestOrderPage.vue"));
const SchedulePage = defineAsyncComponent(() => import("./components/SchedulePage.vue"));
const UsersPage = defineAsyncComponent(() => import("./components/UsersPage.vue"));
const AttendancePage = defineAsyncComponent(() => import("./components/AttendancePage.vue"));
const KasirPage = defineAsyncComponent(() => import("./components/KasirPage.vue"));
const BookkeepingPage = defineAsyncComponent(() => import("./components/BookkeepingPage.vue"));
const OutletProfilePage = defineAsyncComponent(() =>
  import("./components/OutletProfilePage.vue")
);
const PreparationOrdersPage = defineAsyncComponent(() =>
  import("./components/PreparationOrdersPage.vue")
);
const ReceiptSettingsPage = defineAsyncComponent(() =>
  import("./components/ReceiptSettingsPage.vue")
);

const settingsPageIds = new Set([
  "categories",
  "catalog",
  "users",
  "outletProfile",
  "receiptSettings",
  "tax",
  "additionalFee",
  "discountPromo",
  "paymentMethods",
  "salesUpload",
  "export"
]);
const managementPageIds = new Set([
  "categories",
  "catalog",
  "users",
  "outletProfile",
  "receiptSettings"
]);
const logoUrl = "/assets/defaultlogo.png";
const loginLogoUrl = "/assets/iconlogo.png";
const appVersion = packageMetadata.version;
const operationalPageIds = new Set([
  "attendance",
  "inventory",
  "requestOrder",
  "recipes",
  "orders",
  "history",
  "schedule",
  "kasir"
]);
const dashboardSalesPeriods = [
  { id: "today", label: "Hari ini" },
  { id: "7days", label: "7 hari" },
  { id: "month", label: "Bulan ini" }
];
const dashboardSalesChartModes = [
  { id: "daily", label: "Harian" },
  { id: "monthly", label: "Bulanan" }
];
const roleLabels = {
  admin: "Admin",
  superadmin: "Superadmin",
  waiter: "Waiter",
  kitchen: "Kitchen",
  barista: "Barista",
  tester: "Testing",
  Kasir: "Kasir"
};
const navigationIconMap = {
  dashboard: LayoutDashboard,
  bookkeeping: BookOpen,
  attendance: UserRoundCheck,
  inventory: Package,
  requestOrder: ShoppingCart,
  history: History,
  recipes: Utensils,
  tax: Percent,
  additionalFee: ReceiptText,
  discountPromo: ReceiptText,
  paymentMethods: CreditCard,
  schedule: CalendarDays,
  export: FileSpreadsheet,
  categories: Settings,
  catalog: PackageOpen,
  users: Users,
  outletProfile: Store,
  receiptSettings: Settings,
  orders: ShoppingCart,
  salesUpload: FileSpreadsheet,
  kasir: CreditCard
};
function navigationIcon(pageId) {
  return navigationIconMap[pageId] || Box;
}

function toggleNavigationDropdown() {
  if (navigationDropdownElement.value?.open) {
    closeNavigationDropdown();
    return;
  }
  if (navigationDropdownElement.value) {
    navigationDropdownElement.value.open = true;
  }
  navigationDropdownOpen.value = true;
  positionNavigationDropdown();
}
const areas = ["waiter", "kitchen", "barista"];
const areaLabels = {
  waiter: "Waiter",
  kitchen: "Kitchen",
  barista: "Barista"
};
const pages = [
  { id: "dashboard", label: "Dashboard" },
  { id: "attendance", label: "Absensi" },
  { id: "inventory", label: "Daily Inventory" },
  { id: "requestOrder", label: "Request Order" },
  { id: "recipes", label: "Resep", roles: ["admin", "tester", "barista", "kitchen"] },
  { id: "orders", label: "Pesanan", roles: ["barista", "kitchen"] },
  { id: "categories", label: "Kelola Kategori", roles: ["admin"] },
  { id: "tax", label: "Tax", roles: ["admin"] },
  { id: "additionalFee", label: "Additional Fee", roles: ["admin"] },
  { id: "discountPromo", label: "Diskon/Promo", roles: ["admin"] },
  { id: "paymentMethods", label: "Payment Methods", roles: ["admin"] },
  { id: "salesUpload", label: "Upload Penjualan", roles: ["tester"] },
  { id: "history", label: "History" },
  { id: "bookkeeping", label: "Pembukuan", roles: ["admin"] },
  { id: "catalog", label: "Kelola Barang", roles: ["admin", "tester", "waiter", "kitchen", "barista"] },
  { id: "users", label: "Kelola Akun", roles: ["admin", "superadmin"] },
  { id: "outletProfile", label: "Kelola Outlet", roles: ["superadmin"] },
  { id: "receiptSettings", label: "Pengaturan Struk", roles: ["superadmin"] },
  { id: "schedule", label: "Jadwal Shift" },
  { id: "export", label: "Export Excel", roles: ["admin", "tester"] },
  { id: "kasir", label: "Kasir", roles: ["Kasir"] }
];
const nonContentPageIds = new Set([
  "login",
  "outletSelection",
  "outletAssignment",
  "outletExpired"
]);
const email = ref("");
const password = ref("");
const showPassword = ref(false);
const rememberMe = ref(false);
const user = ref(null);
const accountMenuElement = ref(null);
const accountMenuOpen = ref(false);
const accountMenuDetailsOpen = ref(false);
const navigationDropdownElement = ref(null);
const navigationDropdownMenuStyle = ref({});
const navigationDropdownOpen = ref(false);
const mobileNavigation = ref(false);
const accountProfileCloseButton = ref(null);
const accountProfileOpen = ref(false);
const languageSaving = ref(false);
const webPushActive = ref(false);
const webPushPending = ref(false);
const activePage = ref("dashboard");
const activePreparationNotice = ref(null);
const seenPreparationNotificationIds = new Set();
const loginPending = ref(false);
const sessionPending = ref(true);
const loginIntroStage = ref("preparing");
const loginSplashLogo = ref(null);
const loginLogoStartOffset = ref(0);
let loginIntroTimer = null;
const pagePending = ref(false);
const loginError = ref("");
const pageError = ref("");

function positionNavigationDropdown() {
  nextTick(() => {
    const dropdown = navigationDropdownElement.value;
    navigationDropdownOpen.value = Boolean(dropdown?.open);
    if (!dropdown?.open) {
      navigationDropdownMenuStyle.value = {};
      return;
    }

    const menu = document.querySelector(".nav-dropdown-menu-teleported");
    let contentHeight = 214;
    if (menu) {
      const hadEnterFrom = menu.classList.contains("nav-dropdown-popup-enter-from");
      const hadEnterTo = menu.classList.contains("nav-dropdown-popup-enter-to");
      menu.classList.remove(
        "nav-dropdown-popup-enter-from",
        "nav-dropdown-popup-enter-to"
      );
      void menu.offsetHeight;
      const buttons = [...menu.querySelectorAll("button")];
      const menuStyle = window.getComputedStyle(menu);
      const buttonHeight = buttons[0]?.getBoundingClientRect().height || 36;
      const rowGap = Number.parseFloat(menuStyle.rowGap) || 0;
      const paddingTop = Number.parseFloat(menuStyle.paddingTop) || 0;
      const paddingBottom = Number.parseFloat(menuStyle.paddingBottom) || 0;
      const borderTop = Number.parseFloat(menuStyle.borderTopWidth) || 0;
      const borderBottom = Number.parseFloat(menuStyle.borderBottomWidth) || 0;
      contentHeight = buttons.length * buttonHeight +
        Math.max(0, buttons.length - 1) * rowGap +
        paddingTop + paddingBottom + borderTop + borderBottom;
      if (hadEnterFrom) menu.classList.add("nav-dropdown-popup-enter-from");
      if (hadEnterTo) menu.classList.add("nav-dropdown-popup-enter-to");
    }
    nextTick(() => {
      document.querySelector(".nav-dropdown-menu-teleported")
        ?.style.setProperty("--nav-dropdown-max-height", `${contentHeight}px`);
    });

    if (!mobileNavigation.value) {
      navigationDropdownMenuStyle.value = {};
      return;
    }

    const summary = dropdown.querySelector("summary");
    if (!summary) return;

    const bounds = summary.getBoundingClientRect();
    const menuWidth = Math.min(220, window.innerWidth - 24);
    const left = Math.max(12, Math.min(bounds.left, window.innerWidth - menuWidth - 12));
    const maxHeight = Math.min(360, window.innerHeight * 0.6);
    const spaceBelow = window.innerHeight - bounds.bottom - 12;
    const top = spaceBelow >= Math.min(maxHeight, 180)
      ? bounds.bottom + 6
      : Math.max(12, bounds.top - maxHeight - 6);

    navigationDropdownMenuStyle.value = {
      left: `${left}px`,
      top: `${top}px`
    };
  });
}

function closeNavigationDropdown() {
  navigationDropdownOpen.value = false;
  if (navigationDropdownElement.value) {
    navigationDropdownElement.value.open = false;
  }
}

let navigationMediaQuery = null;
function syncMobileNavigation() {
  mobileNavigation.value = Boolean(navigationMediaQuery?.matches);
  if (!mobileNavigation.value) navigationDropdownMenuStyle.value = {};
}

watch(user, (activeUser, previousUser) => {
  if (!previousUser || activeUser) return;
  if (loginIntroTimer !== null) window.clearTimeout(loginIntroTimer);
  loginIntroTimer = null;
  loginIntroStage.value = "preparing";
  loginLogoStartOffset.value = 0;
}, { flush: "sync" });

watch([sessionPending, user], async ([isPending, activeUser]) => {
  if (isPending || activeUser || loginIntroStage.value !== "preparing" || loginIntroTimer !== null) return;
  await nextTick();
  if (sessionPending.value || user.value || loginIntroStage.value !== "preparing") return;
  const logoRect = loginSplashLogo.value?.getBoundingClientRect();
  if (!logoRect) {
    loginIntroStage.value = "complete";
    return;
  }
  loginLogoStartOffset.value = Math.round(
    window.innerHeight / 2 - (logoRect.top + logoRect.height / 2)
  );
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    loginIntroStage.value = "complete";
    return;
  }
  loginIntroStage.value = "splash";
  loginIntroTimer = window.setTimeout(() => {
    loginIntroStage.value = "entering";
    loginIntroTimer = window.setTimeout(() => {
      loginIntroStage.value = "complete";
      loginIntroTimer = null;
    }, 700);
  }, 1500);
}, { flush: "post" });
const activeOutletId = ref("");
const activeOutletName = ref("");
const outletScheduleSettings = ref(
  normalizeOutletScheduleSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS)
);
const outletScheduleSettingsLoading = ref(false);
const outletBranding = ref(normalizeOutletBranding());
const recipeImageUploadsEnabled = ref(true);
const outletProfile = ref({ name: "", logoUrl: "" });
const outletBrandingLoading = ref(false);
const outletBrandingSaving = ref(false);
const outletBrandingError = ref("");
const outletProfileLoading = ref(false);
const outletProfileSaving = ref(false);
const outletImageUploadSavingOutletId = ref("");
const outletInventoryModeSavingOutletId = ref("");
const outletProfileError = ref("");
const outletOptions = ref([]);
const outletSelectionPending = ref(false);
const outletSelectionError = ref("");
const outletAccessExpired = ref(false);
const outletAccessError = ref("");
const outletAccessPending = ref(false);
const outletActiveUntil = ref("");
const outletActiveUntilTime = ref("00:00");
const outletCreateDialogOpen = ref(false);
const newOutletName = ref("");
const outletCreatePending = ref(false);
const outletActionsOpenId = ref("");
const outletDeletePending = ref(false);
let outletScheduleSettingsRequestVersion = 0;
const selectedArea = ref("waiter");
const catalogArea = ref("waiter");
const catalogRows = ref([]);
const catalogOriginalRows = ref([]);
const catalogSearchQuery = ref("");
const catalogRecipeUsedItems = ref(new Set());
const catalogRecipeUsageError = ref("");
const newItemName = ref("");
const newItemUnit = ref("");
const catalogPending = ref(false);
const deletedCatalogIds = ref(new Map());
const dashboardRows = ref([]);
const dashboardDate = ref(todayJakarta());
const dashboardOpeningSubmitted = ref(false);
const dashboardClosingSubmitted = ref(false);
const dashboardMonthlyStocktakeSubmitted = ref(false);
const dashboardCatalogCount = ref(0);
const dashboardShift = ref("");
const dashboardShiftError = ref("");
const dashboardSalesPeriod = ref("today");
const dashboardSalesChartMode = ref("monthly");
const dashboardSalesChartYear = ref(Number(dashboardDate.value.slice(0, 4)));
const dashboardSalesChartDaily = ref([]);
const dashboardSalesChartPending = ref(false);
const dashboardSalesChartError = ref("");
const dashboardSalesChartLoadedYear = ref(null);
const dashboardSales = ref({
  total_sales: 0,
  refund_count: 0,
  order_count: 0,
  items_sold: 0,
  daily_sales: [],
  top_products: [],
  order_types: {
    "Dine In": { order_count: 0, total_sales: 0 },
    "Take Away": { order_count: 0, total_sales: 0 }
  }
});

watch(activeOutletId, outletId => {
  void loadWorkScheduleSettings(outletId);
});
const dashboardSalesPending = ref(false);
const dashboardSalesError = ref("");
const dashboardSalesMonths = computed(() => {
  const locale = language.value === "en" ? "en-US" : "id-ID";
  return Array.from({ length: 12 }, (_, index) => ({
    value: index + 1,
    label: new Intl.DateTimeFormat(locale, {
      month: "long",
      timeZone: "UTC"
    }).format(new Date(Date.UTC(2020, index, 1)))
  }));
});
const dashboardSalesChartYears = Array.from(
  { length: Number(dashboardDate.value.slice(0, 4)) - 1999 },
  (_, index) => Number(dashboardDate.value.slice(0, 4)) - index
);
const dashboardAttendanceStatus = ref("loading");
const dashboardAttendanceError = ref("");
const dashboardClockInDone = ref(false);
const dashboardClockOutDone = ref(false);
const bootstrapAvailable = ref(false);
const bootstrapPending = ref(false);
const bootstrapError = ref("");
const pendingShiftSwapNotices = ref([]);
const shiftSwapFocusRequestId = ref("");
const shiftSwapNotificationSuppressed = ref(false);
const shiftSwapNotificationError = ref("");
const pendingLeaveNotices = ref([]);
const leaveFocusRequestId = ref("");
const leaveNotificationError = ref("");

watchForToast(loginError);
watchForToast(pageError);
watch(dashboardSalesError, message => {
  if (message) showToast(translate(message));
});
watchForToast(shiftSwapNotificationError);
watchForToast(leaveNotificationError);
watch(activePage, page => {
  if (page !== "schedule") shiftSwapNotificationSuppressed.value = false;
});
watchForToast(dashboardShiftError);
watchForToast(bootstrapError);

let orientationRequest = 0;
let authSubscription;
let realtimeChannel;
let realtimeRetryTimer;
let productsRealtimeRefreshTimer;
let realtimeRetryDelay = 1000;
let realtimeGeneration = 0;
let realtimeEverConnected = false;
let dashboardSalesRefreshTimer;
let dashboardSalesChartRequestVersion = 0;
let loginExpiryTimer;
let loginWarningTimer;
let outletExpiryTimer;
let lastLoginActivityAt = 0;
let lastLoginActivityPersistedAt = 0;
let lastPointerMoveAt = 0;
let pendingPushNavigation = null;

const LOGIN_LAST_ACTIVITY_KEY = "kopinisihub.loginLastActivityAt.v1";
const LOGIN_STARTED_AT_KEY = "kopinisihub.loginStartedAt";
const REMEMBERED_LOGIN_EMAIL_KEY = "kopinisihub.rememberedLoginEmail.v1";
const ACTIVE_PAGE_STORAGE_KEY = "kopinisihub.activePage.v1";
const LOGIN_ACTIVITY_PERSIST_INTERVAL_MS = 15_000;
const sessionWarningVisible = ref(false);
let appHiddenAt = 0;
let lastResumeRefreshAt = 0;
let outletBrandingRequestVersion = 0;

function restoreRememberedLogin() {
  try {
    const savedEmail = localStorage.getItem(REMEMBERED_LOGIN_EMAIL_KEY);
    if (!savedEmail) return;
    email.value = savedEmail;
    rememberMe.value = true;
  } catch (error) {
    console.error("Email remember me gagal dibaca:", error);
    loginError.value = `Pengaturan remember me gagal dibaca: ${error.message}`;
  }
}

function persistRememberedLogin() {
  try {
    if (rememberMe.value && email.value.trim()) {
      localStorage.setItem(REMEMBERED_LOGIN_EMAIL_KEY, email.value.trim());
    } else if (!rememberMe.value) {
      localStorage.removeItem(REMEMBERED_LOGIN_EMAIL_KEY);
    }
  } catch (error) {
    console.error("Email remember me gagal disimpan:", error);
    loginError.value = `Pengaturan remember me gagal disimpan: ${error.message}`;
  }
}

function updateRememberMe() {
  persistRememberedLogin();
  if (!rememberMe.value) password.value = "";
}

function resetLoginForm() {
  if (rememberMe.value) {
    persistRememberedLogin();
  } else {
    email.value = "";
  }
  password.value = "";
}

const role = computed(() => user.value?.app_metadata?.role || "waiter");
const outletSelectionRequired = computed(() =>
  role.value.toLowerCase() === "superadmin" && !activeOutletId.value
);
const outletAssignmentMissing = computed(() =>
  Boolean(user.value) &&
  role.value.toLowerCase() !== "superadmin" &&
  !activeOutletId.value
);
const canManageWebPush = computed(() =>
  canOfferWebPush() &&
  ["admin", "superadmin", "waiter", "barista", "kitchen"].includes(role.value.toLowerCase())
);
const webPushButtonLabel = computed(() => {
  if (webPushPending.value) return "Memproses notifikasi...";
  if (webPushActive.value) return "Matikan notifikasi";
  if (getWebPushPermission() === "denied") return "Izin notifikasi diblokir";
  return "Aktifkan notifikasi";
});
const activeScheduleNotice = computed(() => [
  ...pendingShiftSwapNotices.value.map(request => ({ type: "swap", request })),
  ...pendingLeaveNotices.value.map(request => ({ type: "leave", request }))
].sort((first, second) =>
  Date.parse(first.request.created_at || 0) - Date.parse(second.request.created_at || 0)
)[0] || null);
watch(role, (nextRole, previousRole) => {
  if (nextRole !== "Kasir" && previousRole !== "Kasir") return;
  const request = ++orientationRequest;
  void setCashierLandscapeLock(nextRole === "Kasir").catch(error => {
    if (request !== orientationRequest) return;
    console.error("Gagal mengatur orientasi Kasir:", error);
    showToast(`Orientasi landscape gagal diterapkan: ${error.message}`);
  });
});
watch(user, nextUser => {
  if (nextUser) return;
  accountProfileOpen.value = false;
  closeAccountMenu();
  activePreparationNotice.value = null;
  seenPreparationNotificationIds.clear();
});
const displayName = computed(() =>
  user.value?.user_metadata?.full_name ||
  user.value?.user_metadata?.name ||
  user.value?.email ||
  "Pengguna"
);
const accountInitials = computed(() =>
  displayName.value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0])
    .join("")
    .toLocaleUpperCase("id-ID") || "U"
);
const accountRoleLabel = computed(() => translate(roleLabels[role.value] || role.value));

function toggleAccountMenu() {
  if (accountMenuOpen.value) {
    accountMenuOpen.value = false;
    return;
  }
  accountMenuDetailsOpen.value = true;
  accountMenuOpen.value = true;
}

function closeAccountMenu() {
  accountMenuOpen.value = false;
}

function finishAccountMenuClose() {
  if (!accountMenuOpen.value) accountMenuDetailsOpen.value = false;
}

async function openAccountProfile() {
  closeAccountMenu();
  accountProfileOpen.value = true;
  await nextTick();
  accountProfileCloseButton.value?.focus();
}

async function closeAccountProfile() {
  accountProfileOpen.value = false;
  await nextTick();
  accountMenuElement.value?.querySelector("summary")?.focus();
}

function onAccountMenuOutsideClick(event) {
  if (
    event.target instanceof Node &&
    accountMenuElement.value &&
    !accountMenuElement.value.contains(event.target)
  ) {
    closeAccountMenu();
  }
}
const visiblePages = computed(() => role.value === "Kasir"
  ? pages.filter(page => page.id === "kasir")
  : pages.filter(page =>
    !page.roles ||
    page.roles.includes(role.value) ||
    (role.value === "superadmin" && page.roles.includes("admin"))
  ));
const primaryNavigationPages = computed(() =>
  visiblePages.value.filter(page =>
    page.id === "dashboard" || page.id === "bookkeeping"
  )
);
const operationalPages = computed(() =>
  visiblePages.value.filter(page => operationalPageIds.has(page.id))
);
const settingsPages = computed(() =>
  visiblePages.value.filter(page =>
    settingsPageIds.has(page.id) && !managementPageIds.has(page.id)
  )
);
const managementPages = computed(() =>
  visiblePages.value.filter(page => managementPageIds.has(page.id))
);
const isAdmin = computed(() => role.value === "admin" || role.value === "superadmin");
const isTester = computed(() => role.value === "tester");
const isMonthlyInventoryMode = computed(() =>
  !isTester.value && resolveInventoryPeriodMode({
    inventoryMode: outletProfile.value.inventoryMode,
    pendingInventoryMode: outletProfile.value.pendingInventoryMode,
    inventoryModeEffectiveDate: outletProfile.value.inventoryModeEffectiveDate,
    date: dashboardDate.value
  }) === "Monthly"
);
const manageableCatalogAreas = computed(() =>
  getInventoryCatalogManagedAreas(role.value, areas)
);
const canManageCatalog = computed(() => manageableCatalogAreas.value.length > 0);
const canManageSelectedCatalogArea = computed(() =>
  manageableCatalogAreas.value.includes(catalogArea.value)
);
const visibleCatalogAreas = computed(() =>
  canManageCatalog.value ? manageableCatalogAreas.value : areas
);
const visibleCatalogRows = computed(() =>
  filterInventoryItemEntries(catalogRows.value, catalogSearchQuery.value)
);
const canSelectArea = computed(() => isAdmin.value || isTester.value);
const dashboardAveragePerMenu = computed(() => {
  const itemsSold = dashboardSales.value.items_sold;
  return itemsSold > 0 ? dashboardSales.value.total_sales / itemsSold : null;
});
const dashboardSalesChartMonthly = computed(() => {
  const totals = Array.from({ length: 12 }, () => 0);
  dashboardSalesChartDaily.value.forEach(day => {
    const month = Number(day.date.slice(5, 7));
    if (month >= 1 && month <= 12) totals[month - 1] += day.total_sales;
  });
  return dashboardSalesMonths.value.map((month, index) => ({
    label: month.label,
    total_sales: totals[index]
  }));
});
const dashboardSalesChartDailyRows = computed(() => {
  const year = String(dashboardSalesChartYear.value);
  const lastDate = dashboardSalesChartYear.value === Number(todayJakarta().slice(0, 4))
    ? todayJakarta()
    : `${year}-12-31`;
  return dashboardSalesChartDaily.value
    .filter(day => day.date.startsWith(`${year}-`) && day.date <= lastDate)
    .slice(-30)
    .map(day => ({
      label: formatSalesDate(day.date),
      total_sales: day.total_sales
    }));
});
const dashboardSalesChartRows = computed(() =>
  dashboardSalesChartMode.value === "monthly"
    ? dashboardSalesChartMonthly.value
    : dashboardSalesChartDailyRows.value
);
const dashboardSalesChartCaption = computed(() =>
  dashboardSalesChartMode.value === "monthly"
    ? `${translate("Penjualan setelah refund per bulan")} · ${dashboardSalesChartYear.value}`
    : `${translate("Penjualan setelah refund per hari")} · ${translate("30 hari terakhir di")} ${dashboardSalesChartYear.value}`
);
function dateInJakarta(date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function todayJakarta() {
  return dateInJakarta(new Date());
}

function shiftCalendarDate(dateText, amount) {
  const [year, month, day] = dateText.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + amount));
  return date.toISOString().slice(0, 10);
}

function salesDateRange(period) {
  const endDate = todayJakarta();
  const startDate = period === "today"
    ? endDate
    : period === "month"
      ? `${endDate.slice(0, 7)}-01`
      : shiftCalendarDate(endDate, -6);
  return { startDate, endDate };
}

function formatCurrency(value) {
  return formatRupiah(value);
}

function formatSalesDate(dateText) {
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC"
  }).format(new Date(`${dateText}T12:00:00Z`));
}

function formatDashboardDate(dateText) {
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(`${dateText}T12:00:00Z`));
}

function formatActivityDate(dateText) {
  return new Date(dateText).toLocaleString(language.value === "en" ? "en-US" : "id-ID", {
    timeZone: "Asia/Jakarta"
  });
}

function salesBarWidth(amount) {
  const maximum = Math.max(0, ...dashboardSalesChartRows.value.map(day => Number(day.total_sales) || 0));
  const value = Number(amount) || 0;
  return maximum > 0 ? `${Math.max(0, Math.min(value / maximum * 100, 100))}%` : "0%";
}

function validSalesNumber(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`Nilai ${label} dari ringkasan penjualan tidak valid.`);
  return number;
}

function normalizeCatalogItems(items, area) {
  if (!Array.isArray(items)) return [];
  return items
    .filter(item => item && typeof item.name === "string" && item.name.trim())
    .map((item, index) => ({
      id: item.id ?? null,
      area,
      name: item.name.trim(),
      unit: String(item.unit || "").trim(),
      sort_order: Number.isFinite(Number(item.sort_order)) ? Number(item.sort_order) : index
    }));
}

function setCatalogRows(items) {
  catalogRows.value = items;
  catalogOriginalRows.value = items.map(item => ({ ...item }));
}

async function loadCatalog(area = catalogArea.value) {
  pageError.value = "";
  catalogRecipeUsageError.value = "";
  catalogRecipeUsedItems.value = new Set();
  pagePending.value = true;
  try {
    const catalogResult = await supabase
      .from("inventory_catalog_items")
      .select("id, area, name, unit, sort_order")
      .eq("area", area)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });

    if (catalogResult.error) throw catalogResult.error;
    setCatalogRows(normalizeCatalogItems(catalogResult.data, area));
    pagePending.value = false;

    const recipeUsageRequest = supabase.rpc("get_inventory_recipe_used_items", {
      p_area: area
    });
    const recipeUsageTimeout = new Promise((_, reject) => {
      window.setTimeout(
        () => reject(new Error("Pemindaian bahan resep melampaui batas waktu.")),
        8000
      );
    });
    void Promise.race([Promise.resolve(recipeUsageRequest), recipeUsageTimeout]).then(recipeUsageResult => {
      if (recipeUsageResult.error) {
        console.error("Gagal memuat penanda bahan resep:", recipeUsageResult.error);
        catalogRecipeUsageError.value =
          `Penanda bahan resep gagal dimuat: ${recipeUsageResult.error.message}`;
        return;
      }
      try {
        catalogRecipeUsedItems.value = createInventoryRecipeUsageSet(recipeUsageResult.data);
      } catch (error) {
        console.error("Gagal memuat penanda bahan resep:", error);
        catalogRecipeUsageError.value = `Penanda bahan resep gagal dimuat: ${error.message}`;
      }
    }).catch(error => {
      console.error("Gagal memuat penanda bahan resep:", error);
      catalogRecipeUsageError.value =
        `Penanda bahan resep gagal dimuat: ${error.message}`;
    });
  } catch (error) {
    console.error("Gagal memuat katalog:", error);
    pageError.value = `Katalog gagal dimuat: ${error.message}`;
  } finally {
    pagePending.value = false;
  }
}

function isCatalogRecipeUsed(name) {
  return isInventoryRecipeUsed(name, catalogRecipeUsedItems.value);
}

async function loadDashboardSales(period = dashboardSalesPeriod.value) {
  dashboardSalesPending.value = true;
  dashboardSalesError.value = "";
  try {
    const { startDate, endDate } = salesDateRange(period);
    const { data, error } = await supabase.rpc("get_admin_sales_summary", {
      p_start_date: startDate,
      p_end_date: endDate
    });
    if (error) throw error;
    if (
      !data ||
      typeof data !== "object" ||
      !Array.isArray(data.daily_sales) ||
      !Array.isArray(data.top_products) ||
      !data.order_types
    ) {
      throw new Error("Format ringkasan penjualan tidak valid.");
    }

    dashboardSales.value = {
      total_sales: validSalesNumber(data.total_sales, "omzet"),
      refund_count: validSalesNumber(data.refund_count ?? 0, "jumlah refund"),
      order_count: validSalesNumber(data.order_count, "jumlah transaksi"),
      items_sold: validSalesNumber(data.items_sold, "jumlah menu terjual"),
      daily_sales: data.daily_sales.map(day => ({
        date: String(day.date),
        total_sales: validSalesNumber(day.total_sales, "omzet harian"),
        order_count: validSalesNumber(day.order_count, "transaksi harian")
      })),
      top_products: data.top_products.map(product => ({
        name: String(product.name || ""),
        quantity_sold: validSalesNumber(product.quantity_sold, "jumlah menu terlaris"),
        sales_total: validSalesNumber(product.sales_total, "penjualan menu terlaris")
      })),
      order_types: {
        "Dine In": {
          order_count: validSalesNumber(data.order_types["Dine In"]?.order_count, "transaksi Dine In"),
          total_sales: validSalesNumber(data.order_types["Dine In"]?.total_sales, "omzet Dine In")
        },
        "Take Away": {
          order_count: validSalesNumber(data.order_types["Take Away"]?.order_count, "transaksi Take Away"),
          total_sales: validSalesNumber(data.order_types["Take Away"]?.total_sales, "omzet Take Away")
        }
      }
    };
  } catch (error) {
    console.error("Gagal memuat ringkasan penjualan:", error);
    dashboardSalesError.value = `Ringkasan penjualan gagal dimuat: ${error.message}`;
  } finally {
    dashboardSalesPending.value = false;
  }
}

async function loadDashboardSalesChart() {
  const request = ++dashboardSalesChartRequestVersion;
  dashboardSalesChartPending.value = true;
  dashboardSalesChartError.value = "";
  try {
    const year = Number(dashboardSalesChartYear.value);
    if (!dashboardSalesChartYears.includes(year)) {
      throw new Error("Pilih tahun grafik yang valid.");
    }
    const { data, error } = await supabase.rpc("get_admin_sales_summary", {
      p_start_date: `${year}-01-01`,
      p_end_date: `${year}-12-31`
    });
    if (error) throw error;
    if (!data || typeof data !== "object" || !Array.isArray(data.daily_sales)) {
      throw new Error("Format tren penjualan tidak valid.");
    }
    const dailySales = data.daily_sales.map(day => ({
      date: String(day.date),
      total_sales: validSalesNumber(day.total_sales, "omzet harian")
    }));
    if (request !== dashboardSalesChartRequestVersion) return;
    dashboardSalesChartDaily.value = dailySales;
    dashboardSalesChartLoadedYear.value = year;
  } catch (error) {
    if (request !== dashboardSalesChartRequestVersion) return;
    console.error("Gagal memuat tren penjualan dashboard:", error);
    dashboardSalesChartError.value = `Grafik penjualan gagal dimuat: ${error.message}`;
  } finally {
    if (request === dashboardSalesChartRequestVersion) {
      dashboardSalesChartPending.value = false;
    }
  }
}

function selectDashboardSalesChartMode(mode) {
  if (!dashboardSalesChartModes.some(option => option.id === mode)) return;
  dashboardSalesChartMode.value = mode;
  if (dashboardSalesChartLoadedYear.value !== Number(dashboardSalesChartYear.value)) {
    void loadDashboardSalesChart();
  }
}

async function loadDashboardAttendance() {
  dashboardAttendanceStatus.value = "loading";
  dashboardAttendanceError.value = "";
  dashboardClockInDone.value = false;
  dashboardClockOutDone.value = false;
  try {
    if (!supabase || !user.value?.id) throw new Error("Sesi akun tidak tersedia.");
    const { data, error } = await supabase
      .from("attendance_records")
      .select("clock_in_at, clock_out_at")
      .eq("user_id", user.value.id)
      .eq("attendance_date", todayJakarta())
      .order("clock_in_at", { ascending: true });
    if (error) throw error;
    const latestRecord = data?.[data.length - 1] || null;
    dashboardClockInDone.value = Boolean(data?.some(record =>
      getAttendanceCompletion(record).clockIn
    ));
    dashboardClockOutDone.value = getAttendanceCompletion(latestRecord).clockOut;
    dashboardAttendanceStatus.value = "loaded";
  } catch (error) {
    console.error("Gagal memuat status absensi dashboard:", error);
    dashboardAttendanceStatus.value = "error";
    dashboardAttendanceError.value = error.message;
  }
}

function selectDashboardSalesPeriod(period) {
  if (!dashboardSalesPeriods.some(option => option.id === period) || period === dashboardSalesPeriod.value) return;
  dashboardSalesPeriod.value = period;
  void loadDashboardSales(period);
}

async function loadDashboard() {
  pageError.value = "";
  pagePending.value = true;
  dashboardRows.value = [];
  dashboardOpeningSubmitted.value = false;
  dashboardClosingSubmitted.value = false;
  dashboardMonthlyStocktakeSubmitted.value = false;
  dashboardCatalogCount.value = 0;
  dashboardShift.value = "";
  dashboardShiftError.value = "";
  dashboardAttendanceStatus.value = "loading";
  dashboardAttendanceError.value = "";
  try {
    const date = isTester.value
      ? localStorage.getItem("diw_v02_inventory_operational_date") || todayJakarta()
      : todayJakarta();
    dashboardDate.value = date;
    const monthlyInventory = isMonthlyInventoryMode.value;
    const area = selectedArea.value;
    const dashboardDetailLoads = Promise.all([
      loadDashboardShift(date),
      loadDashboardAttendance(),
      isAdmin.value
        ? Promise.all([loadDashboardSales(), loadDashboardSalesChart()])
        : Promise.resolve()
    ]);
    if (isTester.value) {
      const database = JSON.parse(localStorage.getItem("diw_v02_testing") || '{"records":[]}');
      if (!Array.isArray(database.records)) throw new Error("Penyimpanan Testing inventory tidak valid.");
      const day = database.records.find(record =>
        record.type === "daily" &&
        record.date === date &&
        (record.area || "waiter") === area
      );
      dashboardOpeningSubmitted.value = Boolean(day?.openingSubmittedAt);
      dashboardClosingSubmitted.value = Boolean(day?.closingSubmittedAt);
      dashboardRows.value = [
        day?.openingSubmittedAt && {
          area,
          shift: "Opening",
          submitted_by_name: day.openingBy,
          submitted_by_role: day.openingRole,
          submitted_at: day.openingSubmittedAt
        },
        day?.closingSubmittedAt && {
          area,
          shift: "Closing",
          submitted_by_name: day.closingBy,
          submitted_by_role: day.closingRole,
          submitted_at: day.closingSubmittedAt
        }
      ].filter(Boolean);

      const { data: catalog, error: catalogError } = await supabase
        .from("inventory_catalog_items")
        .select("name")
        .eq("area", area);
      if (catalogError) throw catalogError;
      dashboardCatalogCount.value = catalog?.length || 0;
    } else if (monthlyInventory) {
      const monthStart = inventoryMonthStart(date);
      const [stocktakeResult, catalogResult] = await Promise.all([
        supabase
          .from("inventory_monthly_closings")
          .select("area, submitted_by_name, submitted_at")
          .eq("period_start", monthStart)
          .eq("area", area)
          .maybeSingle(),
        supabase
          .from("inventory_catalog_items")
          .select("name")
          .eq("area", area)
      ]);
      if (stocktakeResult.error) throw stocktakeResult.error;
      if (catalogResult.error) throw catalogResult.error;
      dashboardMonthlyStocktakeSubmitted.value = Boolean(stocktakeResult.data);
      dashboardRows.value = stocktakeResult.data
        ? [{
            ...stocktakeResult.data,
            shift: "Monthly Stocktake",
            submitted_by_role: null
          }]
        : [];
      dashboardCatalogCount.value = catalogResult.data?.length || 0;
    } else {
      let sessionsQuery = supabase
        .from("inventory_sessions")
        .select("area, shift, submitted_by_name, submitted_by_role, submitted_at, is_submitted")
        .eq("operational_date", date)
        .eq("is_submitted", true)
        .order("submitted_at", { ascending: false });
      if (!isAdmin.value) sessionsQuery = sessionsQuery.eq("area", role.value);
      const [sessionsResult, catalogResult] = await Promise.all([
        sessionsQuery,
        supabase
          .from("inventory_catalog_items")
          .select("name")
          .eq("area", area)
      ]);
      if (sessionsResult.error) throw sessionsResult.error;
      if (catalogResult.error) throw catalogResult.error;
      dashboardRows.value = sessionsResult.data || [];
      dashboardCatalogCount.value = catalogResult.data?.length || 0;
      dashboardOpeningSubmitted.value = dashboardRows.value.some(row =>
        row.area === area && row.shift === "Opening"
      );
      dashboardClosingSubmitted.value = dashboardRows.value.some(row =>
        row.area === area && row.shift === "Closing"
      );
    }

    await dashboardDetailLoads;
  } catch (error) {
    console.error("Gagal memuat dashboard:", error);
    pageError.value = translate(`Dashboard gagal dimuat: ${error.message}`);
  } finally {
    pagePending.value = false;
  }
}

async function loadDashboardShift(date) {
  await loadWorkScheduleSettings(activeOutletId.value);
  dashboardShiftError.value = "";
  if (isOutletClosedDate(date, outletScheduleSettings.value)) {
    dashboardShift.value = "OFF";
    return;
  }
  try {
    let schedule;
    const { data, error } = await supabase
      .from("work_schedules")
      .select("week_start, week_end, schedule")
      .lte("week_start", date)
      .gte("week_end", date)
      .order("week_start", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    schedule = data;
    if (!schedule) {
      dashboardShiftError.value = "Jadwal shift minggu ini belum diupload.";
      return;
    }
    const name = user.value?.user_metadata?.full_name ||
      user.value?.user_metadata?.name || "";
    const divisionByRole = {
      waiter: "server",
      barista: "barista",
      kitchen: "kitchen",
      admin: "admin"
    };
    const expectedDivision = divisionByRole[role.value] || "";
    const employee = findScheduleEmployee(schedule.schedule?.employees, {
      userId: user.value?.id,
      name,
      division: expectedDivision
    });
    dashboardShift.value = employee?.shifts?.[date] || "";
    if (!dashboardShift.value) dashboardShiftError.value = "Jadwal shift kamu hari ini belum tersedia.";
  } catch (error) {
    console.error("Gagal memuat shift dashboard:", error);
    dashboardShiftError.value = `Jadwal shift gagal dimuat: ${error.message}`;
  }
}

async function loadActivePage() {
  if (
    !user.value ||
    outletSelectionRequired.value ||
    outletAssignmentMissing.value ||
    outletAccessExpired.value ||
    outletAccessError.value
  ) return;
  if (activePage.value === "catalog") {
    if (manageableCatalogAreas.value.length === 1) {
      catalogArea.value = manageableCatalogAreas.value[0];
    }
    await loadCatalog();
  } else if (activePage.value === "dashboard") {
    await loadDashboard();
  } else if (activePage.value === "receiptSettings") {
    await loadOutletBranding();
  } else if (activePage.value === "outletProfile") {
    await loadOutletProfile();
  } else {
    pageError.value = "";
  }
}

function clearLoginExpiryTimers() {
  if (loginExpiryTimer) {
    window.clearTimeout(loginExpiryTimer);
    loginExpiryTimer = undefined;
  }
  if (loginWarningTimer) {
    window.clearTimeout(loginWarningTimer);
    loginWarningTimer = undefined;
  }
}

function clearLoginExpiry() {
  clearLoginExpiryTimers();
  sessionWarningVisible.value = false;
  lastLoginActivityAt = 0;
  lastLoginActivityPersistedAt = 0;
  lastPointerMoveAt = 0;
  localStorage.removeItem(LOGIN_LAST_ACTIVITY_KEY);
  localStorage.removeItem(LOGIN_STARTED_AT_KEY);
}

async function expireLoginSession(userId) {
  if (user.value?.id !== userId) return;
  clearLoginExpiryTimers();
  sessionWarningVisible.value = false;

  try {
    try {
      await disconnectPushNotifications();
    } catch (pushError) {
      console.error("Gagal menghapus registrasi push saat sesi berakhir:", pushError);
    }
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    clearLoginExpiry();
    resetLoginForm();
    user.value = null;
    navigateToLoginRoute();
    activeOutletId.value = "";
    activeOutletName.value = "";
    outletOptions.value = [];
    loginError.value = "Sesi login berakhir setelah 8 jam tanpa aktivitas. Silakan masuk kembali.";
  } catch (error) {
    console.error("Logout otomatis sesi gagal:", error);
    pageError.value = `Sesi login berakhir, tetapi logout otomatis gagal: ${error.message}`;
    loginExpiryTimer = window.setTimeout(() => {
      void expireLoginSession(userId);
    }, 30_000);
  }
}

function scheduleLoginExpiry(userId, lastActivityAt) {
  clearLoginExpiryTimers();
  sessionWarningVisible.value = false;
  const remaining = getLoginSessionTimeRemaining(role.value, lastActivityAt);
  if (remaining === null) return;
  if (remaining <= 0) {
    void expireLoginSession(userId);
    return;
  }

  loginWarningTimer = window.setTimeout(() => {
    if (user.value?.id === userId && lastLoginActivityAt === lastActivityAt) {
      sessionWarningVisible.value = true;
    }
  }, Math.max(remaining - LOGIN_SESSION_WARNING_MS, 0));
  loginExpiryTimer = window.setTimeout(() => {
    void expireLoginSession(userId);
  }, remaining);
}

function recordLoginActivity(forcePersist = false) {
  const currentUser = user.value;
  if (!currentUser || role.value === "Kasir") return;

  const now = Date.now();
  const persistedActivityAt = Number(localStorage.getItem(LOGIN_LAST_ACTIVITY_KEY));
  const lastKnownActivityAt = Number.isFinite(persistedActivityAt) && persistedActivityAt > 0
    ? Math.max(lastLoginActivityAt, persistedActivityAt)
    : lastLoginActivityAt;
  if (getLoginSessionTimeRemaining(role.value, lastKnownActivityAt, now) <= 0) {
    void expireLoginSession(currentUser.id);
    return;
  }
  if (!forcePersist && now - lastLoginActivityAt < 1000) return;

  lastLoginActivityAt = now;
  sessionWarningVisible.value = false;
  if (forcePersist || now - lastLoginActivityPersistedAt >= LOGIN_ACTIVITY_PERSIST_INTERVAL_MS) {
    localStorage.setItem(LOGIN_LAST_ACTIVITY_KEY, String(now));
    lastLoginActivityPersistedAt = now;
  }
  scheduleLoginExpiry(currentUser.id, now);
}

function onLoginActivity(event) {
  if (
    sessionWarningVisible.value &&
    event.target instanceof Element &&
    event.target.closest(".login-session-warning-overlay")
  ) return;
  const now = Date.now();
  if (event.type === "mousemove") {
    if (now - lastPointerMoveAt < 15_000) return;
    lastPointerMoveAt = now;
  }
  recordLoginActivity();
}

function onLoginActivityStorage(event) {
  if (event.key !== LOGIN_LAST_ACTIVITY_KEY || !user.value || role.value === "Kasir") return;
  const activityAt = Number(event.newValue);
  if (!Number.isFinite(activityAt) || activityAt <= lastLoginActivityAt) return;
  lastLoginActivityAt = activityAt;
  lastLoginActivityPersistedAt = activityAt;
  scheduleLoginExpiry(user.value.id, activityAt);
}

function onLoginVisibilityChange() {
  if (document.visibilityState === "hidden") {
    appHiddenAt = Date.now();
    return;
  }
  if (document.visibilityState !== "visible") return;
  recordLoginActivity();
  if (appHiddenAt && Date.now() - appHiddenAt >= 10_000) {
    refreshAfterAppResume();
  }
  appHiddenAt = 0;
}

function refreshAfterAppResume() {
  if (!user.value || Date.now() - lastResumeRefreshAt < 3000) return;
  lastResumeRefreshAt = Date.now();
  if (role.value.toLowerCase() !== "superadmin" && activeOutletId.value) {
    void refreshOutletAccessStatus(user.value.id).catch(error => {
      console.error("Gagal memeriksa masa aktif outlet:", error);
      outletAccessError.value = `Masa aktif outlet gagal diperiksa: ${error.message}`;
      stopRealtime();
      restorePageForUser(user.value);
    });
  }
  refreshAfterRealtimeReconnect();
}

function onAppConnectionRestored() {
  refreshAfterAppResume();
}

function onPageShow(event) {
  if (event.persisted) refreshAfterAppResume();
}

async function configureLoginExpiry(nextUser, freshLogin = false) {
  clearLoginExpiryTimers();
  clearOutletExpiryTimer();
  sessionWarningVisible.value = false;

  const nextRole = nextUser.app_metadata?.role;
  outletAccessExpired.value = false;
  outletAccessError.value = "";
  outletAccessPending.value = false;
  outletActiveUntil.value = "";
  outletActiveUntilTime.value = "00:00";
  if (nextRole === "Kasir") {
    localStorage.removeItem(LOGIN_LAST_ACTIVITY_KEY);
    localStorage.removeItem(LOGIN_STARTED_AT_KEY);
    lastLoginActivityAt = 0;
    lastLoginActivityPersistedAt = 0;
    return true;
  }

  const now = Date.now();
  const savedActivity = freshLogin ? NaN : Number(localStorage.getItem(LOGIN_LAST_ACTIVITY_KEY));
  const activityAt = Number.isFinite(savedActivity) && savedActivity > 0 && savedActivity <= now
    ? savedActivity
    : now;
  localStorage.setItem(LOGIN_LAST_ACTIVITY_KEY, String(activityAt));
  localStorage.removeItem(LOGIN_STARTED_AT_KEY);
  lastLoginActivityAt = activityAt;
  lastLoginActivityPersistedAt = activityAt;

  const remaining = getLoginSessionTimeRemaining(nextRole, activityAt, now);
  if (remaining <= 0) {
    await expireLoginSession(nextUser.id);
    return false;
  }

  scheduleLoginExpiry(nextUser.id, activityAt);
  return true;
}

async function callOutletAction(action, payload = {}) {
  const { data, error } = await supabase.functions.invoke("manage-users", {
    body: { action, ...payload }
  });
  if (error) {
    let message = error.message;
    if (error.context instanceof Response) {
      const body = await error.context.clone().json().catch(() => null);
      if (typeof body?.error === "string" && body.error.trim()) {
        message = `${body.error} (HTTP ${error.context.status})`;
      } else {
        message = `${message} (HTTP ${error.context.status})`;
      }
    }
    throw new Error(message || "Edge Function request failed.");
  }
  if (!data || data.error) throw new Error(data?.error || "Permintaan outlet gagal.");
  return data;
}

function clearOutletExpiryTimer() {
  if (!outletExpiryTimer) return;
  window.clearTimeout(outletExpiryTimer);
  outletExpiryTimer = null;
}

function scheduleOutletExpiryCheck(activeUntil, activeUntilTime, userId) {
  clearOutletExpiryTimer();
  if (!activeUntil) return;
  const expiryTime = (activeUntilTime || "00:00").slice(0, 5);
  const expiresAt = Date.parse(`${activeUntil}T${expiryTime}:00+07:00`);
  if (!Number.isFinite(expiresAt)) return;
  const delay = Math.max(1000, Math.min(expiresAt - Date.now(), 12 * 60 * 60 * 1000));
  outletExpiryTimer = window.setTimeout(() => {
    outletExpiryTimer = null;
    void refreshOutletAccessStatus(userId).then(allowed => {
      if (!allowed && user.value?.id === userId) restorePageForUser(user.value);
    }).catch(error => {
      if (user.value?.id !== userId) return;
      console.error("Gagal memeriksa masa aktif outlet:", error);
      outletAccessError.value = `Masa aktif outlet gagal diperiksa: ${error.message}`;
      stopRealtime();
      restorePageForUser(user.value);
    });
  }, delay);
}

async function refreshOutletAccessStatus(userId) {
  if (
    !user.value ||
    user.value.id !== userId ||
    role.value.toLowerCase() === "superadmin" ||
    !activeOutletId.value
  ) return true;
  const status = await callOutletAction("get_outlet_access_status");
  if (user.value?.id !== userId) return false;
  if (typeof status.expired !== "boolean") {
    throw new Error("Status masa aktif outlet tidak valid.");
  }
  outletActiveUntil.value = status.activeUntil || "";
  outletActiveUntilTime.value = (status.activeUntilTime || "00:00").slice(0, 5);
  activeOutletName.value = status.outletName || activeOutletName.value;
  outletAccessExpired.value = status.expired;
  outletAccessError.value = "";
  if (status.expired) {
    clearOutletExpiryTimer();
    stopRealtime();
    updatePagePath("outletExpired", true);
    return false;
  }
  scheduleOutletExpiryCheck(outletActiveUntil.value, outletActiveUntilTime.value, userId);
  return true;
}

function retryOutletAccessCheck() {
  if (!user.value) return;
  outletAccessError.value = "";
  outletAccessPending.value = true;
  void refreshOutletAccessStatus(user.value.id).then(allowed => {
    restorePageForUser(user.value);
    if (allowed) void loadActivePage();
  }).catch(error => {
    console.error("Gagal memeriksa masa aktif outlet:", error);
    outletAccessError.value = `Masa aktif outlet gagal diperiksa: ${error.message}`;
  }).finally(() => {
    outletAccessPending.value = false;
  });
}

async function resolveOutletReceiptQr(branding, outletName) {
  const normalized = normalizeOutletBranding(branding, outletName);
  const qrCodeUrl = normalized.qrMode === "url"
    ? await generateReceiptQrDataUrl(normalized.qrTargetUrl)
    : normalized.qrMode === "image" ? normalized.qrImageUrl : "";
  return { ...normalized, qrCodeUrl };
}

async function loadOutletBranding(outletNameHint = activeOutletName.value) {
  const outletId = activeOutletId.value;
  if (!outletId) return;
  const requestVersion = ++outletBrandingRequestVersion;
  outletBrandingLoading.value = true;
  outletBrandingError.value = "";
  try {
    const data = await callOutletAction("get_outlet_branding");
    if (requestVersion !== outletBrandingRequestVersion || activeOutletId.value !== outletId) return;
    recipeImageUploadsEnabled.value = data.recipeImageUploadsEnabled !== false;
    const outletName = typeof data.outletName === "string" ? data.outletName : outletNameHint;
    if (outletName) activeOutletName.value = outletName;
    const normalizedBranding = normalizeOutletBranding(data.branding, outletName);
    try {
      const resolvedBranding = await resolveOutletReceiptQr(normalizedBranding, outletName);
      if (requestVersion !== outletBrandingRequestVersion || activeOutletId.value !== outletId) return;
      outletBranding.value = resolvedBranding;
    } catch (error) {
      if (requestVersion !== outletBrandingRequestVersion || activeOutletId.value !== outletId) return;
      console.error("Gagal membuat QR struk outlet:", error);
      outletBranding.value = normalizedBranding;
      outletBrandingError.value = `QR struk outlet gagal dibuat: ${error.message}`;
      pageError.value = outletBrandingError.value;
    }
  } catch (error) {
    if (requestVersion !== outletBrandingRequestVersion || activeOutletId.value !== outletId) return;
    console.error("Gagal memuat branding outlet:", error);
    outletBranding.value = normalizeOutletBranding({}, outletNameHint);
    recipeImageUploadsEnabled.value = true;
    outletBrandingError.value = `Branding outlet gagal dimuat: ${error.message}`;
    pageError.value = outletBrandingError.value;
  } finally {
    if (requestVersion === outletBrandingRequestVersion) outletBrandingLoading.value = false;
  }
}

async function loadOutletProfile() {
  const outletId = activeOutletId.value;
  if (!outletId) return;
  outletProfileLoading.value = true;
  outletProfileError.value = "";
  try {
    const data = await callOutletAction("get_outlet_profile");
    if (activeOutletId.value !== outletId) return;
    if (!data.outlet || typeof data.outlet.name !== "string") {
      throw new Error("Data outlet tidak valid.");
    }
    outletProfile.value = data.outlet;
    setOutletCurrencyCode(data.outlet.currencyCode);
    activeOutletName.value = data.outlet.name;
  } catch (error) {
    if (activeOutletId.value !== outletId) return;
    console.error("Gagal memuat profil outlet:", error);
    outletProfileError.value = `Profil outlet gagal dimuat: ${error.message}`;
  } finally {
    if (activeOutletId.value === outletId) outletProfileLoading.value = false;
  }
}

async function saveOutletBranding(input) {
  if (role.value !== "superadmin" || !activeOutletId.value || outletBrandingSaving.value) return;
  outletBrandingSaving.value = true;
  outletBrandingError.value = "";
  pageError.value = "";
  try {
    const {
      logoDataUrl,
      removeLogo,
      receiptLogoDataUrls,
      removeReceiptLogos,
      ...branding
    } = input;
    const resolvedQrCodeUrl = branding.qrMode === "url"
      ? await generateReceiptQrDataUrl(branding.qrTargetUrl)
      : branding.qrMode === "image" ? branding.qrImageUrl || "" : "";
    const data = await callOutletAction("save_outlet_branding", {
      branding: {
        ...branding,
        logoDataUrl,
        removeLogo,
        receiptLogoDataUrls,
        removeReceiptLogos
      }
    });
    if (!data.branding || typeof data.branding !== "object") {
      throw new Error("Respons pengaturan branding tidak valid.");
    }
    const expectedReceiptLayouts = normalizeOutletBranding(
      branding,
      data.outletName || activeOutletName.value
    ).receiptLayouts;
    const savedReceiptLayouts = normalizeOutletBranding(
      data.branding,
      data.outletName || activeOutletName.value
    ).receiptLayouts;
    const receiptLayoutsSaved = Object.keys(expectedReceiptLayouts).every(type => {
      const expected = expectedReceiptLayouts[type];
      const saved = savedReceiptLayouts[type];
      return expected.logoEnabled === saved.logoEnabled &&
        expected.customText === saved.customText &&
        JSON.stringify(expected.sectionOrder) === JSON.stringify(saved.sectionOrder) &&
        JSON.stringify(expected.hiddenSections) === JSON.stringify(saved.hiddenSections);
    });
    const returnedReceiptLayouts = data.branding.receiptLayouts &&
      typeof data.branding.receiptLayouts === "object"
      ? data.branding.receiptLayouts
      : {};
    const receiptLogoUploadsSaved = Object.keys(receiptLogoDataUrls || {}).every(type =>
      typeof returnedReceiptLayouts[type]?.logoUrl === "string" &&
      returnedReceiptLayouts[type].logoUrl.length > 0
    );
    if (!receiptLayoutsSaved || !receiptLogoUploadsSaved) {
      throw new Error(
        "Server belum menyimpan pengaturan logo dan konten struk terbaru. Deploy Edge Function manage-users terbaru, lalu muat ulang dan coba lagi."
      );
    }
    outletBranding.value = {
      ...normalizeOutletBranding(data.branding, data.outletName || activeOutletName.value),
      qrCodeUrl: resolvedQrCodeUrl
    };
    showToast("Pengaturan branding outlet berhasil disimpan.", "success");
  } catch (error) {
    console.error("Gagal menyimpan branding outlet:", error);
    outletBrandingError.value = `Branding outlet gagal disimpan: ${error.message}`;
    pageError.value = outletBrandingError.value;
  } finally {
    outletBrandingSaving.value = false;
  }
}

async function saveOutletProfile(input) {
  if (
    role.value !== "superadmin" ||
    !activeOutletId.value ||
    outletProfileSaving.value ||
    outletImageUploadSavingOutletId.value
  ) return;
  const outletId = activeOutletId.value;
  outletProfileSaving.value = true;
  pageError.value = "";
  outletProfileError.value = "";
  try {
    const data = await callOutletAction("save_outlet_profile", {
      outletId: input.outletId,
      name: input.name,
      currencyCode: input.currencyCode,
      activeUntil: input.activeUntil,
      activeUntilTime: input.activeUntilTime,
      logoDataUrl: input.logoDataUrl,
      removeLogo: input.removeLogo
    });
    if (!data.outlet || typeof data.outlet.name !== "string") {
      throw new Error("Respons profil outlet tidak valid.");
    }
    const expectedActiveUntil = input.activeUntil || null;
    const expectedActiveUntilTime = expectedActiveUntil
      ? input.activeUntilTime || "00:00"
      : "00:00";
    if (
      data.outlet.activeUntil !== expectedActiveUntil ||
      (data.outlet.activeUntilTime || "00:00") !== expectedActiveUntilTime
    ) {
      throw new Error(
        "Tanggal dan jam kedaluwarsa belum tersimpan. Pastikan migration outlet dan Edge Function manage-users terbaru sudah diterapkan."
      );
    }
    if (activeOutletId.value !== outletId) return;
    outletOptions.value = outletOptions.value.map(outlet =>
      outlet.id === input.outletId
        ? {
            ...outlet,
            name: data.outlet.name,
            logoUrl: data.outlet.logoUrl,
            currencyCode: data.outlet.currencyCode,
            activeUntil: data.outlet.activeUntil,
            activeUntilTime: data.outlet.activeUntilTime,
            recipeImageUploadsEnabled: data.outlet.recipeImageUploadsEnabled
          }
        : outlet
    );
    if (input.outletId === activeOutletId.value) {
      outletProfile.value = data.outlet;
      setOutletCurrencyCode(data.outlet.currencyCode);
      activeOutletName.value = data.outlet.name;
      recipeImageUploadsEnabled.value = data.outlet.recipeImageUploadsEnabled;
    }
    showToast("Profil outlet berhasil disimpan.", "success");
  } catch (error) {
    console.error("Gagal menyimpan profil outlet:", error);
    outletProfileError.value = `Profil outlet gagal disimpan: ${error.message}`;
    pageError.value = outletProfileError.value;
  } finally {
    outletProfileSaving.value = false;
  }
}

async function toggleOutletRecipeImageUploads({ outletId, enabled } = {}) {
  if (
    role.value !== "superadmin" ||
    !outletId ||
    typeof enabled !== "boolean" ||
    outletProfileSaving.value ||
    outletImageUploadSavingOutletId.value
  ) return;

  outletImageUploadSavingOutletId.value = outletId;
  outletProfileError.value = "";
  try {
    const data = await callOutletAction("set_outlet_recipe_image_uploads", {
      outletId,
      enabled
    });
    if (
      data.outletId !== outletId ||
      data.recipeImageUploadsEnabled !== enabled
    ) {
      throw new Error("Respons pengaturan unggah gambar outlet tidak valid.");
    }

    const updatedOutlet = outletOptions.value.find(outlet => outlet.id === outletId);
    if (updatedOutlet) updatedOutlet.recipeImageUploadsEnabled = enabled;
    if (outletId === activeOutletId.value) {
      recipeImageUploadsEnabled.value = enabled;
    }
    const outletName = updatedOutlet?.name || "outlet";
    showToast(`Unggah gambar resep ${enabled ? "diaktifkan" : "dinonaktifkan"} untuk ${outletName}.`, "success");
  } catch (error) {
    console.error("Gagal mengubah akses unggah gambar resep outlet:", error);
    outletProfileError.value = `Akses unggah gambar resep gagal diubah: ${error.message}`;
    pageError.value = outletProfileError.value;
  } finally {
    outletImageUploadSavingOutletId.value = "";
  }
}

async function setOutletInventoryMode({ outletId, inventoryMode } = {}) {
  if (
    role.value !== "superadmin" ||
    !outletId ||
    !["Daily", "Monthly"].includes(inventoryMode) ||
    outletProfileSaving.value ||
    outletInventoryModeSavingOutletId.value
  ) return;

  outletInventoryModeSavingOutletId.value = outletId;
  outletProfileError.value = "";
  try {
    const data = await callOutletAction("set_inventory_mode", {
      outletId,
      inventoryMode
    });
    if (
      data.success !== true ||
      !["Daily", "Monthly"].includes(data.inventoryMode) ||
      (data.pendingInventoryMode !== null &&
        !["Daily", "Monthly"].includes(data.pendingInventoryMode))
    ) {
      throw new Error("Respons pengaturan periode inventory tidak valid.");
    }

    const previousOutlet = outletOptions.value.find(outlet => outlet.id === outletId);
    const cancelledPendingMode = Boolean(previousOutlet?.pendingInventoryMode) &&
      !data.pendingInventoryMode;
    const updateInventoryMode = outlet => ({
      ...outlet,
      inventoryMode: data.inventoryMode,
      pendingInventoryMode: data.pendingInventoryMode,
      inventoryModeEffectiveDate: data.inventoryModeEffectiveDate || null
    });
    outletOptions.value = outletOptions.value.map(outlet =>
      outlet.id === outletId ? updateInventoryMode(outlet) : outlet
    );
    if (outletId === activeOutletId.value) {
      outletProfile.value = updateInventoryMode(outletProfile.value);
    }
    const outletName = outletOptions.value.find(outlet => outlet.id === outletId)?.name || "outlet";
    showToast(
      data.pendingInventoryMode
        ? `Mode inventory ${data.pendingInventoryMode} untuk ${outletName} dijadwalkan mulai ${data.inventoryModeEffectiveDate}.`
        : cancelledPendingMode
          ? `Perubahan mode inventory untuk ${outletName} dibatalkan.`
          : `Mode inventory ${data.inventoryMode} untuk ${outletName} tetap digunakan.`,
      "success"
    );
  } catch (error) {
    console.error("Gagal mengubah periode inventory outlet:", error);
    outletProfileError.value = `Periode inventory gagal diubah: ${error.message}`;
    pageError.value = outletProfileError.value;
  } finally {
    outletInventoryModeSavingOutletId.value = "";
  }
}

async function loadWorkScheduleSettings(outletId = activeOutletId.value) {
  const requestVersion = ++outletScheduleSettingsRequestVersion;
  if (!outletId) {
    outletScheduleSettings.value = normalizeOutletScheduleSettings(
      EMPTY_OUTLET_SCHEDULE_SETTINGS
    );
    outletScheduleSettingsLoading.value = false;
    return;
  }

  outletScheduleSettingsLoading.value = true;
  try {
    const settings = await loadOutletScheduleSettings(supabase, outletId);
    if (
      requestVersion !== outletScheduleSettingsRequestVersion ||
      activeOutletId.value !== outletId
    ) return;
    outletScheduleSettings.value = settings;
    if (pageError.value.startsWith("Pengaturan jadwal outlet gagal dimuat:")) {
      pageError.value = "";
    }
  } catch (error) {
    if (
      requestVersion !== outletScheduleSettingsRequestVersion ||
      activeOutletId.value !== outletId
    ) return;
    console.error("Gagal memuat pengaturan jadwal outlet:", error);
    pageError.value = `Pengaturan jadwal outlet gagal dimuat: ${error.message}`;
  } finally {
    if (requestVersion === outletScheduleSettingsRequestVersion) {
      outletScheduleSettingsLoading.value = false;
    }
  }
}

function handleWorkScheduleSettingsUpdated(settings) {
  outletScheduleSettings.value = normalizeOutletScheduleSettings(settings);
  if (activePage.value === "dashboard") void loadDashboardShift(dashboardDate.value);
}

function resetOutletData() {
  outletScheduleSettingsRequestVersion += 1;
  outletScheduleSettingsLoading.value = false;
  outletScheduleSettings.value = normalizeOutletScheduleSettings(
    EMPTY_OUTLET_SCHEDULE_SETTINGS
  );
  outletBrandingRequestVersion += 1;
  outletBrandingLoading.value = false;
  outletBrandingError.value = "";
  outletBranding.value = normalizeOutletBranding();
  recipeImageUploadsEnabled.value = true;
  setOutletCurrencyCode("IDR");
  outletProfile.value = { name: "", logoUrl: "" };
  outletProfileLoading.value = false;
  outletProfileSaving.value = false;
  outletProfileError.value = "";
  dashboardRows.value = [];
  catalogRows.value = [];
  catalogOriginalRows.value = [];
  catalogRecipeUsedItems.value = new Set();
  dashboardSales.value = {
    total_sales: 0,
    refund_count: 0,
    order_count: 0,
    items_sold: 0,
    daily_sales: [],
    top_products: [],
    order_types: {
      "Dine In": { order_count: 0, total_sales: 0 },
      "Take Away": { order_count: 0, total_sales: 0 }
    }
  };
  dashboardSalesError.value = "";
  dashboardSalesChartDaily.value = [];
  dashboardSalesChartError.value = "";
  dashboardSalesChartPending.value = false;
  dashboardSalesChartLoadedYear.value = null;
  dashboardSalesChartRequestVersion += 1;
  dashboardShiftError.value = "";
  pageError.value = "";
  pendingShiftSwapNotices.value = [];
  shiftSwapFocusRequestId.value = "";
  shiftSwapNotificationSuppressed.value = false;
  pendingLeaveNotices.value = [];
  leaveFocusRequestId.value = "";
  activePreparationNotice.value = null;
  seenPreparationNotificationIds.clear();
}

async function refreshAuthenticatedUser() {
  const { data, error } = await supabase.auth.refreshSession();
  if (error) throw error;
  if (!data.session?.user) throw new Error("Sesi login tidak tersedia setelah memilih outlet.");
  user.value = data.session.user;
  return data.session.user;
}

async function loadOutletOptions() {
  outletSelectionPending.value = true;
  outletSelectionError.value = "";
  try {
    const data = await callOutletAction("list_outlets");
    if (!Array.isArray(data.outlets)) throw new Error("Daftar outlet tidak valid.");
    outletOptions.value = data.outlets.filter(outlet =>
      typeof outlet?.id === "string" && typeof outlet?.name === "string"
    );
    if (!outletOptions.value.length) {
      outletSelectionError.value = "Belum ada outlet. Tambahkan outlet terlebih dahulu.";
    }
    return true;
  } catch (error) {
    console.error("Gagal memuat pilihan outlet:", error);
    outletSelectionError.value = `Daftar outlet gagal dimuat: ${error.message}`;
    return false;
  } finally {
    outletSelectionPending.value = false;
  }
}

function startAuthenticatedFeatures(nextUser) {
  void connectPushNotifications(supabase, nextUser).then(enabled => {
    if (user.value?.id === nextUser.id && canOfferWebPush()) {
      webPushActive.value = enabled;
    }
  }).catch(error => {
    console.error("Registrasi push notification gagal:", error);
    pageError.value = `Notifikasi push gagal diaktifkan: ${error.message}`;
  });
  restorePageForUser(nextUser);
  selectedArea.value = canSelectArea.value ? "waiter" : role.value;
  if (pendingPushNavigation) {
    const detail = pendingPushNavigation;
    pendingPushNavigation = null;
    onPushNotificationOpen({ detail });
  }
  void refreshBootstrapAvailability();
  void loadPendingShiftSwapNotifications();
  void loadPendingLeaveNotifications();
}

async function selectOutlet(outlet) {
  if (!outlet || outletSelectionPending.value) return;
  outletSelectionPending.value = true;
  outletSelectionError.value = "";
  try {
    await callOutletAction("select_outlet", { outletId: outlet.id });
    const nextUser = await refreshAuthenticatedUser();
    const selectedId = nextUser.app_metadata?.current_outlet_id;
    if (selectedId !== outlet.id) {
      throw new Error("Outlet aktif tidak cocok dengan pilihan.");
    }
    resetOutletData();
    activeOutletId.value = selectedId;
    activeOutletName.value = outlet.name;
    outletProfile.value = { name: outlet.name, logoUrl: outlet.logoUrl || "" };
    await loadOutletBranding(outlet.name);
    await loadOutletProfile();
    startRealtime();
    startAuthenticatedFeatures(nextUser);
    if (activePage.value !== "kasir") await loadActivePage();
  } catch (error) {
    console.error("Gagal memilih outlet:", error);
    outletSelectionError.value = `Outlet gagal dipilih: ${error.message}`;
  } finally {
    outletSelectionPending.value = false;
  }
}

async function createOutlet() {
  const name = newOutletName.value.trim();
  if (!name || outletCreatePending.value) return;
  outletCreatePending.value = true;
  outletSelectionError.value = "";
  try {
    const data = await callOutletAction("create_outlet", { name });
    if (!data.outlet?.id || !data.outlet?.name) {
      throw new Error("Respons outlet baru tidak valid.");
    }
    outletOptions.value = [...outletOptions.value, data.outlet];
    newOutletName.value = "";
    outletCreateDialogOpen.value = false;
    await selectOutlet(data.outlet);
  } catch (error) {
    console.error("Gagal membuat outlet:", error);
    outletSelectionError.value = `Outlet gagal dibuat: ${error.message}`;
  } finally {
    outletCreatePending.value = false;
  }
}

function toggleOutletActions(outletId, event) {
  event.stopPropagation();
  if (outletSelectionPending.value || outletCreatePending.value || outletDeletePending.value) return;
  outletActionsOpenId.value = outletActionsOpenId.value === outletId ? "" : outletId;
}

async function deleteOutlet(outlet) {
  if (
    !outlet ||
    role.value.toLowerCase() !== "superadmin" ||
    outletSelectionPending.value ||
    outletCreatePending.value ||
    outletDeletePending.value
  ) return;
  outletActionsOpenId.value = "";
  const confirmed = await requestConfirmation(
    `Hapus outlet "${outlet.name}" secara permanen?\n\nSemua data operasional outlet ini, termasuk transaksi, refund, inventory, jadwal, reservasi, pengaturan outlet, dan akun pengguna non-Superadmin yang ditugaskan ke outlet ini akan dihapus permanen dan tidak dapat dipulihkan. Akun Superadmin tetap dipertahankan.`,
    {
      title: "Hapus outlet permanen",
      cancelLabel: "Batal",
      confirmLabel: "Hapus outlet",
      tone: "danger"
    }
  );
  if (!confirmed) return;

  outletDeletePending.value = true;
  outletSelectionError.value = "";
  try {
    const data = await callOutletAction("delete_outlet", { outletId: outlet.id });
    if (data.success !== true) throw new Error("Server belum mengonfirmasi penghapusan outlet.");
    outletOptions.value = outletOptions.value.filter(item => item.id !== outlet.id);
    if (Array.isArray(data.warnings) && data.warnings.length) {
      const warning = `Outlet "${outlet.name}" sudah dihapus, tetapi pembersihan lanjutan perlu diperiksa: ${data.warnings.join(" ")}`;
      console.error(warning);
      outletSelectionError.value = warning;
    } else {
      showToast(`Outlet "${outlet.name}" berhasil dihapus.`, "success");
    }
    if (!outletOptions.value.length) {
      outletSelectionError.value ||= "Outlet berhasil dihapus. Tambahkan outlet baru untuk melanjutkan.";
    }
  } catch (error) {
    console.error("Gagal menghapus outlet:", error);
    outletSelectionError.value = `Outlet "${outlet.name}" gagal dihapus: ${error.message}`;
  } finally {
    outletDeletePending.value = false;
  }
}

function openOutletCreateDialog() {
  if (outletCreatePending.value || outletSelectionPending.value) return;
  outletSelectionError.value = "";
  newOutletName.value = "";
  outletCreateDialogOpen.value = true;
}

function closeOutletCreateDialog() {
  if (outletCreatePending.value) return;
  outletCreateDialogOpen.value = false;
  outletSelectionError.value = "";
}

async function changeOutlet() {
  if (outletSelectionPending.value || !user.value || role.value.toLowerCase() !== "superadmin") return;
  outletCreateDialogOpen.value = false;
  stopRealtime();
  resetOutletData();
  activeOutletId.value = "";
  activeOutletName.value = "";
  outletOptions.value = [];
  outletSelectionError.value = "";
  outletAccessExpired.value = false;
  outletAccessError.value = "";
  outletAccessPending.value = false;
  outletActiveUntil.value = "";
  outletActiveUntilTime.value = "00:00";
  try {
    await callOutletAction("clear_current_outlet");
    await refreshAuthenticatedUser();
    updatePagePath("outletSelection");
    await loadOutletOptions();
  } catch (error) {
    console.error("Gagal mengosongkan outlet aktif:", error);
    outletSelectionError.value = `Pemilih outlet gagal dibuka: ${error.message}`;
  }
}

async function setAuthenticatedUser(nextUser, freshLogin = false) {
  user.value = nextUser;
  if (!nextUser) {
    setLanguage("id");
    clearLoginExpiry();
    clearOutletExpiryTimer();
    resetLoginForm();
    activePage.value = "dashboard";
    updatePagePath("login", true);
    outletBrandingRequestVersion += 1;
    outletBrandingLoading.value = false;
    outletBrandingSaving.value = false;
    outletBrandingError.value = "";
    outletBranding.value = normalizeOutletBranding();
    recipeImageUploadsEnabled.value = true;
    outletProfile.value = { name: "", logoUrl: "" };
    outletProfileLoading.value = false;
    outletProfileSaving.value = false;
    outletProfileError.value = "";
    outletCreateDialogOpen.value = false;
    newOutletName.value = "";
    activeOutletId.value = "";
    activeOutletName.value = "";
    outletOptions.value = [];
    outletSelectionError.value = "";
    outletAccessExpired.value = false;
    outletAccessError.value = "";
    outletAccessPending.value = false;
    outletActiveUntil.value = "";
    outletActiveUntilTime.value = "00:00";
    dashboardRows.value = [];
    catalogRows.value = [];
    bootstrapAvailable.value = false;
    pendingShiftSwapNotices.value = [];
    shiftSwapFocusRequestId.value = "";
    shiftSwapNotificationSuppressed.value = false;
    pendingLeaveNotices.value = [];
    leaveFocusRequestId.value = "";
    return;
  }

  const nextRole = nextUser.app_metadata?.role;
  const outletPickerRequested = getPageIdFromPath(window.location.pathname) === "outletSelection";
  outletBrandingRequestVersion += 1;
  outletBranding.value = normalizeOutletBranding();
  recipeImageUploadsEnabled.value = true;
  outletProfile.value = { name: "", logoUrl: "" };
  outletProfileLoading.value = false;
  outletProfileError.value = "";
  outletBrandingError.value = "";
  activeOutletId.value = nextRole === "superadmin"
    ? (freshLogin || outletPickerRequested
        ? ""
        : String(nextUser.app_metadata?.current_outlet_id || ""))
    : String(nextUser.app_metadata?.outlet_id || "");
  activeOutletName.value = "";
  setLanguage(nextUser.user_metadata?.preferred_language);
  if (nextRole && !Object.hasOwn(roleLabels, nextRole)) {
    clearLoginExpiry();
    await supabase.auth.signOut();
    resetLoginForm();
    user.value = null;
    activeOutletId.value = "";
    activeOutletName.value = "";
    outletOptions.value = [];
    loginError.value = "Hak akses akun belum dapat ditentukan. Hubungi pengelola aplikasi untuk bantuan.";
    return;
  }
  if (!await configureLoginExpiry(nextUser, freshLogin)) return;
  if (nextRole !== "superadmin" && activeOutletId.value) {
    outletAccessPending.value = true;
    try {
      const outletAccessAllowed = await refreshOutletAccessStatus(nextUser.id);
      outletAccessPending.value = false;
      if (!outletAccessAllowed) {
        restorePageForUser(nextUser);
        return;
      }
    } catch (error) {
      outletAccessPending.value = false;
      console.error("Gagal memeriksa masa aktif outlet:", error);
      outletAccessError.value = `Masa aktif outlet gagal diperiksa: ${error.message}`;
      stopRealtime();
      restorePageForUser(nextUser);
      return;
    }
  }
  if (nextRole === "superadmin") {
    stopRealtime();
    resetOutletData();
    outletOptions.value = [];
    outletSelectionError.value = "";
    try {
      if (freshLogin || outletPickerRequested || !activeOutletId.value) {
        await callOutletAction("clear_current_outlet");
        nextUser = await refreshAuthenticatedUser();
        activeOutletId.value = "";
      }

      const outletsLoaded = await loadOutletOptions();
      if (!outletsLoaded) {
        activeOutletId.value = "";
      } else if (activeOutletId.value) {
        const selectedOutlet = outletOptions.value.find(outlet =>
          outlet.id === activeOutletId.value
        );
        if (!selectedOutlet) {
          activeOutletId.value = "";
          await callOutletAction("clear_current_outlet");
          nextUser = await refreshAuthenticatedUser();
        } else {
          activeOutletName.value = selectedOutlet.name;
          outletProfile.value = {
            name: selectedOutlet.name,
            logoUrl: selectedOutlet.logoUrl || ""
          };
          await loadOutletBranding(selectedOutlet.name);
          await loadOutletProfile();
          startRealtime();
          startAuthenticatedFeatures(nextUser);
        }
      }
    } catch (error) {
      console.error("Gagal memulai sesi pemilihan outlet:", error);
      outletSelectionError.value = `Pemilih outlet gagal dimuat: ${error.message}`;
    }
    restorePageForUser(nextUser);
    return;
  }

  startAuthenticatedFeatures(nextUser);
  if (activeOutletId.value) {
    void loadOutletBranding();
    void loadOutletProfile();
  }
}

async function restoreSession() {
  if (!supabase) {
    sessionPending.value = false;
    return;
  }
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    if (data.session?.user) {
      await setAuthenticatedUser(data.session.user);
    }
  } catch (error) {
    console.error("Gagal memulihkan sesi:", error);
    loginError.value = `Sesi tidak dapat dipulihkan: ${error.message}`;
  } finally {
    sessionPending.value = false;
  }
}

async function login() {
  if (!supabase || loginPending.value) return;
  loginPending.value = true;
  loginError.value = "";
  try {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.value.trim(),
      password: password.value
    });
    if (error) throw error;
    if (rememberMe.value) persistRememberedLogin();
    await setAuthenticatedUser(data.user, true);
    if (
      user.value &&
      !outletSelectionRequired.value &&
      !outletAssignmentMissing.value &&
      activePage.value !== "kasir"
    ) {
      void loadActivePage();
    }
  } catch (error) {
    console.error("Login gagal:", error);
    const message = error.message === "Invalid login credentials"
      ? "Akun tidak ditemukan"
      : error.message;
    loginError.value = `Gagal masuk: ${message}`;
  } finally {
    loginPending.value = false;
  }
}

async function logout() {
  if (!supabase) return;
  pageError.value = "";
  try {
    await disconnectPushNotifications();
  } catch (error) {
    console.error("Gagal menghapus registrasi push saat logout:", error);
    pageError.value = `Registrasi perangkat push gagal dihapus: ${error.message}`;
  }
  const { error } = await supabase.auth.signOut();
  if (error) {
    console.error("Logout gagal:", error);
    pageError.value = `Gagal keluar: ${error.message}`;
    return;
  }
  clearLoginExpiry();
  clearOutletExpiryTimer();
  resetLoginForm();
  user.value = null;
  activeOutletId.value = "";
  activeOutletName.value = "";
  outletOptions.value = [];
  outletAccessExpired.value = false;
  outletAccessError.value = "";
  outletAccessPending.value = false;
  outletActiveUntil.value = "";
  outletActiveUntilTime.value = "00:00";
  webPushActive.value = false;
  activePreparationNotice.value = null;
  seenPreparationNotificationIds.clear();
}

async function toggleWebPushNotifications() {
  if (!user.value || webPushPending.value) return;
  webPushPending.value = true;
  pageError.value = "";
  try {
    if (webPushActive.value) {
      await disableWebPushNotifications();
      webPushActive.value = false;
    } else {
      webPushActive.value = await enableWebPushNotifications(supabase, user.value);
    }
  } catch (error) {
    console.error("Pengaturan Web Push gagal:", error);
    pageError.value = `Notifikasi push: ${error.message}`;
  } finally {
    webPushPending.value = false;
  }
}

async function changeLanguage(event) {
  if (!user.value || languageSaving.value) return;
  const previousLanguage = language.value;
  const selectedLanguage = typeof event === "string" ? event : event.target.value;
  const nextLanguage = normalizeLanguage(selectedLanguage);
  setLanguage(nextLanguage);
  languageSaving.value = true;
  pageError.value = "";
  try {
    const { data, error } = await supabase.auth.updateUser({
      data: { preferred_language: nextLanguage }
    });
    if (error) throw error;
    if (!data.user) throw new Error("Profil akun tidak tersedia setelah mengubah bahasa.");
    user.value = data.user;
  } catch (error) {
    console.error("Gagal menyimpan pilihan bahasa akun:", error);
    setLanguage(previousLanguage);
    pageError.value = `Pilihan bahasa gagal disimpan: ${error.message}`;
  } finally {
    languageSaving.value = false;
  }
}

function navigateTo(pageId) {
  if (
    outletSelectionRequired.value ||
    outletAssignmentMissing.value ||
    outletAccessExpired.value ||
    outletAccessError.value
  ) return;
  if (!visiblePages.value.some(page => page.id === pageId)) return;
  if (mobileNavigation.value && navigationDropdownOpen.value) {
    closeNavigationDropdown();
  }
  const pageChanged = activePage.value !== pageId;
  activePage.value = pageId;
  saveActivePage(pageId);
  updatePagePath(pageId);
  if (!pageChanged) return;
  void loadActivePage();
}

function navigateToLoginRoute() {
  const pathPage = getPageIdFromPath(window.location.pathname);
  if (pathPage && !nonContentPageIds.has(pathPage) && pathPage !== "kasir") {
    saveActivePage(pathPage);
  }
  updatePagePath("login", true);
}

function saveActivePage(pageId) {
  try {
    sessionStorage.setItem(ACTIVE_PAGE_STORAGE_KEY, pageId);
  } catch (error) {
    console.warn("Halaman terakhir tidak dapat disimpan untuk pemulihan:", error);
  }
}

function updatePagePath(pageId, replace = false) {
  const nextPath = getPagePath(pageId);
  const nextUrl = `${nextPath}${window.location.search}${window.location.hash}`;
  const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (currentUrl === nextUrl) return;
  const method = replace ? "replaceState" : "pushState";
  window.history[method](window.history.state, "", nextUrl);
}

function restorePageForUser(nextUser) {
  const pathPage = getPageIdFromPath(window.location.pathname);
  let savedPage = null;
  try {
    savedPage = sessionStorage.getItem(ACTIVE_PAGE_STORAGE_KEY);
  } catch (error) {
    console.warn("Halaman terakhir tidak dapat dipulihkan:", error);
  }
  const defaultPage = nextUser.app_metadata?.role === "Kasir" ? "kasir" : "dashboard";
  const requestedPage = (nonContentPageIds.has(pathPage) ? null : pathPage) ||
    savedPage ||
    defaultPage;
  const pageId = visiblePages.value.some(page => page.id === requestedPage)
    ? requestedPage
    : defaultPage;
  activePage.value = pageId;
  saveActivePage(pageId);
  const routeId = outletSelectionRequired.value
    ? "outletSelection"
    : outletAssignmentMissing.value
      ? "outletAssignment"
      : outletAccessExpired.value || outletAccessError.value
        ? "outletExpired"
        : pageId;
  updatePagePath(routeId, true);
}

function onNavigationPopState() {
  if (!user.value) {
    navigateToLoginRoute();
    return;
  }
  const pathPage = getPageIdFromPath(window.location.pathname);
  if (outletSelectionRequired.value) {
    if (pathPage && pathPage !== "outletSelection" &&
      visiblePages.value.some(page => page.id === pathPage)) {
      saveActivePage(pathPage);
    }
    updatePagePath("outletSelection", true);
    return;
  }
  if (outletAssignmentMissing.value) {
    if (pathPage && !nonContentPageIds.has(pathPage) && pathPage !== "kasir" &&
      visiblePages.value.some(page => page.id === pathPage)) {
      saveActivePage(pathPage);
    }
    updatePagePath("outletAssignment", true);
    return;
  }
  if (outletAccessExpired.value || outletAccessError.value) {
    updatePagePath("outletExpired", true);
    return;
  }
  const defaultPage = role.value === "Kasir" ? "kasir" : "dashboard";
  const pageId = visiblePages.value.some(page => page.id === pathPage)
    ? pathPage
    : defaultPage;
  activePage.value = pageId;
  saveActivePage(pageId);
  if (pageId !== pathPage) updatePagePath(pageId, true);
  void loadActivePage();
}

function onPushNotificationOpen(event) {
  const data = event.detail || {};
  if (!user.value) {
    pendingPushNavigation = data;
    return;
  }

  if (data.page === "schedule") {
    if (data.request_type === "swap" && data.request_id) {
      shiftSwapFocusRequestId.value = data.request_id;
    } else if (data.request_type === "leave" && data.request_id) {
      leaveFocusRequestId.value = data.request_id;
    }
    navigateTo("schedule");
  } else if (data.page === "attendance" || data.page === "inventory") {
    navigateTo(data.page);
  } else if (data.page === "orders") {
    if (
      data.preparation_order_id &&
      ["barista", "kitchen"].includes(role.value)
    ) {
      activePreparationNotice.value = {
        ticketId: String(data.preparation_order_id)
      };
    } else {
      navigateTo("orders");
    }
  }
}

function showPreparationOrderNotice(data) {
  const ticketId = claimPreparationOrderNotice(
    seenPreparationNotificationIds,
    role.value,
    data
  );
  if (!ticketId) return false;
  activePreparationNotice.value = { ticketId };
  return true;
}

async function showPreparationOrderNoticeIfClockedIn(data) {
  if (!supabase || !user.value?.id) return false;
  try {
    const { data: attendance, error } = await supabase
      .from("attendance_records")
      .select("clock_in_at, clock_out_at")
      .eq("user_id", user.value.id)
      .is("clock_out_at", null)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!isAttendanceActive(attendance)) return false;
    return showPreparationOrderNotice(data);
  } catch (error) {
    console.error("Gagal memeriksa Clock In untuk notifikasi pesanan:", error);
    pageError.value = `${translate("Status Clock In gagal diverifikasi:")} ${error.message}`;
    return false;
  }
}

function onPushNotificationReceived(event) {
  const notification = event.detail || {};
  const data = notification.data || notification;
  if (
    data.action === "cancel_preparation_order" &&
    data.preparation_order_id
  ) {
    dismissCompletedPreparationOrder(
      data.preparation_order_id,
      data.previous_notification_tag
    );
    return;
  }
  if (data.page === "orders") {
    showPreparationOrderNotice(data);
    return;
  }
  if (notification.body) showToast(notification.body);
}

function dismissCompletedPreparationOrder(ticketId, previousNotificationTag = "") {
  const normalizedTicketId = String(ticketId);
  if (activePreparationNotice.value?.ticketId === normalizedTicketId) {
    activePreparationNotice.value = null;
  }
  void dismissPreparationOrderNotification(
    normalizedTicketId,
    String(previousNotificationTag || "")
  ).catch(error => {
    console.error("Gagal menghapus notifikasi pesanan yang selesai:", error);
  });
}

function openPreparationOrders() {
  activePreparationNotice.value = null;
  navigateTo("orders");
}

function onPushNotificationError(event) {
  const message = event.detail?.message || "Terjadi kesalahan registrasi push.";
  console.error("Push notification:", message);
  pageError.value = `Notifikasi push: ${message}`;
}

async function edgeFunctionErrorMessage(error) {
  const response = error?.context;
  if (response && typeof response.clone === "function") {
    const body = await response.clone().text();
    if (body) {
      try {
        const parsed = JSON.parse(body);
        if (typeof parsed.error === "string") return parsed.error;
      } catch {
        return body;
      }
    }
  }
  return error?.message || "Permintaan gagal.";
}

async function refreshBootstrapAvailability() {
  bootstrapAvailable.value = false;
  bootstrapError.value = "";
  if (!user.value || isAdmin.value || isTester.value || role.value === "Kasir") return;
  try {
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: { action: "bootstrap_status" }
    });
    if (error) throw new Error(await edgeFunctionErrorMessage(error));
    if (typeof data?.available !== "boolean") {
      throw new Error(data?.error || "Status bootstrap admin tidak valid.");
    }
    bootstrapAvailable.value = data.available;
  } catch (error) {
    console.error("Gagal memeriksa bootstrap admin:", error);
    bootstrapError.value = `Status aktivasi admin pertama gagal dimuat: ${error.message}`;
  }
}

async function bootstrapAdmin() {
  if (!user.value || bootstrapPending.value || !bootstrapAvailable.value) return;
  const confirmed = await requestConfirmation("Aktifkan akun yang sedang login sebagai admin pertama?", {
    confirmLabel: "Aktifkan admin"
  });
  if (!confirmed) return;
  bootstrapPending.value = true;
  bootstrapError.value = "";
  try {
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: { action: "bootstrap" }
    });
    if (error) throw new Error(await edgeFunctionErrorMessage(error));
    if (!data?.success) throw new Error(data?.error || "Gagal mengaktifkan admin.");

    bootstrapAvailable.value = false;
    const { data: sessionData, error: refreshError } = await supabase.auth.refreshSession();
    if (refreshError) {
      throw new Error("Role Admin sudah ditetapkan, tetapi sesi belum diperbarui. Keluar lalu masuk kembali.");
    }
    const refreshedUser = sessionData.session?.user || sessionData.user;
    if (!refreshedUser) throw new Error("Sesi akun tidak tersedia setelah aktivasi Admin.");
    await setAuthenticatedUser(refreshedUser);
    await loadActivePage();
  } catch (error) {
    console.error("Bootstrap admin gagal:", error);
    bootstrapError.value = `Gagal mengaktifkan Admin: ${error.message}`;
  } finally {
    bootstrapPending.value = false;
  }
}

async function changeCatalogArea(area) {
  if (!visibleCatalogAreas.value.includes(area)) return;
  catalogArea.value = area;
  catalogSearchQuery.value = "";
  await loadCatalog(area);
}

function changeInventoryArea(area) {
  if (!areas.includes(area)) return;
  selectedArea.value = area;
}

function handleLoggedOut() {
  user.value = null;
  activeOutletId.value = "";
  activeOutletName.value = "";
  outletOptions.value = [];
  setLanguage("id");
  activePage.value = "dashboard";
  updatePagePath("login", true);
  activePreparationNotice.value = null;
  seenPreparationNotificationIds.clear();
  pendingShiftSwapNotices.value = [];
  shiftSwapFocusRequestId.value = "";
  shiftSwapNotificationSuppressed.value = false;
  pendingLeaveNotices.value = [];
  leaveFocusRequestId.value = "";
}

function dispatchRealtimeDataUpdated(table) {
  window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
    detail: { table }
  }));
}

function scheduleProductsRealtimeRefresh() {
  if (productsRealtimeRefreshTimer) {
    window.clearTimeout(productsRealtimeRefreshTimer);
  }
  productsRealtimeRefreshTimer = window.setTimeout(() => {
    productsRealtimeRefreshTimer = null;
    dispatchRealtimeDataUpdated("products");
  }, 750);
}

function addPendingShiftSwapNotice(request) {
  if (
    !request?.id ||
    request.recipient_id !== user.value?.id ||
    request.status !== "pending" ||
    pendingShiftSwapNotices.value.some(item => item.id === request.id)
  ) return;
  pendingShiftSwapNotices.value.push(request);
}

async function loadPendingShiftSwapNotifications() {
  if (
    !supabase ||
    !user.value?.id ||
    !["waiter", "barista", "kitchen"].includes(role.value)
  ) return;

  shiftSwapNotificationError.value = "";
  const { data, error } = await supabase
    .from("schedule_shift_swap_requests")
    .select("id, week_start, shift_date, requester_id, recipient_id, requester_employee_name, recipient_employee_name, requester_shift_code, recipient_shift_code, status, created_at")
    .eq("recipient_id", user.value.id)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) {
    console.error("Gagal memuat permintaan tukar shift:", error);
    shiftSwapNotificationError.value = `Notifikasi tukar shift tidak dapat dimuat: ${error.message}`;
    return;
  }
  data.forEach(addPendingShiftSwapNotice);
}

function addPendingLeaveNotice(request) {
  if (
    !request?.id ||
    !isAdmin.value ||
    request.status !== "pending" ||
    pendingLeaveNotices.value.some(item => item.id === request.id)
  ) return;
  pendingLeaveNotices.value.push(request);
}

async function loadPendingLeaveNotifications() {
  if (!supabase || !isAdmin.value) return;
  leaveNotificationError.value = "";
  const { data, error } = await supabase
    .from("schedule_leave_requests")
    .select("id, week_start, leave_date, requester_id, employee_name, shift_code, reason, status, created_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) {
    console.error("Gagal memuat pengajuan izin untuk Admin:", error);
    leaveNotificationError.value = `Notifikasi pengajuan izin tidak dapat dimuat: ${error.message}`;
    return;
  }
  data.forEach(addPendingLeaveNotice);
}

function handleShiftSwapRealtime(payload) {
  const request = payload.new;
  if (payload.eventType === "DELETE") {
    pendingShiftSwapNotices.value = pendingShiftSwapNotices.value
      .filter(item => item.id !== payload.old?.id);
    dispatchRealtimeDataUpdated("schedule_shift_swap_requests");
    return;
  }

  if (request?.status === "pending") {
    addPendingShiftSwapNotice(request);
  } else if (request?.id) {
    pendingShiftSwapNotices.value = pendingShiftSwapNotices.value
      .filter(item => item.id !== request.id);
    if (request.requester_id === user.value?.id) {
      const accepted = request.status === "accepted";
      const decision = accepted ? "diterima" : "ditolak";
      showToast(
        `Permintaan tukar shift kamu ${decision} oleh ${request.recipient_employee_name}.`,
        accepted ? "success" : "error"
      );
    }
  }
  dispatchRealtimeDataUpdated("schedule_shift_swap_requests");
}

function handleLeaveRequestRealtime(payload) {
  const request = payload.new;
  if (payload.eventType === "DELETE") {
    pendingLeaveNotices.value = pendingLeaveNotices.value
      .filter(item => item.id !== payload.old?.id);
  } else if (request?.status === "pending") {
    addPendingLeaveNotice(request);
  } else if (request?.id) {
    pendingLeaveNotices.value = pendingLeaveNotices.value
      .filter(item => item.id !== request.id);
    if (request.requester_id === user.value?.id) {
      showToast(request.status === "approved"
        ? "Pengajuan izin kamu disetujui Admin; jadwal ditandai IZIN."
        : "Pengajuan izin kamu ditolak Admin.",
      request.status === "approved" ? "success" : "error");
    }
  }
  dispatchRealtimeDataUpdated("schedule_leave_requests");
}

function dismissScheduleNotice() {
  if (activeScheduleNotice.value?.type === "swap") {
    pendingShiftSwapNotices.value.shift();
  } else if (activeScheduleNotice.value?.type === "leave") {
    pendingLeaveNotices.value.shift();
  }
}

function openScheduleNotice() {
  const notice = activeScheduleNotice.value;
  if (!notice) return;
  shiftSwapNotificationSuppressed.value = true;
  if (notice.type === "swap") {
    pendingShiftSwapNotices.value.shift();
    shiftSwapFocusRequestId.value = notice.request.id;
  } else {
    pendingLeaveNotices.value.shift();
    leaveFocusRequestId.value = notice.request.id;
  }
  navigateTo("schedule");
}

function formatShiftSwapDate(date) {
  if (!date) return "";
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(`${date}T00:00:00Z`));
}

function scheduleDashboardSalesRefresh() {
  if (dashboardSalesRefreshTimer) window.clearTimeout(dashboardSalesRefreshTimer);
  dashboardSalesRefreshTimer = window.setTimeout(() => {
    dashboardSalesRefreshTimer = undefined;
    if (activePage.value === "dashboard" && isAdmin.value) {
      void loadDashboardSales();
      void loadDashboardSalesChart();
    }
  }, 180);
}

function refreshAfterRealtimeReconnect() {
  const tables = [
    "inventory_catalog_items",
    "inventory_area_columns",
    "work_schedules",
    "schedule_shift_swap_requests",
    "schedule_leave_requests"
  ];
  if (role.value !== "Kasir") {
    tables.push(
      "inventory_sessions",
      "inventory_daily_movements",
      "inventory_monthly_closings"
    );
  }
  if (isAdmin.value || role.value === "barista" ||
      role.value === "kitchen" || role.value === "tester") {
    tables.push("barista_recipes_shared");
  }
  if (isAdmin.value || role.value === "Kasir" ||
      role.value === "barista" || role.value === "kitchen") {
    tables.push("products");
  }
  if (isAdmin.value || role.value === "Kasir" || role.value === "barista") {
    tables.push("categories");
  }
  if (isAdmin.value || role.value === "Kasir") {
    tables.push("kasir_charges");
    tables.push("kasir_promotions");
    tables.push("payment_methods");
    tables.push("order_item_refunds");
  }
  if (role.value === "Kasir") {
    tables.push("kasir_shifts");
  }
  if (role.value === "barista" || role.value === "kitchen") {
    tables.push("kasir_preparation_orders");
  }
  if (isAdmin.value) {
    tables.push("orders");
    tables.push("kasir_shifts");
  }

  tables.forEach(dispatchRealtimeDataUpdated);
  void loadPendingShiftSwapNotifications();
  void loadPendingLeaveNotifications();
  if (activePage.value === "catalog") void loadCatalog();
  if (activePage.value === "dashboard") void loadDashboard();
}

function scheduleRealtimeRetry(generation) {
  if (generation !== realtimeGeneration || realtimeRetryTimer) return;
  const failedChannel = realtimeChannel;
  realtimeChannel = null;
  realtimeGeneration += 1;
  if (failedChannel && supabase) void supabase.removeChannel(failedChannel);

  const delay = realtimeRetryDelay;
  realtimeRetryDelay = Math.min(realtimeRetryDelay * 2, 30000);
  realtimeRetryTimer = window.setTimeout(() => {
    realtimeRetryTimer = null;
    if (user.value) startRealtime();
  }, delay);
}

function startRealtime() {
  if (
    !supabase ||
    !user.value ||
    outletSelectionRequired.value ||
    outletAssignmentMissing.value ||
    outletAccessExpired.value ||
    outletAccessError.value ||
    realtimeChannel
  ) return;
  const generation = ++realtimeGeneration;
  let channel = supabase
    .channel("kopinisihub-vue-live-updates")
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "inventory_catalog_items"
    }, () => {
      window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
        detail: { table: "inventory_catalog_items" }
      }));
      if (activePage.value === "catalog") void loadCatalog();
      if (activePage.value === "dashboard") void loadDashboard();
    });

  channel = channel
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "inventory_area_columns"
    }, () => {
      window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
        detail: { table: "inventory_area_columns" }
      }));
    })
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "schedule_shift_swap_requests"
    }, handleShiftSwapRealtime)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "schedule_leave_requests"
    }, handleLeaveRequestRealtime)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "work_schedules"
    }, () => {
      window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
        detail: { table: "work_schedules" }
      }));
      if (activePage.value === "dashboard") void loadDashboard();
    });

  if (role.value !== "Kasir") {
    channel = channel
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "attendance_location_settings"
      }, () => {
        dispatchRealtimeDataUpdated("attendance_location_settings");
      })
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "inventory_sessions"
      }, () => {
        window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
          detail: { table: "inventory_sessions" }
        }));
        if (activePage.value === "dashboard") void loadDashboard();
      })
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "inventory_daily_movements"
      }, () => {
        window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
          detail: { table: "inventory_daily_movements" }
        }));
      })
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "inventory_monthly_closings"
      }, () => {
        window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
          detail: { table: "inventory_monthly_closings" }
        }));
        if (activePage.value === "dashboard") void loadDashboard();
      });
  }

  if (isAdmin.value || role.value === "Kasir") {
    channel = channel
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "orders"
      }, () => {
        dispatchRealtimeDataUpdated("orders");
        if (isAdmin.value) scheduleDashboardSalesRefresh();
      });
  }

  if (isAdmin.value) {
    channel = channel
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "order_items"
      }, scheduleDashboardSalesRefresh);
  }

  if (isAdmin.value || role.value === "Kasir") {
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "order_item_refunds"
    }, () => {
      dispatchRealtimeDataUpdated("order_item_refunds");
    });
    channel = channel.on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "kasir_charges"
    }, () => {
        dispatchRealtimeDataUpdated("kasir_charges");
    });
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "kasir_promotions"
    }, () => {
      dispatchRealtimeDataUpdated("kasir_promotions");
    });
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "payment_methods"
    }, () => {
      dispatchRealtimeDataUpdated("payment_methods");
    });
  }

  if (role.value === "Kasir" || isAdmin.value) {
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "kasir_shifts"
    }, () => {
      dispatchRealtimeDataUpdated("kasir_shifts");
    });
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "kasir_reservations"
    }, () => {
      dispatchRealtimeDataUpdated("kasir_reservations");
    });
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "reservation_deposits"
    }, () => {
      dispatchRealtimeDataUpdated("reservation_deposits");
    });
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "kasir_reservation_pending_orders"
    }, () => {
      dispatchRealtimeDataUpdated("kasir_reservation_pending_orders");
    });
  }

  if (role.value === "barista" || role.value === "kitchen") {
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "kasir_preparation_orders"
    }, payload => {
      if (payload.eventType === "INSERT" && payload.new?.station === role.value) {
        void showPreparationOrderNoticeIfClockedIn({
          page: "orders",
          preparation_order_id: payload.new.id
        });
      }
      if (payload.eventType === "UPDATE" && payload.new?.status === "completed") {
        dismissCompletedPreparationOrder(payload.new.id);
      }
      dispatchRealtimeDataUpdated("kasir_preparation_orders");
    });
  }

  if (isAdmin.value || role.value === "barista" ||
      role.value === "kitchen" || role.value === "tester") {
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "barista_recipes_shared"
    }, () => {
      window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
        detail: { table: "barista_recipes_shared" }
      }));
    });
  }

  if (isAdmin.value || role.value === "Kasir" ||
      role.value === "barista" || role.value === "kitchen") {
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "products"
    }, () => {
      scheduleProductsRealtimeRefresh();
    });
  }

  if (isAdmin.value || role.value === "Kasir" || role.value === "barista") {
    channel = channel.on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "categories"
    }, () => {
      window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
        detail: { table: "categories" }
      }));
    });
  }

  realtimeChannel = channel.subscribe(status => {
    if (generation !== realtimeGeneration) return;
    if (status === "SUBSCRIBED") {
      const reconnecting = realtimeEverConnected;
      realtimeEverConnected = true;
      realtimeRetryDelay = 1000;
      if (realtimeRetryTimer) {
        window.clearTimeout(realtimeRetryTimer);
        realtimeRetryTimer = null;
      }
      if (pageError.value.startsWith("Koneksi data terputus") || pageError.value.startsWith("Data connection lost")) {
        pageError.value = "";
      }
      if (reconnecting) refreshAfterRealtimeReconnect();
      return;
    }
    if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      console.error("Sinkronisasi langsung gagal:", status);
      pageError.value = translate("Koneksi data terputus. Mencoba menghubungkan kembali dan memuat ulang secara otomatis.");
      scheduleRealtimeRetry(generation);
    }
  });
}

function stopRealtime() {
  realtimeGeneration += 1;
  if (realtimeRetryTimer) {
    window.clearTimeout(realtimeRetryTimer);
    realtimeRetryTimer = null;
  }
  if (productsRealtimeRefreshTimer) {
    window.clearTimeout(productsRealtimeRefreshTimer);
    productsRealtimeRefreshTimer = null;
  }
  const channel = realtimeChannel;
  realtimeChannel = null;
  realtimeRetryDelay = 1000;
  realtimeEverConnected = false;
  if (pageError.value.startsWith("Koneksi data terputus") || pageError.value.startsWith("Data connection lost")) {
    pageError.value = "";
  }
  if (channel && supabase) void supabase.removeChannel(channel);
}

function addCatalogItem() {
  if (!canManageSelectedCatalogArea.value) return;
  const name = newItemName.value.trim();
  const normalizedName = name.toLocaleLowerCase("id-ID");
  if (!name) {
    pageError.value = "Nama barang tidak boleh kosong.";
    return;
  }
  if (catalogRows.value.some(item =>
    item.name.toLocaleLowerCase("id-ID") === normalizedName
  )) {
    pageError.value = "Nama barang dalam area ini sudah ada.";
    return;
  }
  catalogRows.value = [
    ...catalogRows.value,
    {
      id: null,
      area: catalogArea.value,
      name,
      unit: newItemUnit.value.trim(),
      sort_order: catalogRows.value.length
    }
  ];
  newItemName.value = "";
  newItemUnit.value = "";
  pageError.value = "";
}

function removeCatalogItem(index) {
  if (!canManageSelectedCatalogArea.value) return;
  const removedItem = catalogRows.value[index];
  if (removedItem?.id) {
    const deletedIds = new Set(deletedCatalogIds.value.get(catalogArea.value) || []);
    deletedIds.add(removedItem.id);
    deletedCatalogIds.value.set(catalogArea.value, deletedIds);
  }
  catalogRows.value = catalogRows.value.filter((_, itemIndex) => itemIndex !== index);
  catalogRows.value = catalogRows.value.map((item, itemIndex) => ({
    ...item,
    sort_order: itemIndex
  }));
}

function syncBaristaDraftNames(previousItems, updatedItems, testing) {
  if (catalogArea.value !== "barista") return false;
  const updatedNamesById = new Map(
    updatedItems.filter(item => item.id != null).map(item => [String(item.id), item.name])
  );
  const renamedNames = new Map();
  for (const item of previousItems) {
    const updatedName = updatedNamesById.get(String(item.id));
    if (updatedName && updatedName !== item.name) renamedNames.set(item.name, updatedName);
  }
  if (!renamedNames.size) return false;

  const storageKey = testing ? "diw_v02_testing" : "diw_v02";
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return false;
    const db = JSON.parse(raw);
    if (!db || !Array.isArray(db.records)) {
      throw new Error("Penyimpanan draft inventory tidak valid.");
    }

    let changed = false;
    for (const record of db.records) {
      if ((record.area || "waiter") !== "barista" || !Array.isArray(record.items)) continue;
      if (!testing && record.closingSubmittedAt) continue;
      let recordChanged = false;
      record.items = record.items.map(item => {
        const name = renamedNames.get(item.name);
        if (!name) return item;
        recordChanged = true;
        return { ...item, name };
      });
      changed ||= recordChanged;
    }
    if (changed) localStorage.setItem(storageKey, JSON.stringify(db));
    return changed;
  } catch (error) {
    console.error("Gagal menyinkronkan nama draft Barista:", error);
    pageError.value = `Katalog tersimpan, tetapi draft Barista gagal disinkronkan: ${error.message}`;
    return false;
  }
}

async function saveCatalog() {
  if (!canManageSelectedCatalogArea.value || !user.value || catalogPending.value) return;
  catalogPending.value = true;
  pageError.value = "";
  const normalizedNames = catalogRows.value.map(item =>
    item.name.trim().toLocaleLowerCase("id-ID")
  );
  if (normalizedNames.some(name => !name) || new Set(normalizedNames).size !== normalizedNames.length) {
    pageError.value = "Pastikan nama barang tidak kosong atau duplikat.";
    catalogPending.value = false;
    return;
  }

  const items = catalogRows.value.map((item, index) => ({
    ...item,
    name: item.name.trim(),
    unit: item.unit.trim(),
    sort_order: index
  }));
  const previousItems = catalogOriginalRows.value.map(item => ({ ...item }));

  try {
    const updates = isAdmin.value ? items.filter(item => item.id) : [];
    const additions = items.filter(item => !item.id).map(item => ({
      area: item.area,
      name: item.name,
      unit: item.unit,
      sort_order: item.sort_order,
      updated_by: user.value.id
    }));
    if (updates.length) {
      const { error } = await supabase
        .from("inventory_catalog_items")
        .upsert(updates.map(item => ({
          ...item,
          updated_by: user.value.id
        })), { onConflict: "id" });
      if (error) throw error;
    }
    const idsToDelete = [...(deletedCatalogIds.value.get(catalogArea.value) || [])];
    if (idsToDelete.length) {
      const { error } = await supabase
        .from("inventory_catalog_items")
        .delete()
        .in("id", idsToDelete);
      if (error) throw error;
    }
    if (additions.length) {
      const { error } = await supabase
        .from("inventory_catalog_items")
        .insert(additions);
      if (error) throw error;
    }
    deletedCatalogIds.value.delete(catalogArea.value);
    syncBaristaDraftNames(previousItems, items, false);
    await loadCatalog(catalogArea.value);
  } catch (error) {
    console.error("Gagal menyimpan katalog:", error);
    pageError.value = `Katalog gagal disimpan: ${error.message}`;
  } finally {
    catalogPending.value = false;
  }
}

onMounted(async () => {
  restoreRememberedLogin();
  navigationMediaQuery = window.matchMedia("(max-width: 900px)");
  syncMobileNavigation();
  navigationMediaQuery.addEventListener("change", syncMobileNavigation);
  document.addEventListener("pointerdown", onAccountMenuOutsideClick);
  window.addEventListener("kopinisihub:push-open", onPushNotificationOpen);
  window.addEventListener("kopinisihub:push-received", onPushNotificationReceived);
  window.addEventListener("kopinisihub:push-error", onPushNotificationError);
  window.addEventListener("online", onAppConnectionRestored);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("popstate", onNavigationPopState);
  for (const eventName of ["pointerdown", "keydown", "touchstart", "scroll", "click", "input", "mousemove"]) {
    window.addEventListener(eventName, onLoginActivity, { passive: true });
  }
  window.addEventListener("storage", onLoginActivityStorage);
  document.addEventListener("visibilitychange", onLoginVisibilityChange);
  const pushParams = new URLSearchParams(window.location.search);
  const pushData = {};
  for (const key of [
    "page",
    "request_type",
    "request_id",
    "operational_date",
    "reminder_type",
    "preparation_order_id"
  ]) {
    const value = pushParams.get(`push_${key}`);
    if (value) {
      pushData[key] = value;
      pushParams.delete(`push_${key}`);
    }
  }
  if (pushData.page) pendingPushNavigation = pushData;
  if (pushData.page) {
    const search = pushParams.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`
    );
  }
  try {
    await initializePushNotificationListeners();
  } catch (error) {
    console.error("Inisialisasi listener push gagal:", error);
    pageError.value = `Listener push gagal diaktifkan: ${error.message}`;
  }
  await restoreSession();
  if (!user.value) navigateToLoginRoute();
  if (!supabase) return;

  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    if (!session?.user) {
      void disconnectPushNotifications().catch(error => {
        console.error("Gagal menghapus registrasi push setelah sesi berakhir:", error);
      });
      clearLoginExpiry();
      clearOutletExpiryTimer();
      resetLoginForm();
      user.value = null;
      activeOutletId.value = "";
      activeOutletName.value = "";
      outletOptions.value = [];
      outletAccessExpired.value = false;
      outletAccessError.value = "";
      outletAccessPending.value = false;
      outletActiveUntil.value = "";
      outletActiveUntilTime.value = "00:00";
      webPushActive.value = false;
      pendingShiftSwapNotices.value = [];
      shiftSwapFocusRequestId.value = "";
      shiftSwapNotificationSuppressed.value = false;
      pendingLeaveNotices.value = [];
      leaveFocusRequestId.value = "";
      stopRealtime();
      navigateToLoginRoute();
      return;
    }
    user.value = session.user;
    setLanguage(session.user.user_metadata?.preferred_language);
    startRealtime();
  });
  authSubscription = data.subscription;
  if (user.value) startRealtime();
  if (
    user.value &&
    !outletSelectionRequired.value &&
    !outletAssignmentMissing.value
  ) await loadActivePage();
});

onUnmounted(() => {
  if (loginIntroTimer !== null) window.clearTimeout(loginIntroTimer);
  navigationMediaQuery?.removeEventListener("change", syncMobileNavigation);
  document.removeEventListener("pointerdown", onAccountMenuOutsideClick);
  window.removeEventListener("kopinisihub:push-open", onPushNotificationOpen);
  window.removeEventListener("kopinisihub:push-received", onPushNotificationReceived);
  window.removeEventListener("kopinisihub:push-error", onPushNotificationError);
  void disconnectPushNotifications().catch(error => {
    console.error("Gagal menghapus registrasi push saat aplikasi dilepas:", error);
  });
  window.removeEventListener("online", onAppConnectionRestored);
  window.removeEventListener("pageshow", onPageShow);
  window.removeEventListener("popstate", onNavigationPopState);
  for (const eventName of ["pointerdown", "keydown", "touchstart", "scroll", "click", "input", "mousemove"]) {
    window.removeEventListener(eventName, onLoginActivity);
  }
  window.removeEventListener("storage", onLoginActivityStorage);
  document.removeEventListener("visibilitychange", onLoginVisibilityChange);
  authSubscription?.unsubscribe();
  stopRealtime();
  void setCashierLandscapeLock(false).catch(error => {
    console.error("Gagal memulihkan orientasi layar:", error);
  });
  if (dashboardSalesRefreshTimer) window.clearTimeout(dashboardSalesRefreshTimer);
  clearLoginExpiryTimers();
  clearOutletExpiryTimer();
});
</script>

<template>
  <ToastHost />
  <ConfirmationHost />
  <Transition name="swap-notice">
    <div
      v-if="activeScheduleNotice && !shiftSwapNotificationSuppressed"
      class="shift-swap-notification-overlay"
      role="presentation"
    >
      <section
        class="shift-swap-notification"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="shift-swap-notification-title"
      >
        <p class="eyebrow">{{ activeScheduleNotice.type === "swap" ? translate("JADWAL SHIFT") : translate("PENGAJUAN IZIN") }}</p>
        <h2 id="shift-swap-notification-title">
          {{ activeScheduleNotice.type === "swap" ? translate("Ada yang minta tuker shift sama kamu!") : translate("Ada pengajuan izin baru!") }}
        </h2>
        <p v-if="activeScheduleNotice.type === 'swap'">
          <strong>{{ activeScheduleNotice.request.requester_employee_name }}</strong>
          {{ translate("ingin bertukar shift pada") }} {{ formatShiftSwapDate(activeScheduleNotice.request.shift_date) }}.
        </p>
        <p v-else>
          <strong>{{ activeScheduleNotice.request.employee_name }}</strong>
          {{ translate("mengajukan izin untuk") }} {{ formatShiftSwapDate(activeScheduleNotice.request.leave_date) }}
          ({{ translate("shift") }} {{ activeScheduleNotice.request.shift_code }}).
        </p>
        <p v-if="activeScheduleNotice.type === 'leave'" class="shift-swap-notification-reason">
          {{ translate("Alasan:") }} {{ activeScheduleNotice.request.reason }}
        </p>
        <div class="shift-swap-notification-actions">
          <button class="secondary-button" type="button" @click="dismissScheduleNotice">
            {{ translate("Nanti") }}
          </button>
          <button class="primary-button" type="button" @click="openScheduleNotice">
            {{ activeScheduleNotice.type === "swap" ? translate("Cek Jadwal Shift") : translate("Review Pengajuan Izin") }}
          </button>
        </div>
      </section>
    </div>
  </Transition>
  <Transition name="swap-notice">
    <div
      v-if="user && activePreparationNotice && !activeScheduleNotice"
      class="shift-swap-notification-overlay"
      role="presentation"
    >
      <section
        class="shift-swap-notification"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="preparation-notification-title"
      >
        <p class="eyebrow">{{ translate(role === "barista" ? "BARISTA" : "KITCHEN") }}</p>
        <h2 id="preparation-notification-title">{{ translate("Ada pesanan baru!") }}</h2>
        <p>{{ translate("Pesanan baru sudah masuk. Buka halaman Pesanan untuk melihat detailnya.") }}</p>
        <div class="shift-swap-notification-actions">
          <button
            class="secondary-button"
            type="button"
            @click="activePreparationNotice = null"
          >
            {{ translate("Nanti") }}
          </button>
          <button class="primary-button" type="button" @click="openPreparationOrders">
            {{ translate("Ke halaman Pesanan") }}
          </button>
        </div>
      </section>
    </div>
  </Transition>
  <div v-if="sessionWarningVisible && user" class="login-session-warning-overlay">
    <section
      class="login-session-warning"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="login-session-warning-title"
      aria-describedby="login-session-warning-message"
    >
      <h2 id="login-session-warning-title">{{ translate("Sesi akan berakhir") }}</h2>
      <p id="login-session-warning-message">
        {{ translate("Kamu tidak aktif hampir 8 jam. Sesi akan otomatis keluar dalam 5 menit.") }}
      </p>
      <div class="login-session-warning-actions">
        <button type="button" class="secondary-button" @click="logout">{{ translate("Keluar sekarang") }}</button>
        <button type="button" class="primary-button" @click="recordLoginActivity(true)">{{ translate("Tetap masuk") }}</button>
      </div>
    </section>
  </div>

  <main v-if="!user" class="login-page" :class="`login-page--${loginIntroStage}`">
    <div class="login-stack">
      <img
        :src="logoUrl"
        class="login-splash-logo"
        :style="{ '--login-logo-start-offset': `${loginLogoStartOffset}px` }"
        ref="loginSplashLogo"
        alt=""
        aria-hidden="true"
      />
      <section
        class="login-card"
        :inert="loginIntroStage !== 'complete'"
        :aria-hidden="loginIntroStage !== 'complete'"
      >
        <h1>{{ translate("Masuk") }}</h1>
        <p class="muted">{{ translate("Gunakan akun yang terdaftar untuk melanjutkan.") }}</p>

        <div v-if="supabaseConfigMissing" class="notice warning">
          {{ translate("Layanan aplikasi belum tersedia. Silakan coba kembali nanti.") }}
        </div>

        <form class="login-form" autocomplete="on" @submit.prevent="login">
          <label>
            {{ translate("Email akun") }}
            <input
              v-model="email"
              name="username"
              type="email"
              autocomplete="username"
              :placeholder="translate('nama@restoran.com')"
              required
              :disabled="!supabase || sessionPending"
            />
          </label>
          <div class="login-password-field">
            <label for="login-password">Password</label>
            <div class="login-password-control">
              <input
                id="login-password"
                v-model="password"
                name="password"
                :type="showPassword ? 'text' : 'password'"
                autocomplete="current-password"
                :placeholder="translate('Password akun')"
                required
                :disabled="!supabase || sessionPending"
              />
              <button
                type="button"
                class="login-password-toggle"
                :aria-label="showPassword ? translate('Sembunyikan password') : translate('Tampilkan password')"
                :aria-pressed="showPassword"
                :disabled="!supabase || sessionPending"
                @click="showPassword = !showPassword"
              >
                <svg v-if="showPassword" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8" />
                  <path d="M9.9 5.2A10.8 10.8 0 0112 5c6.4 0 10 7 10 7a15.7 15.7 0 01-3 3.7M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7c1 0 2-.2 2.9-.5" />
                </svg>
                <svg v-else viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              </button>
            </div>
          </div>
          <label class="login-remember">
            <input v-model="rememberMe" type="checkbox" @change="updateRememberMe" />
            <span>{{ translate("Ingat email di perangkat ini") }}</span>
          </label>
          <button class="primary-button" type="submit" :disabled="!supabase || loginPending || sessionPending">
            {{ sessionPending ? translate("Memeriksa sesi...") : loginPending ? translate("Memproses...") : translate("Masuk") }}
          </button>
        </form>
      </section>
    </div>
  </main>

  <main
    v-else-if="outletAccessPending || outletAccessExpired || outletAccessError"
    class="login-page outlet-expired-page"
    :class="{ 'outlet-access-pending': outletAccessPending }"
  >
    <section class="login-card">
      <header class="brand">
        <img :src="loginLogoUrl" alt="CTI POS" class="login-logo" />
        <div>
          <strong>CTI POS</strong>
          <small>{{ translate("Akses outlet") }}</small>
        </div>
      </header>
      <h1>
        {{ outletAccessPending
          ? translate("Memeriksa masa aktif outlet")
          : outletAccessExpired ? translate("Masa aktif outlet berakhir") : translate("Status outlet belum dapat diperiksa") }}
      </h1>
      <p v-if="outletAccessPending" class="muted outlet-access-status" role="status">
        {{ translate("Mohon tunggu sebentar.") }}
      </p>
      <p v-else-if="outletAccessExpired" class="muted">
        {{ translate("Akses") }} {{ activeOutletName || translate("outlet ini") }} {{ translate("dinonaktifkan mulai") }}
        {{ outletActiveUntil }} {{ translate("pukul") }} {{ outletActiveUntilTime }} WIB. {{ translate("Hubungi Superadmin untuk memperpanjang masa aktif.") }}
      </p>
      <p v-else class="notice warning" role="alert">{{ translate(outletAccessError) }}</p>
      <button
        v-if="outletAccessError || outletAccessExpired"
        class="primary-button"
        type="button"
        :disabled="outletAccessPending"
        @click="retryOutletAccessCheck"
      >
        {{ outletAccessExpired ? translate("Periksa kembali setelah perpanjangan") : translate("Coba periksa lagi") }}
      </button>
      <button class="secondary-button outlet-picker-logout" type="button" @click="logout">
        {{ translate("Keluar") }}
      </button>
    </section>
  </main>

  <main v-else-if="outletSelectionRequired" class="login-page outlet-selection-page">
    <section class="login-card outlet-selection-card">
      <header class="brand">
        <img :src="loginLogoUrl" alt="CTI POS" class="login-logo" />
        <div>
          <strong>CTI POS</strong>
          <small>{{ translate("Pilih outlet untuk melanjutkan") }}</small>
        </div>
      </header>
      <h1>{{ translate("Pilih Outlet") }}</h1>
      <p class="muted">{{ translate("Pilih outlet yang ingin dikelola, atau tambahkan outlet baru.") }}</p>

      <p v-if="outletSelectionPending" class="muted" role="status">{{ translate("Memuat outlet...") }}</p>
      <div v-else-if="outletOptions.length" class="outlet-picker-list">
        <div
          v-for="outlet in outletOptions"
          :key="outlet.id"
          class="outlet-picker-card"
        >
          <button
            class="outlet-picker-option"
            type="button"
            :disabled="outletSelectionPending || outletCreatePending || outletDeletePending"
            @click="selectOutlet(outlet)"
          >
            <span class="outlet-picker-mark" aria-hidden="true">
              <img v-if="outlet.logoUrl" :src="outlet.logoUrl" alt="" />
              <span v-else>O</span>
            </span>
            <span class="outlet-picker-option-info">
              <strong>{{ outlet.name }}</strong>
              <small>{{ translate("Pilih outlet ini") }}</small>
            </span>
          </button>
          <button
            class="outlet-picker-actions-trigger"
            type="button"
            :aria-label="`${translate('Aksi outlet')} ${outlet.name}`"
            :aria-expanded="outletActionsOpenId === outlet.id"
            :disabled="outletSelectionPending || outletCreatePending || outletDeletePending"
            @click="toggleOutletActions(outlet.id, $event)"
          >
            <span aria-hidden="true">⋮</span>
          </button>
          <div v-if="outletActionsOpenId === outlet.id" class="outlet-picker-actions-menu">
            <button
              type="button"
              :disabled="outletDeletePending"
              @click="deleteOutlet(outlet)"
            >
              {{ outletDeletePending ? translate("Menghapus...") : translate("Hapus outlet") }}
            </button>
          </div>
        </div>
        <button
          class="outlet-add-tile"
          type="button"
          :disabled="outletSelectionPending || outletCreatePending || outletDeletePending"
          @click="openOutletCreateDialog"
        >
          <span class="outlet-add-icon" aria-hidden="true">+</span>
          <strong>{{ translate("Tambah Outlet") }}</strong>
        </button>
      </div>
      <div v-else-if="!outletSelectionPending" class="outlet-picker-list">
        <button
          class="outlet-add-tile"
          type="button"
          :disabled="outletSelectionPending || outletCreatePending"
          @click="openOutletCreateDialog"
        >
          <span class="outlet-add-icon" aria-hidden="true">+</span>
          <strong>{{ translate("Tambah Outlet") }}</strong>
        </button>
      </div>

      <p v-if="outletSelectionError && !outletCreateDialogOpen" class="notice warning" role="alert">
        {{ translate(outletSelectionError) }}
      </p>

      <button class="secondary-button outlet-picker-logout" type="button" @click="logout">
        {{ translate("Keluar") }}
      </button>

      <Transition name="outlet-dialog">
        <div
          v-if="outletCreateDialogOpen"
          class="outlet-dialog-backdrop"
          @click.self="closeOutletCreateDialog"
        >
          <section
            class="outlet-create-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="outlet-create-title"
            @keydown.esc.stop="closeOutletCreateDialog"
          >
            <header class="outlet-create-dialog-header">
              <div>
                <h2 id="outlet-create-title">{{ translate("Tambah Outlet") }}</h2>
                <p>{{ translate("Isi nama untuk membuat outlet baru.") }}</p>
              </div>
              <button
                class="outlet-dialog-close"
                type="button"
                :aria-label="translate('Tutup')"
                :disabled="outletCreatePending"
                @click="closeOutletCreateDialog"
              >
                ×
              </button>
            </header>
            <p v-if="outletSelectionError" class="notice warning" role="alert">
              {{ translate(outletSelectionError) }}
            </p>
            <form class="outlet-create-form" @submit.prevent="createOutlet">
              <label for="new-outlet-name">{{ translate("Nama outlet") }}</label>
              <input
                id="new-outlet-name"
                v-model="newOutletName"
                type="text"
                maxlength="100"
                autocomplete="off"
                :placeholder="translate('Contoh: CTI POS Setiabudi')"
                :disabled="outletCreatePending || outletSelectionPending"
                required
                autofocus
              />
              <small>{{ translate("Outlet baru dimulai tanpa menu, stok, atau riwayat transaksi.") }}</small>
              <div class="outlet-dialog-actions">
                <button
                  class="secondary-button"
                  type="button"
                  :disabled="outletCreatePending"
                  @click="closeOutletCreateDialog"
                >
                  {{ translate("Batal") }}
                </button>
                <button
                  class="primary-button"
                  type="submit"
                  :disabled="outletCreatePending || outletSelectionPending || !newOutletName.trim()"
                >
                  {{ outletCreatePending ? translate("Membuat outlet...") : translate("Buat Outlet") }}
                </button>
              </div>
            </form>
          </section>
        </div>
      </Transition>
    </section>
  </main>

  <main v-else-if="outletAssignmentMissing" class="login-page outlet-assignment-page">
    <section class="login-card">
      <header class="brand">
        <img :src="loginLogoUrl" alt="CTI POS" class="login-logo" />
        <div>
          <strong>CTI POS</strong>
          <small>{{ translate("Akses akun outlet") }}</small>
        </div>
      </header>
      <h1>{{ translate("Akun belum terhubung ke outlet") }}</h1>
      <p class="muted">
        {{ translate("Minta Superadmin menetapkan akun ini ke outlet sebelum melanjutkan.") }}
      </p>
      <button class="secondary-button outlet-picker-logout" type="button" @click="logout">
        {{ translate("Keluar") }}
      </button>
    </section>
  </main>

  <div v-else-if="role === 'Kasir'" class="kasir-only-shell">
    <KasirPage
      :employee-name="displayName"
      :employee-id="user?.id || ''"
      :language="language"
      :language-saving="languageSaving"
      :outlet-branding="outletBranding"
      :website-logo-url="outletProfile.logoUrl"
      @language-change="changeLanguage"
      @logout="logout"
    />
  </div>

  <div v-else class="app-shell">
    <header class="app-header">
      <a class="brand" href="#" @click.prevent="navigateTo(role === 'Kasir' ? 'kasir' : 'dashboard')">
        <img
          :src="outletProfile.logoUrl || logoUrl"
          :alt="activeOutletName || 'CTI POS'"
          class="brand-logo"
          :class="{ 'brand-logo-default': !outletProfile.logoUrl }"
        />
        <span>
          <strong>{{ activeOutletName || "CTI POS" }}</strong>
        </span>
      </a>
      <div class="user-panel">
        <button
          v-if="role === 'superadmin' && activeOutletId"
          class="secondary-button outlet-active-pill"
          type="button"
          @click="changeOutlet"
        >
          {{ translate("Outlet") }} {{ activeOutletName || translate("Aktif") }} · {{ translate("Aktif") }}
        </button>
        <button
          class="reference-notification-button"
          type="button"
          :aria-label="translate('Notifikasi')"
          @click="showToast(translate('Tidak ada notifikasi darurat baru.'), 'info')"
        >
          <Bell class="reference-notification-icon" aria-hidden="true" />
          <span class="sr-only">{{ translate("Notifikasi") }}</span>
        </button>
        <label class="language-control">
          <select
            :value="language"
            aria-label="Language"
            :disabled="languageSaving"
            @change="changeLanguage"
          >
            <option value="id">ID</option>
            <option value="en">EN</option>
          </select>
        </label>
        <details
          ref="accountMenuElement"
          class="user-menu"
          :class="{ 'user-menu--open': accountMenuOpen }"
          :open="accountMenuDetailsOpen"
          @keydown.esc.prevent="closeAccountMenu"
        >
          <summary
            class="user-identity user-menu-trigger"
            :aria-label="translate('Menu akun')"
            :aria-expanded="accountMenuOpen"
            aria-controls="account-menu-popover"
            @click.prevent="toggleAccountMenu"
          >
            <span class="user-menu-avatar" aria-hidden="true">{{ accountInitials }}</span>
            <span class="user-menu-trigger-copy">
              <strong>{{ displayName }} · {{ accountRoleLabel }}</strong>
              <small>{{ activeOutletName || user?.email || translate("Outlet belum dipilih") }}</small>
            </span>
            <span class="user-menu-chevron" aria-hidden="true"></span>
          </summary>
          <Transition name="account-menu" @after-leave="finishAccountMenuClose">
            <div v-if="accountMenuOpen" id="account-menu-popover" class="user-menu-popover">
              <div class="user-menu-popover-heading">
                <strong>{{ displayName }}</strong>
                <small>{{ accountRoleLabel }}<span v-if="activeOutletName"> · {{ activeOutletName }}</span></small>
              </div>
              <button class="user-menu-item" type="button" @click="openAccountProfile">
                <UserRound aria-hidden="true" />
                <span>{{ translate("Profil Akun") }}</span>
              </button>
              <button class="user-menu-item user-menu-logout" type="button" @click="logout">
                <LogOut aria-hidden="true" />
                <span>{{ translate("Keluar") }}</span>
              </button>
            </div>
          </Transition>
        </details>
        <button
          v-if="canManageWebPush"
          class="secondary-button web-push-button"
          type="button"
          :disabled="webPushPending"
          @click="toggleWebPushNotifications"
        >
          {{ webPushButtonLabel }}
        </button>
      </div>
    </header>

    <div class="app-layout">
      <nav class="navigation" aria-label="Navigasi utama">
        <p v-if="primaryNavigationPages.length" class="nav-section-label">
          {{ translate("UTAMA") }}
        </p>
        <button
          v-for="page in primaryNavigationPages"
          :key="page.id"
          type="button"
          :class="{ active: activePage === page.id }"
          :aria-current="activePage === page.id ? 'page' : undefined"
          @click="navigateTo(page.id)"
        >
          <component :is="navigationIcon(page.id)" class="nav-page-icon" aria-hidden="true" />
          <span>{{ translate(page.label) }}</span>
        </button>
        <p v-if="operationalPages.length" class="nav-section-label">
          {{ translate("OPERASIONAL") }}
        </p>
        <button
          v-for="page in operationalPages"
          :key="page.id"
          type="button"
          :class="{ active: activePage === page.id }"
          :aria-current="activePage === page.id ? 'page' : undefined"
          @click="navigateTo(page.id)"
        >
          <component :is="navigationIcon(page.id)" class="nav-page-icon" aria-hidden="true" />
          <span>{{ translate(page.label) }}</span>
        </button>
        <details
          v-if="managementPages.length"
          ref="navigationDropdownElement"
          class="nav-dropdown"
          @toggle="positionNavigationDropdown"
        >
          <summary
            :class="{ active: managementPages.some(page => page.id === activePage) }"
            :aria-current="managementPages.some(page => page.id === activePage) ? 'page' : undefined"
            @click.prevent="toggleNavigationDropdown"
          >
            <span class="nav-summary-label">
              <Settings class="nav-page-icon" aria-hidden="true" />
              {{ translate("Kelola") }}
            </span>
          </summary>
          <Teleport to="body" :disabled="!mobileNavigation">
            <Transition name="nav-dropdown-popup" :duration="{ enter: 720, leave: 720 }">
              <div
                v-if="navigationDropdownOpen"
                class="nav-dropdown-menu nav-dropdown-menu-teleported"
                :style="navigationDropdownMenuStyle"
              >
                <button
                  v-for="page in managementPages"
                  :key="page.id"
                  type="button"
                  :class="{ active: activePage === page.id }"
                  :aria-current="activePage === page.id ? 'page' : undefined"
                  @click="closeNavigationDropdown(); navigateTo(page.id)"
                >
                  <component :is="navigationIcon(page.id)" class="nav-page-icon" aria-hidden="true" />
                  <span>{{ translate(page.label) }}</span>
                </button>
              </div>
            </Transition>
          </Teleport>
        </details>
        <p v-if="settingsPages.length" class="nav-section-label">
          {{ translate("PENGATURAN & DATA") }}
        </p>
        <button
          v-for="page in settingsPages"
          :key="page.id"
          type="button"
          :class="{ active: activePage === page.id }"
          :aria-current="activePage === page.id ? 'page' : undefined"
          @click="navigateTo(page.id)"
        >
          <component :is="navigationIcon(page.id)" class="nav-page-icon" aria-hidden="true" />
          <span>{{ translate(page.label) }}</span>
        </button>
      </nav>

      <main class="content">
        <section v-if="activePage === 'dashboard'" class="page-section">
          <div class="section-heading">
            <div>
              <p class="eyebrow">{{ translate("RINGKASAN HARI INI") }}</p>
              <h1>Dashboard</h1>
              <p class="muted">{{ formatDashboardDate(dashboardDate) }} · {{ translate("zona waktu Asia/Jakarta") }}</p>
            </div>
            <button class="primary-button" type="button" @click="navigateTo('inventory')">
              {{ translate("Isi inventory") }}
            </button>
          </div>
          <div v-if="isTester" class="notice">
            {{ translate("Mode Testing: aktivitas inventory tetap lokal; katalog dan jadwal shift mengikuti konfigurasi bersama Admin.") }}
          </div>
          <section v-if="isAdmin" class="dashboard-sales">
            <div class="dashboard-sales-period-row">
              <p class="muted">{{ translate("Ringkasan penjualan berdasarkan periode terpilih") }}</p>
              <div class="dashboard-period-filter" role="group" :aria-label="translate('Periode penjualan')">
                <button
                  v-for="period in dashboardSalesPeriods"
                  :key="period.id"
                  type="button"
                  :class="{ active: dashboardSalesPeriod === period.id }"
                  :aria-pressed="dashboardSalesPeriod === period.id"
                  :disabled="dashboardSalesPending"
                  @click="selectDashboardSalesPeriod(period.id)"
                >
                  {{ translate(period.label) }}
                </button>
              </div>
            </div>
            <div v-if="dashboardSalesError" class="dashboard-sales-error-actions">
              <button class="dashboard-retry" type="button" :disabled="dashboardSalesPending" @click="loadDashboardSales()">
                {{ translate("Coba lagi") }}
              </button>
            </div>
            <p v-else-if="dashboardSalesPending" class="muted">{{ translate("Memuat ringkasan penjualan...") }}</p>
            <template v-else>
              <div class="dashboard-sales-stats">
                <article class="card dashboard-sales-stat highlight">
                  <small>{{ translate(dashboardSales.refund_count > 0 ? "Penjualan setelah refund" : "Penjualan") }}</small>
                  <strong>{{ formatCurrency(dashboardSales.total_sales) }}</strong>
                  <span>{{ translate("Nilai penjualan periode ini") }}</span>
                  <Banknote class="dashboard-card-icon" aria-hidden="true" />
                </article>
                <article class="card dashboard-sales-stat">
                  <small>{{ translate("Transaksi") }}</small>
                  <strong>{{ dashboardSales.order_count }}</strong>
                  <span>{{ translate("Total nota selesai") }}</span>
                  <DollarSign class="dashboard-card-icon" aria-hidden="true" />
                </article>
                <article class="card dashboard-sales-stat">
                  <small>{{ translate("Rata-rata penjualan per menu") }}</small>
                  <strong>{{ dashboardAveragePerMenu === null ? "—" : formatCurrency(dashboardAveragePerMenu) }}</strong>
                  <span>{{ translate("Rata-rata per item terjual") }}</span>
                  <Calculator class="dashboard-card-icon" aria-hidden="true" />
                </article>
                <article class="card dashboard-sales-stat">
                  <small>{{ translate("Menu terjual") }}</small>
                  <strong>{{ dashboardSales.items_sold }}</strong>
                  <span>{{ translate("Total porsi dan minuman") }}</span>
                  <Coffee class="dashboard-card-icon" aria-hidden="true" />
                </article>
              </div>
              <div class="dashboard-sales-details">
                <section class="card dashboard-sales-panel">
                  <div class="dashboard-sales-chart-heading">
                    <div>
                      <h2>{{ translate("Tren penjualan") }}</h2>
                      <p class="muted">{{ dashboardSalesChartCaption }}</p>
                    </div>
                    <div class="dashboard-sales-chart-controls">
                      <div class="dashboard-period-filter" role="group" :aria-label="translate('Tampilan grafik penjualan')">
                        <button
                          v-for="mode in dashboardSalesChartModes"
                          :key="mode.id"
                          type="button"
                          :class="{ active: dashboardSalesChartMode === mode.id }"
                          :aria-pressed="dashboardSalesChartMode === mode.id"
                          :disabled="dashboardSalesChartPending"
                          @click="selectDashboardSalesChartMode(mode.id)"
                        >
                          {{ translate(mode.label) }}
                        </button>
                      </div>
                      <label class="dashboard-sales-chart-year">
                        <span>{{ translate("Tahun") }}</span>
                        <select
                          v-model.number="dashboardSalesChartYear"
                          :disabled="dashboardSalesChartPending"
                          @change="loadDashboardSalesChart"
                        >
                          <option v-for="year in dashboardSalesChartYears" :key="year" :value="year">
                            {{ year }}
                          </option>
                        </select>
                      </label>
                    </div>
                  </div>
                  <div v-if="dashboardSalesChartError" class="dashboard-sales-error-actions">
                    <p class="dashboard-sales-chart-error">{{ translate(dashboardSalesChartError) }}</p>
                    <button
                      class="dashboard-retry"
                      type="button"
                      :disabled="dashboardSalesChartPending"
                      @click="loadDashboardSalesChart"
                    >
                      {{ translate("Coba lagi") }}
                    </button>
                  </div>
                  <p v-else-if="dashboardSalesChartPending" class="muted">
                    {{ translate("Memuat tren penjualan") }} {{ dashboardSalesChartYear }}...
                  </p>
                  <p v-else-if="!dashboardSalesChartRows.length" class="muted">
                    {{ translate("Belum ada data penjualan.") }}
                  </p>
                  <div v-else class="dashboard-sales-chart">
                    <div v-for="row in dashboardSalesChartRows" :key="row.label" class="dashboard-sales-chart-row">
                      <span>{{ row.label }}</span>
                      <div class="dashboard-sales-bar-track" aria-hidden="true">
                        <span :style="{ width: salesBarWidth(row.total_sales) }"></span>
                      </div>
                      <strong>{{ formatCurrency(row.total_sales) }}</strong>
                    </div>
                  </div>
                </section>
                <div class="dashboard-sales-side">
                  <section class="card dashboard-sales-panel dashboard-top-products-panel">
                    <h2>{{ translate("Menu terlaris") }}</h2>
                    <div v-if="!dashboardSales.top_products.length" class="dashboard-empty-top-products">
                      <Medal class="dashboard-empty-medal" aria-hidden="true" />
                      <strong>{{ translate("Belum ada menu terjual") }}</strong>
                      <p class="muted">{{ translate("Data menu paling laris akan muncul otomatis setelah transaksi masuk.") }}</p>
                    </div>
                    <ol v-else class="dashboard-top-products">
                      <li v-for="product in dashboardSales.top_products" :key="product.name">
                        <span><strong>{{ product.name }}</strong><small>{{ product.quantity_sold }} {{ translate("barang") }}</small></span>
                        <strong>{{ formatCurrency(product.sales_total) }}</strong>
                      </li>
                    </ol>
                  </section>
                  <section class="card dashboard-sales-panel dashboard-order-types-panel">
                    <h2>{{ translate("Jenis pesanan") }}</h2>
                    <div class="dashboard-order-type-row">
                      <span class="dashboard-order-type-label">
                        <UtensilsCrossed class="dashboard-order-type-icon" aria-hidden="true" />
                        <span>
                          <strong>{{ translate("Dine In") }}</strong>
                          <small>{{ dashboardSales.order_types["Dine In"].order_count }} {{ translate("Transaksi").toLocaleLowerCase(language === "en" ? "en-US" : "id-ID") }}</small>
                        </span>
                      </span>
                      <strong>{{ formatCurrency(dashboardSales.order_types["Dine In"].total_sales) }}</strong>
                    </div>
                    <div class="dashboard-order-type-row">
                      <span class="dashboard-order-type-label">
                        <PackageOpen class="dashboard-order-type-icon" aria-hidden="true" />
                        <span>
                          <strong>{{ translate("Take Away") }}</strong>
                          <small>{{ dashboardSales.order_types["Take Away"].order_count }} {{ translate("Transaksi").toLocaleLowerCase(language === "en" ? "en-US" : "id-ID") }}</small>
                        </span>
                      </span>
                      <strong>{{ formatCurrency(dashboardSales.order_types["Take Away"].total_sales) }}</strong>
                    </div>
                  </section>
                </div>
              </div>
            </template>
          </section>
          <section v-if="bootstrapAvailable" class="card bootstrap-card">
            <h2>{{ translate("Aktivasi admin pertama") }}</h2>
            <p class="muted">{{ translate("Gunakan hanya pada akun yang sudah ditetapkan untuk menjadi Admin.") }}</p>
            <button class="primary-button" type="button" :disabled="bootstrapPending" @click="bootstrapAdmin">
              {{ translate(bootstrapPending ? "Mengaktifkan..." : "Jadikan akun ini admin pertama") }}
            </button>
          </section>
          <p v-if="pagePending" class="muted">{{ translate("Memuat ringkasan...") }}</p>
          <div v-else>
            <div class="dashboard-operational-strip">
              <div class="dashboard-operational-status">
                <span
                  class="dashboard-operational-indicator"
                  :class="{
                    pending: dashboardAttendanceStatus === 'loading' || (!dashboardClockInDone && !dashboardClockOutDone),
                    error: dashboardAttendanceStatus === 'error'
                  }"
                  aria-hidden="true"
                ></span>
                <span>
                  {{ translate("Status operasional hari ini") }}:
                  <strong>
                    {{ translate(dashboardAttendanceStatus === "loading" ? "Memeriksa..." : dashboardAttendanceStatus === "error" ? "Gagal dimuat" : dashboardClockOutDone ? "Selesai" : dashboardClockInDone ? "Berlangsung" : "Belum dimulai") }}
                  </strong>
                  <small v-if="dashboardShift">· {{ dashboardShift }}</small>
                </span>
              </div>
              <button type="button" class="dashboard-status-link" @click="navigateTo('attendance')">
                {{ translate("Buka Absensi") }} <span aria-hidden="true">→</span>
              </button>
            </div>
            <section class="dashboard-attendance-summary">
              <div class="dashboard-attendance-stats">
                <section class="card dashboard-stat">
                  <small>{{ translate("Clock In") }}</small>
                  <strong v-if="dashboardAttendanceStatus === 'loading'">{{ translate("Memeriksa...") }}</strong>
                  <strong v-else-if="dashboardAttendanceStatus === 'error'" class="attendance-status-error" :title="dashboardAttendanceError">
                    {{ translate("Gagal dimuat") }}
                  </strong>
                  <strong v-else :class="dashboardClockInDone ? 'attendance-present' : 'attendance-absent'">
                    {{ translate(dashboardClockInDone ? "Sudah" : "Belum") }}
                  </strong>
                </section>
                <section class="card dashboard-stat">
                  <small>{{ translate("Clock Out") }}</small>
                  <strong v-if="dashboardAttendanceStatus === 'loading'">{{ translate("Memeriksa...") }}</strong>
                  <strong v-else-if="dashboardAttendanceStatus === 'error'" class="attendance-status-error" :title="dashboardAttendanceError">
                    {{ translate("Gagal dimuat") }}
                  </strong>
                  <strong v-else :class="dashboardClockOutDone ? 'attendance-present' : 'attendance-absent'">
                    {{ translate(dashboardClockOutDone ? "Sudah" : "Belum") }}
                  </strong>
                </section>
              </div>
              <small v-if="dashboardAttendanceStatus === 'error'" class="attendance-status-error">
                {{ translate(dashboardAttendanceError) }}
              </small>
            </section>
            <div class="dashboard-stats">
              <section v-if="isMonthlyInventoryMode" class="card dashboard-stat">
                <small>{{ translate("Stok Opname Bulanan") }} · {{ dashboardDate.slice(0, 7) }}</small>
                <strong>{{ translate(dashboardMonthlyStocktakeSubmitted ? "Submitted" : "Belum") }}</strong>
              </section>
              <template v-else>
                <section class="card dashboard-stat">
                  <small>{{ translate("Opening") }} {{ isTester ? formatDashboardDate(dashboardDate) : translate("hari ini") }}</small>
                  <strong>{{ translate(dashboardOpeningSubmitted ? "Submitted" : "Belum") }}</strong>
                </section>
                <section class="card dashboard-stat">
                  <small>{{ translate("Closing") }} {{ isTester ? formatDashboardDate(dashboardDate) : translate("hari ini") }}</small>
                  <strong>{{ translate(dashboardClosingSubmitted ? "Submitted" : "Belum") }}</strong>
                </section>
              </template>
              <section class="card dashboard-stat">
                <small>{{ translate("Total barang") }} · {{ translate(areaLabels[selectedArea]) }}</small>
                <strong>{{ dashboardCatalogCount }}</strong>
              </section>
            </div>
          </div>
          <section class="card dashboard-activity">
            <div class="card-heading">
              <h2>{{ translate("Aktivitas terbaru") }}</h2>
              <span v-if="pagePending" class="muted">{{ translate("Memuat...") }}</span>
            </div>
            <p v-if="!pagePending && !dashboardRows.length" class="muted">{{ translate("Belum ada aktivitas.") }}</p>
            <ul v-else class="activity-list">
              <li
                v-for="(row, index) in dashboardRows.filter(item =>
                  !['admin', 'superadmin'].includes(item.submitted_by_role)
                )"
                :key="`${row.area}-${row.shift}-${index}`"
              >
                <span>
                  <strong>{{ row.shift }}</strong> · {{ areaLabels[row.area] || row.area }}
                  <small v-if="row.submitted_at">
                    · {{ formatActivityDate(row.submitted_at) }}
                  </small>
                  · {{ translate("oleh") }} {{ row.submitted_by_name || translate("Pengguna") }}
                </span>
              </li>
            </ul>
          </section>
        </section>

        <InventoryPage
          v-else-if="activePage === 'inventory'"
          :user="user"
          :role="role"
          :schedule-settings="outletScheduleSettings"
          :inventory-mode="outletProfile.inventoryMode || 'Daily'"
          :pending-inventory-mode="outletProfile.pendingInventoryMode || null"
          :inventory-mode-effective-date="outletProfile.inventoryModeEffectiveDate || ''"
          :selected-area="selectedArea"
          :areas="areas"
          :area-labels="areaLabels"
          :can-select-area="canSelectArea"
          :is-tester="isTester"
          @area-change="changeInventoryArea"
          @submitted="loadDashboard"
        />

        <AttendancePage
          v-else-if="activePage === 'attendance'"
          :user="user"
          :role="role"
          @attendance-updated="loadDashboardAttendance"
        />

        <RequestOrderPage
          v-else-if="activePage === 'requestOrder'"
          :user="user"
          :role="role"
          :schedule-settings="outletScheduleSettings"
          :selected-area="selectedArea"
          :areas="areas"
          :area-labels="areaLabels"
          :can-select-area="canSelectArea"
          :is-tester="isTester"
          @area-change="changeInventoryArea"
        />

        <RecipesSalesPage
          v-else-if="activePage === 'recipes'"
          :user="user"
          :role="role"
          :recipe-image-uploads-enabled="recipeImageUploadsEnabled"
          mode="recipes"
        />

        <PreparationOrdersPage
          v-else-if="activePage === 'orders'"
          :role="role"
        />

        <CategoriesPage
          v-else-if="activePage === 'categories'"
          :user="user"
        />

        <ChargesPage
          v-else-if="activePage === 'tax'"
          key="tax"
          charge-type="tax"
          page-title="Tax"
          :editable="role === 'admin' || role === 'superadmin'"
        />

        <ChargesPage
          v-else-if="activePage === 'additionalFee'"
          key="additional-fee"
          charge-type="additional_fee"
          page-title="Additional Fee"
          :editable="role === 'admin' || role === 'superadmin'"
        />

        <DiscountPromoPage
          v-else-if="activePage === 'discountPromo'"
          :editable="role === 'admin' || role === 'superadmin'"
        />

        <PaymentMethodsPage
          v-else-if="activePage === 'paymentMethods'"
        />

        <RecipesSalesPage
          v-else-if="activePage === 'salesUpload'"
          :user="user"
          :role="role"
          mode="salesUpload"
        />

        <HistoryPage
          v-else-if="activePage === 'history'"
          :user="user"
          :role="role"
          :inventory-mode="outletProfile.inventoryMode || 'Daily'"
          :pending-inventory-mode="outletProfile.pendingInventoryMode || null"
          :inventory-mode-effective-date="outletProfile.inventoryModeEffectiveDate || ''"
          :selected-area="selectedArea"
          :areas="areas"
          :area-labels="areaLabels"
          :can-select-area="canSelectArea"
          :is-tester="isTester"
          @area-change="changeInventoryArea"
        />

        <BookkeepingPage
          v-else-if="activePage === 'bookkeeping'"
          :outlet-name="activeOutletName"
        />

        <OutletProfilePage
          v-else-if="activePage === 'outletProfile' && role === 'superadmin'"
          :outlets="outletOptions"
          :active-outlet-id="activeOutletId"
          :outlet-name="outletProfile.name || activeOutletName"
          :logo-url="outletProfile.logoUrl"
          :loading="outletProfileLoading"
          :saving="outletProfileSaving || Boolean(outletImageUploadSavingOutletId) || Boolean(outletInventoryModeSavingOutletId)"
          :image-upload-saving-outlet-id="outletImageUploadSavingOutletId"
          :inventory-mode-saving-outlet-id="outletInventoryModeSavingOutletId"
          :error="outletProfileError"
          @save="saveOutletProfile"
          @toggle-image-uploads="toggleOutletRecipeImageUploads"
          @set-inventory-mode="setOutletInventoryMode"
        />

        <ReceiptSettingsPage
          v-else-if="activePage === 'receiptSettings' && role === 'superadmin'"
          :outlet-name="activeOutletName"
          :branding="outletBranding"
          :loading="outletBrandingLoading"
          :saving="outletBrandingSaving"
          :error="outletBrandingError"
          @save="saveOutletBranding"
        />

        <UsersPage
          v-else-if="activePage === 'users'"
          :user="user"
          @logout="handleLoggedOut"
        />

        <SchedulePage
          v-else-if="activePage === 'schedule'"
          :user="user"
          :role="role"
          :schedule-settings="outletScheduleSettings"
          :schedule-settings-loading="outletScheduleSettingsLoading"
          :is-tester="isTester"
          :swap-request-id="shiftSwapFocusRequestId"
          :leave-request-id="leaveFocusRequestId"
          @swap-request-focused="shiftSwapFocusRequestId = ''"
          @leave-request-focused="leaveFocusRequestId = ''"
          @schedule-settings-updated="handleWorkScheduleSettingsUpdated"
        />

        <ExportPage
          v-else-if="activePage === 'export'"
          :user="user"
          :role="role"
          :selected-area="selectedArea"
          :areas="areas"
          :area-labels="areaLabels"
          :can-select-area="canSelectArea"
          :is-tester="isTester"
          @area-change="changeInventoryArea"
        />

        <section v-else-if="activePage === 'catalog'" class="page-section catalog-page">
          <div class="section-heading">
            <div>
              <p class="eyebrow">{{ translate("KATALOG INVENTORY") }}</p>
              <h1>{{ translate("Kelola Barang") }}</h1>
              <p class="muted">
                {{ translate(canManageCatalog ? "Perubahan disimpan ke katalog bersama." : "Katalog mengikuti pembaruan bersama dan bersifat hanya-baca.") }}
              </p>
            </div>
          </div>
          <p v-if="isTester" class="notice">
            {{ translate("Testing menggunakan katalog bersama terbaru. Perubahan data uji tetap terpisah dari katalog operasional.") }}
          </p>
          <p v-if="catalogRecipeUsageError" class="notice warning" role="status">
            {{ translate(catalogRecipeUsageError) }}
          </p>
          <div class="area-tabs" role="group" aria-label="Pilih area katalog">
            <button
              v-for="area in visibleCatalogAreas"
              :key="area"
              type="button"
              :class="{ active: catalogArea === area }"
              @click="changeCatalogArea(area)"
            >
              {{ areaLabels[area] }}
            </button>
          </div>
          <section class="card catalog-card">
            <form v-if="canManageSelectedCatalogArea" class="catalog-add" @submit.prevent="addCatalogItem">
              <input v-model="newItemName" aria-label="Nama barang baru" placeholder="Nama barang baru" maxlength="120" />
              <input v-model="newItemUnit" aria-label="Satuan barang baru" placeholder="Satuan (boleh kosong)" maxlength="40" />
              <button class="secondary-button" type="submit">Tambah barang</button>
            </form>
            <label class="catalog-search">
              <span>{{ translate("Cari nama barang") }}</span>
              <input
                v-model="catalogSearchQuery"
                type="search"
                :aria-label="translate('Cari nama barang')"
                :placeholder="translate('Cari nama barang...')"
                :disabled="pagePending"
              />
            </label>
            <p v-if="pagePending" class="muted">Memuat katalog...</p>
            <div v-else class="table-scroll">
              <table>
                <thead>
                  <tr><th>Nama Barang</th><th>Satuan</th><th v-if="canManageSelectedCatalogArea">Aksi</th></tr>
                </thead>
                <tbody>
                  <tr v-for="entry in visibleCatalogRows" :key="entry.item.id || `new-${entry.index}`">
                    <td>
                      <input
                        v-model="entry.item.name"
                        :aria-label="`Nama barang ${entry.index + 1}`"
                        :class="{ 'catalog-recipe-used': isCatalogRecipeUsed(entry.item.name) }"
                        :title="isCatalogRecipeUsed(entry.item.name) ? 'Digunakan dalam resep' : undefined"
                        maxlength="120"
                        :disabled="!isAdmin"
                      />
                    </td>
                    <td><input v-model="entry.item.unit" :aria-label="`Satuan barang ${entry.index + 1}`" maxlength="40" :disabled="!isAdmin" /></td>
                    <td v-if="canManageSelectedCatalogArea"><button class="text-button" type="button" @click="removeCatalogItem(entry.index)">Hapus</button></td>
                  </tr>
                  <tr v-if="!visibleCatalogRows.length">
                    <td :colspan="canManageSelectedCatalogArea ? 3 : 2" class="empty-cell">
                      {{ catalogRows.length ? translate("Tidak ada barang yang cocok dengan pencarian.") : translate("Katalog area ini belum memiliki barang.") }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="save-row">
              <span class="muted">{{ visibleCatalogRows.length }} / {{ catalogRows.length }} {{ translate("barang ditampilkan") }}</span>
              <button v-if="canManageSelectedCatalogArea" class="primary-button" type="button" :disabled="catalogPending" @click="saveCatalog">
                {{ catalogPending ? "Menyimpan..." : "Simpan perubahan" }}
              </button>
            </div>
          </section>
        </section>

        <section v-else class="page-section">
          <p class="eyebrow">DALAM PROSES MIGRASI</p>
          <h1>{{ translate(visiblePages.find(page => page.id === activePage)?.label) }}</h1>
          <div class="notice warning">
            Halaman ini belum dipindahkan ke Vue. Versi lama tetap tersedia di aplikasi sebelumnya; jangan gunakan halaman ini untuk operasional dulu.
          </div>
        </section>
      </main>
    </div>
    <footer class="app-footer">CTI POS v{{ appVersion }}</footer>
    <Transition name="account-profile">
      <div
        v-if="accountProfileOpen"
        class="account-profile-overlay"
        role="presentation"
        @click.self="closeAccountProfile"
        @keydown.esc.prevent="closeAccountProfile"
      >
        <section
          class="account-profile-dialog"
          role="dialog"
          aria-modal="true"
          :aria-label="translate('Profil Akun')"
        >
          <header class="account-profile-heading">
            <div>
              <p class="eyebrow">{{ translate("Akun") }}</p>
              <h2>{{ translate("Profil Akun") }}</h2>
            </div>
            <button
              ref="accountProfileCloseButton"
              class="account-profile-close"
              type="button"
              :aria-label="translate('Tutup')"
              @click="closeAccountProfile"
            >
              ×
            </button>
          </header>
          <dl class="account-profile-details">
            <div>
              <dt>{{ translate("Nama") }}</dt>
              <dd>{{ displayName }}</dd>
            </div>
            <div>
              <dt>{{ translate("Email") }}</dt>
              <dd>{{ user?.email || "—" }}</dd>
            </div>
            <div>
              <dt>{{ translate("Role") }}</dt>
              <dd>{{ accountRoleLabel }}</dd>
            </div>
            <div v-if="activeOutletName">
              <dt>{{ translate("Outlet aktif") }}</dt>
              <dd>{{ activeOutletName }}</dd>
            </div>
          </dl>
        </section>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.catalog-page > .section-heading { align-items: flex-end; }
.catalog-page > .section-heading h1 { color: #0f172a; font-size: clamp(24px, 3vw, 30px); letter-spacing: -.045em; }
.catalog-page > .section-heading .eyebrow { color: #047857; font-size: 11px; letter-spacing: .13em; }
.catalog-page .area-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 3px;
  width: fit-content;
  max-width: 100%;
  padding: 3px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
}
.catalog-page .area-tabs button { min-height: 34px; padding: 7px 12px; border-radius: 9px; font-size: 12px; }
.catalog-page .card.catalog-card { display: grid; gap: 14px; overflow: hidden; padding: 14px; border: 1px solid #e2e8f0; border-radius: 16px; background: #fff; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.catalog-page .catalog-add { display: grid; grid-template-columns: minmax(180px, 1fr) minmax(140px, .7fr) auto; gap: 9px; padding-bottom: 14px; border-bottom: 1px solid #f1f5f9; }
.catalog-page .catalog-add input,
.catalog-page .catalog-search input,
.catalog-page td input { min-height: 38px; padding: 8px 10px; border: 1px solid #dbe4ea; border-radius: 9px; background: #f8fafc; color: #0f172a; }
.catalog-page .catalog-search { margin: 0; }
.catalog-page .table-scroll { overflow: auto; border: 1px solid #e2e8f0; border-radius: 12px; }
.catalog-page th { padding: 11px 12px; background: #f8fafc; color: #64748b; font-size: 10px; letter-spacing: .06em; text-transform: uppercase; }
.catalog-page td { padding: 9px 12px; border-color: #f1f5f9; }
.catalog-page .save-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.management-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  width: fit-content;
  max-width: 100%;
  margin: 0 0 16px;
  padding: 3px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
}
.management-tabs button {
  min-height: 34px;
  padding: 7px 12px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #475569;
  font-size: 12px;
  font-weight: 650;
  white-space: nowrap;
}
.management-tabs button.active {
  background: #0f172a;
  color: #fff;
  box-shadow: 0 2px 6px rgb(15 23 42 / 15%);
}
.app-shell .reference-notification-button .sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}
.app-shell .user-menu {
  position: relative;
  min-width: 0;
  flex: 0 1 auto;
}
.app-shell .user-menu > .user-menu-trigger {
  display: grid !important;
  grid-template-columns: 30px minmax(0, 1fr) 8px;
  align-items: center;
  gap: 9px;
  width: clamp(180px, 22vw, 260px);
  max-width: 260px;
  min-width: 160px;
  padding: 4px 11px 4px 5px !important;
  border-radius: 999px;
  cursor: pointer;
  list-style: none;
}
.app-shell .user-menu-trigger::-webkit-details-marker { display: none; }
.app-shell .user-menu-avatar {
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border: 1px solid rgb(16 185 129 / 45%);
  border-radius: 50%;
  background: #064e3b;
  color: #a7f3d0;
  font-size: 11px;
  font-weight: 750;
}
.app-shell .user-menu-trigger-copy { display: grid; min-width: 0; gap: 2px; }
.app-shell .user-menu-trigger-copy strong,
.app-shell .user-menu-trigger-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-shell .user-menu-trigger-copy strong { font-size: 11px; }
.app-shell .user-menu-trigger-copy small { font-size: 10px; }
.app-shell .user-menu-chevron {
  width: 7px;
  height: 7px;
  border-right: 1.5px solid #94a3b8;
  border-bottom: 1.5px solid #94a3b8;
  transform: rotate(45deg) translateY(-2px);
  transition: transform 140ms ease;
}
.app-shell .user-menu--open .user-menu-chevron { transform: rotate(225deg) translate(-1px, -1px); }
.app-shell .user-menu-popover {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  z-index: 120;
  width: min(280px, calc(100vw - 24px));
  padding: 8px;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: #fff;
  color: #0f172a;
  box-shadow: 0 18px 48px rgb(15 23 42 / 20%);
}
.account-menu-enter-active,
.account-menu-leave-active {
  transition: opacity 180ms ease, transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
  transform-origin: top right;
}
.account-menu-enter-from,
.account-menu-leave-to { opacity: 0; transform: translateY(-8px); }
.app-shell .user-menu-popover-heading {
  display: grid;
  gap: 4px;
  min-width: 0;
  padding: 9px 10px 12px;
  border-bottom: 1px solid #e2e8f0;
}
.app-shell .user-menu-popover-heading strong,
.app-shell .user-menu-popover-heading small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.app-shell .user-menu-popover-heading strong { color: #0f172a; font-size: 13px; }
.app-shell .user-menu-popover-heading small { color: #64748b; font-size: 11px; }
.app-shell .user-menu-item {
  display: flex;
  width: 100%;
  min-height: 42px;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #334155;
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.app-shell .user-menu-item:hover,
.app-shell .user-menu-item:focus-visible { background: #f1f5f9; color: #0f172a; }
.app-shell .user-menu-item svg { width: 16px; height: 16px; flex: 0 0 16px; }
.app-shell .user-menu-logout { color: #b91c1c; }
.app-shell .user-menu-logout:hover,
.app-shell .user-menu-logout:focus-visible { background: #fef2f2; color: #991b1b; }
.account-profile-overlay {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgb(15 23 42 / 52%);
}
.account-profile-dialog {
  width: min(440px, 100%);
  padding: 22px;
  border: 1px solid #e2e8f0;
  border-radius: 18px;
  background: #fff;
  color: #0f172a;
  box-shadow: 0 24px 70px rgb(15 23 42 / 25%);
}
.account-profile-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.account-profile-heading .eyebrow { margin: 0 0 5px; color: #047857; font-size: 10px; letter-spacing: .12em; }
.account-profile-heading h2 { margin: 0; color: #0f172a; font-size: 20px; letter-spacing: -.03em; }
.account-profile-close {
  display: grid;
  width: 34px;
  height: 34px;
  place-items: center;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  color: #475569;
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}
.account-profile-close:hover,
.account-profile-close:focus-visible { background: #f1f5f9; color: #0f172a; }
.account-profile-details { display: grid; gap: 0; margin: 18px 0 0; }
.account-profile-details > div { display: grid; gap: 5px; padding: 12px 0; border-top: 1px solid #f1f5f9; }
.account-profile-details dt { color: #64748b; font-size: 11px; }
.account-profile-details dd { margin: 0; overflow-wrap: anywhere; color: #0f172a; font-size: 13px; font-weight: 650; }
.account-profile-enter-active,
.account-profile-leave-active { transition: opacity 180ms ease; }
.account-profile-enter-active .account-profile-dialog,
.account-profile-leave-active .account-profile-dialog {
  transition: opacity 220ms ease, transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.account-profile-enter-from,
.account-profile-leave-to { opacity: 0; }
.account-profile-enter-from .account-profile-dialog,
.account-profile-leave-to .account-profile-dialog {
  opacity: 0;
  transform: translateY(14px) scale(0.96);
}
@media (prefers-reduced-motion: reduce) {
  .account-menu-enter-active,
  .account-menu-leave-active { transition: none; }
  .account-profile-enter-active,
  .account-profile-leave-active,
  .account-profile-enter-active .account-profile-dialog,
  .account-profile-leave-active .account-profile-dialog { transition: none; }
}
@media (max-width: 720px) {
  .app-shell .app-header {
    height: auto !important;
    min-height: 64px !important;
    margin: 0 -14px !important;
    padding: 8px 14px !important;
    align-items: center !important;
    flex-wrap: wrap !important;
    gap: 8px !important;
  }
  .app-shell .app-header > .brand {
    min-width: 0;
    flex: 0 1 180px;
    gap: 9px;
  }
  .app-shell .app-header > .brand > span { min-width: 0; }
  .app-shell .app-header > .brand strong { overflow-wrap: anywhere; }
  .app-shell .user-panel {
    width: auto !important;
    min-width: 0;
    flex: 1 1 300px;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 6px !important;
  }
  .app-shell .outlet-active-pill {
    max-width: min(42vw, 190px);
    min-width: 0;
    padding: 6px 9px;
    font-size: 10px;
    line-height: 1.25;
    text-align: center;
    white-space: normal;
  }
  .app-shell .reference-notification-button {
    width: 32px;
    height: 32px;
    flex: 0 0 32px;
  }
  .app-shell .language-control select { width: 40px; min-height: 32px; }
  .app-shell .user-menu > .user-menu-trigger { width: min(240px, 58vw); min-width: 150px; }
  .app-shell .navigation {
    scrollbar-width: none;
  }
  .app-shell .navigation::-webkit-scrollbar { display: none; }
  .app-shell .navigation > button,
  .app-shell .navigation .nav-dropdown > summary {
    flex: 0 0 auto;
    min-height: 38px;
    padding: 8px 10px;
    white-space: nowrap;
  }
  .app-shell .navigation .nav-section-label { display: none; }
}
@media (max-width: 480px) {
  .app-shell .app-header > .brand { flex: 1 0 100%; }
  .app-shell .user-panel { flex: 1 1 100%; justify-content: flex-start; }
}
.catalog-recipe-used {
  border-color: #54a66b !important;
  background: #e2f5e8 !important;
  color: #17613a !important;
}
.catalog-search {
  display: grid;
  width: min(360px, 100%);
  gap: 6px;
  margin-bottom: 14px;
  color: #53656c;
  font-size: 12px;
  font-weight: 650;
}
.catalog-search input { min-height: 38px; }
.language-control {
  position: relative;
  display: inline-flex;
  align-items: center;
  color: #33464d;
}
.language-control::after {
  position: absolute;
  right: 3px;
  width: 6px;
  height: 6px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  content: "";
  pointer-events: none;
  transform: translateY(-2px) rotate(45deg);
}
.language-control select {
  min-height: 36px;
  padding: 4px 17px 4px 2px;
  appearance: none;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font: inherit;
  font-weight: 700;
  transition: color 150ms ease;
}
.language-control:hover { color: #17613a; }
.language-control select:focus-visible {
  outline: 0;
  text-decoration: underline;
  text-underline-offset: 4px;
}
.language-control select:disabled { cursor: wait; opacity: .6; }

.shift-swap-notification-overlay {
  position: fixed;
  z-index: 3400;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgb(12 20 24 / 72%);
}

.shift-swap-notification {
  display: grid;
  width: min(100%, 440px);
  gap: 12px;
  padding: 24px;
  border: 1px solid #e3e9e7;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 20px 60px rgb(0 0 0 / 30%);
}

.shift-swap-notification h2,
.shift-swap-notification p {
  margin: 0;
}

.shift-swap-notification h2 {
  color: #172a33;
}

.shift-swap-notification-reason {
  max-height: 160px;
  overflow: auto;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f5f2f8;
  color: #514461;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.shift-swap-notification-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 6px;
}

.swap-notice-enter-active,
.swap-notice-leave-active {
  transition: opacity 220ms ease;
}

.swap-notice-enter-active .shift-swap-notification,
.swap-notice-leave-active .shift-swap-notification {
  transition: transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.swap-notice-enter-from,
.swap-notice-leave-to {
  opacity: 0;
}

.swap-notice-enter-from .shift-swap-notification,
.swap-notice-leave-to .shift-swap-notification {
  transform: translateY(14px) scale(0.97);
}

@media (prefers-reduced-motion: reduce) {
  .swap-notice-enter-active,
  .swap-notice-leave-active,
  .swap-notice-enter-active .shift-swap-notification,
  .swap-notice-leave-active .shift-swap-notification {
    transition: none;
  }
}

.login-session-warning-overlay {
  position: fixed;
  z-index: 3200;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 18px;
  background: rgb(15 30 27 / 48%);
}

.login-session-warning {
  display: grid;
  width: min(100%, 440px);
  gap: 16px;
  padding: 22px;
  border: 1px solid #e3e9e7;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 20px 60px rgb(0 0 0 / 24%);
}

.login-session-warning h2,
.login-session-warning p {
  margin: 0;
}

.login-session-warning h2 {
  color: #172a33;
  font-size: 18px;
}

.login-session-warning p {
  color: #617079;
  font-size: 14px;
  line-height: 1.5;
}

.login-session-warning-actions {
  display: flex;
  justify-content: flex-end;
  gap: 9px;
}

@media (max-width: 480px) {
  .catalog-page .catalog-add { grid-template-columns: 1fr; }
  .catalog-page .catalog-add button { width: 100%; }
  .catalog-page .save-row { align-items: stretch; flex-direction: column; }
  .catalog-page .save-row button { width: 100%; }
  .login-session-warning-actions {
    flex-direction: column-reverse;
  }
}
</style>
