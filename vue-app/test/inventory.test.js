import test from "node:test";
import assert from "node:assert/strict";
import {
  getKasirStockLimitExceeded,
  isKasirProductAvailable,
  sortKasirMenuProducts
} from "../src/domain/kasir.js";
import {
  applyInventoryEdit,
  baristaClosingVariance,
  buildInventoryHistoryRecords,
  buildInventoryStockTrend,
  calcStockEnding,
  createInventoryItems,
  filterInventoryItemEntries,
  formatSignedVariance,
  getInventoryShiftAccess,
  inventoryExportColumnDescriptors,
  inventoryColumns,
  inventoryMonthEnd,
  inventoryMonthStart,
  previousInventoryMonthStart,
  resolveInventoryPeriodMode,
  aggregateMonthlyInventoryItems,
  mergeInventoryOpeningStock,
  mergeInventoryRecipeOutAfterClosing,
  mergeInventoryDraftItems,
  normalizeInventoryColumnLayout,
  isSundayDate,
  orderInventoryColumns,
  sortInventoryItemsByName,
  summarizeInventoryMovements
} from "../src/domain/inventory.js";
import {
  EMPTY_OUTLET_SCHEDULE_SETTINGS,
  normalizeOutletScheduleSettings
} from "../src/domain/scheduleSettings.js";
import {
  applyRecipeUsageToRecords,
  applyRecipeOverrides,
  detachRecipeOutWithoutSales,
  expandRecipeIngredients,
  normalizeCustomRecipes,
  normalizeKasirMenuRows,
  normalizeRecipeChoiceGroups,
  normalizeRecipeComposition,
  partitionSharedRecipes,
  normalizeRecipeIngredients,
  normalizeRecipeModifiers,
  normalizeRecipeOverrides,
  normalizeSharedRecipes,
  recipeOutIsLocked,
  resolveRecipeInventoryItem
} from "../src/domain/recipes.js";

const inventoryScheduleSettings = normalizeOutletScheduleSettings({
  closedDays: [0],
  shiftTemplates: {
    M: {
      label: "Morning",
      start: "09:30",
      end: "17:30",
      inventoryStagesByRole: {
        waiter: ["Opening"],
        barista: ["Opening"],
        kitchen: ["Opening", "Closing"]
      }
    },
    MD: {
      label: "Middle",
      start: "13:00",
      end: "21:00",
      inventoryStagesByRole: {
        waiter: ["Middle"],
        barista: ["Middle"],
        kitchen: ["Opening", "Closing"]
      }
    },
    E: {
      label: "Evening",
      start: "16:00",
      end: "00:00",
      inventoryStagesByRole: {
        waiter: ["Closing"],
        barista: ["Closing"],
        kitchen: ["Opening", "Closing"]
      }
    },
    MS: {
      label: "Morning Split",
      start: "09:30",
      end: "00:00",
      sessions: [
        { start: "09:30", end: "13:30" },
        { start: "20:00", end: "00:00" }
      ],
      inventoryStagesByRole: { waiter: [], barista: [], kitchen: [] }
    }
  }
});

test("monthly inventory period boundaries follow calendar months", () => {
  assert.equal(inventoryMonthStart("2026-12-17"), "2026-12-01");
  assert.equal(inventoryMonthEnd("2026-12-17"), "2026-12-31");
  assert.equal(previousInventoryMonthStart("2026-01-17"), "2025-12-01");
  assert.equal(inventoryMonthEnd("2024-02-10"), "2024-02-29");
});

test("scheduled inventory mode changes only on its effective date", () => {
  const options = {
    inventoryMode: "Daily",
    pendingInventoryMode: "Monthly",
    inventoryModeEffectiveDate: "2027-01-01"
  };
  assert.equal(resolveInventoryPeriodMode({ ...options, date: "2026-12-31" }), "Daily");
  assert.equal(resolveInventoryPeriodMode({ ...options, date: "2027-01-01" }), "Monthly");
  assert.equal(resolveInventoryPeriodMode({
    ...options,
    pendingInventoryMode: null,
    date: "2027-01-01"
  }), "Daily");
});

test("monthly inventory aggregates movement rows against carried opening stock", () => {
  const items = aggregateMonthlyInventoryItems(
    [{ name: "Milk", unit: "ml" }, { name: "Tea", unit: "g" }],
    [
      { items: [{ name: "Milk", in: 200, out: 30, unpredicted_out: 5 }] },
      { items: [{ name: "Milk", out: 15, waste: 10 }] }
    ],
    [{ name: "Milk", ending: 100 }, { name: "Tea", ending: 50 }]
  );
  assert.deepEqual(items, [
    {
      name: "Milk",
      opening: 100,
      in: 200,
      out: 45,
      unpredicted_out: 5,
      waste: 10,
      test_product: 0,
      ending: 240,
      unit: "ml"
    },
    {
      name: "Tea",
      opening: 50,
      in: 0,
      out: 0,
      unpredicted_out: 0,
      waste: 0,
      test_product: 0,
      ending: 50,
      unit: "g"
    }
  ]);
});

test("current inventory keeps submitted opening stock when movement snapshots omit it", () => {
  const merged = mergeInventoryOpeningStock(
    [
      { name: "EVAPORATED", opening: "", out: 30 },
      { name: "CONDENSEND (SKM)", opening: undefined, out: 20 },
      { name: "FRESH MILK", opening: 1510, out: 0 }
    ],
    [
      { name: "EVAPORATED", opening: 3080 },
      { name: "CONDENSEND (SKM)", opening: 0 }
    ]
  );

  assert.equal(merged[0].opening, 3080);
  assert.equal(merged[0].out, 30);
  assert.equal(merged[1].opening, 0);
  assert.equal(merged[2].opening, 1510);
});

