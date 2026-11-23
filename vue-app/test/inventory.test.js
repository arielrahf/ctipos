import test from "node:test";
import assert from "node:assert/strict";
import {
  applyInventoryEdit,
  baristaClosingVariance,
  createInventoryItems,
  formatSignedVariance,
  getInventoryShiftAccess,
  inventoryExportColumnDescriptors,
  inventoryColumns,
  normalizeInventoryColumnLayout,
  isSundayDate,
  orderInventoryColumns
} from "../src/domain/inventory.js";
import {
  applyRecipeUsageToRecords,
  applyRecipeOverrides,
  detachRecipeOutWithoutSales,
  normalizeCustomRecipes,
  normalizeKasirMenuRows,
  partitionSharedRecipes,
  normalizeRecipeIngredients,
  normalizeRecipeOverrides,
  normalizeSharedRecipes,
  recipeOutIsLocked,
  resolveRecipeInventoryItem
} from "../src/domain/recipes.js";

test("staff access follows role, shift schedule, time, and Sunday rules", () => {
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "waiter",
      date: "2026-11-18",
      minute: 10 * 60,
      scheduledShift: "M"
    }).shifts,
    ["Opening"]
  );
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "waiter",
      date: "2026-11-18",
      minute: 18 * 60,
      scheduledShift: "M"
    }).shifts,
    []
  );
  assert.equal(isSundayDate("2026-11-22"), true);
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "barista",
      date: "2026-11-22",
      minute: 10 * 60,
      scheduledShift: "M"
    }).shifts,
    []
  );
});

test("admin and tester access preserve their different closing behavior", () => {
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "admin",
      date: "2026-11-18",
      minute: 600,
      closingSubmitted: true
    }).shifts,
    ["Opening", "Closing"]
  );
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "tester",
      date: "2026-11-22",
      minute: 600,
      closingSubmitted: true
    }).shifts,
    ["Opening", "Closing", "Middle"]
  );
});

test("Evening closing grace applies only until 01:00 for the prior operation date", () => {
  const access = getInventoryShiftAccess({
    role: "barista",
    date: "2026-11-17",
    minute: 30,
    previousDate: "2026-11-16",
    previousShift: "E"
  });
  assert.deepEqual(access.shifts, ["Closing"]);
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "barista",
      date: "2026-11-17",
      minute: 61,
      previousDate: "2026-11-16",
      previousShift: "E"
    }).shifts,
    []
  );
});

test("inventory rows carry forward closing stock but keep token stock manual", () => {
  const rows = createInventoryItems(
    [{ name: "Milk" }, { name: "Token Listrik" }],
    [],
    [{ name: "Milk", ending: 8 }, { name: "Token Listrik", ending: 100 }]
  );
  assert.equal(rows[0].opening, 8);
  assert.equal(rows[1].opening, "");
  assert.equal(rows[0].out, 0);
});

test("Barista physical closing variance and middle columns match inventory rules", () => {
  const item = { opening: 20, in: 2, out: 5, ending: 14 };
  applyInventoryEdit(item, "ending", "14", {
    area: "barista",
    shift: "Closing",
    isToken: false
  });
  assert.equal(baristaClosingVariance(item), -3);
  assert.equal(item.spoiled, -3);
  assert.equal(formatSignedVariance(item.spoiled), "-3");
  assert.deepEqual(
    inventoryColumns("barista", "Middle").map(column => column.key),
    ["name", "in", "out"]
  );
});

test("custom inventory columns follow saved order while item name stays first", () => {
  const columns = [
    { key: "name", label: "Nama Barang" },
    { key: "opening", label: "Stock Awal" },
    { key: "in", label: "In" },
    { key: "custom_note", label: "Catatan" }
  ];
  assert.deepEqual(
    orderInventoryColumns(columns, ["in", "custom_note", "name", "opening"])
      .map(column => column.key),
    ["name", "in", "custom_note", "opening"]
  );
});

