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

function normalizeComponent(entry, recipeId, index) {
  const componentId = String(entry?.recipe_id || "").trim();
  const name = String(entry?.name || "").trim();
  const amount = Number(String(entry?.amount ?? "").trim().replace(",", "."));
  const unit = String(entry?.unit || "").trim();
  if (!componentId || !name || !Number.isFinite(amount) || amount <= 0 || !unit) {
    throw new Error(`Racikan ${index + 1} pada resep ${recipeId} tidak valid.`);
  }
  return { type: "component", recipe_id: componentId, name, amount, unit };
}

function normalizeChoice(entry, recipeId, index, catalogs = null) {
  const choiceId = String(entry?.id || "").trim();
  const name = String(entry?.name || "").trim();
  if (!choiceId || choiceId.length > 200 || !name || name.length > 80 ||
      !Array.isArray(entry.options) || entry.options.length < 2) {
    throw new Error(`Pilihan bahan ${index + 1} pada resep ${recipeId} tidak valid.`);
  }
  const optionIds = new Set();
  const options = entry.options.map((option, optionIndex) => {
    const optionId = String(option?.id || "").trim();
    if (!optionId || optionId.length > 200 || optionIds.has(optionId)) {
      throw new Error(`Opsi ${optionIndex + 1} pada pilihan ${name} tidak valid.`);
    }
    optionIds.add(optionId);
    const [optionName, amount, unit, area] = normalizeIngredient(option, recipeId, optionIndex);
    const inventoryItem = catalogs?.[area]?.find(item =>
      item.name.toLocaleLowerCase("id-ID") === optionName.toLocaleLowerCase("id-ID")
    );
    if (catalogs && !inventoryItem) {
      throw new Error(`Pilih bahan inventory untuk opsi ${optionIndex + 1} pada pilihan ${name}.`);
    }
    return {
      id: optionId,
      name: inventoryItem?.name || optionName,
      amount,
      unit,
      area
    };
  });
  const inventoryOptions = new Set(options.map(option =>
    `${option.area}|${option.name.toLocaleLowerCase("id-ID")}`
  ));
  if (inventoryOptions.size !== options.length) {
    throw new Error(`Setiap opsi pada pilihan ${name} harus menggunakan bahan inventory yang berbeda.`);
  }
  return { type: "choice", id: choiceId, name, options };
}

export function normalizeRecipeChoiceGroups(entries, recipeId = "menu") {
  if (!Array.isArray(entries)) {
    throw new Error(`Pilihan bahan pada resep ${recipeId} tidak valid.`);
  }
  const choices = entries
    .map((entry, index) => entry?.type === "choice"
      ? normalizeChoice(entry, recipeId, index)
      : null)
    .filter(Boolean);
  if (new Set(choices.map(choice => choice.id)).size !== choices.length) {
    throw new Error(`ID pilihan bahan pada resep ${recipeId} duplikat.`);
  }
  return choices;
}