test("staff access follows role, shift schedule, and Sunday rules without clock limits", () => {
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "waiter",
      date: "2026-11-18",
      minute: 0,
      scheduledShift: "M",
      scheduleSettings: inventoryScheduleSettings
    }).shifts,
    ["Opening"]
  );
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "waiter",
      date: "2026-11-18",
      minute: 23 * 60 + 59,
      scheduledShift: "M",
      scheduleSettings: inventoryScheduleSettings
    }).shifts,
    ["Opening"]
  );
  assert.equal(isSundayDate("2026-11-22"), true);
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "barista",
      date: "2026-11-22",
      minute: 10 * 60,
      scheduledShift: "M",
      scheduleSettings: inventoryScheduleSettings
    }).shifts,
    []
  );
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "barista",
      date: "2026-11-22",
      minute: 10 * 60,
      scheduledShift: "M",
      scheduleSettings: { ...inventoryScheduleSettings, closedDays: [1] }
    }).shifts,
    ["Opening"]
  );
});

test("staff inventory shift determines eligible entry regardless of time of day", () => {
  const access = (role, shift, minute) => getInventoryShiftAccess({
    role,
    date: "2026-11-18",
    minute,
    scheduledShift: shift,
    scheduleSettings: inventoryScheduleSettings
  }).shifts;

  assert.deepEqual(access("waiter", "MD", 0), ["Middle"]);
  assert.deepEqual(access("barista", "MD", 23 * 60 + 59), ["Middle"]);
  assert.deepEqual(access("waiter", "E", 0), ["Closing"]);
  assert.deepEqual(access("waiter", "E", 23 * 60 + 59), ["Closing"]);
  assert.deepEqual(access("waiter", "OFF", 17 * 60), []);
});

test("custom schedule codes use each outlet's optional inventory stage mapping", () => {
  const settings = normalizeOutletScheduleSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS);
  settings.shiftTemplates.DAY = {
    label: "Day Shift",
    start: "08:00",
    end: "16:00",
    variants: [],
    inventoryStagesByRole: {
      waiter: ["Opening"],
      barista: ["Middle"],
      kitchen: ["Opening", "Closing"]
    }
  };
  const access = (role, shift) => getInventoryShiftAccess({
    role,
    date: "2026-11-18",
    minute: 0,
    scheduledShift: shift,
    scheduleSettings: settings
  }).shifts;

  assert.deepEqual(access("waiter", "DAY"), ["Opening"]);
  assert.deepEqual(access("barista", "DAY"), ["Middle"]);
  assert.deepEqual(access("kitchen", "DAY"), ["Opening", "Closing"]);
  assert.deepEqual(access("waiter", "UNMAPPED"), []);
});

test("Kitchen Opening and Closing access follows its scheduled shift regardless of time", () => {
  const access = (shift, minute) => getInventoryShiftAccess({
    role: "kitchen",
    date: "2026-11-18",
    minute,
    scheduledShift: shift,
    scheduleSettings: inventoryScheduleSettings
  }).shifts;

  assert.deepEqual(access("M", 0), ["Opening", "Closing"]);
  assert.deepEqual(access("MD", 13 * 60), ["Opening", "Closing"]);
  assert.deepEqual(access("E", 23 * 60 + 59), ["Opening", "Closing"]);
  assert.deepEqual(access("MS", 20 * 60), []);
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

test("superadmin receives admin inventory shift access", () => {
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "superadmin",
      date: "2026-11-18",
      minute: 600,
      closingSubmitted: true
    }).shifts,
    ["Opening", "Closing"]
  );
});

test("Evening closing grace applies at 00:00 for the prior operation date", () => {
  const access = getInventoryShiftAccess({
    role: "barista",
    date: "2026-11-17",
    minute: 0,
    previousDate: "2026-11-16",
    previousShift: "E",
    scheduleSettings: inventoryScheduleSettings
  });
  assert.deepEqual(access.shifts, ["Closing"]);
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "barista",
      date: "2026-11-17",
      minute: 1,
      previousDate: "2026-11-16",
      previousShift: "E",
      scheduleSettings: inventoryScheduleSettings
    }).shifts,
    []
  );
  assert.deepEqual(
    getInventoryShiftAccess({
      role: "kitchen",
      date: "2026-11-17",
      minute: 0,
      previousDate: "2026-11-16",
      previousShift: "E",
      scheduleSettings: inventoryScheduleSettings
    }).shifts,
    ["Opening", "Closing"]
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
  assert.equal(rows[0].unpredicted_out, 0);
  assert.equal(rows[0].waste, 0);
  assert.equal(rows[0].test_product, 0);
});

test("checkout movement creates an inventory history record without fake submissions", () => {
  const [day] = buildInventoryHistoryRecords([], [{
    operational_date: "2026-11-24",
    area: "barista",
    updated_at: "2026-11-24T08:30:00Z",
    updated_by_name: "Kasir A",
    items: [{
      name: "Susu",
      in: "",
      out: 2,
      kasir_recipe_out: 2,
      recipe_out_unit: "ml"
    }]
  }]);

  assert.equal(day.openingSubmittedAt, "");
  assert.equal(day.closingSubmittedAt, "");
  assert.equal(day.hasMovement, true);
  assert.equal(day.hasKasirMovement, true);
  assert.equal(day.movementSource, "Otomatis dari checkout Kasir");
  assert.equal(day.movementBy, "Kasir A");
  assert.equal(day.items[0].opening, "");
  assert.equal(day.items[0].ending, "");
  assert.equal(day.items[0].out, 2);
  assert.equal(day.movementSnapshotItems[0].out, 2);
});

test("movement-only stock carries In and Kasir Out into the next day for every area", () => {
  for (const area of ["waiter", "barista", "kitchen"]) {
    const records = buildInventoryHistoryRecords([], [
      {
        operational_date: "2026-11-24",
        area,
        updated_at: "2026-11-24T08:30:00Z",
        items: [{
          name: "MIDELLO HOUSE BLEND",
          in: 2000,
          out: 450,
          kasir_recipe_out: 450,
          recipe_out_unit: "g"
        }]
      },
      {
        operational_date: "2026-11-25",
        area,
        updated_at: "2026-11-25T08:30:00Z",
        items: [{
          name: "MIDELLO HOUSE BLEND",
          in: "",
          out: 100,
          kasir_recipe_out: 100,
          recipe_out_unit: "g"
        }]
      }
    ]);

    assert.equal(
      records[0].nextOpeningItems.find(item => item.name === "MIDELLO HOUSE BLEND")?.ending,
      1550,
      area
    );
    assert.equal(
      records[1].items.find(item => item.name === "MIDELLO HOUSE BLEND")?.opening,
      1550,
      area
    );
    assert.equal(
      records[1].nextOpeningItems.find(item => item.name === "MIDELLO HOUSE BLEND")?.ending,
      1450,
      area
    );
  }
});

