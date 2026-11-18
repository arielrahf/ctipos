<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import { getInventoryShiftAccess, todayJakarta } from "../domain/inventory.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  mode: {
    type: String,
    required: true,
    validator: value => ["recipes", "salesUpload"].includes(value)
  }
});
const emit = defineEmits(["error", "status", "navigate-inventory"]);

const RECIPE_SALES_KEY = "diw_v02_testing_recipe_sales";
const TESTING_INVENTORY_KEY = "diw_v02_testing";
const TESTING_CATALOG_KEY = "diw_v02_testing_catalog";
const RECIPE_ALIASES = {
  "air mineral": "AIR MINERAL",
  avocado: "ALPUKAT",
  "butterscotch syrup": "BUTERSCOTT SYRUP",
  "es krim coklat": "CHOCOLATE ICE CREAM",
  "es krim vanilla": "VANILLA ICE CREAM",
  evaporasi: "EVAPORATED",
  "ice cream chocolate": "CHOCOLATE ICE CREAM",
  manggo: "MANGGA",
  "mineral water": "AIR MINERAL",
  monalisa: "MONALISA WHIP CREAM",
  "paper filter": "V60 PAPER FILTER 01",
  "red velvet": "REDVELVET POWDER",
  "sunkist slice": "SUNKIST",
  "sunkist slice (garnish)": "SUNKIST",
  "sunkist slce": "SUNKIST",
  uht: "UHT FULL CREAM",
  "uht (shake)": "UHT FULL CREAM",
  "vanilla ice cream (topping)": "VANILLA ICE CREAM",
  watermelon: "BUAH SEMANGKA",
  melon: "BUAH MELON",
  skm: "CONDENSEND ( SKM )",
  strawberry: "FRESH STRAWBERRY",
  "buah strawberry (memarkan)": "FRESH STRAWBERRY"
};

const recipeDate = ref(todayJakarta());
const salesDate = ref(todayJakarta());
const category = ref("");
const search = ref("");
const catalog = ref([]);
const recipeSalesByDate = ref({});
const pendingImport = ref(null);
const loading = ref(false);
const applying = ref(false);
const statusMessage = ref("");
const statusType = ref("notice");
const detectedFilenameDate = ref(false);

const recipes = computed(() =>
  typeof window !== "undefined" && Array.isArray(window.baristaRecipes)
    ? window.baristaRecipes
    : []
);
const categories = computed(() => [...new Set(recipes.value.map(recipe => recipe.category))]);
const visibleRecipes = computed(() => {
  const query = recipeKey(search.value);
  return recipes.value.filter(recipe =>
    (!category.value || recipe.category === category.value) &&
    (!query || recipeKey(recipe.name).includes(query))
  );
});
const currentSales = computed(() => recipeSalesByDate.value[recipeDate.value] || {});
const recipeUsage = computed(() => calculateRecipeUsage(currentSales.value));
const recipeTotals = computed(() =>
  [...recipeUsage.value.totals.values()].sort((a, b) => a.name.localeCompare(b.name))
);
const recipeWarnings = computed(() => usageWarnings(recipeUsage.value));
const hasAppliedRecipe = computed(() => {
  try {
    const day = readLocalInventory().records.find(record =>
      record.date === recipeDate.value && record.area === "barista"
    );
    return Object.values(day?.recipeOutApplied || {}).some(value => Number(value) > 0);
  } catch {
    return false;
  }
});
const salesRows = computed(() => pendingImport.value?.rows || []);
const salesSummary = computed(() => {
  const rows = salesRows.value;
  const matchedCount = rows.filter(row => row.recipeId && row.netSold > 0).length;
  const sold = rows.reduce((total, row) => total + row.totalSold, 0);
  const refunded = rows.reduce((total, row) => total + row.totalRefunded, 0);
  return {
    matchedCount,
    sold,
    refunded,
    net: sold - refunded,
    unmatchedCount: rows.filter(row => !row.recipeId && row.netSold > 0).length
  };
});
const salesRecipeUsage = computed(() => {
  const counts = {};
  for (const row of salesRows.value) {
    if (row.recipeId && row.netSold > 0) {
      counts[row.recipeId] = (counts[row.recipeId] || 0) + row.netSold;
    }
  }
  return calculateRecipeUsage(counts);
});
const salesRecipeWarnings = computed(() => usageWarnings(salesRecipeUsage.value));
const canApplySales = computed(() =>
  isValidDate(salesDate.value) &&
  salesSummary.value.matchedCount > 0 &&
  !applying.value
);
const recipeSaleCount = computed(() =>
  Object.values(currentSales.value).reduce((sum, quantity) => sum + (Number(quantity) || 0), 0)
);

function isTester() {
  return ["tester", "testing"].includes(String(props.role || "").trim().toLowerCase());
}

