export function createInventoryRecipeUsageSet(rows) {
  if (!Array.isArray(rows)) {
    throw new Error("Daftar bahan resep tidak valid.");
  }

  return new Set(rows.map((row, index) => {
    const name = typeof row?.item_name === "string" ? row.item_name.trim() : "";
    if (!name) {
      throw new Error(`Nama bahan resep ${index + 1} tidak valid.`);
    }
    return name.toLocaleLowerCase("id-ID");
  }));
}

export function isInventoryRecipeUsed(name, usedItems) {
  return usedItems.has(String(name || "").trim().toLocaleLowerCase("id-ID"));
}
