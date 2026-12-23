export function normalizePromotionCode(value) {
  return String(value || "").trim().toUpperCase();
}

function isValidAmount(value) {
  return Number.isFinite(Number(value)) && Number(value) >= 0;
}

function selectedFreeQuantity(item) {
  const quantity = Number(item.promoFreeQuantity) || 0;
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

function selectedGifts(cart, rewardProductIds) {
  const allowedIds = new Set((rewardProductIds || []).map(id => String(id)));
  const invalidGift = cart.some(item =>
    selectedFreeQuantity(item) > 0 &&
    (!allowedIds.has(String(item.id)) || selectedFreeQuantity(item) > item.quantity)
  );
  const quantity = cart.reduce((total, item) => total + selectedFreeQuantity(item), 0);
  const amount = cart.reduce(
    (total, item) => total + Number(item.price) * selectedFreeQuantity(item),
    0
  );
  return { invalidGift, quantity, amount };
}

export function calculatePromotion(promotion, cart) {
  const items = Array.isArray(cart) ? cart : [];
  const subtotal = items.reduce((total, item) =>
    total + (isValidAmount(item.price) ? Number(item.price) * Number(item.quantity || 0) : 0), 0
  );
  const gifts = selectedGifts(items, promotion?.reward_product_ids);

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
    if (gifts.quantity > 0) {
      return {
        valid: false,
        reason: "Kode diskon persentase tidak menerima pilihan produk gratis.",
        discountAmount: 0,
        giftsRequired: 0,
        qualifyingSubtotal: subtotal
      };
    }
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
    if (gifts.quantity > 0) {
      return {
        valid: false,
        reason: "Kode diskon kategori tidak menerima pilihan produk gratis.",
        discountAmount: 0,
        giftsRequired: 0,
        qualifyingSubtotal: 0
      };
    }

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
