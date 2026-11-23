export const RECIPE_INVENTORY_AREAS = ["waiter", "barista", "kitchen"];

function normalizeIngredient(entry, recipeId, index) {
  const name = String(Array.isArray(entry) ? entry[0] : entry?.name || "").trim();
  const rawAmount = Array.isArray(entry) ? entry[1] : entry?.amount;
  const amount = typeof rawAmount === "number"
    ? rawAmount
    : Number(String(rawAmount ?? "").trim().replace(",", "."));
  const unit = String(Array.isArray(entry) ? entry[2] : entry?.unit || "").trim();
  const area = String(Array.isArray(entry) ? entry[3] || "barista" : entry?.area || "barista");

  if (!name || !Number.isFinite(amount) || amount <= 0 || !unit ||
      !RECIPE_INVENTORY_AREAS.includes(area)) {
    throw new Error(`Bahan ${index + 1} pada resep ${recipeId} tidak valid.`);
  }
  return [name, amount, unit, area];
}

export function normalizeRecipeOverrides(sourceRecipes, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Format perubahan resep Testing tidak valid.");
  }

  const recipeIds = new Set(sourceRecipes.map(recipe => recipe.id));
  const overrides = {};
  for (const [recipeId, override] of Object.entries(value)) {
    if (!recipeIds.has(recipeId)) {
      throw new Error(`Resep Testing "${recipeId}" tidak ditemukan.`);
    }
    if (!override || typeof override !== "object" || !Array.isArray(override.ingredients)) {
      throw new Error(`Daftar bahan resep Testing "${recipeId}" tidak valid.`);
    }
    if (override.ingredients.length === 0) {
      throw new Error(`Resep Testing "${recipeId}" harus memiliki minimal satu bahan.`);
    }
    overrides[recipeId] = {
      ingredients: override.ingredients.map((entry, index) =>
        normalizeIngredient(entry, recipeId, index)
      )
    };
  }
  return overrides;
}

function normalizeRecipeRecords(value, customOnly, allowEmptyIngredients = false) {
  if (!Array.isArray(value)) {
    throw new Error("Format data resep tambahan tidak valid.");
  }

  const ids = new Set();
  const names = new Set();
  return value.map((recipe, index) => {
    const id = String(recipe?.id || "").trim();
    const name = String(recipe?.name || "").trim();
    const category = String(recipe?.category || "").trim();
    if (!id || (customOnly && !id.startsWith("custom-")) || ids.has(id)) {
      throw new Error(`ID resep tambahan pada baris ${index + 1} tidak valid atau duplikat.`);
    }
    if (!name || name.length > 80 || !category || category.length > 40) {
      throw new Error(`Judul atau kategori resep tambahan pada baris ${index + 1} tidak valid.`);
    }
    const normalizedName = name.toLocaleLowerCase("id-ID");
    if (names.has(normalizedName)) {
      throw new Error(`Nama resep tambahan "${name}" duplikat.`);
    }
    if (!Array.isArray(recipe.ingredients) ||
        (!allowEmptyIngredients && recipe.ingredients.length === 0)) {
      throw new Error(`Menu tambahan "${name}" harus memiliki minimal satu bahan.`);
    }
    ids.add(id);
    names.add(normalizedName);
    return {
      id,
      name,
      category,
      ingredients: recipe.ingredients.map((entry, ingredientIndex) =>
        normalizeIngredient(entry, id, ingredientIndex)
      )
    };
  });
}

export function normalizeCustomRecipes(value) {
  return normalizeRecipeRecords(value, true);
}

export function inferMenuGroup(category) {
  return String(category || "").trim().toLocaleLowerCase("id-ID") === "dessert"
    ? "Makanan"
    : "Minuman";
}

