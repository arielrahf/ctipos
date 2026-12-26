export function normalizePromotionCode(value) {
  return String(value || "").trim().toUpperCase();
}

export function getCashierVisiblePromotions(promotions) {
  return (Array.isArray(promotions) ? promotions : [])
    .filter(promotion => promotion.show_in_cashier !== false);
}

export function normalizeRetainedPromotionCodes(codes) {
  if (!Array.isArray(codes)) return [];
  const normalizedCodes = [];
  const seenCodes = new Set();
  for (const code of codes) {
    const normalizedCode = normalizePromotionCode(code);
    if (!normalizedCode || seenCodes.has(normalizedCode)) continue;
    seenCodes.add(normalizedCode);
    normalizedCodes.push(normalizedCode);
  }
  return normalizedCodes;
}

function isValidAmount(value) {
  return Number.isFinite(Number(value)) && Number(value) >= 0;
}

function selectedFreeQuantity(item) {
  const quantity = Number(item.totalPromoFreeQuantity ?? item.promoFreeQuantity) || 0;
  return Math.max(0, Math.trunc(quantity));
}

function matchingProducts(cart, productIds) {
  const allowedIds = new Set((productIds || []).map(id => String(id)));
  return cart.filter(item => !allowedIds.size || allowedIds.has(String(item.id)));
}

export function isPromotionCategoryItem(item, promotion) {
  const categoryIds = new Set(
    (promotion?.qualifying_category_ids || []).map(id => String(id))
  );
  const itemMenuGroup = item.menu_group ?? item.menuGroup;
  const itemCategoryId = item.category_id ?? item.categoryId;
  return String(itemMenuGroup || "") === String(promotion?.qualifying_menu_group || "") &&
    (!categoryIds.size || categoryIds.has(String(itemCategoryId)));
}

function selectedGiftQuantity(item, code) {
  const allocations = item.promoGiftQuantities;
  if (allocations && typeof allocations === "object" && !Array.isArray(allocations)) {
    const normalizedCode = normalizePromotionCode(code);
    const allocation = Object.entries(allocations).find(([key]) =>
      normalizePromotionCode(key) === normalizedCode
    )?.[1];
    return Math.max(0, Math.trunc(Number(allocation) || 0));
  }
  return selectedFreeQuantity(item);
}

function selectedGifts(cart, rewardProductIds, code) {
  const allowedIds = new Set((rewardProductIds || []).map(id => String(id)));
  const invalidGift = cart.some(item =>
    selectedGiftQuantity(item, code) > 0 &&
    (!allowedIds.has(String(item.id)) || selectedGiftQuantity(item, code) > item.quantity)
  );
  const quantity = cart.reduce(
    (total, item) => total + selectedGiftQuantity(item, code),
    0
  );
  const amount = cart.reduce(
    (total, item) => total + Number(item.price) * selectedGiftQuantity(item, code),
    0
  );
  return { invalidGift, quantity, amount };
}