test("a submitted stock correction takes precedence over an older movement snapshot in every area", () => {
  for (const area of ["waiter", "barista", "kitchen"]) {
    const [day] = buildInventoryHistoryRecords(
      [{
        operational_date: "2026-11-24",
        area,
        shift: "Opening",
        submitted_at: "2026-11-24T13:00:00Z",
        is_submitted: true,
        items: [
          { name: "UHT", opening: 0, in: 0, out: 0 },
          { name: "UHT FULL CREAM", opening: 1900, in: 11400, out: 0 }
        ]
      }],
      [{
        operational_date: "2026-11-24",
        area,
        updated_at: "2026-11-24T12:00:00Z",
        items: [
          { name: "UHT", opening: 1900, in: 11400, out: 0 },
          { name: "UHT FULL CREAM", opening: 0, in: 0, out: 0 }
        ]
      }]
    );

    assert.equal(day.items.find(item => item.name === "UHT").opening, 0, area);
    assert.equal(day.items.find(item => item.name === "UHT").in, 0, area);
    assert.equal(day.items.find(item => item.name === "UHT FULL CREAM").opening, 1900, area);
    assert.equal(day.items.find(item => item.name === "UHT FULL CREAM").in, 11400, area);
    assert.equal(day.hasMovement, false, area);
    assert.equal(day.nextOpeningItems.find(item => item.name === "UHT").ending, 0, area);
    assert.equal(day.nextOpeningItems.find(item => item.name === "UHT FULL CREAM").ending, 13300, area);
  }
});

test("unclosed opening carries In/Out into later opening while leaving ending blank", () => {
  const records = buildInventoryHistoryRecords(
    [{
      operational_date: "2026-11-23",
      area: "waiter",
      shift: "Opening",
      submitted_at: "2026-11-23T02:00:00Z",
      submitted_by_name: "Staff",
      is_submitted: true,
      items: [{ name: "Beans", opening: 10, in: "", out: "", ending: "" }]
    }],
    [
      {
        operational_date: "2026-11-23",
        area: "waiter",
        updated_at: "2026-11-23T05:00:00Z",
        items: [{ name: "Beans", opening: 10, in: 2, out: 1, kasir_recipe_out: 1 }]
      },
      {
        operational_date: "2026-11-24",
        area: "waiter",
        updated_at: "2026-11-24T05:00:00Z",
        items: [{ name: "Beans", in: "", out: 3, kasir_recipe_out: 3 }]
      }
    ]
  );

  assert.equal(records[0].items[0].opening, 10);
  assert.equal(records[0].items[0].ending, "");
  assert.equal(records[0].nextOpeningItems[0].ending, 11);
  assert.equal(records[1].items[0].opening, 11);
  assert.equal(records[1].items[0].ending, "");
  assert.equal(records[1].nextOpeningItems[0].ending, 8);
});

test("stock carries through a day without Opening and includes its submitted movements", () => {
  const records = buildInventoryHistoryRecords(
    [
      {
        operational_date: "2026-11-23",
        area: "waiter",
        shift: "Opening",
        submitted_at: "2026-11-23T02:00:00Z",
        is_submitted: true,
        items: [{ name: "Beans", opening: 100, in: 0, out: 0, ending: "" }]
      },
      {
        operational_date: "2026-11-23",
        area: "waiter",
        shift: "Closing",
        submitted_at: "2026-11-23T11:00:00Z",
        is_submitted: true,
        items: [{ name: "Beans", opening: 100, in: 0, out: 0, unpredicted_out: 0, ending: 100 }]
      },
      {
        operational_date: "2026-11-24",
        area: "waiter",
        shift: "Closing",
        submitted_at: "2026-11-24T11:00:00Z",
        is_submitted: true,
        items: [{ name: "Beans", opening: "", in: 0, out: 0, unpredicted_out: 0, ending: "" }]
      }
    ],
    [{
      operational_date: "2026-11-24",
      area: "waiter",
      updated_at: "2026-11-24T10:00:00Z",
      items: [{
        name: "Beans",
        in: 0,
        out: 5,
        unpredicted_out: 7,
        kasir_recipe_out: 5
      }]
    }]
  );

  assert.equal(records[1].openingSubmittedAt, "");
  assert.equal(records[1].nextOpeningItems[0].ending, 88);
});

test("Closing-only stock carry-forward works for every inventory area", () => {
  for (const area of ["waiter", "barista", "kitchen"]) {
    const [day] = buildInventoryHistoryRecords([{
      operational_date: "2026-12-01",
      area,
      shift: "Closing",
      submitted_at: "2026-12-01T16:48:31Z",
      is_submitted: true,
      items: [
        { name: "CONDENSEND ( SKM )", opening: 23020, in: "", out: 30, ending: "" },
        { name: "CREAM BUBUK", opening: 154, in: "", out: "", ending: "" }
      ]
    }]);

    const nextOpening = new Map(day.nextOpeningItems.map(item => [item.name, item.ending]));
    assert.equal(nextOpening.get("CONDENSEND ( SKM )"), 22990, area);
    assert.equal(nextOpening.get("CREAM BUBUK"), 154, area);
  }
});

