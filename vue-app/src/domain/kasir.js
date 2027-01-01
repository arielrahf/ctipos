export function getKasirStockLimitExceeded(product, requestedVariantQuantity, requestedGroupQuantity) {
  if (
    Number(product.variant_stock_limit) > 0 &&
    requestedVariantQuantity > Number(product.variant_stock_remaining)
  ) {
    return "variant";
  }
  if (
    Number(product.menu_stock_limit) > 0 &&
    requestedGroupQuantity > Number(product.menu_stock_remaining)
  ) {
    return "shared";
  }
  return null;
}

export function isKasirProductAvailable(product) {
  if (product.is_bundle === true) {
    return Number(product.price) > 0 &&
      product.bundle_components_available !== false;
  }
  return Number(product.price) > 0 &&
    !product.variant_group_is_sold_out &&
    !product.is_sold_out &&
    product.bundle_components_available !== false &&
    !getKasirStockLimitExceeded(product, 1, 1);
}

export function getKasirSubcategories(products, menuGroup) {
  if (!Array.isArray(products)) {
    throw new Error("Format daftar produk Kasir tidak valid.");
  }
  return [...new Set(products
    .filter(product => product.menu_group === menuGroup)
    .map(product => String(product.category_name || "").trim())
    .filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, "id"));
}

export function filterKasirProducts(products, menuGroup, subcategory, searchQuery) {
  if (!Array.isArray(products)) {
    throw new Error("Format daftar produk Kasir tidak valid.");
  }
  const search = String(searchQuery || "").trim().toLocaleLowerCase("id-ID");
  return products.filter(product => {
    const matchesMenuGroup = menuGroup === "Semua" || product.menu_group === menuGroup;
    const matchesSubcategory = menuGroup === "Semua" ||
      subcategory === "Semua" ||
      product.category_name === subcategory;
    const matchesSearch = String(product.name || "")
      .toLocaleLowerCase("id-ID")
      .includes(search);
    return matchesMenuGroup && matchesSubcategory && matchesSearch;
  });
}

export function sortKasirMenuProducts(products, menuGroup) {
  if (!Array.isArray(products)) {
    throw new Error("Format daftar produk Kasir tidak valid.");
  }
  if (menuGroup === "Best Seller") return [...products];

  const menuGroupOrder = new Map([
    ["Minuman", 0],
    ["Makanan", 1]
  ]);
  return [...products].sort((left, right) => {
    if (menuGroup === "Semua") {
      const groupDifference =
        (menuGroupOrder.get(left.menu_group) ?? 2) -
        (menuGroupOrder.get(right.menu_group) ?? 2);
      if (groupDifference) return groupDifference;
      if (!menuGroupOrder.has(left.menu_group) && !menuGroupOrder.has(right.menu_group)) {
        const groupNameOrder = String(left.menu_group || "").localeCompare(
          String(right.menu_group || ""),
          "id",
          { sensitivity: "base" }
        );
        if (groupNameOrder) return groupNameOrder;
      }
    }
    return String(left.name || "").localeCompare(
      String(right.name || ""),
      "id",
      { sensitivity: "base", numeric: true }
    );
  });
}
