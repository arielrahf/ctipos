import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bestSellerProductKey,
  buildBestSellerQuantities,
  getBestSellerPeriodRange
} from "../src/domain/bestSellers.js";

test("Best Seller quantities use product IDs and fall back to normalized names", () => {
  assert.deepEqual(buildBestSellerQuantities([
    { product_id: 12, product_name: "Latte", quantity_sold: "8" },
    { product_id: 12, product_name: "Renamed Latte", quantity_sold: 2 },
    { product_id: null, product_name: "  Ice   Tea ", quantity_sold: 4 }
  ]), {
    "id:12": 10,
    "name:ice tea": 4
  });
  assert.equal(bestSellerProductKey(null, " Ice  Tea "), "name:ice tea");
});

test("Best Seller rejects invalid quantities", () => {
  assert.throws(
    () => buildBestSellerQuantities([{ product_id: 1, quantity_sold: "many" }]),
    /Jumlah penjualan/
  );
});

test("Best Seller period uses Jakarta month-to-date boundaries or all time", () => {
  assert.deepEqual(
    getBestSellerPeriodRange("month", new Date("2026-11-23T12:00:00+07:00")),
    {
      start: "2026-10-31T17:00:00.000Z",
      end: "2026-11-23T17:00:00.000Z"
    }
  );
  assert.deepEqual(getBestSellerPeriodRange("all"), { start: null, end: null });
});