test("custom text inventory values remain text", () => {
  const item = { name: "Milk", custom_note: "" };
  applyInventoryEdit(item, "custom_note", "Periksa kemasan", {
    area: "waiter",
    shift: "Opening",
    isToken: false,
    fieldType: "text"
  });
  assert.equal(item.custom_note, "Periksa kemasan");
});

test("saved inventory layout is exportable with custom columns and item name anchored first", () => {
  const layout = normalizeInventoryColumnLayout("waiter", [
    { key: "out" },
    { key: "custom_12345678-1234-1234-1234-123456789abc", label: "Catatan Barista", type: "text", custom: true },
    { key: "name" },
    { key: "in" }
  ]);
  assert.deepEqual(
    layout.slice(0, 4).map(column => column.key),
    ["name", "out", "custom_12345678-1234-1234-1234-123456789abc", "in"]
  );
  assert.equal(layout[2].label, "Catatan Barista");
  assert.equal(layout.some(column => column.key === "opening"), true);
  const headers = inventoryExportColumnDescriptors("waiter", "Waiter", layout);
  assert.deepEqual(
    headers.slice(0, 5).map(column => column.key),
    ["name", "unit", "out", "custom_12345678-1234-1234-1234-123456789abc", "in"]
  );
  assert.equal(headers[3].label, "Catatan Barista");
});

test("Testing recipe overrides update ingredients without mutating bundled recipes", () => {
  const source = [{
    id: "latte",
    name: "Latte",
    ingredients: [["Milk", 100, "ml"]]
  }];
  const overrides = normalizeRecipeOverrides(source, {
    latte: { ingredients: [["Fresh Milk", "125", "ml"]] }
  });
  const updated = applyRecipeOverrides(source, overrides);

  assert.deepEqual(updated[0].ingredients, [["Fresh Milk", 125, "ml", "barista"]]);
  assert.deepEqual(source[0].ingredients, [["Milk", 100, "ml"]]);
  assert.throws(
    () => normalizeRecipeOverrides(source, { latte: { ingredients: [] } }),
    /minimal satu bahan/
  );
});

test("custom Testing recipes validate name, category, and inventory-backed ingredients", () => {
  const customRecipes = normalizeCustomRecipes([{
    id: "custom-123",
    name: "Vanilla Latte",
    category: "Hot Coffee",
    ingredients: [["Fresh Milk", "120", "ml", "waiter"]]
  }]);

  assert.deepEqual(customRecipes, [{
    id: "custom-123",
    name: "Vanilla Latte",
    category: "Hot Coffee",
    ingredients: [["Fresh Milk", 120, "ml", "waiter"]]
  }]);
  assert.throws(
    () => normalizeCustomRecipes([{
      id: "custom-123",
      name: "Vanilla Latte",
      category: "",
      ingredients: [["Fresh Milk", 120, "ml", "waiter"]]
    }]),
    /Judul atau kategori/
  );
  assert.throws(
    () => normalizeCustomRecipes([{
      id: "custom-123",
      name: "Vanilla Latte",
      category: "Hot Coffee",
      ingredients: []
    }]),
    /minimal satu bahan/
  );
});

test("shared recipes normalize their area and reject duplicate records", () => {
  const rows = normalizeSharedRecipes([{
    id: "coffee-mocha",
    name: "Coffee Mocha",
    category: "Hot Coffee",
    ingredients: [["Milk", 120, "ml", "barista"]]
  }]);

  assert.equal(rows[0].id, "coffee-mocha");
  assert.equal(rows[0].recipe_area, "barista");
  assert.deepEqual(rows[0].ingredients, [["Milk", 120, "ml", "barista"]]);
  assert.throws(
    () => normalizeSharedRecipes([
      ...rows,
      { ...rows[0], id: "shared-custom" }
    ]),
    /duplikat/
  );
});

test("duplicate shared recipe names can be identified without blocking the recipe list", () => {
  const { recipes, duplicates } = partitionSharedRecipes([
    {
      id: "shared-first",
      name: "Tes tampil kasir",
      category: "Testing",
      ingredients: [["Milk", 10, "ml", "barista"]]
    },
    {
      id: "shared-duplicate",
      name: " tes   tampil kasir ",
      category: "Testing",
      ingredients: [["Milk", 20, "ml", "barista"]]
    }
  ]);

  assert.equal(recipes.length, 1);
  assert.equal(recipes[0].id, "shared-first");
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].id, "shared-duplicate");
});