function setStatus(message, type = "notice") {
  statusMessage.value = message;
  statusType.value = type;
  emit("status", { message, type });
}

function reportError(error, prefix = "") {
  const message = `${prefix}${error instanceof Error ? error.message : String(error)}`;
  setStatus(message, "error");
  emit("error", message);
}

function recipeKey(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function readRecipeSales() {
  const saved = localStorage.getItem(RECIPE_SALES_KEY);
  if (!saved) return {};
  const parsed = JSON.parse(saved);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Format data penjualan resep Testing tidak valid.");
  }
  for (const [date, sales] of Object.entries(parsed)) {
    if (!isValidDate(date) || !sales || typeof sales !== "object" || Array.isArray(sales)) {
      throw new Error("Isi data penjualan resep Testing tidak valid.");
    }
    for (const quantity of Object.values(sales)) {
      if (!Number.isFinite(Number(quantity)) || Number(quantity) < 0) {
        throw new Error("Jumlah penjualan resep Testing tidak valid.");
      }
    }
  }
  return parsed;
}

function saveRecipeSales(salesByDate) {
  if (!isTester()) throw new Error("Data penjualan resep hanya dapat disimpan oleh akun Testing.");
  localStorage.setItem(RECIPE_SALES_KEY, JSON.stringify(salesByDate));
}

function resetSalesForDate(date) {
  if (!isTester() || !Object.prototype.hasOwnProperty.call(recipeSalesByDate.value, date)) return;
  const updated = { ...recipeSalesByDate.value };
  delete updated[date];
  try {
    saveRecipeSales(updated);
    recipeSalesByDate.value = updated;
    setStatus(`Jumlah penjualan resep untuk ${date} direset. Draft Out yang sudah diterapkan tidak berubah.`);
  } catch (error) {
    reportError(error, "Gagal mereset jumlah menu: ");
  }
}

function normalizeCatalog(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter(item => item && typeof item.name === "string" && item.name.trim())
    .map((item, index) => ({
      id: item.id ?? null,
      name: item.name.trim(),
      unit: String(item.unit || "").trim(),
      sort_order: Number.isFinite(Number(item.sort_order)) ? Number(item.sort_order) : index
    }));
}

function readTestingCatalog() {
  const saved = localStorage.getItem(TESTING_CATALOG_KEY);
  if (saved !== null) {
    const parsed = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Data katalog lokal Testing tidak valid.");
    }
    return normalizeCatalog(parsed.barista);
  }
  const source = window.inventoryCatalog?.barista || [];
  return normalizeCatalog(source.map((name, index) => ({
    id: `testing-barista-${index}`,
    name,
    unit: "",
    sort_order: index
  })));
}

async function loadCatalog() {
  const hasTestingOverride = localStorage.getItem(TESTING_CATALOG_KEY) !== null;
  if (hasTestingOverride) {
    catalog.value = readTestingCatalog();
    return;
  }

  if (supabase) {
    const { data, error } = await supabase
      .from("inventory_catalog_items")
      .select("id, area, name, unit, sort_order")
      .eq("area", "barista")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) throw error;
    catalog.value = normalizeCatalog(data);
  }

  if (!catalog.value.length) {
    catalog.value = readTestingCatalog();
    setStatus("Katalog Barista bersama belum tersedia; pemetaan memakai daftar sumber lokal tanpa satuan.", "warn");
  }
}

function findCatalogItem(ingredientName) {
  const targetName = RECIPE_ALIASES[recipeKey(ingredientName)] || ingredientName;
  return catalog.value.find(item => recipeKey(item.name) === recipeKey(targetName)) || null;
}

function normalizeUnit(unit) {
  const value = recipeKey(unit).replace(/\./g, "");
  const aliases = {
    g: "g",
    gr: "g",
    gram: "g",
    grams: "g",
    kg: "kg",
    kilogram: "kg",
    kilograms: "kg",
    l: "l",
    liter: "l",
    litre: "l",
    liters: "l",
    litres: "l",
    ml: "ml",
    milliliter: "ml",
    milliliters: "ml",
    millilitre: "ml",
    millilitres: "ml",
    pc: "pcs",
    pcs: "pcs",
    piece: "pcs",
    pieces: "pcs"
  };
  return aliases[value] || value;
}

function convertQuantity(amount, sourceUnit, targetUnit) {
  const source = normalizeUnit(sourceUnit);
  const target = normalizeUnit(targetUnit);
  if (source === target) return amount;
  const conversions = {
    g: { family: "weight", factor: 1 },
    kg: { family: "weight", factor: 1000 },
    ml: { family: "volume", factor: 1 },
    l: { family: "volume", factor: 1000 }
  };
  const from = conversions[source];
  const to = conversions[target];
  if (!from || !to || from.family !== to.family) return null;
  return amount * from.factor / to.factor;
}

