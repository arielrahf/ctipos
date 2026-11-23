import { getBookkeepingDateRange, getJakartaDate } from "./bookkeeping.js";

export function bestSellerProductKey(productId, productName) {
  if (productId !== null && productId !== undefined && String(productId).trim()) {
    return `id:${String(productId)}`;
  }
  const name = String(productName || "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
  return name ? `name:${name}` : "";
}

export function buildBestSellerQuantities(rows) {
  if (!Array.isArray(rows)) throw new Error("Data peringkat Best Seller tidak valid.");
  const quantities = {};

  for (const row of rows) {
    const key = bestSellerProductKey(row?.product_id, row?.product_name);
    const quantity = Number(row?.quantity_sold);
    if (!key || !Number.isSafeInteger(quantity) || quantity < 0) {
      throw new Error("Jumlah penjualan Best Seller tidak valid.");
    }
    if (quantity > 0) quantities[key] = (quantities[key] || 0) + quantity;
  }

  return quantities;
}

export function getBestSellerPeriodRange(period, now = new Date()) {
  if (period === "all") return { start: null, end: null };
  if (period !== "month") throw new Error("Periode Best Seller tidak valid.");

  const today = getJakartaDate(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const range = getBookkeepingDateRange(monthStart, today);
  return { start: range.start, end: range.end };
}
