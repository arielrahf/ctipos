import test from "node:test";
import assert from "node:assert/strict";
import {
  calculatePromotion,
  normalizePromotionCode
} from "../src/domain/discountPromotions.js";

test("promotion codes are normalized for case-insensitive lookup", () => {
  assert.equal(normalizePromotionCode("  diskon10% "), "DISKON10%");
});

test("percentage discount applies to the whole product subtotal", () => {
  const result = calculatePromotion({
    promotion_type: "discount_percentage",
    discount_percentage: 10,
    reward_product_ids: []
  }, [
    { id: 1, price: 18000, quantity: 2, promoFreeQuantity: 0 },
    { id: 2, price: 20000, quantity: 1, promoFreeQuantity: 0 }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.discountAmount, 5600);
});

test("buy X get Y supports different qualifying and reward products", () => {
  const result = calculatePromotion({
    promotion_type: "buy_x_get_y",
    buy_quantity: 2,
    reward_quantity: 1,
    qualifying_product_ids: [1, 2],
    reward_product_ids: [3]
  }, [
    { id: 1, price: 18000, quantity: 1, promoFreeQuantity: 0 },
    { id: 2, price: 20000, quantity: 1, promoFreeQuantity: 0 },
    { id: 3, price: 12000, quantity: 1, promoFreeQuantity: 1 }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.giftsRequired, 1);
  assert.equal(result.discountAmount, 12000);
});

test("minimum spend awards total gifts at the highest qualifying tier", () => {
  const promotion = {
    promotion_type: "minimum_spend_gifts",
    qualifying_product_ids: [1],
    reward_product_ids: [2],
    spend_tiers: [
      { minimum_spend: 50000, gift_quantity: 1 },
      { minimum_spend: 100000, gift_quantity: 2 }
    ]
  };
  const result = calculatePromotion(promotion, [
    { id: 1, price: 50000, quantity: 2, promoFreeQuantity: 0 },
    { id: 2, price: 12000, quantity: 2, promoFreeQuantity: 2 }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.giftsRequired, 2);
  assert.equal(result.qualifyingSubtotal, 100000);
  assert.equal(result.discountAmount, 24000);
});

test("gift quantities that do not match the qualifying tier are rejected", () => {
  const result = calculatePromotion({
    promotion_type: "minimum_spend_gifts",
    qualifying_product_ids: [1],
    reward_product_ids: [2],
    spend_tiers: [{ minimum_spend: 50000, gift_quantity: 1 }]
  }, [
    { id: 1, price: 50000, quantity: 1, promoFreeQuantity: 0 },
    { id: 2, price: 10000, quantity: 2, promoFreeQuantity: 2 }
  ]);

  assert.equal(result.valid, false);
  assert.equal(result.reason, "Pilih tepat 1 produk hadiah untuk promo ini.");
});