function calculateRecipeUsage(sales) {
  const totals = new Map();
  const unmatched = new Map();
  const incomplete = [];
  const unitIssues = new Map();

  for (const recipe of recipes.value) {
    const quantitySold = Number(sales[recipe.id]) || 0;
    if (quantitySold <= 0) continue;
    for (const [ingredient, amount, unit, sourceNote] of recipe.ingredients) {
      if (!Number.isFinite(amount) || !unit) {
        incomplete.push({
          recipe: recipe.name,
          quantitySold,
          ingredient,
          note: `${Number.isFinite(amount) ? `${amount} ` : ""}${sourceNote || "Takaran atau satuan tidak tercantum."}`
        });
        continue;
      }

      const totalAmount = amount * quantitySold;
      const inventoryItem = findCatalogItem(ingredient);
      if (!inventoryItem) {
        const key = `${recipeKey(ingredient)}|${normalizeUnit(unit)}`;
        const entry = unmatched.get(key) || { name: ingredient, amount: 0, unit: normalizeUnit(unit) };
        entry.amount += totalAmount;
        unmatched.set(key, entry);
        continue;
      }

      if (unitIssues.has(inventoryItem.name)) continue;
      const existing = totals.get(inventoryItem.name);
      const catalogUnit = String(inventoryItem.unit || "").trim();
      const targetUnit = catalogUnit || existing?.unit || normalizeUnit(unit);
      const converted = convertQuantity(totalAmount, unit, targetUnit);
      if (converted === null) {
        totals.delete(inventoryItem.name);
        unitIssues.set(inventoryItem.name, {
          name: inventoryItem.name,
          sourceUnit: normalizeUnit(unit),
          targetUnit: normalizeUnit(targetUnit)
        });
        continue;
      }
      totals.set(inventoryItem.name, {
        name: inventoryItem.name,
        amount: (existing?.amount || 0) + converted,
        unit: targetUnit
      });
    }
  }
  return { totals, unmatched, incomplete, unitIssues };
}

function usageWarnings(usage) {
  return [
    ...[...usage.unmatched.values()].map(item =>
      `${item.name}: ${formatAmount(item.amount)} ${item.unit} — belum cocok dengan katalog Barista`
    ),
    ...[...usage.unitIssues.values()].map(item =>
      `${item.name}: satuan resep ${item.sourceUnit} tidak cocok dengan satuan katalog ${item.targetUnit}`
    ),
    ...usage.incomplete.map(item => `${item.recipe}: ${item.ingredient} (${item.note})`)
  ];
}

function formatAmount(value) {
  return Number(value).toLocaleString("id-ID", { maximumFractionDigits: 3 });
}

function updateRecipeQuantity(recipeId, delta) {
  if (!isTester()) return reportError("Simulasi resep hanya tersedia untuk akun Testing.");
  const sales = { ...currentSales.value };
  const next = Math.max(0, (Number(sales[recipeId]) || 0) + delta);
  if (next === 0) delete sales[recipeId];
  else sales[recipeId] = next;
  const updated = { ...recipeSalesByDate.value, [recipeDate.value]: sales };
  try {
    saveRecipeSales(updated);
    recipeSalesByDate.value = updated;
    setStatus(`Jumlah resep tersimpan lokal untuk ${recipeDate.value}.`);
  } catch (error) {
    reportError(error, "Gagal menyimpan jumlah lokal: ");
  }
}

function incrementAllRecipes() {
  if (!isTester()) return reportError("Simulasi resep hanya tersedia untuk akun Testing.");
  if (!recipes.value.length) return reportError("Data resep tidak ditemukan.");
  const sales = { ...currentSales.value };
  for (const recipe of recipes.value) sales[recipe.id] = (Number(sales[recipe.id]) || 0) + 1;
  const updated = { ...recipeSalesByDate.value, [recipeDate.value]: sales };
  try {
    saveRecipeSales(updated);
    recipeSalesByDate.value = updated;
    setStatus(`Jumlah terjual ditambah 1 untuk semua ${recipes.value.length} menu pada ${recipeDate.value}.`);
  } catch (error) {
    reportError(error, "Gagal menyimpan jumlah lokal: ");
  }
}

function readLocalInventory() {
  const raw = localStorage.getItem(TESTING_INVENTORY_KEY);
  if (!raw) return { records: [] };
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.records)) {
    throw new Error("Penyimpanan lokal inventory Testing tidak valid.");
  }
  return parsed;
}

function adjustedOut(currentOut, previousRecipeOut, nextRecipeOut) {
  return Math.max(0, (Number(currentOut) || 0) - (Number(previousRecipeOut) || 0)) +
    (Number(nextRecipeOut) || 0);
}