test("shared menu can have no inventory ingredients", () => {
  const [recipe] = normalizeSharedRecipes([{
    id: "shared-mineral-water",
    name: "Air Mineral",
    category: "Minuman",
    ingredients: []
  }]);

  assert.deepEqual(recipe.ingredients, []);
});

test("Kasir menu titles sync even when a bundled recipe has incomplete ingredients", () => {
  const rows = normalizeKasirMenuRows([
    {
      id: "hot-black-tea",
      name: "Hot Black Tea",
      category: "Non Coffee",
      ingredients: [
        ["Tea", 150, "ml"],
        ["Hot Water", null, "", "Full"]
      ]
    },
    {
      id: "duplicate-title",
      name: "  hot   black tea ",
      category: "Non Coffee",
      ingredients: []
    }
  ]);

  assert.deepEqual(rows, [{
    recipe_id: "hot-black-tea",
    name: "Hot Black Tea",
    category: "Non Coffee",
    recipe_area: "barista",
    menu_group: "Minuman"
  }]);
});

test("Kasir menu rows keep recipe identity and bundled title for renames", () => {
  assert.deepEqual(
    normalizeKasirMenuRows([{
      id: "shared-latte",
      name: "Ice Hazelnut Latte",
      legacy_name: "Ice Hazelnut / Vanilla / Tiramisu / Butterscotch Latte",
      category: "Ice Coffee"
    }]),
    [{
      recipe_id: "shared-latte",
      legacy_name: "Ice Hazelnut / Vanilla / Tiramisu / Butterscotch Latte",
      name: "Ice Hazelnut Latte",
      category: "Ice Coffee",
      recipe_area: "barista",
      menu_group: "Minuman"
    }]
  );
});

test("Kasir menu rows keep Kitchen recipes separate from Barista titles", () => {
  assert.deepEqual(
    normalizeKasirMenuRows([
      { name: "Iced Tea", category: "Minuman" }
    ], "kitchen"),
    [{
      name: "Iced Tea",
      category: "Minuman",
      recipe_area: "kitchen",
      menu_group: "Minuman"
    }]
  );
  assert.throws(
    () => normalizeKasirMenuRows([{ name: "Iced Tea", category: "Minuman" }], "waiter"),
    /Area resep/
  );
});

test("Kasir menu rows preserve food groups and infer Dessert as food", () => {
  assert.deepEqual(
    normalizeKasirMenuRows([
      { name: "Roti", category: "Bakery", menu_group: "Makanan" },
      { name: "Cake", category: "Dessert" }
    ]),
    [
      { name: "Roti", category: "Bakery", recipe_area: "barista", menu_group: "Makanan" },
      { name: "Cake", category: "Dessert", recipe_area: "barista", menu_group: "Makanan" }
    ]
  );
});

test("recipe editor only accepts positive amounts for existing inventory ingredients", () => {
  const catalogs = {
    waiter: [{ name: "Fresh Milk", unit: "ml" }],
    barista: [],
    kitchen: []
  };
  assert.deepEqual(
    normalizeRecipeIngredients([
      { area: "waiter", name: " fresh milk ", amount: "12,5", unit: "ml" }
    ], catalogs),
    [["Fresh Milk", 12.5, "ml", "waiter"]]
  );
  assert.throws(
    () => normalizeRecipeIngredients([
      { area: "waiter", name: "Other", amount: 1, unit: "g" }
    ], catalogs),
    /Pilih bahan dari Daily Inventory waiter/
  );
  assert.throws(
    () => normalizeRecipeIngredients([
      { area: "waiter", name: "Fresh Milk", amount: 0, unit: "ml" }
    ], catalogs),
    /lebih besar dari 0/
  );
  assert.deepEqual(normalizeRecipeIngredients([], catalogs, true), []);
  assert.throws(() => normalizeRecipeIngredients([], catalogs), /minimal satu bahan/);
});