export function normalizeRecipeModifiers(entries, recipeId = "menu", catalogs = null) {
  if (!Array.isArray(entries)) {
    throw new Error(`Modifier resep ${recipeId} tidak valid.`);
  }
  const ids = new Set();
  return entries.map((entry, index) => {
    const id = String(entry?.id || "").trim();
    const name = String(entry?.name || "").trim();
    const sourceArea = String(entry?.area || "").trim().toLowerCase();
    const isLegacyChoiceModifier = sourceArea === "choice";
    const area = isLegacyChoiceModifier ? "text" : sourceArea;
    const ingredientName = String(entry?.ingredient_name || "").trim();
    const componentRecipeId = String(entry?.component_recipe_id || "").trim();
    const isComponentModifier = area === "racikan";
    const isTextModifier = area === "text";
    const scaleMode = isLegacyChoiceModifier
      ? "text"
      : String(entry?.scale_mode || "proportional").trim();
    const amount = typeof entry?.amount === "number"
      ? entry.amount
      : Number(String(entry?.amount ?? "").trim().replace(",", "."));
    const hasAmount = entry?.amount !== undefined && String(entry.amount).trim() !== "";
    const unit = String(entry?.unit || "").trim();
    if (!id || id.length > 200 || ids.has(id) || !name || name.length > 80 ||
        (!isTextModifier && !ingredientName) ||
        (!RECIPE_INVENTORY_AREAS.includes(area) && !isComponentModifier && !isTextModifier) ||
        (isComponentModifier && (!componentRecipeId || componentRecipeId.length > 200)) ||
        (!isComponentModifier && componentRecipeId) ||
        (isComponentModifier && !["proportional", "yield_only"].includes(scaleMode)) ||
        (isTextModifier && scaleMode !== "text") ||
        (!isComponentModifier && !isTextModifier && scaleMode !== "proportional") ||
        (!isTextModifier && (!Number.isFinite(amount) || amount <= 0 || !unit)) ||
        (isTextModifier && !isLegacyChoiceModifier &&
          (ingredientName || componentRecipeId || hasAmount || unit))) {
      throw new Error(`Modifier ${index + 1} pada resep ${recipeId} tidak valid.`);
    }
    const inventoryItem = isComponentModifier || isTextModifier ? null : catalogs?.[area]?.find(item =>
      item.name.toLocaleLowerCase("id-ID") === ingredientName.toLocaleLowerCase("id-ID")
    );
    if (catalogs && !isComponentModifier && !isTextModifier && !inventoryItem) {
      throw new Error(`Pilih bahan inventory untuk modifier "${name}".`);
    }
    ids.add(id);
    return {
      id,
      name,
      area,
      ingredient_name: isLegacyChoiceModifier ? "" : inventoryItem?.name || ingredientName,
      ...(isComponentModifier ? { component_recipe_id: componentRecipeId } : {}),
      scale_mode: scaleMode,
      ...(isTextModifier ? {} : { amount, unit })
    };
  });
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

function normalizeRecipeRecords(
  value,
  customOnly,
  allowEmptyIngredients = false,
  allowEmptyCategory = false
) {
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
    if (!name || name.length > 80 || (!allowEmptyCategory && !category) || category.length > 40) {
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
        !customOnly && entry?.type === "component"
          ? normalizeComponent(entry, id, ingredientIndex)
          : !customOnly && entry?.type === "choice"
            ? normalizeChoice(entry, id, ingredientIndex)
          : normalizeIngredient(entry, id, ingredientIndex)
      )
    };
  });
}

export function normalizeCustomRecipes(value) {
  return normalizeRecipeRecords(value, true);
}

export function inferMenuGroup() {
  return "Minuman";
}