function applyUsageToLocalInventory(date, sales) {
  if (!isTester()) throw new Error("Penerapan resep hanya tersedia untuk akun Testing.");
  if (!isValidDate(date)) throw new Error("Tanggal operasional tidak valid.");
  const access = getInventoryShiftAccess({
    role: "tester",
    date,
    minute: 0,
    scheduledShift: null,
    previousDate: "",
    previousShift: null,
    closingSubmitted: false
  });
  if (!access.shifts.includes("Middle")) {
    throw new Error(access.message || "Draft Out Barista tidak dapat diubah.");
  }

  const usage = calculateRecipeUsage(sales);
  const database = readLocalInventory();
  const recordIndex = database.records.findIndex(record =>
    record.date === date && record.area === "barista"
  );
  const existingDay = recordIndex >= 0 ? database.records[recordIndex] : null;
  const previousApplied = existingDay?.recipeOutApplied || {};
  const hasPreviousApplied = Object.values(previousApplied).some(value => Number(value) > 0);
  if (usage.totals.size === 0 && !hasPreviousApplied) {
    throw new Error("Belum ada bahan yang dapat diterapkan ke Out. Periksa jumlah menu dan bahan yang cocok dengan katalog.");
  }

  const catalogNames = new Set(catalog.value.map(item => item.name));
  for (const name of usage.totals.keys()) {
    if (!catalogNames.has(name)) {
      throw new Error(`Barang "${name}" tidak ditemukan pada katalog Barista. Muat ulang katalog lalu coba lagi.`);
    }
  }

  const existingItems = new Map((existingDay?.items || []).map(item => [item.name, item]));
  const nextApplied = {};
  const items = catalog.value.map((catalogItem, index) => {
    const item = existingItems.get(catalogItem.name) || {
      name: catalogItem.name,
      opening: "",
      in: 0,
      out: 0,
      spoiled: 0,
      ending: "",
      note: "",
      order: index
    };
    const previousAmount = Number(previousApplied[catalogItem.name]) || 0;
    const recipeTotal = usage.totals.get(catalogItem.name);
    const nextAmount = recipeTotal?.amount || 0;
    item.out = adjustedOut(item.out, previousAmount, nextAmount);
    if (nextAmount > 0) {
      item.recipeOutUnit = recipeTotal.unit;
      nextApplied[catalogItem.name] = nextAmount;
    } else {
      delete item.recipeOutUnit;
    }
    return item;
  });

  const nextDay = {
    ...(existingDay || {}),
    date,
    area: "barista",
    items,
    recipeOutApplied: nextApplied
  };
  if (recordIndex >= 0) database.records[recordIndex] = nextDay;
  else database.records.push(nextDay);
  localStorage.setItem(TESTING_INVENTORY_KEY, JSON.stringify(database));
  return { usage, day: nextDay };
}

async function applyRecipeSales(date, sales, confirmWarnings) {
  if (!isTester()) throw new Error("Simulasi resep hanya tersedia untuk akun Testing.");
  const usage = calculateRecipeUsage(sales);
  const issueCount = usage.unmatched.size + usage.unitIssues.size + usage.incomplete.length;
  if (issueCount && confirmWarnings) {
    const accepted = window.confirm(
      `${issueCount} bahan atau takaran belum dapat dihitung dengan aman. Hanya bahan yang cocok akan diterapkan ke draft Out Barista. Lanjutkan?`
    );
    if (!accepted) return false;
  }

  const updatedSales = { ...recipeSalesByDate.value, [date]: sales };
  saveRecipeSales(updatedSales);
  recipeSalesByDate.value = updatedSales;
  applyUsageToLocalInventory(date, sales);
  setStatus(`Kontribusi resep diperbarui pada draft Out Barista Testing tanggal ${date}. Nilai sebelumnya tidak digandakan; data belum disubmit.`, "good");
  emit("navigate-inventory", { date, area: "barista", shift: "Middle" });
  return true;
}

function normalizeSalesHeader(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function excelCellValue(value) {
  if (!value || typeof value !== "object") return value;
  if (Object.prototype.hasOwnProperty.call(value, "result")) return value.result;
  if (Array.isArray(value.richText)) {
    return value.richText.map(part => part.text || "").join("");
  }
  if (typeof value.text === "string") return value.text;
  return value;
}

function parseSalesQuantity(value, label, rowNumber) {
  if (value === null || value === undefined || String(value).trim() === "" || String(value).trim() === "-") {
    return 0;
  }
  const quantity = typeof value === "number" ? value : Number(String(value).trim().replace(",", "."));
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new Error(`Nilai ${label} pada baris ${rowNumber} harus berupa angka nol atau lebih.`);
  }
  return quantity;
}