export function normalizeSharedRecipes(value) {
  return normalizeRecipeRecords(value, false, true).map((recipe, index) => {
    const recipeArea = String(value[index]?.recipe_area || "barista").trim().toLowerCase();
    if (!["barista", "kitchen"].includes(recipeArea)) {
      throw new Error(`Area resep bersama pada baris ${index + 1} tidak valid.`);
    }
    const rawMenuGroup = String(value[index]?.menu_group || "").trim().toLocaleLowerCase("id-ID");
    const menuGroup = rawMenuGroup
      ? rawMenuGroup === "makanan"
        ? "Makanan"
        : rawMenuGroup === "minuman"
          ? "Minuman"
          : ""
      : inferMenuGroup(recipe.category);
    if (!menuGroup) {
      throw new Error(`Kelompok menu resep bersama pada baris ${index + 1} tidak valid.`);
    }
    return { ...recipe, recipe_area: recipeArea, menu_group: menuGroup };
  });
}

export function partitionSharedRecipes(value) {
  if (!Array.isArray(value)) {
    throw new Error("Format data resep bersama tidak valid.");
  }

  const recipes = [];
  const duplicates = [];
  const names = new Set();
  for (const recipe of value) {
    const [normalized] = normalizeSharedRecipes([recipe]);
    const key = normalized.name.toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
    if (names.has(key)) duplicates.push(normalized);
    else {
      names.add(key);
      recipes.push(normalized);
    }
  }
  return { recipes, duplicates };
}

export function normalizeKasirMenuRows(recipes, recipeArea = "barista") {
  if (!Array.isArray(recipes)) {
    throw new Error("Format daftar resep untuk menu Kasir tidak valid.");
  }
  const normalizedArea = String(recipeArea || "").trim().toLowerCase();
  if (!["barista", "kitchen"].includes(normalizedArea)) {
    throw new Error("Area resep untuk menu Kasir tidak valid.");
  }

  const rows = new Map();
  for (const recipe of recipes) {
    const recipeId = String(recipe?.id || "").trim();
    const name = String(recipe?.name || "").trim();
    const category = String(recipe?.category || "").trim();
    const legacyName = String(recipe?.legacy_name || "").trim();
    if (!name || name.length > 80 || !category || category.length > 40) {
      throw new Error("Judul atau kategori resep untuk menu Kasir tidak valid.");
    }
    const key = name.toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
    const menuGroup = recipe?.menu_group || inferMenuGroup(category);
    if (!["Makanan", "Minuman"].includes(menuGroup)) {
      throw new Error("Kelompok menu resep untuk menu Kasir tidak valid.");
    }
    if (!rows.has(key)) {
      rows.set(key, {
        ...(recipeId ? { recipe_id: recipeId } : {}),
        ...(legacyName && legacyName.toLocaleLowerCase("id-ID").replace(/\s+/g, " ") !== key
          ? { legacy_name: legacyName }
          : {}),
        name,
        category,
        recipe_area: normalizedArea,
        menu_group: menuGroup
      });
    }
  }
  return [...rows.values()];
}

export function applyRecipeOverrides(sourceRecipes, overrides) {
  return sourceRecipes.map(recipe => {
    const override = overrides[recipe.id];
    return override
      ? { ...recipe, ingredients: override.ingredients.map(ingredient => [...ingredient]) }
      : recipe;
  });
}

export function normalizeRecipeIngredients(entries, catalogs, allowEmpty = false) {
  if (!Array.isArray(entries) || (!allowEmpty && entries.length === 0)) {
    throw new Error("Tambahkan minimal satu bahan ke resep.");
  }

  return entries.map((entry, index) => {
    const area = String(entry?.area || "");
    if (!RECIPE_INVENTORY_AREAS.includes(area)) {
      throw new Error(`Pilih area inventory pada baris ${index + 1}.`);
    }
    const name = String(entry?.name || "").trim();
    const inventoryItem = (catalogs[area] || []).find(item =>
      String(item.name).trim().toLocaleLowerCase("id-ID") === name.toLocaleLowerCase("id-ID")
    );
    if (!inventoryItem) {
      throw new Error(`Pilih bahan dari Daily Inventory ${area} pada baris ${index + 1}.`);
    }

    const amount = typeof entry.amount === "number"
      ? entry.amount
      : Number(String(entry.amount ?? "").trim().replace(",", "."));
    const unit = String(entry.unit || "").trim();
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error(`Takaran bahan ${inventoryItem.name} harus lebih besar dari 0.`);
    }
    if (!unit) {
      throw new Error(`Satuan bahan ${inventoryItem.name} belum diisi.`);
    }
    return [inventoryItem.name, amount, unit, area];
  });
}

