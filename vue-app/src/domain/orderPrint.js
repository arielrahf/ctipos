function orderItemKey(item) {
  if (item?.cartItemId) return `cart-item:${item.cartItemId}`;
  return `item:${JSON.stringify([
    item?.id ?? "",
    item?.customizationOptions || [],
    item?.recipeChoices || [],
    item?.recipeModifiers || [],
    item?.customizationNote || ""
  ])}`;
}

export function getOrderItemsForCrewPrint(currentItems, savedItems = null) {
  if (!Array.isArray(savedItems)) return currentItems;

  const savedQuantities = new Map();
  for (const item of savedItems) {
    const key = orderItemKey(item);
    savedQuantities.set(
      key,
      (savedQuantities.get(key) || 0) + Math.max(0, Number(item.quantity) || 0)
    );
  }

  const currentItemsByKey = new Map();
  for (const item of currentItems) {
    const key = orderItemKey(item);
    const existing = currentItemsByKey.get(key);
    if (existing) {
      existing.quantity += Math.max(0, Number(item.quantity) || 0);
    } else {
      currentItemsByKey.set(key, {
        item,
        quantity: Math.max(0, Number(item.quantity) || 0)
      });
    }
  }

  return [...currentItemsByKey].flatMap(([key, current]) => {
    const addedQuantity = current.quantity - (savedQuantities.get(key) || 0);
    return addedQuantity > 0
      ? [{ ...current.item, quantity: addedQuantity }]
      : [];
  });
}