function dateFromFilename(fileName) {
  const match = String(fileName || "").match(/(?:^|[^0-9])(\d{1,2})-(\d{1,2})-(\d{4})(?=[^0-9]|$)/);
  if (!match) return "";
  const [, dayText, monthText, yearText] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  const year = Number(yearText);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) return "";
  return `${yearText}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function findRecipeByName(name) {
  const key = recipeKey(name);
  return recipes.value.find(recipe => recipeKey(recipe.name) === key) || null;
}

async function readSalesFile(event) {
  if (!isTester()) return reportError("Upload Penjualan hanya tersedia untuk akun Testing.");
  const file = event?.target?.files?.[0] || document.querySelector(".recipes-sales-page input[type=file]")?.files?.[0];
  if (!file) return setStatus("Pilih file penjualan Excel terlebih dahulu.", "warn");
  if (!/\.xlsx$/i.test(file.name)) {
    pendingImport.value = null;
    return setStatus("Format file belum didukung. Pilih file .xlsx dari laporan penjualan.", "warn");
  }
  if (file.size > 10 * 1024 * 1024) {
    pendingImport.value = null;
    return setStatus("Ukuran file melebihi batas 10 MB.", "warn");
  }

  loading.value = true;
  pendingImport.value = null;
  setStatus("Membaca file Excel...");
  try {
    const filenameDate = dateFromFilename(file.name);
    detectedFilenameDate.value = Boolean(filenameDate);
    if (filenameDate) salesDate.value = filenameDate;
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    let selectedSheet = null;
    let headerRowIndex = -1;
    let columns = null;

    for (const worksheet of workbook.worksheets) {
      let foundHeader = false;
      worksheet.eachRow({ includeEmpty: false }, row => {
        if (foundHeader) return;
        const values = row.values.slice(1).map(excelCellValue);
        const headers = values.map(normalizeSalesHeader);
        const item = headers.indexOf("itemname");
        const sold = headers.indexOf("totalsold");
        const refunded = headers.indexOf("totalrefunded");
        if (item >= 0 && sold >= 0 && refunded >= 0) {
          selectedSheet = { worksheet };
          headerRowIndex = row.number;
          columns = { item, sold, refunded, sku: headers.indexOf("sku") };
          foundHeader = true;
        }
      });
      if (selectedSheet) break;
    }
    if (!selectedSheet || !columns) {
      throw new Error("Kolom Item Name, Total Sold, dan Total Refunded tidak ditemukan pada sheet Excel.");
    }

    const rowsByName = new Map();
    selectedSheet.worksheet.eachRow({ includeEmpty: false }, row => {
      if (row.number <= headerRowIndex) return;
      const values = row.values.slice(1).map(excelCellValue);
      const itemName = String(values[columns.item] || "").trim();
      if (!itemName || /^totals?:?$/i.test(itemName)) return;
      const rowNumber = row.number;
      const totalSold = parseSalesQuantity(values[columns.sold], "Total Sold", rowNumber);
      const totalRefunded = parseSalesQuantity(values[columns.refunded], "Total Refunded", rowNumber);
      if (totalRefunded > totalSold) {
        throw new Error(`Total Refunded melebihi Total Sold untuk "${itemName}" pada baris ${rowNumber}.`);
      }
      const key = recipeKey(itemName);
      const existing = rowsByName.get(key) || {
        itemName,
        sku: "",
        totalSold: 0,
        totalRefunded: 0
      };
      existing.totalSold += totalSold;
      existing.totalRefunded += totalRefunded;
      if (!existing.sku && columns.sku >= 0) existing.sku = String(values[columns.sku] || "").trim();
      rowsByName.set(key, existing);
    });
    if (!rowsByName.size) throw new Error("Tidak ada baris item penjualan yang dapat dibaca.");

    const rows = [...rowsByName.values()].map(item => {
      const recipe = findRecipeByName(item.itemName);
      return {
        ...item,
        netSold: item.totalSold - item.totalRefunded,
        recipeId: recipe?.id || "",
        recipeName: recipe?.name || ""
      };
    });
    pendingImport.value = { fileName: file.name, sheetName: selectedSheet.worksheet.name, rows };
    const dateOrigin = filenameDate ? "terdeteksi dari nama file" : "pilih manual";
    setStatus(`${file.name} berhasil dibaca dari sheet "${selectedSheet.worksheet.name}". Tanggal: ${salesDate.value} (${dateOrigin}).`, "good");
  } catch (error) {
    pendingImport.value = null;
    reportError(error, "Gagal membaca laporan penjualan: ");
  } finally {
    loading.value = false;
  }
}

async function confirmSalesImport() {
  if (!isTester()) return reportError("Upload Penjualan hanya tersedia untuk akun Testing.");
  if (!pendingImport.value) return reportError("Baca file Excel terlebih dahulu.");
  if (!isValidDate(salesDate.value)) return reportError("Tanggal operasional tidak valid.");

  const counts = {};
  for (const row of pendingImport.value.rows) {
    if (row.recipeId && row.netSold > 0) {
      counts[row.recipeId] = (counts[row.recipeId] || 0) + row.netSold;
    }
  }
  if (!Object.keys(counts).length) {
    return reportError("Tidak ada menu dengan resep yang cocok untuk diterapkan.");
  }
  const unmatchedCount = salesSummary.value.unmatchedCount;
  const incompleteCount = salesRecipeWarnings.value.length;
  const accepted = window.confirm(
    `Terapkan ${Object.keys(counts).length} menu yang cocok dari ${pendingImport.value.fileName} ke draft Out Barista tanggal ${salesDate.value}?\n` +
    "Penjualan menggunakan Total Sold dikurangi Total Refunded. Angka penjualan lokal menggantikan angka resep yang sebelumnya digunakan pada tanggal ini; penghitungan ulang tidak menggandakan Out." +
    (unmatchedCount ? `\n${unmatchedCount} item tanpa resep akan dilewati.` : "") +
    (incompleteCount ? `\n${incompleteCount} bahan atau takaran belum dapat dihitung dan akan dilewati (lihat daftar di preview).` : "")
  );
  if (!accepted) return;

  applying.value = true;
  try {
    await applyRecipeSales(salesDate.value, counts, false);
  } catch (error) {
    reportError(error, "Gagal menerapkan penjualan: ");
  } finally {
    applying.value = false;
  }
}

async function applyRecipePageSales() {
  if (!isValidDate(recipeDate.value)) return reportError("Tanggal simulasi tidak valid.");
  applying.value = true;
  try {
    await applyRecipeSales(recipeDate.value, currentSales.value, true);
  } catch (error) {
    reportError(error, "Gagal menerapkan resep: ");
  } finally {
    applying.value = false;
  }
}

watch(
  () => props.mode,
  (nextMode, previousMode) => {
    if (previousMode === "recipes" && nextMode !== "recipes") {
      resetSalesForDate(recipeDate.value);
    }
    pendingImport.value = null;
  }
);

onMounted(async () => {
  if (!isTester()) {
    reportError("Halaman Resep dan Upload Penjualan hanya tersedia untuk akun Testing.");
    return;
  }
  try {
    recipeSalesByDate.value = readRecipeSales();
    await loadCatalog();
    if (!recipes.value.length) {
      setStatus("Data resep tidak tersedia. Pastikan barista_recipes.js dimuat oleh aplikasi Vue.", "warn");
    }
  } catch (error) {
    reportError(error, "Gagal memuat data resep atau katalog: ");
  }
});

onBeforeUnmount(() => {
  if (props.mode === "recipes") resetSalesForDate(recipeDate.value);
});
</script>

<template>
  <section class="recipes-sales-page">
    <header class="page-heading">
      <div>
        <p class="eyebrow">{{ mode === "recipes" ? "SIMULASI LOKAL TESTING" : "IMPOR CAFEKU · TESTING" }}</p>
        <h1>{{ mode === "recipes" ? "Resep Barista" : "Upload Penjualan" }}</h1>
        <p class="muted">
          {{ mode === "recipes"
            ? "Masukkan jumlah menu terjual untuk menghitung pemakaian bahan resep."
            : "Impor Excel CafeKu, cocokkan menu dengan resep, lalu hitung pemakaian bahan." }}
        </p>
      </div>
      <button
        v-if="mode === 'recipes'"
        class="secondary-button"
        type="button"
        :disabled="!recipes.length"
        @click="incrementAllRecipes"
      >
        +1 Semua Menu
      </button>
    </header>

    <p v-if="statusMessage" class="notice" :class="statusType" role="status">{{ statusMessage }}</p>
    <div v-if="!isTester()" class="notice error" role="alert">
      Halaman Resep dan Upload Penjualan hanya tersedia untuk akun Testing.
    </div>

    <template v-else-if="mode === 'recipes'">
      <div class="toolbar card">
        <label>
          Tanggal simulasi
          <input v-model="recipeDate" type="date" />
        </label>
        <label>
          Kategori
          <select v-model="category">
            <option value="">Semua kategori</option>
            <option v-for="name in categories" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <label class="search-field">
          Cari menu
          <input v-model="search" type="search" placeholder="Nama menu" />
        </label>
        <div class="sale-total"><strong>{{ recipeSaleCount }}</strong><span>porsi</span></div>
      </div>

      <div class="card table-card">
        <div class="table-scroll">
          <table>
            <thead>
              <tr><th>Menu</th><th>Takaran resep per menu</th><th>Terjual</th></tr>
            </thead>
            <tbody>
              <tr v-for="recipe in visibleRecipes" :key="recipe.id">
                <td><strong>{{ recipe.name }}</strong><small class="category-note">{{ recipe.category }}</small></td>
                <td class="ingredients">
                  <span v-for="([name, amount, unit, note], index) in recipe.ingredients" :key="`${name}-${index}`">
                    {{ name }}:
                    <span v-if="Number.isFinite(amount) && unit">{{ amount }} {{ unit }}</span>
                    <span v-else class="pill">{{ Number.isFinite(amount) ? `${amount} ` : "" }}{{ note || "Takaran belum lengkap" }}</span>
                  </span>
                </td>
                <td>
                  <div class="quantity-control" role="group" :aria-label="`Jumlah ${recipe.name} terjual`">
                    <button
                      type="button"
                      :aria-label="`Kurangi ${recipe.name} terjual`"
                      :disabled="!(Number(currentSales[recipe.id]) > 0)"
                      @click="updateRecipeQuantity(recipe.id, -1)"
                    >&minus;</button>
                    <output aria-live="polite">{{ currentSales[recipe.id] || 0 }}</output>
                    <button
                      type="button"
                      :aria-label="`Tambah ${recipe.name} terjual`"
                      @click="updateRecipeQuantity(recipe.id, 1)"
                    >+</button>
                  </div>
                </td>
              </tr>
              <tr v-if="!visibleRecipes.length"><td colspan="3" class="empty-cell">Tidak ada menu yang cocok.</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="summary-grid">
        <section class="card">
          <h2>Bahan yang cocok ke katalog Barista</h2>
          <ul v-if="recipeTotals.length">
            <li v-for="item in recipeTotals" :key="item.name">
              {{ item.name }}: {{ formatAmount(item.amount) }} {{ item.unit }}
            </li>
          </ul>
          <p v-else class="muted">Belum ada bahan yang dapat dipetakan.</p>
        </section>
        <section v-if="recipeWarnings.length" class="card warning-card">
          <h2>Perlu ditinjau</h2>
          <ul><li v-for="(warning, index) in recipeWarnings" :key="index">{{ warning }}</li></ul>
        </section>
      </div>
      <div class="action-row">
        <span class="muted">Perkiraan berdasarkan takaran resep; data tersimpan di browser Testing.</span>
        <button class="primary-button" type="button" :disabled="applying || (!recipeTotals.length && !hasAppliedRecipe)" @click="applyRecipePageSales">
          {{ applying ? "Menerapkan..." : "Terapkan ke draft Out Barista" }}
        </button>
      </div>
    </template>

    <template v-else>
      <section class="card upload-card">
        <div class="upload-toolbar">
          <label>
            File penjualan (.xlsx)
            <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" @change="readSalesFile" />
          </label>
          <label>
            Tanggal operasional
            <input v-model="salesDate" type="date" />
          </label>
          <button class="secondary-button" type="button" :disabled="loading" @click="readSalesFile()">
            {{ loading ? "Membaca..." : "Baca Excel" }}
          </button>
        </div>
        <p class="muted">
          {{ detectedFilenameDate
            ? "Tanggal awal diambil dari nama file (DD-MM-YYYY); Anda tetap dapat mengubahnya."
            : "Pilih file Excel. Tanggal akan diambil dari nama file jika tersedia dan dapat dikoreksi." }}
        </p>
      </section>

      <section v-if="pendingImport" class="card preview-card">
        <header class="preview-heading">
          <div>
            <h2>Preview penjualan</h2>
            <p class="muted">
              {{ salesRows.length }} item · {{ salesSummary.matchedCount }} menu cocok ·
              Total Sold {{ formatAmount(salesSummary.sold) }} · Refund {{ formatAmount(salesSummary.refunded) }} ·
              Bersih {{ formatAmount(salesSummary.net) }} · Tanggal {{ salesDate }}
            </p>
          </div>
          <button class="primary-button" type="button" :disabled="!canApplySales" @click="confirmSalesImport">
            {{ applying ? "Menerapkan..." : "Terapkan ke draft Out Barista" }}
          </button>
        </header>
        <p class="notice warn">
          Dipakai: Total Sold − Total Refunded. Hanya nama menu yang cocok persis dengan resep dihitung;
          item lain dilewati. Impor hanya memengaruhi draft lokal akun Testing dan tidak menyimpan inventory ke Supabase.
        </p>
        <div class="table-scroll">
          <table>
            <thead><tr><th>Nama item</th><th>SKU</th><th>Total Sold</th><th>Refund</th><th>Bersih</th><th>Resep</th></tr></thead>
            <tbody>
              <tr v-for="(row, index) in salesRows" :key="`${row.itemName}-${index}`">
                <td>{{ row.itemName }}</td>
                <td>{{ row.sku || "—" }}</td>
                <td>{{ formatAmount(row.totalSold) }}</td>
                <td>{{ formatAmount(row.totalRefunded) }}</td>
                <td>{{ formatAmount(row.netSold) }}</td>
                <td :class="row.recipeId ? 'matched' : 'unmatched'">
                  {{ row.recipeName || (row.netSold > 0 ? "Belum cocok — tidak dihitung" : "Tidak ada penjualan bersih") }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="salesRecipeWarnings.length" class="notice warn ingredient-warnings">
          <strong>Bahan resep yang belum dapat dihitung dan tidak akan masuk ke Out:</strong>
          <ul><li v-for="(warning, index) in salesRecipeWarnings" :key="index">{{ warning }}</li></ul>
        </div>
        <p v-else class="notice good">Semua bahan dari menu yang cocok dapat dihitung dengan satuan katalog.</p>
      </section>
    </template>
  </section>
</template>

<style scoped>
.recipes-sales-page { display: grid; gap: 16px; }
.page-heading, .preview-heading, .action-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.page-heading h1, .preview-heading h2 { margin: 0; }
.page-heading p, .preview-heading p { margin: 6px 0 0; }
.eyebrow { margin: 0 0 5px; color: #64748b; font-size: .75rem; font-weight: 700; letter-spacing: .08em; }
.muted { color: #64748b; }
.card { min-width: 0; padding: 16px; border: 1px solid #dfe7eb; border-radius: 12px; background: #fff; }
.toolbar { display: grid; grid-template-columns: minmax(150px, .7fr) minmax(180px, .8fr) minmax(180px, 1fr) auto; align-items: end; gap: 12px; }
.recipes-sales-page label { display: grid; gap: 6px; color: #334155; font-size: .9rem; font-weight: 600; }
.recipes-sales-page input, .recipes-sales-page select { width: 100%; min-width: 0; min-height: 42px; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; color: #0f172a; font: inherit; }
.sale-total { display: flex; align-items: baseline; gap: 6px; min-height: 42px; color: #475569; }
.sale-total strong { color: #0f172a; font-size: 1.4rem; }
.table-card { padding: 0; }
.table-scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 11px 12px; border-bottom: 1px solid #e8eef1; text-align: left; vertical-align: top; }
th { color: #475569; font-size: .84rem; white-space: nowrap; }
td { color: #1e293b; }
tbody tr:last-child td { border-bottom: 0; }
.category-note { display: block; margin-top: 4px; color: #64748b; }
.ingredients { min-width: 240px; color: #475569; font-size: .9rem; line-height: 1.65; }
.ingredients > span { display: block; }
.pill { color: #9a3412; }
.quantity-control { display: inline-flex; align-items: center; gap: 8px; }
.quantity-control button { width: 42px; height: 42px; border: 1px solid #cbd5e1; border-radius: 9px; background: #f8fafc; color: #0f172a; font-size: 1.2rem; cursor: pointer; }
.quantity-control button:disabled { opacity: .45; cursor: not-allowed; }
.quantity-control output { min-width: 26px; text-align: center; font-weight: 700; }
.summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
.summary-grid h2 { margin: 0 0 10px; font-size: 1rem; }
.summary-grid ul, .ingredient-warnings ul { margin: 0; padding-left: 20px; line-height: 1.6; }
.warning-card { border-color: #fed7aa; background: #fffaf5; }
.action-row { flex-wrap: wrap; }
.upload-card { display: grid; gap: 12px; }
.upload-toolbar { display: grid; grid-template-columns: minmax(220px, 1fr) minmax(160px, .5fr) auto; align-items: end; gap: 12px; }
.upload-card p { margin: 0; }
.preview-card { display: grid; gap: 14px; }
.preview-heading { flex-wrap: wrap; }
.matched { color: #166534; font-weight: 600; }
.unmatched { color: #9a3412; }
.ingredient-warnings { margin: 0; }
.empty-cell { color: #64748b; text-align: center; }
.notice { padding: 12px 14px; border-radius: 9px; background: #eff6ff; color: #1e40af; }
.notice.warn { background: #fff7ed; color: #9a3412; }
.notice.good { background: #f0fdf4; color: #166534; }
.notice.error { background: #fef2f2; color: #991b1b; }
.primary-button, .secondary-button { min-height: 42px; padding: 9px 14px; border: 0; border-radius: 8px; font: inherit; font-weight: 650; cursor: pointer; }
.primary-button { background: #087e8b; color: #fff; }
.secondary-button { border: 1px solid #cbd5e1; background: #fff; color: #1e293b; }
.primary-button:disabled, .secondary-button:disabled { opacity: .55; cursor: not-allowed; }
@media (max-width: 720px) {
  .toolbar { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .search-field { grid-column: 1 / -1; }
  .upload-toolbar { grid-template-columns: 1fr; }
  .page-heading, .preview-heading, .action-row { align-items: stretch; flex-direction: column; }
  .page-heading > button, .preview-heading > button, .action-row > button { width: 100%; }
  th, td { padding: 9px; }
}
</style>