test("checkout after a submitted Closing is retained separately and deducted next day", () => {
  const records = buildInventoryHistoryRecords(
    [{
      operational_date: "2026-11-23",
      area: "barista",
      shift: "Closing",
      submitted_at: "2026-11-23T11:00:00Z",
      submitted_by_name: "Staff",
      is_submitted: true,
      items: [{ name: "Susu", opening: 10, in: 0, out: 2, ending: 8 }]
    }],
    [
      {
        operational_date: "2026-11-23",
        area: "barista",
        updated_at: "2026-11-23T12:00:00Z",
        updated_by_name: "Kasir A",
        items: [{ name: "Susu", opening: 10, in: 0, out: 5, ending: 8, kasir_recipe_out: 3 }]
      },
      {
        operational_date: "2026-11-24",
        area: "barista",
        updated_at: "2026-11-24T05:00:00Z",
        items: [{ name: "Susu", in: "", out: 1, kasir_recipe_out: 1 }]
      }
    ]
  );

  assert.equal(records[0].items[0].ending, 8);
  assert.equal(records[0].items[0].out, 5);
  assert.equal(records[0].movementSnapshotItems[0].out, 3);
  assert.equal(records[0].movementSource, "Otomatis dari checkout Kasir");
  assert.equal(records[1].items[0].opening, 5);
  assert.equal(records[1].items[0].ending, "");
});

test("checkout after Closing reduces the displayed ending without changing the saved snapshot", () => {
  const closingItems = [{
    name: "MONALISA",
    opening: 985,
    in: 2000,
    out: 0,
    ending: 2985
  }];
  const movementItems = [{
    name: " monalisa ",
    out: 125,
    kasir_recipe_out: 125,
    recipe_out_unit: "ml"
  }];

  const merged = mergeInventoryRecipeOutAfterClosing(closingItems, movementItems);

  assert.equal(merged[0].out, 125);
  assert.equal(merged[0].ending, 2860);
  assert.equal(closingItems[0].ending, 2985);
});

test("checkout after Closing carries forward reduced stock despite name case and spacing", () => {
  const [day] = buildInventoryHistoryRecords(
    [{
      operational_date: "2026-12-01",
      area: "barista",
      shift: "Closing",
      submitted_at: "2026-12-01T11:00:00Z",
      is_submitted: true,
      items: [{ name: "MONALISA", opening: 985, in: 2000, out: 0, ending: 2985 }]
    }],
    [{
      operational_date: "2026-12-01",
      area: "barista",
      updated_at: "2026-12-01T12:00:00Z",
      items: [{ name: " monalisa ", out: 125, kasir_recipe_out: 125 }]
    }]
  );

  assert.equal(day.nextOpeningItems.find(item => item.name === "MONALISA").ending, 2860);
});

test("inventory item names are sorted A-Z, including newly added catalog items", () => {
  const catalog = [{ name: "Susu" }, { name: "Bawang" }, { name: "Air Mineral" }];
  const rows = createInventoryItems(catalog, [{ name: "Susu", opening: 5 }]);
  const recipePickerItems = sortInventoryItemsByName(catalog);

  assert.deepEqual(rows.map(item => item.name), ["Air Mineral", "Bawang", "Susu"]);
  assert.deepEqual(recipePickerItems.map(item => item.name), ["Air Mineral", "Bawang", "Susu"]);
  assert.equal(rows[2].opening, 5);
  assert.deepEqual(catalog.map(item => item.name), ["Susu", "Bawang", "Air Mineral"]);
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
    ["name", "opening", "in", "out", "unpredicted_out", "waste", "test_product"]
  );
});

test("inventory item search matches partial names without losing source row indexes", () => {
  const items = [
    { name: "Susu Oat" },
    { name: "Air Mineral" },
    { name: "Air Mineral 330 ML" }
  ];

  assert.deepEqual(
    filterInventoryItemEntries(items, " air mineral ").map(({ item, index }) => ({
      name: item.name,
      index
    })),
    [
      { name: "Air Mineral", index: 1 },
      { name: "Air Mineral 330 ML", index: 2 }
    ]
  );
  assert.deepEqual(filterInventoryItemEntries(items, "tidak ada"), []);
  assert.deepEqual(
    filterInventoryItemEntries(items, "").map(entry => entry.index),
    [0, 1, 2]
  );
});

test("Waste is available in every area and reduces stock across inventory calculations", () => {
  for (const area of ["waiter", "barista", "kitchen"]) {
    assert.equal(
      inventoryColumns(area, "Middle").find(column => column.key === "waste")?.label,
      "Waste"
    );
    assert.equal(
      inventoryColumns(area, "Closing").findIndex(column => column.key === "waste") >= 0,
      true
    );
    assert.equal(
      inventoryColumns(area, "Middle").find(column => column.key === "test_product")?.label,
      "Test Product"
    );
  }

  const item = {
    opening: 20,
    in: 2,
    out: 5,
    unpredicted_out: 1,
    waste: 3,
    test_product: 0,
    ending: 10
  };
  assert.equal(calcStockEnding(item), 13);
  assert.equal(baristaClosingVariance(item), -3);
  applyInventoryEdit(item, "waste", "4", {
    area: "barista",
    shift: "Closing",
    isToken: false
  });
  assert.equal(item.spoiled, -2);
  applyInventoryEdit(item, "test_product", "1", {
    area: "barista",
    shift: "Closing",
    isToken: false
  });
  assert.equal(calcStockEnding(item), 11);
  assert.equal(item.spoiled, -1);
});

test("manual unpredicted Out is available in all areas and deducted from stock", () => {
  for (const area of ["waiter", "barista", "kitchen"]) {
    assert.equal(
      inventoryColumns(area, "Middle").find(column => column.key === "unpredicted_out")?.label,
      "Out (Unpredicted)"
    );
  }

  const item = { opening: 20, in: 2, out: 5, unpredicted_out: 0, ending: 14 };
  applyInventoryEdit(item, "unpredicted_out", "2", {
    area: "barista",
    shift: "Closing",
    isToken: false
  });

  assert.equal(item.out, 5);
  assert.equal(item.unpredicted_out, 2);
  assert.equal(calcStockEnding(item), 15);
  assert.equal(item.spoiled, -1);
});