export function calculatePromotion(promotion, cart) {
  const items = Array.isArray(cart) ? cart : [];
  const subtotal = items.reduce((total, item) =>
    total + (isValidAmount(item.price) ? Number(item.price) * Number(item.quantity || 0) : 0), 0
  );
  const gifts = selectedGifts(items, promotion?.reward_product_ids, promotion?.code);

  if (!promotion) {
    return {
      valid: false,
      reason: "Kode Diskon/Promo belum diterapkan.",
      discountAmount: 0,
      giftsRequired: 0,
      qualifyingSubtotal: 0
    };
  }

  if (gifts.invalidGift) {
    return {
      valid: false,
      reason: "Produk gratis tidak termasuk dalam daftar hadiah atau jumlahnya melebihi isi keranjang.",
      discountAmount: 0,
      giftsRequired: 0,
      qualifyingSubtotal: 0
    };
  }

  if (promotion.promotion_type === "discount_percentage") {
    const percentage = Number(promotion.discount_percentage);
    if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
      return {
        valid: false,
        reason: "Pengaturan persentase diskon tidak valid.",
        discountAmount: 0,
        giftsRequired: 0,
        qualifyingSubtotal: subtotal
      };
    }

    return {
      valid: subtotal > 0,
      reason: subtotal > 0 ? "" : "Tambahkan produk sebelum memakai kode diskon.",
      discountAmount: Math.round(subtotal * percentage / 100),
      giftsRequired: 0,
      qualifyingSubtotal: subtotal
    };
  }

  if (promotion.promotion_type === "discount_category") {
    const percentage = Number(promotion.discount_percentage);
    if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
      return {
        valid: false,
        reason: "Pengaturan persentase diskon tidak valid.",
        discountAmount: 0,
        giftsRequired: 0,
        qualifyingSubtotal: 0
      };
    }

    const qualifyingSubtotal = items
      .filter(item => isPromotionCategoryItem(item, promotion))
      .reduce((total, item) =>
        total + Number(item.price) * Math.max(0, Number(item.quantity) - selectedFreeQuantity(item)), 0
      );
    const discountAmount = Math.round(qualifyingSubtotal * percentage / 100);
    return {
      valid: qualifyingSubtotal > 0 && discountAmount > 0,
      reason: qualifyingSubtotal <= 0
        ? "Tambahkan produk dari kelompok menu yang memenuhi syarat promo."
        : discountAmount <= 0
          ? "Nominal diskon kategori harus lebih dari Rp0."
          : "",
      discountAmount,
      giftsRequired: 0,
      qualifyingSubtotal
    };
  }

  const qualifyingItems = matchingProducts(items, promotion.qualifying_product_ids);
  const qualifyingSubtotal = qualifyingItems.reduce((total, item) =>
    total + Number(item.price) * Math.max(0, Number(item.quantity) - selectedFreeQuantity(item)), 0
  );
  const qualifyingQuantity = qualifyingItems.reduce((total, item) =>
    total + Math.max(0, Number(item.quantity) - selectedFreeQuantity(item)), 0
  );
  let giftsRequired = 0;

  if (promotion.promotion_type === "buy_x_get_y") {
    const buyQuantity = Number(promotion.buy_quantity);
    const rewardQuantity = Number(promotion.reward_quantity);
    if (!Number.isInteger(buyQuantity) || buyQuantity <= 0 ||
      !Number.isInteger(rewardQuantity) || rewardQuantity <= 0) {
      return {
        valid: false,
        reason: "Aturan jumlah produk promo tidak valid.",
        discountAmount: 0,
        giftsRequired: 0,
        qualifyingSubtotal
      };
    }
    giftsRequired = Math.floor(qualifyingQuantity / buyQuantity) * rewardQuantity;
  } else if (promotion.promotion_type === "minimum_spend_gifts") {
    const tiers = Array.isArray(promotion.spend_tiers) ? promotion.spend_tiers : [];
    giftsRequired = tiers.reduce((highest, tier) => {
      const minimum = Number(tier.minimum_spend);
      const quantity = Number(tier.gift_quantity);
      return Number.isFinite(minimum) && minimum >= 0 &&
        Number.isInteger(quantity) && quantity > 0 &&
        qualifyingSubtotal >= minimum
        ? Math.max(highest, quantity)
        : highest;
    }, 0);
  } else {
    return {
      valid: false,
      reason: "Jenis promo tidak dikenal.",
      discountAmount: 0,
      giftsRequired: 0,
      qualifyingSubtotal
    };
  }

  if (!giftsRequired) {
    return {
      valid: false,
      reason: promotion.promotion_type === "minimum_spend_gifts"
        ? "Subtotal produk belum memenuhi minimal belanja promo."
        : "Jumlah produk belum memenuhi syarat promo.",
      discountAmount: 0,
      giftsRequired,
      qualifyingSubtotal
    };
  }
  if (!gifts.quantity) {
    return {
      valid: false,
      reason: `Tambahkan ${giftsRequired} produk hadiah yang memenuhi syarat ke keranjang.`,
      discountAmount: 0,
      giftsRequired,
      qualifyingSubtotal
    };
  }
  if (gifts.quantity !== giftsRequired) {
    return {
      valid: false,
      reason: `Pilih tepat ${giftsRequired} produk hadiah untuk promo ini.`,
      discountAmount: 0,
      giftsRequired,
      qualifyingSubtotal
    };
  }

  return {
    valid: gifts.amount > 0,
    reason: gifts.amount > 0 ? "" : "Nilai produk hadiah harus lebih dari nol.",
    discountAmount: gifts.amount,
    giftsRequired,
    qualifyingSubtotal
  };
}