test("recipe ingredient selection can resolve the same material from its chosen inventory area", () => {
  const catalogs = {
    waiter: [{ name: "Sugar Sachet", unit: "pcs" }],
    barista: [{ name: "Sugar Sachet", unit: "pcs" }],
    kitchen: []
  };
  assert.equal(
    resolveRecipeInventoryItem("Sugar Sachet", "waiter", catalogs).area,
    "waiter"
  );
  assert.equal(
    resolveRecipeInventoryItem("Sugar Sachet", undefined, catalogs).area,
    "barista"
  );
  assert.equal(
    resolveRecipeInventoryItem("Sugar Sachet", "kitchen", catalogs),
    null
  );
});

test("recipe usage updates selected inventory areas without duplicating previous amounts", () => {
  const date = "2026-11-19";
  const catalogs = {
    waiter: [{ name: "Sugar Sachet" }],
    barista: [{ name: "Milk" }],
    kitchen: []
  };
  const records = [{
    date,
    area: "barista",
    items: [{ name: "Milk", out: 5 }],
    recipeOutApplied: { Milk: 2 }
  }];
  const usage = {
    totals: new Map([
      ["waiter:Sugar Sachet", { area: "waiter", name: "Sugar Sachet", amount: 3, unit: "pcs" }]
    ])
  };

  const first = applyRecipeUsageToRecords(records, date, usage, catalogs);
  const second = applyRecipeUsageToRecords(first, date, usage, catalogs);

  assert.equal(first.find(record => record.area === "barista").items[0].out, 3);
  assert.equal(second.find(record => record.area === "barista").recipeOutApplied.Milk, undefined);
  assert.equal(second.find(record => record.area === "waiter").items[0].out, 3);
  assert.equal(second.find(record => record.area === "waiter").recipeOutApplied["Sugar Sachet"], 3);
  assert.equal(records[0].items[0].out, 5);
});

test("recipe-managed Out stays locked while active sales exist and detaches legacy amounts safely", () => {
  const records = [{
    date: "2026-11-19",
    area: "waiter",
    items: [{ name: "Sugar Sachet", out: 4 }],
    recipeOutApplied: { "Sugar Sachet": 4 }
  }];
  const migrated = detachRecipeOutWithoutSales(records, {});

  assert.equal(recipeOutIsLocked(records[0].recipeOutApplied, "Sugar Sachet"), true);
  assert.equal(recipeOutIsLocked({ "Sugar Sachet": 0 }, "Sugar Sachet"), false);
  assert.equal(recipeOutIsLocked(migrated[0].recipeOutApplied, "Sugar Sachet"), false);
  assert.equal(migrated[0].items[0].out, 4);
  assert.equal(records[0].recipeOutApplied["Sugar Sachet"], 4);
});

test("recipe Out recalculates from the manual baseline and unlocks when sales reach zero", () => {
  const date = "2026-11-19";
  const catalogs = {
    waiter: [{ name: "Sugar Sachet" }],
    barista: [],
    kitchen: []
  };
  const records = [{
    date,
    area: "waiter",
    items: [{ name: "Sugar Sachet", out: 7 }],
    recipeOutApplied: { "Sugar Sachet": 2 }
  }];
  const updated = applyRecipeUsageToRecords(records, date, {
    totals: new Map([
      ["waiter:Sugar Sachet", { area: "waiter", name: "Sugar Sachet", amount: 5, unit: "pcs" }]
    ])
  }, catalogs);
  const cleared = applyRecipeUsageToRecords(updated, date, { totals: new Map() }, catalogs);

  assert.equal(updated[0].items[0].out, 10);
  assert.equal(recipeOutIsLocked(updated[0].recipeOutApplied, "Sugar Sachet"), true);
  assert.equal(cleared[0].items[0].out, 5);
  assert.equal(recipeOutIsLocked(cleared[0].recipeOutApplied, "Sugar Sachet"), false);
});
