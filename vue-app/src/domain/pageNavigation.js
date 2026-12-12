const pagePaths = Object.freeze({
  login: "/login",
  dashboard: "/dashboard",
  attendance: "/absensi",
  inventory: "/inventory",
  requestOrder: "/request-order",
  recipes: "/resep",
  orders: "/pesanan",
  categories: "/kategori",
  tax: "/tax",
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
  export: "/export-excel",
  outletSelection: "/pilih-outlet",
  outletAssignment: "/outlet-belum-ditetapkan",
  outletExpired: "/masa-aktif-habis"
});

const pageIdsByPath = new Map(
  Object.entries(pagePaths).map(([pageId, path]) => [path, pageId])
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