export function calculatePromotions(promotions, cart) {
  const selectedPromotions = Array.isArray(promotions) ? promotions : [];
  const inputItems = Array.isArray(cart) ? cart : [];
  const preparedItems = inputItems.map(item => {
    const allocations = item.promoGiftQuantities &&
      typeof item.promoGiftQuantities === "object" &&
      !Array.isArray(item.promoGiftQuantities)
      ? item.promoGiftQuantities
      : {};
    const totalPromoFreeQuantity = Object.values(allocations).reduce(
      (total, quantity) => total + Math.max(0, Math.trunc(Number(quantity) || 0)),
      0
    );
    return {
      ...item,
      promoGiftQuantities: allocations,
      totalPromoFreeQuantity,
      promoFreeQuantity: totalPromoFreeQuantity
    };
  });
  const lineDiscounts = new Map();
  const results = [];

  if (!selectedPromotions.length) {
    return {
      valid: true,
      reason: "",
      discountAmount: 0,
      qualifyingSubtotal: 0,
      results,
      lineDiscounts
    };
  }

  const invalidGiftTotal = preparedItems.find(item =>
    item.totalPromoFreeQuantity > Number(item.quantity || 0)
  );
  if (invalidGiftTotal) {
    return {
      valid: false,
      reason: "Jumlah produk gratis melebihi isi keranjang.",
      discountAmount: 0,
      qualifyingSubtotal: 0,
      results: selectedPromotions.map(promotion => ({
        promotion,
        valid: false,
        reason: "Jumlah produk gratis melebihi isi keranjang.",
        discountAmount: 0,
        giftsRequired: 0,
        qualifyingSubtotal: 0
      })),
      lineDiscounts
    };
  }

  const percentageDiscounts = new Map();
  const usedPercentages = new Map();
  const promotionRows = [];
  for (const promotion of selectedPromotions) {
    if (["discount_percentage", "discount_category"].includes(promotion.promotion_type)) {
      const percentage = Number(promotion.discount_percentage);
      if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
        promotionRows.push({
          promotion,
          valid: false,
          reason: "Pengaturan persentase diskon tidak valid.",
          discountAmount: 0,
          giftsRequired: 0,
          qualifyingSubtotal: 0
        });
        continue;
      }

      const matchingItems = preparedItems.filter(item =>
        promotion.promotion_type === "discount_percentage" ||
        isPromotionCategoryItem(item, promotion)
      );
      const qualifyingSubtotal = matchingItems.reduce((total, item) =>
        total + (isValidAmount(item.price)
          ? Number(item.price) * Math.max(0, Number(item.quantity) - item.totalPromoFreeQuantity)
          : 0), 0
      );
      let discountAmount = 0;
      for (const item of matchingItems) {
        const key = String(item.cartItemId ?? item.id);
        const paidSubtotal = Number(item.price) *
          Math.max(0, Number(item.quantity) - item.totalPromoFreeQuantity);
        const usedPercentage = usedPercentages.get(key) || 0;
        const appliedPercentage = Math.min(percentage, Math.max(0, 100 - usedPercentage));
        if (paidSubtotal <= 0 || appliedPercentage <= 0) continue;

        const amount = Math.min(
          Math.round(paidSubtotal * appliedPercentage / 100),
          Math.max(0, paidSubtotal - (percentageDiscounts.get(key) || 0))
        );
        usedPercentages.set(key, usedPercentage + appliedPercentage);
        percentageDiscounts.set(
          key,
          (percentageDiscounts.get(key) || 0) + amount
        );
        lineDiscounts.set(
          key,
          (lineDiscounts.get(key) || 0) + amount
        );
        discountAmount += amount;
      }
      promotionRows.push({
        promotion,
        valid: qualifyingSubtotal > 0,
        reason: qualifyingSubtotal > 0
          ? ""
          : "Tambahkan produk yang memenuhi syarat promo.",
        discountAmount,
        giftsRequired: 0,
        qualifyingSubtotal
      });
      continue;
    }

    const promotionItems = preparedItems.map(item => ({
      ...item,
      promoFreeQuantity: selectedGiftQuantity(item, promotion.code)
    }));
    const result = calculatePromotion(promotion, promotionItems);
    if (result.valid) {
      for (const item of promotionItems) {
        const quantity = selectedGiftQuantity(item, promotion.code);
        if (!quantity) continue;
        const key = String(item.cartItemId ?? item.id);
        const amount = Number(item.price) * quantity;
        lineDiscounts.set(key, (lineDiscounts.get(key) || 0) + amount);
      }
    }
    promotionRows.push({ promotion, ...result });
  }

  const valid = promotionRows.every(result => result.valid);
  const discountAmount = promotionRows.reduce(
    (total, result) => total + (result.valid ? result.discountAmount : 0),
    0
  );
  const qualifyingSubtotal = promotionRows.reduce(
    (total, result) => total + (Number(result.qualifyingSubtotal) || 0),
    0
  );
  return {
    valid,
    reason: promotionRows.find(result => !result.valid)?.reason || "",
    discountAmount: valid ? discountAmount : 0,
    qualifyingSubtotal,
    results: promotionRows,
    lineDiscounts: valid ? lineDiscounts : new Map()
  };
}
