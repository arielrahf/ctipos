const pagePaths = Object.freeze({
  login: "/login",
  dashboard: "/dashboard",
  attendance: "/attendance",
  inventory: "/inventory",
  requestOrder: "/request-order",
  recipes: "/recipes",
  orders: "/orders",
  categories: "/categories",
  tax: "/tax",
  additionalFee: "/additional-fees",
  discountPromo: "/discount-promotions",
  paymentMethods: "/payment-methods",
  salesUpload: "/sales-upload",
  history: "/history",
  bookkeeping: "/bookkeeping",
  catalog: "/manage-inventory",
  users: "/manage-accounts",
  outletProfile: "/outlet-profile",
  receiptSettings: "/receipt-settings",
  schedule: "/shift-schedule",
  export: "/export-excel",
  outletSelection: "/outlet-selection",
  outletAssignment: "/outlet-assignment-required",
  outletExpired: "/outlet-access-expired"
});

const legacyPagePaths = Object.freeze({
  attendance: "/absensi",
  recipes: "/resep",
  orders: "/pesanan",
  categories: "/kategori",
  additionalFee: "/biaya-tambahan",
  discountPromo: "/diskon-promo",
  paymentMethods: "/metode-pembayaran",
  salesUpload: "/upload-penjualan",
  history: "/riwayat",
  bookkeeping: "/pembukuan",
  catalog: "/kelola-barang",
  users: "/kelola-akun",
  outletProfile: "/kelola-outlet",
  receiptSettings: "/pengaturan-struk",
  schedule: "/jadwal-shift",
  outletSelection: "/pilih-outlet",
  outletAssignment: "/outlet-belum-ditetapkan",
  outletExpired: "/masa-aktif-habis"
});

const pageIdsByPath = new Map(
  [...Object.entries(pagePaths), ...Object.entries(legacyPagePaths)]
    .map(([pageId, path]) => [path, pageId])
);

export function getPagePath(pageId) {
  if (pageId === "kasir") return "/";
  return pagePaths[pageId] || pagePaths.dashboard;
}

export function getPageIdFromPath(pathname) {
  if (typeof pathname !== "string") return null;
  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  return pageIdsByPath.get(normalizedPath) || null;
}
