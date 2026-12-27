import test from "node:test";
import assert from "node:assert/strict";
import {
  calculatePromotions,
  calculatePromotion,
  getCashierVisiblePromotions,
  normalizeRetainedPromotionCodes,
  normalizePromotionCode,
  isPromotionCategoryItem
} from "../src/domain/discountPromotions.js";

test("promotion codes are normalized for case-insensitive lookup", () => {
  assert.equal(normalizePromotionCode("  diskon10% "), "DISKON10%");
});

test("cashier shortcut list hides opted-out promotions but keeps legacy rows visible", () => {
  const promotions = [
    { code: "SHOW", show_in_cashier: true },
    { code: "HIDE", show_in_cashier: false },
    { code: "LEGACY" }
  ];

  assert.deepEqual(
    getCashierVisiblePromotions(promotions).map(promotion => promotion.code),
    ["SHOW", "LEGACY"]
  );
});

test("retained promotion codes are normalized and deduplicated in order", () => {
  assert.deepEqual(
    normalizeRetainedPromotionCodes([" diskon10 ", "DISKON10", "", null, "Promo2"]),
    ["DISKON10", "PROMO2"]
  );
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

test("category discount applies to all categories in its selected menu group when none are selected", () => {
  const result = calculatePromotion({
    promotion_type: "discount_category",
    discount_percentage: 10,
    qualifying_menu_group: "Makanan",
    qualifying_category_ids: []
  }, [
    { id: 1, price: 20000, quantity: 2, menu_group: "Makanan", category_id: 1 },
    { id: 2, price: 10000, quantity: 1, menu_group: "Makanan", category_id: 2 },
    { id: 3, price: 15000, quantity: 1, menu_group: "Minuman", category_id: 3 },
    { id: 4, price: 5000, quantity: 2, menu_group: "Makanan", category_id: null }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.qualifyingSubtotal, 60000);
  assert.equal(result.discountAmount, 6000);
});

test("category discount can be limited to selected subcategories", () => {
  const promotion = {
    promotion_type: "discount_category",
    discount_percentage: 10,
    qualifying_menu_group: "Makanan",
    qualifying_category_ids: [1]
  };
  const result = calculatePromotion(promotion, [
    { id: 1, price: 20000, quantity: 2, menu_group: "Makanan", category_id: 1 },
    { id: 2, price: 10000, quantity: 1, menu_group: "Makanan", category_id: 2 },
    { id: 3, price: 15000, quantity: 1, menu_group: "Minuman", category_id: 3 }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.qualifyingSubtotal, 40000);
  assert.equal(result.discountAmount, 4000);
  assert.equal(isPromotionCategoryItem({
    menu_group: "Makanan",
    category_id: 2
  }, promotion), false);
});

test("category discount is invalid when the cart has no matching products", () => {
  const result = calculatePromotion({
    promotion_type: "discount_category",
    discount_percentage: 10,
    qualifying_menu_group: "Makanan",
    qualifying_category_ids: []
  }, [
    { id: 3, price: 15000, quantity: 1, menu_group: "Minuman", category_id: 3 }
  ]);

  assert.equal(result.valid, false);
  assert.equal(result.discountAmount, 0);
});

test("category discount is invalid when rounding produces no discount", () => {
  const result = calculatePromotion({
    promotion_type: "discount_category",
    discount_percentage: 1,
    qualifying_menu_group: "Makanan",
    qualifying_category_ids: []
  }, [
    { id: 1, price: 10, quantity: 1, menu_group: "Makanan", category_id: null }
  ]);

  assert.equal(result.valid, false);
  assert.equal(result.discountAmount, 0);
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

test("percentage promotions stack and cap the combined discount at the item price", () => {
  const result = calculatePromotions([
    { code: "SEVENTY", promotion_type: "discount_percentage", discount_percentage: 70 },
    { code: "SIXTY", promotion_type: "discount_percentage", discount_percentage: 60 }
  ], [
    { id: 1, cartItemId: "line-1", price: 1000, quantity: 1 }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.discountAmount, 1000);
  assert.equal(result.results[0].discountAmount, 700);
  assert.equal(result.results[1].discountAmount, 300);
  assert.equal(result.lineDiscounts.get("line-1"), 1000);
});

test("a category promotion without matching cart items does not cancel valid category discounts", () => {
  const result = calculatePromotions([
    {
      code: "MINUM",
      promotion_type: "discount_category",
      discount_percentage: 15,
      qualifying_menu_group: "Minuman",
      qualifying_category_ids: []
    },
    {
      code: "MAKAN",
      promotion_type: "discount_category",
      discount_percentage: 10,
      qualifying_menu_group: "Makanan",
      qualifying_category_ids: []
    }
  ], [
    {
      id: 1,
      cartItemId: "drink",
      price: 12000,
      quantity: 1,
      menu_group: "Minuman",
      category_id: 2
    }
  ]);

  assert.equal(result.valid, false);
  assert.deepEqual(result.results.map(promotion => promotion.valid), [true, false]);
  assert.equal(result.discountAmount, 1800);
  assert.equal(result.lineDiscounts.get("drink"), 1800);
});

test("category promotions for different menu groups discount their own cart lines", () => {
  const result = calculatePromotions([
    {
      code: "MINUM",
      promotion_type: "discount_category",
      discount_percentage: 15,
      qualifying_menu_group: "Minuman",
      qualifying_category_ids: []
    },
    {
      code: "MAKAN",
      promotion_type: "discount_category",
      discount_percentage: 10,
      qualifying_menu_group: "Makanan",
      qualifying_category_ids: []
    }
  ], [
    {
      id: 1,
      cartItemId: "drink",
      price: 12000,
      quantity: 1,
      menu_group: "Minuman",
      category_id: 2
    },
    {
      id: 2,
      cartItemId: "food",
      price: 20000,
      quantity: 1,
      menu_group: "Makanan",
      category_id: 3
    }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.discountAmount, 3800);
  assert.equal(result.lineDiscounts.get("drink"), 1800);
  assert.equal(result.lineDiscounts.get("food"), 2000);
});

test("gift quantities are allocated and audited independently for each promotion", () => {
  const result = calculatePromotions([
    {
      code: "GIFT-A",
      promotion_type: "buy_x_get_y",
      buy_quantity: 1,
      reward_quantity: 1,
      qualifying_product_ids: [1],
      reward_product_ids: [2]
    },
    {
      code: "GIFT-B",
      promotion_type: "minimum_spend_gifts",
      qualifying_product_ids: [1],
      reward_product_ids: [3],
      spend_tiers: [{ minimum_spend: 10000, gift_quantity: 1 }]
    }
  ], [
    { id: 1, cartItemId: "qualifier", price: 10000, quantity: 1 },
    {
      id: 2,
      cartItemId: "gift-a",
      price: 3000,
      quantity: 1,
      promoGiftQuantities: { "GIFT-A": 1 }
    },
    {
      id: 3,
      cartItemId: "gift-b",
      price: 4000,
      quantity: 1,
      promoGiftQuantities: { "GIFT-B": 1 }
    }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.discountAmount, 7000);
  assert.deepEqual(result.results.map(promotion => promotion.giftsRequired), [1, 1]);
  assert.equal(result.lineDiscounts.get("gift-a"), 3000);
  assert.equal(result.lineDiscounts.get("gift-b"), 4000);
});

test("percentage promotions exclude gifts from the discount base and add their values once", () => {
  const result = calculatePromotions([
    { code: "HALF", promotion_type: "discount_percentage", discount_percentage: 50 },
    {
      code: "GIFT",
      promotion_type: "buy_x_get_y",
      buy_quantity: 1,
      reward_quantity: 1,
      qualifying_product_ids: [1],
      reward_product_ids: [2]
    }
  ], [
    { id: 1, cartItemId: "qualifier", price: 1000, quantity: 1 },
    {
      id: 2,
      cartItemId: "gift",
      price: 400,
      quantity: 1,
      promoGiftQuantities: { GIFT: 1 }
    }
  ]);

  assert.equal(result.valid, true);
  assert.equal(result.discountAmount, 900);
  assert.equal(result.lineDiscounts.get("qualifier"), 500);
  assert.equal(result.lineDiscounts.get("gift"), 400);
});