export function resolveRecipeInventoryItem(name, preferredArea, catalogs, aliases = {}) {
  const normalizedName = String(name || "").trim().toLocaleLowerCase("id-ID");
  if (!normalizedName) return null;
  const alias = aliases[normalizedName];
  const targetName = String(alias || name).trim().toLocaleLowerCase("id-ID");
  const areas = RECIPE_INVENTORY_AREAS.includes(preferredArea)
    ? [preferredArea]
    : ["barista", "waiter", "kitchen"];

  for (const area of areas) {
    const item = (catalogs[area] || []).find(catalogItem =>
      String(catalogItem.name).trim().toLocaleLowerCase("id-ID") === targetName
    );
    if (item) return { area, item };
  }
  return null;
}

export function applyRecipeUsageToRecords(records, date, usage, catalogs) {
  const updatedRecords = [...records];
  for (const area of RECIPE_INVENTORY_AREAS) {
    const recordIndex = updatedRecords.findIndex(record =>
      record?.date === date && record.area === area
    );
    const existingDay = recordIndex >= 0 ? updatedRecords[recordIndex] : null;
    const previousApplied = existingDay?.recipeOutApplied || {};
    const hasAreaContribution = Object.values(previousApplied).some(value => Number(value) > 0);
    const areaTotals = new Map(
      [...usage.totals.values()]
        .filter(item => item.area === area)
        .map(item => [item.name, item])
    );
    if (!areaTotals.size && !hasAreaContribution) continue;

    const existingItems = new Map((existingDay?.items || []).map(item => [item.name, item]));
    const inventoryItems = catalogs[area] || [];
    const inventoryNames = [
      ...inventoryItems.map(item => item.name),
      ...Object.keys(previousApplied).filter(name =>
        !inventoryItems.some(item => item.name === name)
      )
    ];
    const nextApplied = {};
    const items = inventoryNames.map((name, index) => {
      const item = {
        ...(existingItems.get(name) || {
          name,
          opening: "",
          in: 0,
          out: 0,
          spoiled: 0,
          ending: "",
          note: "",
          order: index
        })
      };
      const previousAmount = Number(previousApplied[name]) || 0;
      const recipeTotal = areaTotals.get(name);
      const nextAmount = recipeTotal?.amount || 0;
      item.out = Math.max(0, (Number(item.out) || 0) - previousAmount) + nextAmount;
      if (nextAmount > 0) {
        item.recipeOutUnit = recipeTotal.unit;
        nextApplied[name] = nextAmount;
      } else {
        delete item.recipeOutUnit;
      }
      return item;
    });

    const nextDay = {
      ...(existingDay || {}),
      date,
      area,
      items,
      recipeOutApplied: nextApplied
    };
    if (recordIndex >= 0) updatedRecords[recordIndex] = nextDay;
    else updatedRecords.push(nextDay);
  }
  return updatedRecords;
}

export function recipeOutIsLocked(recipeOutApplied, itemName) {
  return Number(recipeOutApplied?.[itemName]) > 0;
}

export function detachRecipeOutWithoutSales(records, salesByDate) {
  return records.map(record => {
    const applied = record?.recipeOutApplied;
    if (!applied || !Object.keys(applied).length) return record;
    const sales = salesByDate?.[record.date] || {};
    if (Object.values(sales).some(quantity => Number(quantity) > 0)) return record;
    return { ...record, recipeOutApplied: {} };
  });
}