test("Waste movements persist in history and reduce carried stock", () => {
  const [day] = buildInventoryHistoryRecords(
    [{
      operational_date: "2026-11-23",
      area: "waiter",
      shift: "Opening",
      submitted_at: "2026-11-23T02:00:00Z",
      is_submitted: true,
      items: [{ name: "Milk", opening: 20, in: 0, out: 0, ending: "" }]
    }],
    [{
      operational_date: "2026-11-23",
      area: "waiter",
      updated_at: "2026-11-23T05:00:00Z",
      items: [{
        name: "Milk",
        in: 2,
        out: 3,
        unpredicted_out: 1,
        waste: 4,
        test_product: 2
      }]
    }]
  );

  assert.equal(day.hasMovement, true);
  assert.equal(day.items[0].waste, 4);
  assert.equal(day.items[0].test_product, 2);
  assert.equal(day.movementSnapshotItems[0].waste, 4);
  assert.equal(day.movementSnapshotItems[0].test_product, 2);
  assert.equal(day.nextOpeningItems[0].ending, 12);
  assert.deepEqual(summarizeInventoryMovements([day], "waiter"), [
    { name: "Milk", in: 2, out: 10, spoiled: 0 }
  ]);
});

test("unpredicted Out survives daily movement history and counts toward usage", () => {
  const [day] = buildInventoryHistoryRecords(
    [{
      operational_date: "2026-11-23",
      area: "waiter",
      shift: "Opening",
      submitted_at: "2026-11-23T02:00:00Z",
      is_submitted: true,
      items: [{ name: "Sugar", opening: 10, in: 0, out: 0, ending: "" }]
    }],
    [{
      operational_date: "2026-11-23",
      area: "waiter",
      updated_at: "2026-11-23T05:00:00Z",
      items: [{ name: "Sugar", in: 0, out: 3, unpredicted_out: 2 }]
    }]
  );

  assert.equal(day.hasMovement, true);
  assert.equal(day.items[0].unpredicted_out, 2);
  assert.equal(day.movementSnapshotItems[0].unpredicted_out, 2);
  assert.equal(day.nextOpeningItems[0].ending, 5);
  assert.deepEqual(summarizeInventoryMovements([day], "waiter"), [
    { name: "Sugar", in: 0, out: 5, spoiled: 0 }
  ]);
});

test("local unsent inventory draft survives movement reload while automatic recipe Out stays current", () => {
  const restored = mergeInventoryDraftItems(
    [
      { name: "Sugar", in: 1, out: 0, unpredicted_out: 2, note: "Draft" },
      { name: "Milk", in: 0, out: 3, recipe_out_unit: "ml", kasir_recipe_out: 2 }
    ],
    [
      { name: "Sugar", in: 0, out: 0, unpredicted_out: 0, note: "" },
      { name: "Milk", in: 0, out: 5, recipe_out_unit: "ml", kasir_recipe_out: 4 }
    ]
  );

  assert.deepEqual(restored, [
    { name: "Sugar", in: 1, out: 0, unpredicted_out: 2, note: "Draft" },
    { name: "Milk", in: 0, out: 5, recipe_out_unit: "ml", kasir_recipe_out: 4 }
  ]);
});

test("Waiter and Kitchen closing Spoiled follows Barista variance rules", () => {
  for (const area of ["waiter", "kitchen"]) {
    const item = { opening: 20, in: 2, out: 5, ending: 14, spoiled: 9 };
    applyInventoryEdit(item, "ending", "14", {
      area,
      shift: "Closing",
      isToken: false
    });
    assert.equal(item.spoiled, -3);
    assert.equal(item.in, 2);
    assert.equal(item.out, 5);

    applyInventoryEdit(item, "in", "4", {
      area,
      shift: "Closing",
      isToken: false
    });
    assert.equal(item.spoiled, -5);
    assert.equal(
      inventoryColumns(area, "Opening").some(column => column.key === "spoiled"),
      false
    );
    assert.equal(inventoryColumns(area, "Closing").findIndex(column => column.key === "spoiled"),
      inventoryColumns(area, "Closing").findIndex(column => column.key === "ending") + 1);
  }
  assert.equal(calcStockEnding({ opening: 20, in: 2, out: 5, spoiled: -3 }), 17);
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
  assert.equal(
    headers.find(column => column.key === "unpredicted_out")?.label,
    "Out (Unpredicted)"
  );
});

test("inventory movement summary includes spoiled stock and item trend keeps missing days blank", () => {
  const records = [
    {
      date: "2026-11-20",
      items: [
        { name: "Milk", in: 4, out: 1, spoiled: 0.5, ending: 8 },
        { name: "Beans", in: 0, out: 2, spoiled: 0, ending: 15 }
      ]
    },
    {
      date: "2026-11-21",
      items: [
        { name: "Milk", in: 0, out: 2, spoiled: 1, ending: 5 }
      ]
    }
  ];

  assert.deepEqual(summarizeInventoryMovements(records), [
    { name: "Milk", in: 4, out: 3, spoiled: 1.5 },
    { name: "Beans", in: 0, out: 2, spoiled: 0 }
  ]);
  assert.deepEqual(buildInventoryStockTrend(records, [
    { name: "Milk", unit: "L" },
    { name: "Beans", unit: "g" },
    { name: "Sugar", unit: "kg" }
  ]), [
    { name: "Milk", unit: "L", values: [8, 5] },
    { name: "Beans", unit: "g", values: [15, null] },
    { name: "Sugar", unit: "kg", values: [null, null] }
  ]);
});

test("closing variance summaries derive Spoiled from recorded stock counts", () => {
  const records = [
    {
      closingSubmittedAt: "2026-11-20T15:00:00Z",
      items: [{ name: "Milk", opening: 20, in: 2, out: 5, ending: 14, spoiled: 99 }]
    },
    {
      items: [{ name: "Milk", in: 1, out: 0, spoiled: 4 }]
    }
  ];

  assert.deepEqual(summarizeInventoryMovements(records, "waiter"), [
    { name: "Milk", in: 3, out: 5, spoiled: -3 }
  ]);
});

