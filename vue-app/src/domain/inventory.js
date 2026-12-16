import { isOutletClosedDate } from "../../../supabase/functions/_shared/shiftSchedule.js";
import { getInventoryStagesForShift } from "./scheduleSettings.js";

export const INVENTORY_SHIFTS = ["Opening", "Closing", "Middle"];

export function todayJakarta(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const part = type => parts.find(item => item.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function jakartaMinuteOfDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  return Number(parts.find(part => part.type === "hour")?.value) * 60 +
    Number(parts.find(part => part.type === "minute")?.value);
}

export function previousISODate(date) {
  const previous = new Date(`${date}T00:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

export function inventoryMonthStart(date) {
  const value = String(date || "");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value.slice(0, 7)}-01` : "";
}

export function previousInventoryMonthStart(date) {
  const monthStart = inventoryMonthStart(date);
  if (!monthStart) return "";
  const previous = new Date(`${monthStart}T00:00:00Z`);
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  return previous.toISOString().slice(0, 10);
}

export function inventoryMonthEnd(date) {
  const monthStart = inventoryMonthStart(date);
  if (!monthStart) return "";
  const next = new Date(`${monthStart}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  next.setUTCDate(next.getUTCDate() - 1);
  return next.toISOString().slice(0, 10);
}

export function resolveInventoryPeriodMode({
  inventoryMode = "Daily",
  pendingInventoryMode = null,
  inventoryModeEffectiveDate = "",
  date = todayJakarta()
} = {}) {
  const activeMode = inventoryMode === "Monthly" ? "Monthly" : "Daily";
  if (
    ["Daily", "Monthly"].includes(pendingInventoryMode) &&
    /^\d{4}-\d{2}-\d{2}$/.test(inventoryModeEffectiveDate) &&
    date >= inventoryModeEffectiveDate
  ) {
    return pendingInventoryMode;
  }
  return activeMode;
}

export function isSundayDate(date) {
  return Boolean(date) && new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}

export function sortInventoryItemsByName(items) {
  if (!Array.isArray(items)) return [];
  return [...items].sort((left, right) =>
    String(left?.name || "").localeCompare(String(right?.name || ""), "id", {
      sensitivity: "base",
      numeric: true
    })
  );
}

export function filterInventoryItemEntries(items, searchTerm) {
  const entries = Array.isArray(items)
    ? items.map((item, index) => ({ item, index }))
    : [];
  const query = String(searchTerm || "").trim().toLocaleLowerCase("id-ID");
  if (!query) return entries;
  return entries.filter(({ item }) =>
    String(item?.name || "").toLocaleLowerCase("id-ID").includes(query)
  );
}

export function getInventoryShiftAccess({
  role,
  date,
  minute,
  scheduledShift,
  previousDate,
  previousShift,
  closingSubmitted,
  scheduleSettings
}) {
  const allShifts = [...INVENTORY_SHIFTS];
  if (role === "tester") return { shifts: allShifts, message: "" };

  if (role === "admin" || role === "superadmin") {
    const shifts = closingSubmitted
      ? allShifts.filter(shift => shift !== "Middle")
      : allShifts;
    return {
      shifts,
      message: closingSubmitted ? "Middle tidak dapat diubah setelah Closing disubmit." : ""
    };
  }

  if (isOutletClosedDate(date, scheduleSettings)) {
    return {
      shifts: [],
      message: "Outlet libur. Inventory hanya dapat dilihat, tidak dapat diisi."
    };
  }

  if (!["waiter", "barista", "kitchen"].includes(role)) {
    return { shifts: [], message: "Role akun ini tidak memiliki akses inventory." };
  }

  const graceDate = previousISODate(date);
  const scheduledStages = getInventoryStagesForShift(role, scheduledShift, scheduleSettings);
  const previousStages = getInventoryStagesForShift(role, previousShift, scheduleSettings);
  const scheduledForGraceDate = scheduledStages.includes("Closing") &&
    date === previousISODate(todayJakarta());
  const closingGrace =
    (scheduledForGraceDate ||
      (scheduledShift == null && previousDate === graceDate && previousStages.includes("Closing"))) &&
    minute === 0 &&
    !isOutletClosedDate(date, scheduleSettings) &&
    !isOutletClosedDate(graceDate, scheduleSettings);
  const code = closingGrace ? scheduledShift || previousShift : scheduledShift;
  if (!code) {
    return { shifts: [], message: "Jadwal shift hari ini belum tersedia." };
  }
  if (code === "OFF") {
    return { shifts: [], message: "Shift OFF. Inventory tidak dapat diisi." };
  }
  const eligible = [...getInventoryStagesForShift(role, code, scheduleSettings)];
  if (!eligible.length) {
    return { shifts: [], message: "Shift ini belum dipetakan ke tahap inventory." };
  }
  if (closingSubmitted) {
    const middleIndex = eligible.indexOf("Middle");
    if (middleIndex >= 0) eligible.splice(middleIndex, 1);
  }
  const shifts = eligible;
  return {
    shifts,
    message: shifts.length
      ? ""
      : closingSubmitted
          ? "Middle tidak dapat diubah setelah Closing disubmit."
          : "Kode shift belum memiliki aturan inventory."
  };
}

export function inventoryColumns(area, shift) {
  let columns;
  if (area === "kitchen") {
    columns = [
      ["name", "Nama Barang"],
      ["opening", "Stock Awal"],
      ["in", "In"],
      ["out", "Out"],
      ["unpredicted_out", "Out (Unpredicted)"],
      ["waste", "Waste"],
      ["test_product", "Test Product"],
      ["ending", "Stock Akhir"],
      ["spoiled", "Spoiled"],
      ["note", "Keterangan"],
      ["order", "Order"]
    ];
  } else if (area === "barista") {
    columns = [
      ["name", "Nama Barang"],
      ["opening", "Stock Awal"],
      ["in", "In"],
      ["out", "Out"],
      ["unpredicted_out", "Out (Unpredicted)"],
      ["waste", "Waste"],
      ["test_product", "Test Product"],
      ["ending", "Stock Akhir"],
      ["spoiled", "Spoiled"],
      ["note", "Keterangan"]
    ];
  } else {
    columns = [
      ["name", "Nama Barang"],
      ["opening", "Stock Awal"],
      ["in", "In"],
      ["out", "Out"],
      ["unpredicted_out", "Out (Unpredicted)"],
      ["waste", "Waste"],
      ["test_product", "Test Product"],
      ["ending", "Stock Akhir"],
      ["spoiled", "Spoiled"],
      ["note", "Keterangan"]
    ];
  }

  return columns.filter(([key]) =>
    !(shift === "Middle" && ["opening", "ending", "spoiled", "note"].includes(key)) &&
    !(shift !== "Closing" && key === "spoiled") &&
    !(area === "barista" && shift !== "Closing" && key === "note")
  ).map(([key, label]) => ({ key, label }));
}

export function orderInventoryColumns(columns, preferredOrder = []) {
  const byKey = new Map(columns.map(column => [column.key, column]));
  const ordered = preferredOrder
    .map(key => byKey.get(key))
    .filter(Boolean);
  for (const column of columns) {
    if (!ordered.some(item => item.key === column.key)) ordered.push(column);
  }
  const nameIndex = ordered.findIndex(column => column.key === "name");
  if (nameIndex > 0) ordered.unshift(ordered.splice(nameIndex, 1)[0]);
  return ordered;
}

export function normalizeInventoryColumnLayout(area, savedColumns = []) {
  const builtIn = inventoryColumns(area, "Closing").map(column => ({
    ...column,
    type: ["name", "note", "order"].includes(column.key) ? "text" : "number",
    custom: false
  }));
  const saved = Array.isArray(savedColumns) ? savedColumns : [];
  const custom = saved.filter(column =>
    column?.custom === true &&
    /^custom_[0-9a-f-]{36}$/i.test(column.key) &&
    ["text", "number"].includes(column.type) &&
    typeof column.label === "string" &&
    column.label.trim()
  ).map(column => ({
    key: column.key,
    label: column.label.trim().slice(0, 40),
    type: column.type,
    custom: true
  }));
  const keys = new Set();
  const uniqueCustom = custom.filter(column => {
    if (keys.has(column.key)) return false;
    keys.add(column.key);
    return true;
  });
  return orderInventoryColumns(
    [...builtIn, ...uniqueCustom],
    saved.map(column => column?.key)
  );
}

export function inventoryExportColumnDescriptors(area, areaLabel, layout) {
  const department = area === "kitchen" || area === "barista";
  const descriptors = area === "kitchen"
    ? [
        { key: "row_number", label: "NO", width: 8 },
        { key: "date", label: "TANGGAL", width: 16 }
      ]
    : area === "barista"
      ? [
          { key: "row_number", label: "NO", width: 8 },
          { key: "date", label: "TANGGAL", width: 16 },
          { key: "shift", label: "SHIFT", width: 12 }
        ]
      : [];
  for (const column of layout) {
    descriptors.push({
      key: column.key,
      label: department && !column.custom
        ? column.label.toLocaleUpperCase("id-ID")
        : column.label,
      width: column.key === "name" ? 30 : column.key === "note" ? 25 : 15
    });
    if (column.key === "name") {
      descriptors.push({
        key: "unit",
        label: department ? "SATUAN" : "Satuan",
        width: 14
      });
    }
  }
  descriptors.push(
    { key: "opening_by", label: `${areaLabel} Opening`, width: 18 },
    { key: "closing_by", label: `${areaLabel} Closing`, width: 18 },
    { key: "movement_source", label: "Sumber Pergerakan", width: 32 },
    { key: "opening_time", label: "Waktu Opening", width: 23 },
    { key: "closing_time", label: "Waktu Closing", width: 23 },
    { key: "opening_status", label: "Status Opening", width: 23 },
    { key: "closing_status", label: "Status Closing", width: 23 }
  );
  return descriptors;
}

function inventoryMovementItems(day) {
  return day?.items?.length
    ? day.items
    : day?.dailyItems || day?.closingItems || day?.openingItems || [];
}

function inventoryNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const parsed = Number(String(value ?? "").trim().replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function aggregateMonthlyInventoryItems(catalog, movementRecords, openingItems = []) {
  const openingByName = new Map(
    (Array.isArray(openingItems) ? openingItems : [])
      .filter(item => item?.name)
      .map(item => [
        item.name,
        inventoryValueOrNull(item.ending ?? item.closing_stock ?? item.opening) ?? 0
      ])
  );
  const totalsByName = new Map();
  for (const movement of Array.isArray(movementRecords) ? movementRecords : []) {
    for (const item of Array.isArray(movement?.items) ? movement.items : []) {
      if (!item?.name) continue;
      const totals = totalsByName.get(item.name) || {
        in: 0,
        out: 0,
        unpredicted_out: 0,
        waste: 0,
        test_product: 0
      };
      for (const key of ["in", "out", "unpredicted_out", "waste", "test_product"]) {
        totals[key] += inventoryNumber(item[key]);
      }
      totalsByName.set(item.name, totals);
    }
  }

  return sortInventoryItemsByName(catalog).map(({ name, unit }) => {
    const opening = openingByName.get(name) ?? 0;
    const movement = totalsByName.get(name) || {
      in: 0,
      out: 0,
      unpredicted_out: 0,
      waste: 0,
      test_product: 0
    };
    const item = {
      name,
      opening,
      ...movement,
      ending: ""
    };
    item.ending = calcStockEnding(item);
    if (unit) item.unit = unit;
    return item;
  });
}

function inventoryNameKey(name) {
  return String(name || "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
}

export function mergeInventoryRecipeOutAfterClosing(items, movementItems) {
  const movementByName = new Map(
    (Array.isArray(movementItems) ? movementItems : [])
      .filter(item => item?.name)
      .map(item => [inventoryNameKey(item.name), item])
  );
  return (Array.isArray(items) ? items : []).map(item => {
    const movementItem = movementByName.get(inventoryNameKey(item?.name));
    if (!movementItem?.recipe_out_unit) return { ...item };

    const recipeOut = inventoryNumber(movementItem.kasir_recipe_out);
    const submittedEnding = inventoryValueOrNull(item.ending);
    return {
      ...item,
      out: inventoryNumber(item.out) + recipeOut,
      ending: Math.max(0, (submittedEnding ?? calcStockEnding(item)) - recipeOut),
      recipe_out_unit: movementItem.recipe_out_unit
    };
  });
}

export function summarizeInventoryMovements(records, area) {
  const totals = new Map();
  const usesClosingVariance = ["barista", "waiter", "kitchen"].includes(area);
  for (const day of Array.isArray(records) ? records : []) {
    for (const item of inventoryMovementItems(day)) {
      const name = String(item?.name || "").trim();
      if (!name) continue;
      const total = totals.get(name) || { name, in: 0, out: 0, spoiled: 0 };
      total.in += inventoryNumber(item.in);
      total.out += inventoryNumber(item.out) +
        inventoryNumber(item.unpredicted_out) +
        inventoryNumber(item.waste) +
        inventoryNumber(item.test_product);
      const closingVariance = day.closingSubmittedAt
        ? inventoryNumber(baristaClosingVariance(item))
        : 0;
      total.spoiled += usesClosingVariance
        ? closingVariance
        : inventoryNumber(item.spoiled);
      totals.set(name, total);
    }
  }
  return [...totals.values()]
    .filter(item => item.in !== 0 || item.out !== 0 || item.spoiled !== 0)
    .sort((left, right) =>
      (Math.abs(right.in) + Math.abs(right.out) + Math.abs(right.spoiled)) -
      (Math.abs(left.in) + Math.abs(left.out) + Math.abs(left.spoiled))
    );
}

export function buildInventoryStockTrend(records, catalog) {
  const days = Array.isArray(records) ? records : [];
  return (Array.isArray(catalog) ? catalog : [])
    .filter(item => typeof item?.name === "string" && item.name.trim())
    .map(catalogItem => ({
      name: catalogItem.name.trim(),
      unit: String(catalogItem.unit || "").trim(),
      values: days.map(day => {
        const item = inventoryMovementItems(day).find(row =>
          row?.name === catalogItem.name
        );
        if (item?.ending === "" || item?.ending === null || item?.ending === undefined) {
          return null;
        }
        const value = Number(String(item.ending).trim().replace(/\s/g, "").replace(",", "."));
        return Number.isFinite(value) ? value : null;
      })
    }));
}

export function createInventoryItems(catalog, existingItems = [], previousItems = []) {
  const existingByName = new Map(existingItems.map(item => [item.name, item]));
  const previousByName = new Map(previousItems.map(item => [item.name, item]));
  return sortInventoryItemsByName(catalog).map(({ name }) => {
    const existing = existingByName.get(name);
    if (existing) return { unpredicted_out: 0, waste: 0, test_product: 0, ...existing };
    const previous = previousByName.get(name);
    return {
      name,
      opening: name.toLowerCase().includes("token") ? "" : (previous?.ending ?? ""),
      in: 0,
      out: 0,
      unpredicted_out: 0,
      waste: 0,
      test_product: 0,
      spoiled: 0,
      ending: "",
      note: "",
      order: ""
    };
  });
}

export function mergeInventoryOpeningStock(items, openingItems = []) {
  const openingByName = new Map(
    (Array.isArray(openingItems) ? openingItems : [])
      .filter(item => item?.name && Object.prototype.hasOwnProperty.call(item, "opening"))
      .map(item => [item.name, item.opening])
  );
  return (Array.isArray(items) ? items : []).map(item =>
    openingByName.has(item.name)
      ? { ...item, opening: openingByName.get(item.name) }
      : { ...item }
  );
}

function inventoryValueOrNull(value) {
  if (value === "" || value === null || value === undefined) return null;
  const parsed = Number(String(value).trim().replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : null;
}

function hasInventoryMovement(item) {
  return ["in", "out", "unpredicted_out", "waste", "test_product", "kasir_recipe_out"].some(key =>
    inventoryNumber(item?.[key]) !== 0
  );
}

export function mergeInventoryDraftItems(draftItems, movementItems) {
  const movementByName = new Map(
    (Array.isArray(movementItems) ? movementItems : [])
      .filter(item => item?.name)
      .map(item => [item.name, item])
  );
  return (Array.isArray(draftItems) ? draftItems : []).map(draftItem => {
    const movementItem = movementByName.get(draftItem.name);
    if (!movementItem) return { ...draftItem };

    const merged = { ...movementItem, ...draftItem };
    if (movementItem.recipe_out_unit || draftItem.recipe_out_unit) {
      merged.out = movementItem.out ?? draftItem.out;
      if (movementItem.recipe_out_unit) {
        merged.recipe_out_unit = movementItem.recipe_out_unit;
        if (movementItem.kasir_recipe_out !== undefined) {
          merged.kasir_recipe_out = movementItem.kasir_recipe_out;
        } else {
          delete merged.kasir_recipe_out;
        }
      } else {
        delete merged.recipe_out_unit;
        delete merged.kasir_recipe_out;
      }
    }
    return merged;
  });
}

function emptyInventoryHistoryDay(area, date) {
  return {
    type: "daily",
    area,
    date,
    openingBy: "",
    openingSubmittedAt: "",
    openingItems: null,
    closingBy: "",
    closingSubmittedAt: "",
    closingItems: null,
    dailyBy: "",
    dailySubmittedAt: "",
    dailyItems: null,
    items: [],
    movementItems: [],
    movementUpdatedAt: "",
    movementBy: "",
    movementSource: "",
    movementSnapshotItems: [],
    hasMovement: false,
    hasKasirMovement: false
  };
}

export function buildInventoryHistoryRecords(sessionRows = [], movementRows = []) {
  const byDate = new Map();
  const ensureDay = (area, date) => {
    const key = `${area}:${date}`;
    if (!byDate.has(key)) byDate.set(key, emptyInventoryHistoryDay(area, date));
    return byDate.get(key);
  };
  const sessions = (Array.isArray(sessionRows) ? sessionRows : [])
    .filter(session => session && session.operational_date && session.is_submitted !== false)
    .slice()
    .sort((left, right) =>
      String(left.operational_date).localeCompare(String(right.operational_date)) ||
      String(left.submitted_at || "").localeCompare(String(right.submitted_at || ""))
    );

  for (const session of sessions) {
    const date = String(session.operational_date).slice(0, 10);
    const area = String(session.area || "waiter");
    const day = ensureDay(area, date);
    const snapshot = Array.isArray(session.items)
      ? session.items.map(item => ({ ...item }))
      : [];
    if (session.shift === "Opening") {
      day.openingBy = session.submitted_by_name || "";
      day.openingSubmittedAt = session.submitted_at || "";
      day.openingItems = snapshot;
    } else if (session.shift === "Closing") {
      day.closingBy = session.submitted_by_name || "";
      day.closingSubmittedAt = session.submitted_at || "";
      day.closingItems = snapshot;
    } else if (session.shift === "Daily") {
      day.dailyBy = session.submitted_by_name || "";
      day.dailySubmittedAt = session.submitted_at || "";
      day.dailyItems = snapshot;
    }
    day.items = snapshot;
  }

  const movements = (Array.isArray(movementRows) ? movementRows : [])
    .filter(movement => movement && movement.operational_date)
    .slice()
    .sort((left, right) =>
      String(left.operational_date).localeCompare(String(right.operational_date))
    );

  for (const movement of movements) {
    const date = String(movement.operational_date).slice(0, 10);
    const area = String(movement.area || "waiter");
    const movementItems = Array.isArray(movement.items)
      ? movement.items.filter(Boolean).map(item => ({ ...item }))
      : [];
    const changedItems = movementItems.filter(hasInventoryMovement);
    const existingDay = byDate.get(`${area}:${date}`);
    if (!existingDay && !changedItems.length) continue;
    const day = existingDay || ensureDay(area, date);
    day.movementItems = movementItems;
    day.movementUpdatedAt = movement.updated_at || "";
    day.movementBy = movement.updated_by_name || "";
    const closeSubmittedAt = day.closingSubmittedAt || day.dailySubmittedAt;
    const movementAfterClose = !closeSubmittedAt ||
      Date.parse(day.movementUpdatedAt || "") > Date.parse(closeSubmittedAt);
    const latestSubmittedAt = [
      day.openingSubmittedAt,
      day.closingSubmittedAt,
      day.dailySubmittedAt
    ].filter(Boolean).sort().pop();
    const movementAfterLatestSubmission = !latestSubmittedAt ||
      Date.parse(day.movementUpdatedAt || "") > Date.parse(latestSubmittedAt);
    const activeMovementItems = closeSubmittedAt
      ? movementAfterClose
        ? changedItems.filter(item => inventoryNumber(item.kasir_recipe_out) > 0)
        : []
      : movementAfterLatestSubmission
        ? changedItems
        : [];
    day.hasMovement = activeMovementItems.length > 0;
    day.hasKasirMovement = activeMovementItems.some(item =>
      inventoryNumber(item.kasir_recipe_out) > 0
    );
    day.movementSource = day.hasKasirMovement
      ? "Otomatis dari checkout Kasir"
      : day.hasMovement
        ? "Pergerakan inventory"
        : "";

    if (closeSubmittedAt) {
      for (const item of activeMovementItems) {
        const quantity = inventoryNumber(item.kasir_recipe_out);
        const target = day.items.find(row => row.name === item.name);
        if (target) {
          target.out = inventoryNumber(target.out) + quantity;
        } else {
          day.items.push({
            ...item,
            opening: "",
            in: "",
            out: quantity,
            ending: ""
          });
        }
      }
    } else {
      for (const item of activeMovementItems) {
        let target = day.items.find(row => row.name === item.name);
        if (!target) {
          target = { ...item, opening: "", ending: "" };
          day.items.push(target);
        }
        for (const field of ["in", "out", "unpredicted_out", "waste", "test_product", "spoiled", "note"]) {
          if (Object.prototype.hasOwnProperty.call(item, field)) target[field] = item[field];
        }
        for (const [field, value] of Object.entries(item)) {
          if (/^custom_[0-9a-f-]{36}$/i.test(field)) target[field] = value;
        }
      }
    }

    day.movementSnapshotItems = activeMovementItems.map(item => {
      const currentItem = day.items.find(row => row.name === item.name) || item;
      return closeSubmittedAt
        ? {
            ...currentItem,
            opening: "",
            in: "",
            out: inventoryNumber(item.kasir_recipe_out),
            ending: ""
          }
        : {
            ...currentItem,
            in: item.in ?? "",
            out: item.out ?? "",
            ending: ""
          };
    });
  }

  const records = [...byDate.values()].sort((left, right) =>
    left.date.localeCompare(right.date) || left.area.localeCompare(right.area)
  );
  for (const day of records) {
    if (!day.closingSubmittedAt && !day.dailySubmittedAt) {
      day.items = day.items.map(item => ({ ...item, ending: "" }));
    }
  }
  const stockByArea = new Map();

  for (const day of records) {
    if (!stockByArea.has(day.area)) stockByArea.set(day.area, new Map());
    const stock = stockByArea.get(day.area);

    if (day.openingSubmittedAt) {
      stock.clear();
      for (const item of day.openingItems || []) {
        const opening = inventoryValueOrNull(item.opening);
        if (opening !== null && !String(item.name || "").toLowerCase().includes("token")) {
          stock.set(item.name, Math.max(0, opening));
        }
      }
    }

    day.items = day.items.map(item => {
      const currentOpening = inventoryValueOrNull(item.opening);
      if (currentOpening !== null || String(item.name || "").toLowerCase().includes("token")) {
        return item;
      }
      const carriedOpening = stock.get(item.name);
      return carriedOpening === undefined ? item : { ...item, opening: carriedOpening };
    });
    day.movementSnapshotItems = day.movementSnapshotItems.map(item => {
      if (inventoryValueOrNull(item.opening) !== null ||
          String(item.name || "").toLowerCase().includes("token")) {
        return item;
      }
      const carriedOpening = stock.get(item.name);
      return carriedOpening === undefined ? item : { ...item, opening: carriedOpening };
    });

    const closeItems = day.closingSubmittedAt
      ? day.closingItems || []
      : day.dailySubmittedAt
        ? day.dailyItems || []
        : null;
    if (closeItems) {
      const closeTimestamp = day.closingSubmittedAt || day.dailySubmittedAt;
      const movementAfterClose = Date.parse(day.movementUpdatedAt || "") >
        Date.parse(closeTimestamp || "");
      for (const item of closeItems) {
        if (!item.name || String(item.name).toLowerCase().includes("token")) continue;
        const ending = inventoryValueOrNull(item.ending);
        if (ending !== null) stock.set(item.name, Math.max(0, ending));
        else {
          const opening = inventoryValueOrNull(item.opening);
          if (opening !== null) stock.set(item.name, Math.max(0, opening));
          if (stock.has(item.name)) {
            const movementItem = movementAfterClose
              ? item
              : (day.movementItems.length
                ? day.movementItems
                : day.openingItems || []
              ).find(row => row.name === item.name) || item;
            stock.set(item.name, Math.max(0,
              stock.get(item.name) +
              inventoryNumber(movementItem.in) -
              inventoryNumber(movementItem.out) -
              inventoryNumber(movementItem.unpredicted_out) -
              inventoryNumber(movementItem.waste) -
              inventoryNumber(movementItem.test_product)
            ));
          }
        }
      }
      if (movementAfterClose) {
        for (const item of day.movementItems) {
          const quantity = inventoryNumber(item.kasir_recipe_out);
          const stockName = [...stock.keys()].find(name =>
            inventoryNameKey(name) === inventoryNameKey(item.name)
          );
          if (quantity > 0 && stockName) {
            stock.set(stockName, Math.max(0, stock.get(stockName) - quantity));
          }
        }
      }
    } else {
      const hasMovementSnapshot = day.movementSnapshotItems.length > 0;
      const movementItems = hasMovementSnapshot
        ? day.movementSnapshotItems
        : day.openingItems || [];
      for (const item of movementItems) {
        if (!item.name || String(item.name).toLowerCase().includes("token")) continue;
        if (!stock.has(item.name)) {
          const opening = inventoryValueOrNull(item.opening);
          if (opening !== null) stock.set(item.name, Math.max(0, opening));
          else if (hasMovementSnapshot) stock.set(item.name, 0);
          else continue;
        }
        stock.set(item.name, Math.max(0,
          stock.get(item.name) +
          inventoryNumber(item.in) -
          inventoryNumber(item.out) -
          inventoryNumber(item.unpredicted_out) -
          inventoryNumber(item.waste) -
          inventoryNumber(item.test_product)
        ));
      }
    }

    day.nextOpeningItems = [...stock.entries()].map(([name, ending]) => ({ name, ending }));
  }

  return records;
}

export function calcStockEnding(item) {
  return Math.max(
    0,
    (Number(item.opening) || 0) +
    (Number(item.in) || 0) -
    (Number(item.out) || 0) -
    (Number(item.unpredicted_out) || 0) -
    (Number(item.waste) || 0) -
    (Number(item.test_product) || 0)
  );
}

export function baristaClosingVariance(item) {
  if (item.ending === "" || item.ending === null || item.ending === undefined) return "";
  const ending = Number(item.ending);
  if (!Number.isFinite(ending)) return "";
  return ending - (
    (Number(item.opening) || 0) +
    (Number(item.in) || 0) -
    (Number(item.out) || 0) -
    (Number(item.unpredicted_out) || 0) -
    (Number(item.waste) || 0) -
    (Number(item.test_product) || 0)
  );
}

export function updateTokenMovementFromManualStock(item) {
  if (item.ending === "" || item.ending == null) {
    item.in = "";
    item.out = "";
    return item;
  }
  const movement = Number(item.ending) - (Number(item.opening) || 0);
  item.in = Math.max(0, movement);
  item.out = Math.max(0, -movement);
  return item;
}

export function applyInventoryEdit(item, field, value, { area, shift, isToken, fieldType }) {
  item[field] = fieldType === "text" || ["note", "order"].includes(field)
    ? value
    : value === "" ? "" : Number(value);

  if (field === "ending" && shift === "Closing") {
    if (isToken) updateTokenMovementFromManualStock(item);
    item.spoiled = baristaClosingVariance(item);
  } else if (shift === "Closing" && ["in", "out", "unpredicted_out", "waste", "test_product"].includes(field)) {
    item.spoiled = baristaClosingVariance(item);
  }
  return item;
}

export function formatSignedVariance(value) {
  if (value === "" || value === null || value === undefined) return "";
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount === 0) return "";
  return amount > 0 ? `+${amount}` : String(amount);
}