export function normalizeSharedRecipes(value) {
  return normalizeRecipeRecords(value, false, true, true).map((recipe, index) => {
    const source = value[index];
    const recipeArea = String(value[index]?.recipe_area || "barista").trim().toLowerCase();
    if (!["barista", "kitchen"].includes(recipeArea)) {
      throw new Error(`Area resep bersama pada baris ${index + 1} tidak valid.`);
    }
    const isPrepRecipe = source?.is_prep_recipe === true;
    if (isPrepRecipe && !recipe.category) {
      throw new Error(`Jenis racikan pada baris ${index + 1} wajib diisi.`);
    }
    const yieldQuantity = Number(source?.yield_quantity ?? 1);
    const yieldUnit = String(source?.yield_unit || "porsi").trim();
    if (!Number.isFinite(yieldQuantity) || yieldQuantity <= 0 || !yieldUnit) {
      throw new Error(`Hasil racikan pada baris ${index + 1} tidak valid.`);
    }
    if (isPrepRecipe && !recipe.ingredients.length) {
      throw new Error(`Racikan "${recipe.name}" harus memiliki bahan inventory.`);
    }
    for (const component of recipe.ingredients.filter(entry =>
      entry?.type === "component" || entry?.type === "choice"
    )) {
      if (isPrepRecipe) {
        throw new Error(`Racikan "${recipe.name}" tidak boleh memakai racikan atau pilihan Kasir.`);
      }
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
    const variantGroupName = String(source?.variant_group_name || "").trim();
    if (variantGroupName.length > 80 || (isPrepRecipe && variantGroupName)) {
      throw new Error(`Grup varian pada baris ${index + 1} tidak valid.`);
    }
    const legacyName = String(source?.source_name || source?.legacy_name || "").trim();
    return {
      ...recipe,
      ...(legacyName ? { legacy_name: legacyName } : {}),
      ...(variantGroupName ? { variant_group_name: variantGroupName } : {}),
      kasir_modifiers: normalizeRecipeModifiers(
        source?.kasir_modifiers || [],
        recipe.id
      ),
      recipe_area: recipeArea,
      menu_group: menuGroup,
      is_prep_recipe: isPrepRecipe,
      yield_quantity: yieldQuantity,
      yield_unit: yieldUnit
    };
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
    if (recipe?.is_prep_recipe) continue;
    const recipeId = String(recipe?.id || "").trim();
    const name = String(recipe?.name || "").trim();
    const category = String(recipe?.category || "").trim();
    const legacyName = String(recipe?.legacy_name || "").trim();
    const variantGroupName = String(recipe?.variant_group_name || "").trim();
    if (!name || name.length > 80 || category.length > 40) {
      throw new Error("Judul atau kategori resep untuk menu Kasir tidak valid.");
    }
    if (variantGroupName.length > 80) {
      throw new Error(`Grup varian menu "${name}" maksimal 80 karakter.`);
    }
    const key = name.toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
    const menuGroup = String(recipe?.menu_group || inferMenuGroup(category)).trim();
    if (!menuGroup || menuGroup.length > 40) {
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
        menu_group: menuGroup,
        ...(variantGroupName ? { variant_group_name: variantGroupName } : {})
      });
    }
  }
  const variantGroupMenuGroups = new Map();
  for (const row of rows.values()) {
    if (!row.variant_group_name) continue;
    const groupKey = row.variant_group_name.toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
    const existingGroup = variantGroupMenuGroups.get(groupKey);
    if (existingGroup && existingGroup !== row.menu_group) {
      throw new Error(`Varian dalam grup "${row.variant_group_name}" harus berada pada kelompok menu yang sama.`);
    }
    variantGroupMenuGroups.set(groupKey, row.menu_group);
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

export function normalizeRecipeComposition(entries, catalogs, prepRecipes = []) {
  if (!Array.isArray(entries)) {
    throw new Error("Format bahan dan racikan tidak valid.");
  }
  const rawRows = entries.filter(entry =>
    entry?.type !== "component" && entry?.type !== "choice"
  );
  const normalizedRaw = normalizeRecipeIngredients(rawRows, catalogs, true);
  let rawIndex = 0;
  return entries.map((entry, index) => {
    if (entry?.type === "choice") {
      return normalizeChoice(entry, "menu", index, catalogs);
    }
    if (entry?.type !== "component") return normalizedRaw[rawIndex++];
    const componentId = String(entry.recipe_id || "");
    const component = prepRecipes.find(recipe => recipe.id === componentId);
    if (!component) {
      throw new Error(`Pilih resep racikan yang tersedia pada baris ${index + 1}.`);
    }
    const unit = String(entry.unit || component.yield_unit || "").trim();
    if (unit.toLocaleLowerCase("id-ID") !== component.yield_unit.toLocaleLowerCase("id-ID")) {
      throw new Error(`Satuan racikan ${component.name} harus ${component.yield_unit}.`);
    }
    const amount = Number(String(entry.amount ?? "").trim().replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error(`Jumlah racikan ${component.name} harus lebih besar dari 0.`);
    }
    return {
      type: "component",
      recipe_id: component.id,
      name: component.name,
      amount,
      unit: component.yield_unit
    };
  });
}

export function expandRecipeIngredients(
  recipes,
  recipeId,
  quantity = 1,
  selections = [],
  allowUnselectedChoices = false,
  selectedModifierIds = []
) {
  const expanded = [];
  const rootRecipe = recipes.find(item => item.id === recipeId);
  const modifiers = rootRecipe?.kasir_modifiers || [];
  const selectedModifiers = modifiers.filter(modifier =>
    selectedModifierIds.includes(modifier.id)
  );
  if (new Set(selectedModifierIds).size !== selectedModifierIds.length ||
      selectedModifiers.length !== selectedModifierIds.length) {
    throw new Error(`Modifier resep "${rootRecipe?.name || recipeId}" tidak valid.`);
  }
  const selectedTargets = new Set();
  for (const modifier of selectedModifiers) {
    const isComponentModifier = modifier.area === "racikan";
    const isTextModifier = modifier.area === "text";
    const targetKey = isComponentModifier
      ? `racikan|${modifier.component_recipe_id}`
      : isTextModifier
        ? `text|${modifier.id}`
        : `${modifier.area}|${modifier.ingredient_name.toLocaleLowerCase("id-ID")}`;
    if (selectedTargets.has(targetKey)) {
      throw new Error(`Pilih satu modifier saja untuk ${modifier.ingredient_name}.`);
    }
    selectedTargets.add(targetKey);
    if (isTextModifier) continue;
    const targetMatches = (rootRecipe?.ingredients || []).filter(ingredient =>
      isComponentModifier
        ? ingredient?.type === "component" &&
          ingredient.recipe_id === modifier.component_recipe_id
        : Array.isArray(ingredient) &&
          String(ingredient[0]).toLocaleLowerCase("id-ID") === modifier.ingredient_name.toLocaleLowerCase("id-ID") &&
          (ingredient[3] || rootRecipe.recipe_area || "barista") === modifier.area
    );
    if (targetMatches.length !== 1) {
      throw new Error(`Modifier "${modifier.name}" harus terhubung ke satu bahan atau racikan langsung.`);
    }
  }
  const expand = (id, multiplier, path, depth) => {
    if (depth > 8 || path.includes(id)) {
      throw new Error(`Racikan resep "${id}" memiliki hubungan melingkar atau terlalu dalam.`);
    }
    const recipe = recipes.find(item => item.id === id);
    if (!recipe) throw new Error(`Resep "${id}" tidak ditemukan.`);
    const nextPath = [...path, id];
    for (const ingredient of recipe.ingredients) {
      if (ingredient?.type !== "component") {
        if (ingredient?.type === "choice") {
          const selection = selections.find(item => item.choice_id === ingredient.id);
          const option = ingredient.options.find(item => item.id === selection?.option_id);
          if (!selection && allowUnselectedChoices) {
            expanded.push([
              ingredient.name,
              Number.NaN,
              "",
              ingredient.options[0]?.area || recipe.recipe_area || "barista",
              "Opsi bahan tidak tercatat pada data penjualan."
            ]);
            continue;
          }
          if (!selection || !option) {
            throw new Error(`Pilih ${ingredient.name} untuk resep "${recipe.name}".`);
          }
          expanded.push([
            option.name,
            option.amount * multiplier,
            option.unit,
            option.area
          ]);
          continue;
        }
        const ingredientArea = ingredient[3] || recipe.recipe_area || "barista";
        const modifier = depth === 0
          ? selectedModifiers.find(item =>
              item.area === ingredientArea &&
              item.ingredient_name.toLocaleLowerCase("id-ID") ===
                String(ingredient[0]).toLocaleLowerCase("id-ID")
            )
          : null;
        expanded.push([
          ingredient[0],
          (modifier?.amount ?? ingredient[1]) * multiplier,
          modifier?.unit || ingredient[2],
          ingredientArea
        ]);
        continue;
      }
      const component = recipes.find(item => item.id === ingredient.recipe_id);
      if (!component?.is_prep_recipe || component.recipe_area !== recipe.recipe_area) {
        throw new Error(`Racikan "${ingredient.name}" tidak tersedia pada area resep ini.`);
      }
      if (ingredient.unit.toLocaleLowerCase("id-ID") !==
          component.yield_unit.toLocaleLowerCase("id-ID")) {
        throw new Error(`Satuan racikan "${ingredient.name}" tidak cocok dengan hasil batch.`);
      }
      const componentModifier = depth === 0
        ? selectedModifiers.find(modifier =>
            modifier.area === "racikan" &&
            modifier.component_recipe_id === ingredient.recipe_id
          )
        : null;
      if (componentModifier &&
          componentModifier.unit.toLocaleLowerCase("id-ID") !==
            component.yield_unit.toLocaleLowerCase("id-ID")) {
        throw new Error(`Satuan modifier racikan "${ingredient.name}" harus ${component.yield_unit}.`);
      }
      expand(
        component.id,
        multiplier * (
          componentModifier?.scale_mode === "yield_only"
            ? ingredient.amount
            : componentModifier?.amount ?? ingredient.amount
        ) / component.yield_quantity,
        nextPath,
        depth + 1
      );
    }
  };
  expand(recipeId, quantity, [], 0);
  return expanded;
}

export function resolveRecipeInventoryItem(name, preferredArea, catalogs, aliases = {}) {
  const normalizedName = String(name || "").trim().toLocaleLowerCase("id-ID");
  if (!normalizedName) return null;
  const alias = aliases[normalizedName];
  const aliasName = String(alias || "").trim().toLocaleLowerCase("id-ID");
  const areas = RECIPE_INVENTORY_AREAS.includes(preferredArea)
    ? [preferredArea]
    : ["barista", "waiter", "kitchen"];

  for (const area of areas) {
    const areaItems = catalogs[area] || [];
    const item = areaItems.find(catalogItem =>
      String(catalogItem.name).trim().toLocaleLowerCase("id-ID") === normalizedName
    ) || (aliasName && areaItems.find(catalogItem =>
      String(catalogItem.name).trim().toLocaleLowerCase("id-ID") === aliasName
    ));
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