test("Testing recipe overrides update ingredients without mutating source recipes", () => {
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

test("shared menu recipes may omit a subcategory while prep recipes still require a type", () => {
  const [recipe] = normalizeSharedRecipes([{
    id: "shared-no-subcategory",
    name: "Seasonal Menu",
    category: "",
    menu_group: "Makanan",
    ingredients: []
  }]);

  assert.equal(recipe.category, "");
  assert.equal(normalizeKasirMenuRows([recipe])[0].category, "");
  assert.equal(normalizeKasirMenuRows([recipe])[0].menu_group, "Makanan");
  assert.throws(
    () => normalizeSharedRecipes([{
      ...recipe,
      id: "prep-no-type",
      is_prep_recipe: true,
      ingredients: [["Fresh Milk", 100, "ml", "barista"]]
    }]),
    /Jenis racikan.*wajib diisi/
  );
});

test("dessert menu group is not forced to food when group is omitted", () => {
  const [recipe] = normalizeSharedRecipes([{
    id: "dessert-group-default",
    name: "Seasonal Cake",
    category: "Dessert",
    ingredients: []
  }]);

  assert.equal(recipe.menu_group, "Minuman");
  assert.equal(normalizeKasirMenuRows([recipe])[0].menu_group, "Minuman");
});

test("shared recipe source names survive normalization and partitioning", () => {
  const { recipes } = partitionSharedRecipes([{
    id: "shared-renamed-menu",
    name: "Nama Baru",
    source_name: "Nama Lama",
    category: "Minuman",
    ingredients: []
  }]);

  assert.equal(recipes[0].legacy_name, "Nama Lama");
  assert.equal(normalizeKasirMenuRows(recipes)[0].legacy_name, "Nama Lama");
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

test("menu racikan expands batch ingredients proportionally and keeps direct ingredients", () => {
  const recipes = normalizeSharedRecipes([
    {
      id: "shared-rendang-spice",
      name: "Bumbu Rendang",
      category: "Bumbu",
      is_prep_recipe: true,
      yield_quantity: 7,
      yield_unit: "porsi",
      ingredients: [
        ["Bawang Merah", 70, "g", "kitchen"],
        ["Kelapa Parut", 200, "g", "kitchen"]
      ]
    },
    {
      id: "shared-rendang-rice",
      name: "Nasi Goreng Rendang",
      category: "Nasi",
      is_prep_recipe: false,
      ingredients: [{
        type: "component",
        recipe_id: "shared-rendang-spice",
        name: "Bumbu Rendang",
        amount: 1,
        unit: "porsi"
      }]
    }
  ]);
  const composition = normalizeRecipeComposition([
    { type: "component", recipe_id: "shared-rendang-spice", amount: "1", unit: "porsi" },
    { area: "kitchen", name: "Beras", amount: "100", unit: "g" }
  ], {
    waiter: [],
    barista: [],
    kitchen: [{ name: "Beras", unit: "g" }]
  }, recipes);
  const menu = { ...recipes[1], ingredients: composition };

  assert.deepEqual(normalizeKasirMenuRows(recipes).map(item => item.name), ["Nasi Goreng Rendang"]);
  const usage = expandRecipeIngredients([menu, recipes[0]], menu.id, 2);
  assert.deepEqual(usage[0], ["Bawang Merah", 20, "g", "kitchen"]);
  assert.equal(usage[1][0], "Kelapa Parut");
  assert.ok(Math.abs(usage[1][1] - 400 / 7) < 1e-12);
  assert.deepEqual(usage[1].slice(2), ["g", "kitchen"]);
  assert.deepEqual(usage[2], ["Beras", 200, "g", "kitchen"]);
  assert.throws(() =>
    expandRecipeIngredients([{
      ...menu,
      ingredients: [{
        type: "component",
        recipe_id: "missing-prep",
        name: "Racikan hilang",
        amount: 1,
        unit: "porsi"
      }]
    }], menu.id), /tidak tersedia/
  );
});

test("recipe choice consumes only the selected inventory option", () => {
  const catalogs = {
    waiter: [],
    kitchen: [],
    barista: [
      { name: "Beans Gayo", unit: "g" },
      { name: "Beans Toraja", unit: "g" }
    ]
  };
  const [recipe] = normalizeSharedRecipes([{
    id: "shared-kopi-beans",
    name: "Kopi Single Origin",
    category: "Kopi",
    recipe_area: "barista",
    ingredients: normalizeRecipeComposition([{
      type: "choice",
      id: "beans-choice",
      name: "Pilih Beans",
      options: [
        { id: "gayo-option", area: "barista", name: "Beans Gayo", amount: "15", unit: "g" },
        { id: "toraja-option", area: "barista", name: "Beans Toraja", amount: "15", unit: "g" }
      ]
    }], catalogs)
  }]);

  assert.deepEqual(normalizeRecipeChoiceGroups(recipe.ingredients).map(choice => choice.id), ["beans-choice"]);
  assert.deepEqual(expandRecipeIngredients([recipe], recipe.id, 2, [
    { choice_id: "beans-choice", option_id: "toraja-option" }
  ]), [["Beans Toraja", 30, "g", "barista"]]);
  assert.throws(() => expandRecipeIngredients([recipe], recipe.id), /Pilih Beans/);
});

test("recipe modifiers replace the selected ingredient amount and scale with quantity", () => {
  const [recipe] = normalizeSharedRecipes([{
    id: "shared-kopi-less-sweet",
    name: "Kopi Less Sweet",
    category: "Kopi",
    recipe_area: "barista",
    ingredients: [["Gula", 15, "g", "barista"]],
    kasir_modifiers: [{
      id: "less-sweet",
      name: "Less Sweet",
      area: "barista",
      ingredient_name: "Gula",
      amount: 8,
      unit: "g"
    }]
  }]);

  assert.deepEqual(expandRecipeIngredients([recipe], recipe.id), [
    ["Gula", 15, "g", "barista"]
  ]);
  assert.deepEqual(expandRecipeIngredients([recipe], recipe.id, 2, [], false, [
    "less-sweet"
  ]), [["Gula", 16, "g", "barista"]]);
  const [conflictingRecipe] = normalizeSharedRecipes([{
    id: "shared-kopi-conflicting-modifiers",
    name: "Kopi Konflik",
    category: "Kopi",
    recipe_area: "barista",
    ingredients: [["Gula", 15, "g", "barista"]],
    kasir_modifiers: [
      { id: "less-sweet", name: "Less Sweet", area: "barista", ingredient_name: "Gula", amount: 8, unit: "g" },
      { id: "extra-sweet", name: "Extra Sweet", area: "barista", ingredient_name: "Gula", amount: 20, unit: "g" }
    ]
  }]);
  assert.throws(() =>
    expandRecipeIngredients([conflictingRecipe], conflictingRecipe.id, 1, [], false, [
      "less-sweet",
      "extra-sweet"
    ]), /Pilih satu modifier/
  );
});

test("Kasir recipe modifiers can adjust the amount of a direct racikan component", () => {
  const [chocolateSauce, chocolateFrappe] = normalizeSharedRecipes([
    {
      id: "prep-chocolate-sauce",
      name: "Chocolate Sauce",
      category: "Racikan",
      recipe_area: "barista",
      is_prep_recipe: true,
      yield_quantity: 10,
      yield_unit: "ml",
      ingredients: [["Chocolate Syrup", 100, "ml", "barista"]]
    },
    {
      id: "menu-chocolate-frappe",
      name: "Chocolate Frappe",
      category: "Non Coffee",
      recipe_area: "barista",
      ingredients: [{
        type: "component",
        recipe_id: "prep-chocolate-sauce",
        name: "Chocolate Sauce",
        amount: 2,
        unit: "ml"
      }],
      kasir_modifiers: [{
        id: "less-chocolate-sauce",
        name: "Less Chocolate Sauce",
        area: "racikan",
        component_recipe_id: "prep-chocolate-sauce",
        ingredient_name: "Chocolate Sauce",
        amount: 1,
        unit: "ml"
      }]
    }
  ]);
  const recipes = [chocolateFrappe, chocolateSauce];

  assert.deepEqual(expandRecipeIngredients(recipes, chocolateFrappe.id), [
    ["Chocolate Syrup", 20, "ml", "barista"]
  ]);
  assert.deepEqual(expandRecipeIngredients(
    recipes,
    chocolateFrappe.id,
    1,
    [],
    false,
    ["less-chocolate-sauce"]
  ), [["Chocolate Syrup", 10, "ml", "barista"]]);
  assert.deepEqual(expandRecipeIngredients(
    recipes,
    chocolateFrappe.id,
    2,
    [],
    false,
    ["less-chocolate-sauce"]
  ), [["Chocolate Syrup", 20, "ml", "barista"]]);
});

test("yield-only Kasir racikan modifiers keep recipe inputs fixed per menu", () => {
  const [espresso, latte] = normalizeSharedRecipes([
    {
      id: "prep-espresso",
      name: "Espresso",
      category: "Racikan",
      recipe_area: "barista",
      is_prep_recipe: true,
      yield_quantity: 30,
      yield_unit: "ml",
      ingredients: [["Coffee Beans", 18, "g", "barista"]]
    },
    {
      id: "menu-long-shot",
      name: "Latte",
      category: "Coffee",
      recipe_area: "barista",
      ingredients: [{
        type: "component",
        recipe_id: "prep-espresso",
        name: "Espresso",
        amount: 30,
        unit: "ml"
      }],
      kasir_modifiers: [{
        id: "long-shot",
        name: "Long Shot",
        area: "racikan",
        component_recipe_id: "prep-espresso",
        ingredient_name: "Espresso",
        amount: 60,
        unit: "ml",
        scale_mode: "yield_only"
      }]
    }
  ]);
  const recipes = [latte, espresso];

  assert.equal(latte.kasir_modifiers[0].scale_mode, "yield_only");
  assert.deepEqual(expandRecipeIngredients(
    recipes,
    latte.id,
    1,
    [],
    false,
    ["long-shot"]
  ), [["Coffee Beans", 18, "g", "barista"]]);
  assert.deepEqual(expandRecipeIngredients(
    recipes,
    latte.id,
    2,
    [],
    false,
    ["long-shot"]
  ), [["Coffee Beans", 36, "g", "barista"]]);
});

test("text-only and legacy choice Kasir modifiers appear without changing selected inventory", () => {
  const [recipe] = normalizeSharedRecipes([{
    id: "menu-text-long-shot",
    name: "Kopi Susu",
    category: "Coffee",
    recipe_area: "barista",
    ingredients: [{
      type: "choice",
      id: "beans-choice",
      name: "Beans",
      options: [
        { id: "midello", area: "barista", name: "Midello House Blend", amount: 18, unit: "g" },
        { id: "almond", area: "barista", name: "Almond Biscoti House Blend", amount: 18, unit: "g" }
      ]
    }],
    kasir_modifiers: [
      {
        id: "long-shot",
        name: "Long Shot",
        area: "text",
        scale_mode: "text"
      },
      {
        id: "legacy-strong",
        name: "Strong",
        area: "choice",
        choice_id: "beans-choice",
        ingredient_name: "Beans",
        amount: 60,
        unit: "ml",
        scale_mode: "yield_only"
      }
    ]
  }]);

  assert.deepEqual(recipe.kasir_modifiers[0], {
    id: "long-shot",
    name: "Long Shot",
    area: "text",
    ingredient_name: "",
    scale_mode: "text"
  });
  assert.deepEqual(recipe.kasir_modifiers[1], {
    id: "legacy-strong",
    name: "Strong",
    area: "text",
    ingredient_name: "",
    scale_mode: "text"
  });
  assert.deepEqual(expandRecipeIngredients(
    [recipe],
    recipe.id,
    1,
    [{ choice_id: "beans-choice", option_id: "midello" }],
    false,
    ["long-shot"]
  ), [["Midello House Blend", 18, "g", "barista"]]);
  assert.deepEqual(expandRecipeIngredients(
    [recipe],
    recipe.id,
    2,
    [{ choice_id: "beans-choice", option_id: "almond" }],
    false,
    ["long-shot"]
  ), [["Almond Biscoti House Blend", 36, "g", "barista"]]);
  assert.throws(() => normalizeRecipeModifiers([{
    id: "invalid-text",
    name: "Strong",
    area: "text",
    amount: 60,
    unit: "ml",
    scale_mode: "text"
  }]), /tidak valid/);
});

test("Kasir menu titles sync even when shared recipe ingredients are incomplete", () => {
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

test("Kasir menu rows keep recipe identity and source title for renames", () => {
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

test("Kasir menu rows preserve explicit food groups without inferring from category names", () => {
  assert.deepEqual(
    normalizeKasirMenuRows([
      { name: "Roti", category: "Bakery", menu_group: "Makanan" },
      { name: "Cake", category: "Dessert" }
    ]),
    [
      { name: "Roti", category: "Bakery", recipe_area: "barista", menu_group: "Makanan" },
      { name: "Cake", category: "Dessert", recipe_area: "barista", menu_group: "Minuman" }
    ]
  );
});

test("Kasir menu rows preserve custom top-level groups", () => {
  assert.deepEqual(
    normalizeKasirMenuRows([{
      name: "Paket Kopi Roti",
      category: "",
      menu_group: "Bundling"
    }]),
    [{
      name: "Paket Kopi Roti",
      category: "",
      recipe_area: "barista",
      menu_group: "Bundling"
    }]
  );
});

test("Kasir menu rows preserve shared variant groups and reject mixed menu groups", () => {
  const rows = normalizeKasirMenuRows([
    {
      id: "cheese-roll-cappuccino",
      name: "Cheese Roll Stick Cappuccino",
      category: "Cheese Roll Stick",
      menu_group: "Makanan",
      variant_group_name: " Cheese Roll Stick "
    },
    {
      id: "cheese-roll-chocolate",
      name: "Cheese Roll Stick Coklat",
      category: "Cheese Roll Stick",
      menu_group: "Makanan",
      variant_group_name: "Cheese Roll Stick"
    }
  ]);
  assert.deepEqual(rows.map(row => row.variant_group_name), [
    "Cheese Roll Stick",
    "Cheese Roll Stick"
  ]);
  assert.throws(
    () => normalizeKasirMenuRows([
      {
        id: "cheese-roll",
        name: "Cheese Roll",
        category: "Cheese Roll",
        menu_group: "Makanan",
        variant_group_name: "Cheese Roll"
      },
      {
        id: "cheese-roll-drink",
        name: "Cheese Roll Drink",
        category: "Cheese Roll",
        menu_group: "Minuman",
        variant_group_name: " cheese   roll "
      }
    ]),
    /kelompok menu yang sama/
  );
});

test("Kasir enforces per-variant and shared-group stock caps independently", () => {
  const product = {
    variant_stock_limit: 2,
    variant_stock_remaining: 2,
    menu_stock_limit: 5,
    menu_stock_remaining: 5
  };
  assert.equal(getKasirStockLimitExceeded(product, 3, 3), "variant");
  assert.equal(getKasirStockLimitExceeded(product, 2, 6), "shared");
  assert.equal(getKasirStockLimitExceeded(product, 2, 5), null);
  assert.equal(getKasirStockLimitExceeded({
    variant_stock_limit: 0,
    variant_stock_remaining: 0,
    menu_stock_limit: 0,
    menu_stock_remaining: 0
  }, 50, 50), null);
});

test("Kasir group Sold Out blocks each variant without changing its own stock cap", () => {
  const variant = {
    price: 25000,
    is_sold_out: false,
    variant_group_is_sold_out: true,
    variant_stock_limit: 4,
    variant_stock_remaining: 3,
    menu_stock_limit: 8,
    menu_stock_remaining: 6
  };
  assert.equal(isKasirProductAvailable(variant), false);
  assert.equal(isKasirProductAvailable({
    ...variant,
    variant_group_is_sold_out: false
  }), true);
});

test("Kasir menu cards sort alphabetically with drinks before food in All", () => {
  const products = [
    { name: "Ziti", menu_group: "Makanan" },
    { name: "Teh", menu_group: "Minuman" },
    { name: "Americano", menu_group: "Minuman" },
    { name: "Bakso", menu_group: "Makanan" }
  ];
  assert.deepEqual(
    sortKasirMenuProducts(products, "Semua").map(product => product.name),
    ["Americano", "Teh", "Bakso", "Ziti"]
  );
  assert.deepEqual(
    sortKasirMenuProducts(
      products.filter(product => product.menu_group === "Makanan"),
      "Makanan"
    ).map(product => product.name),
    ["Bakso", "Ziti"]
  );
  assert.deepEqual(
    sortKasirMenuProducts(products, "Best Seller").map(product => product.name),
    ["Ziti", "Teh", "Americano", "Bakso"]
  );
});

test("Kasir menu cards include custom groups after default groups in All", () => {
  const products = [
    { name: "Ziti", menu_group: "Makanan" },
    { name: "Bundle B", menu_group: "Bundling" },
    { name: "Teh", menu_group: "Minuman" },
    { name: "Bundle A", menu_group: "Bundling" }
  ];
  assert.deepEqual(
    sortKasirMenuProducts(products, "Semua").map(product => product.name),
    ["Teh", "Ziti", "Bundle A", "Bundle B"]
  );
});

test("Kasir bundles are unavailable when a component menu is unavailable", () => {
  const bundle = {
    price: 25000,
    is_bundle: true,
    is_sold_out: false,
    menu_stock_limit: 0,
    menu_stock_remaining: 0,
    bundle_components_available: false
  };
  assert.equal(isKasirProductAvailable(bundle), false);
  assert.equal(isKasirProductAvailable({
    ...bundle,
    bundle_components_available: true
  }), true);
  assert.equal(isKasirProductAvailable({
    ...bundle,
    is_sold_out: true,
    menu_stock_limit: 1,
    menu_stock_remaining: 0,
    bundle_components_available: true
  }), true);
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

test("recipe inventory lookup prefers exact catalog names over legacy aliases", () => {
  const catalogs = {
    waiter: [],
    barista: [
      { name: "MONALISA", unit: "ml" },
      { name: "MONALISA WHIP CREAM", unit: "ml" }
    ],
    kitchen: []
  };
  const aliases = { monalisa: "MONALISA WHIP CREAM" };

  assert.equal(
    resolveRecipeInventoryItem("MONALISA", "barista", catalogs, aliases).item.name,
    "MONALISA"
  );
  assert.equal(
    resolveRecipeInventoryItem("Monalisa", "barista", {
      waiter: [],
      barista: [{ name: "MONALISA WHIP CREAM", unit: "ml" }],
      kitchen: []
    }, aliases).item.name,
    "MONALISA WHIP CREAM"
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
