<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Layers3, PackagePlus, Plus, Save, Search } from "@lucide/vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { formatRupiah, getOutletCurrencySymbol } from "../domain/currency.js";
import InventoryItemPicker from "./InventoryItemPicker.vue";
import { showToast } from "../domain/toast.js";
import { requestConfirmation } from "../domain/confirmation.js";
import {
  getInventoryShiftAccess,
  sortInventoryItemsByName,
  todayJakarta
} from "../domain/inventory.js";
import {
  applyRecipeUsageToRecords,
  applyRecipeOverrides,
  detachRecipeOutWithoutSales,
  expandRecipeIngredients,
  inferMenuGroup,
  normalizeCustomRecipes,
  normalizeKasirMenuRows,
  normalizeRecipeComposition,
  normalizeRecipeIngredients,
  normalizeRecipeModifiers,
  normalizeRecipeOverrides,
  partitionSharedRecipes,
  normalizeSharedRecipes,
  RECIPE_INVENTORY_AREAS,
  resolveRecipeInventoryItem
} from "../domain/recipes.js";
import { parseRecipeEditorDraft } from "../domain/recipeEditorDraft.js";
import { compressRecipeMenuImage } from "../domain/recipeImageCompression.js";
import {
  canCreateSharedPrepRecipe,
  canEditSharedRecipe,
  canManageSharedMenuAvailability
} from "../domain/recipePermissions.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  recipeImageUploadsEnabled: { type: Boolean, default: true },
  mode: {
    type: String,
    required: true,
    validator: value => ["recipes", "salesUpload"].includes(value)
  }
});
const emit = defineEmits(["error", "status", "navigate-inventory"]);

const RECIPE_SALES_KEY = "diw_v02_testing_recipe_sales";
const RECIPE_OVERRIDES_KEY = "diw_v02_testing_recipe_overrides";
const CUSTOM_RECIPES_KEY = "diw_v02_testing_custom_recipes";
const RECIPE_EDITOR_DRAFT_KEY_PREFIX = "kopinisihub.recipeEditorDraft.v1";
const TESTING_INVENTORY_KEY = "diw_v02_testing";
const MAX_KASIR_PRICE = 9999999999.99;
const MAX_KASIR_MENU_STOCK = 2147483647;
const MAX_KASIR_MENU_IMAGE_SIZE = 10 * 1024 * 1024;
const KASIR_MENU_IMAGE_BUCKET = "kasir-menu-images";
const RECIPE_EDITOR_DRAFT_SAVE_DELAY_MS = 300;
const RECIPE_AREA_LABELS = {
  waiter: "Waiter",
  barista: "Barista",
  kitchen: "Kitchen",
  racikan: "Racikan",
  text: "Teks saja"
};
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
const selectedRecipeArea = ref("barista");
const category = ref("");
const search = ref("");
const catalogs = ref({ waiter: [], barista: [], kitchen: [] });
const sharedRecipeRows = ref([]);
const duplicateSharedRecipes = ref([]);
const archivedSharedRecipeIds = ref(new Set());
const kasirProducts = ref([]);
const kasirPriceDrafts = ref({});
const kasirStockDrafts = ref({});
const kasirVariantStockDrafts = ref({});
const refreshKasirProductsAfterApply = ref(false);
const menuCategories = ref([]);
const menuGroups = ref([]);
const bundleRecipes = ref([]);
const bundleRecipeSearch = ref("");
const isManagingBundles = ref(false);
const isEditingBundle = ref(false);
const editingBundleId = ref(null);
const bundleDraft = ref({ name: "", menu_group: "Bundling", price: "", recipe_ids: [] });
const isAddingSubcategory = ref(false);
const subcategoryDraft = ref("");
const isManagingVariantGroups = ref(false);
const isEditingVariantGroup = ref(false);
const expandedVariantGroupKeys = ref(new Set());
const variantGroupOldName = ref("");
const variantGroupNameDraft = ref("");
const selectedVariantRecipeIds = ref([]);
const variantGroupSearch = ref("");
const recipeSalesByDate = ref({});
const recipeOverrides = ref({});
const customRecipes = ref([]);
const editingRecipeId = ref("");
const isCreatingRecipe = ref(false);
const modifierEditorRecipe = ref(null);
const recipeModifierDraft = ref([]);
const recipeDraft = ref({
  name: "",
  category: "",
  menu_group: "Minuman",
  variant_group_name: "",
  is_prep_recipe: false,
  yield_quantity: "1",
  yield_unit: "porsi",
  ingredients: []
});
const recipeEditError = ref("");
watch(recipeEditError, message => {
  if (message) showToast(translate(message));
});
let recipeEditorDraftSaveTimer = null;
const pendingImport = ref(null);
const loading = ref(false);
const applying = ref(false);
const draggedRecipeImageProductId = ref("");
const statusMessage = ref("");
const statusType = ref("notice");
const detectedFilenameDate = ref(false);

watch([statusMessage, statusType], ([message, type]) => {
  if (message && type === "error") showToast(translate(message));
});

const sharedRecipeArea = computed(() =>
  isAdmin()
    ? selectedRecipeArea.value
    : isKitchen()
      ? "kitchen"
      : "barista"
);
const sharedRecipes = computed(() => {
  return sharedRecipeRows.value.filter(recipe =>
    recipe.recipe_area === sharedRecipeArea.value &&
    !archivedSharedRecipeIds.value.has(recipe.id)
  );
});
const recipeSourceRecipes = computed(() => [
  ...sharedRecipeRows.value,
  ...customRecipes.value
]);
const recipes = computed(() =>
  isSharedRecipeUser()
    ? sharedRecipes.value
    : applyRecipeOverrides(recipeSourceRecipes.value, recipeOverrides.value)
);
const editingRecipe = computed(() =>
  recipes.value.find(recipe => recipe.id === editingRecipeId.value) || null
);
const categories = computed(() => [...new Set(recipes.value.map(recipe => recipe.category))]);
const UNCATEGORIZED_FILTER = "__uncategorized__";
const prepRecipes = computed(() =>
  recipes.value.filter(recipe => recipe.is_prep_recipe)
);
const subcategoriesForDraft = computed(() =>
  menuCategories.value
    .filter(item => item.menu_group === recipeDraft.value.menu_group)
    .map(item => item.name)
);
const visibleRecipes = computed(() => {
  const query = recipeKey(search.value);
  return recipes.value.filter(recipe =>
    (!category.value ||
      (category.value === UNCATEGORIZED_FILTER
        ? !recipe.category
        : recipe.category === category.value)) &&
    (!query || recipeKey(recipe.name).includes(query))
  );
});
const visibleMenuCount = computed(() =>
  visibleRecipes.value.filter(recipe => !recipe.is_prep_recipe).length
);
const variantGroups = computed(() => {
  const groups = new Map();
  for (const recipe of sharedRecipes.value) {
    const name = String(recipe.variant_group_name || "").trim();
    if (!name || recipe.is_prep_recipe) continue;
    const key = recipeKey(name);
    if (!groups.has(key)) groups.set(key, { name, recipes: [] });
    groups.get(key).recipes.push(recipe);
  }
  return [...groups.values()].sort((left, right) =>
    left.name.localeCompare(right.name, "id")
  );
});
const bundles = computed(() =>
  kasirProducts.value.filter(product => product.is_bundle === true)
);
const hasMissingBundleRecipes = computed(() =>
  bundleDraft.value.recipe_ids.some(recipeId =>
    !bundleRecipes.value.some(recipe => recipe.id === recipeId)
  )
);
const visibleBundleRecipes = computed(() => {
  const query = recipeKey(bundleRecipeSearch.value);
  return bundleRecipes.value.filter(recipe =>
    !query || recipeKey(recipe.name).includes(query)
  );
});
function variantGroupPanelId(group) {
  return `variant-group-panel-${encodeURIComponent(recipeKey(group.name))}`;
}
function isVariantGroupExpanded(group) {
  return expandedVariantGroupKeys.value.has(recipeKey(group.name));
}
function toggleVariantGroup(group) {
  const key = recipeKey(group.name);
  const next = new Set(expandedVariantGroupKeys.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  expandedVariantGroupKeys.value = next;
}
const variantGroupMenuChoices = computed(() => {
  const query = recipeKey(variantGroupSearch.value);
  return sharedRecipes.value
    .filter(recipe => !recipe.is_prep_recipe)
    .filter(recipe => !query || recipeKey(recipe.name).includes(query))
    .sort((left, right) => left.name.localeCompare(right.name, "id"));
});
const changedKasirProducts = computed(() =>
  kasirProducts.value.filter(product =>
    String(kasirPriceDrafts.value[String(product.id)] ?? "") !== String(product.price)
  )
);
const currentSales = computed(() => recipeSalesByDate.value[recipeDate.value] || {});
const recipeUsage = computed(() => calculateRecipeUsage(currentSales.value));
const recipeTotals = computed(() =>
  [...recipeUsage.value.totals.values()].sort((a, b) =>
    a.area.localeCompare(b.area) || a.name.localeCompare(b.name)
  )
);
const recipeWarnings = computed(() => usageWarnings(recipeUsage.value));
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

function isBarista() {
  return String(props.role || "").trim().toLowerCase() === "barista";
}

function isKitchen() {
  return String(props.role || "").trim().toLowerCase() === "kitchen";
}

function isAdmin() {
  return ["admin", "superadmin"].includes(String(props.role || "").trim().toLowerCase());
}

function canEditRecipe(recipe) {
  return isTester() || canEditSharedRecipe(props.role, recipe);
}

function canAddRecipeComposition() {
  return isAdmin() || (
    !isCreatingRecipe.value &&
    (isBarista() || isKitchen()) &&
    canEditRecipe(editingRecipe.value)
  );
}

function canManageMenuAvailability() {
  return canManageSharedMenuAvailability(props.role, sharedRecipeArea.value);
}

function canManageVariantGroups() {
  return canManageMenuAvailability();
}

function isSharedRecipeUser() {
  return isAdmin() || isBarista() || isKitchen();
}

function canViewRecipes() {
  return props.mode === "salesUpload"
    ? isTester()
    : isTester() || isSharedRecipeUser();
}

watch(() => canViewRecipes(), allowed => {
  if (!allowed) {
    showToast("Upload Penjualan hanya tersedia untuk Testing, sedangkan halaman Resep tersedia untuk Testing, Barista, dan Kitchen.");
  }
}, { immediate: true });

function setStatus(message, type = "notice") {
  statusMessage.value = message;
  statusType.value = type;
  emit("status", { message, type });
}

function describeError(error) {
  return error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : error && typeof error === "object"
        ? [
            error.message,
            error.details,
            error.hint,
            error.code ? `Kode: ${error.code}` : ""
          ].filter(value => typeof value === "string" && value).join(" — ") ||
          JSON.stringify(error)
        : String(error);
}

function reportError(error, prefix = "") {
  const message = `${prefix}${describeError(error)}`;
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

function readRecipeOverrides() {
  const saved = localStorage.getItem(RECIPE_OVERRIDES_KEY);
  if (!saved) return {};
  let parsed;
  try {
    parsed = JSON.parse(saved);
  } catch (error) {
    throw new Error(`Perubahan resep Testing tidak dapat dibaca: ${error.message}`);
  }
  return normalizeRecipeOverrides(recipeSourceRecipes.value, parsed);
}

function readCustomRecipes() {
  const saved = localStorage.getItem(CUSTOM_RECIPES_KEY);
  if (!saved) return [];
  let parsed;
  try {
    parsed = JSON.parse(saved);
  } catch (error) {
    throw new Error(`Menu tambahan Testing tidak dapat dibaca: ${error.message}`);
  }
  return normalizeCustomRecipes(parsed);
}

function saveRecipeSales(salesByDate) {
  if (!isTester()) throw new Error("Data penjualan resep hanya dapat disimpan oleh akun Testing.");
  localStorage.setItem(RECIPE_SALES_KEY, JSON.stringify(salesByDate));
}

function normalizeCatalog(items) {
  if (!Array.isArray(items)) return [];
  return sortInventoryItemsByName(items
    .filter(item => item && typeof item.name === "string" && item.name.trim())
    .map((item, index) => ({
      id: item.id ?? null,
      name: item.name.trim(),
      unit: String(item.unit || "").trim(),
      sort_order: Number.isFinite(Number(item.sort_order)) ? Number(item.sort_order) : index
    })));
}

async function loadCatalogs() {
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
  const results = await Promise.all(RECIPE_INVENTORY_AREAS.map(async area => {
    const { data, error } = await supabase
      .from("inventory_catalog_items")
      .select("id, area, name, unit, sort_order")
      .eq("area", area)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) throw error;
    return [area, normalizeCatalog(data)];
  }));
  catalogs.value = Object.fromEntries(results);
  if (!catalogs.value[sharedRecipeArea.value].length) {
    setStatus(`Katalog ${RECIPE_AREA_LABELS[sharedRecipeArea.value]} belum memiliki barang.`, "warn");
  }
}

async function syncKasirMenuProducts(recipes, recipeArea = sharedRecipeArea.value) {
  const menus = normalizeKasirMenuRows(
    recipes.filter(recipe => !recipe.is_prep_recipe),
    recipeArea
  );
  const { error } = await supabase.rpc(
    "sync_kasir_products_from_barista_recipes",
    { p_menus: menus, p_recipe_area: recipeArea }
  );
  if (error) throw error;
}

async function loadMenuCategories() {
  if (!isAdmin() || !supabase) return;
  const [categoriesResult, groupsResult] = await Promise.all([
    supabase
      .from("categories")
      .select("id, name, menu_group")
      .order("name", { ascending: true }),
    supabase
      .from("kasir_menu_groups")
      .select("name")
      .order("name", { ascending: true })
  ]);
  if (categoriesResult.error) throw categoriesResult.error;
  if (groupsResult.error) throw groupsResult.error;
  menuCategories.value = categoriesResult.data || [];
  const defaultGroupOrder = new Map([["Makanan", 0], ["Minuman", 1]]);
  menuGroups.value = (groupsResult.data || [])
    .map(group => group.name)
    .sort((left, right) =>
      (defaultGroupOrder.get(left) ?? 2) - (defaultGroupOrder.get(right) ?? 2) ||
      left.localeCompare(right, "id")
    );
}

async function loadKasirProducts(recipeArea = sharedRecipeArea.value) {
  if (!isAdmin() && !isBarista() && !isKitchen()) return;
  const productColumns = isAdmin()
    ? "id, name, description, price, category_id, recipe_area, menu_group, shared_recipe_id, is_bundle, bundle_components, variant_group_name, variant_group_is_sold_out, image_url, is_sold_out, menu_stock_limit, menu_stock_remaining, variant_stock_limit, variant_stock_remaining"
    : isKitchen()
    ? "id, name, recipe_area, variant_group_name, variant_group_is_sold_out, is_sold_out, menu_stock_limit, menu_stock_remaining, variant_stock_limit, variant_stock_remaining"
    : "id, name, price, recipe_area, variant_group_name, variant_group_is_sold_out, image_url, is_sold_out, menu_stock_limit, menu_stock_remaining, variant_stock_limit, variant_stock_remaining";
  const { data, error } = await supabase
    .from("products")
    .select(productColumns)
    .eq("is_active", true)
    .order("recipe_area", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw error;
  if (recipeArea !== sharedRecipeArea.value) return;
  const previousProducts = new Map(
    kasirProducts.value.map(product => [String(product.id), product])
  );
  const nextProducts = (data || []).map(product => ({
    ...product,
    variant_group_is_sold_out: Boolean(product.variant_group_is_sold_out),
    variant_stock_limit: Number(product.variant_stock_limit || 0),
    variant_stock_remaining: Number(product.variant_stock_remaining || 0)
  }));
  const nextStockDrafts = {};
  const nextVariantStockDrafts = {};
  kasirPriceDrafts.value = Object.fromEntries(nextProducts.map(product => {
    const id = String(product.id);
    const previousProduct = previousProducts.get(id);
    const previousDraft = kasirPriceDrafts.value[id];
    nextStockDrafts[id] = kasirStockDrafts.value[id] ?? "";
    nextVariantStockDrafts[id] = kasirVariantStockDrafts.value[id] ?? "";
    const hasUnsavedChange = previousProduct &&
      String(previousDraft ?? "") !== String(previousProduct.price);
    return [id, hasUnsavedChange ? previousDraft : String(product.price)];
  }));
  kasirStockDrafts.value = nextStockDrafts;
  kasirVariantStockDrafts.value = nextVariantStockDrafts;
  kasirProducts.value = nextProducts;
}

function kasirProductForRecipe(recipe) {
  const name = recipeKey(recipe.name);
  return kasirProducts.value.find(product =>
    product.is_bundle !== true &&
    product.recipe_area === sharedRecipeArea.value &&
    recipeKey(product.name) === name
  ) || null;
}

function isKasirProductAvailable(product) {
  return Boolean(product) &&
    !product.variant_group_is_sold_out &&
    !product.is_sold_out &&
    !(product.variant_stock_limit > 0 && product.variant_stock_remaining <= 0) &&
    !(product.menu_stock_limit > 0 && product.menu_stock_remaining <= 0);
}

function recipeInitials(name) {
  return String(name || "")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part.charAt(0))
    .join("")
    .toUpperCase();
}

async function openBundleManager() {
  if (!isAdmin() || applying.value) return;
  isManagingBundles.value = true;
  isEditingBundle.value = false;
  try {
    const [recipesResult] = await Promise.all([
      supabase
        .from("barista_recipes_shared")
      .select("id, name, recipe_area, menu_group, category, is_prep_recipe, ingredients")
        .eq("is_active", true)
        .eq("is_prep_recipe", false)
        .order("name", { ascending: true }),
      loadMenuCategories(),
      loadKasirProducts()
    ]);
    if (recipesResult.error) throw recipesResult.error;
    bundleRecipes.value = (recipesResult.data || []).filter(recipe =>
      !recipe.ingredients.some(ingredient =>
        ingredient && typeof ingredient === "object" && ingredient.type === "choice"
      )
    );
  } catch (error) {
    reportError(error, "Gagal memuat data bundling: ");
  }
}

function closeBundleManager() {
  if (applying.value) return;
  isEditingBundle.value = false;
  isManagingBundles.value = false;
  editingBundleId.value = null;
}

function startCreatingBundle() {
  if (!isAdmin() || applying.value) return;
  bundleRecipeSearch.value = "";
  editingBundleId.value = null;
  bundleDraft.value = {
    name: "",
    menu_group: menuGroups.value.find(group => recipeKey(group) === "bundling") ||
      menuGroups.value[0] || "",
    price: "",
    recipe_ids: []
  };
  isEditingBundle.value = true;
  recipeEditError.value = "";
}

function startEditingBundle(product) {
  bundleRecipeSearch.value = "";
  editingBundleId.value = product.id;
  bundleDraft.value = {
    name: product.name,
    menu_group: product.menu_group,
    price: String(product.price),
    recipe_ids: (Array.isArray(product.bundle_components) ? product.bundle_components : [])
      .map(component => String(component.recipe_id || ""))
      .filter(Boolean)
  };
  isEditingBundle.value = true;
  recipeEditError.value = "";
}

function bundleRecipeName(recipeId) {
  return bundleRecipes.value.find(recipe => recipe.id === recipeId)?.name ||
    recipeId;
}

async function saveBundle() {
  if (!isAdmin() || applying.value || !isEditingBundle.value || !supabase) return;
  const name = String(bundleDraft.value.name || "").trim();
  const price = Number(String(bundleDraft.value.price || "").trim().replace(",", "."));
  const recipeIds = [...new Set(bundleDraft.value.recipe_ids.map(String))];
  if (!name || name.length > 80) {
    recipeEditError.value = "Nama bundling wajib diisi dan maksimal 80 karakter.";
    return;
  }
  if (!Number.isFinite(price) || price <= 0 || price > MAX_KASIR_PRICE) {
    recipeEditError.value = `Harga bundling harus lebih dari ${formatRupiah(0)} dan tidak melebihi batas Kasir.`;
    return;
  }
  if (!menuGroups.value.includes(bundleDraft.value.menu_group)) {
    recipeEditError.value = "Pilih kelompok menu bundling yang tersedia.";
    return;
  }
  if (recipeIds.length < 2 || recipeIds.length > 20) {
    recipeEditError.value = "Pilih minimal 2 dan maksimal 20 menu untuk bundling.";
    return;
  }
  if (recipeIds.some(id => !bundleRecipes.value.some(recipe => recipe.id === id))) {
    recipeEditError.value = "Salah satu menu bundling sudah tidak tersedia. Perbarui pilihan menu.";
    return;
  }
  applying.value = true;
  recipeEditError.value = "";
  try {
    const { error } = await supabase.rpc("manage_kasir_bundle", {
      p_action: editingBundleId.value ? "update" : "create",
      p_product_id: editingBundleId.value,
      p_name: name,
      p_menu_group: bundleDraft.value.menu_group,
      p_price: price,
      p_recipe_ids: recipeIds
    });
    if (error) throw error;
    isEditingBundle.value = false;
    editingBundleId.value = null;
    await loadKasirProducts();
    window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
      detail: { table: "products", source: "bundle-manager" }
    }));
    setStatus(`Bundling "${name}" berhasil disimpan.`, "good");
  } catch (error) {
    reportError(error, "Gagal menyimpan bundling: ");
  } finally {
    applying.value = false;
  }
}

async function deleteBundle(product) {
  if (!isAdmin() || applying.value || !supabase) return;
  const confirmed = await requestConfirmation(
    `${translate("Hapus bundling permanen")} "${product.name}"? ${translate("Riwayat transaksi lama tetap disimpan.")}`,
    { confirmLabel: translate("Hapus permanen"), tone: "danger" }
  );
  if (!confirmed) return;
  applying.value = true;
  try {
    const { error } = await supabase.rpc("manage_kasir_bundle", {
      p_action: "delete",
      p_product_id: product.id,
      p_name: null,
      p_menu_group: null,
      p_price: null,
      p_recipe_ids: null
    });
    if (error) throw error;
    const imagePath = String(product.image_url || "");
    let status = `Bundling "${product.name}" berhasil dihapus permanen. Riwayat transaksi tetap disimpan.`;
    let statusType = "good";
    if (imagePath.startsWith(`${product.recipe_area}/${product.id}/`)) {
      const { error: removeError } = await supabase
        .storage
        .from(KASIR_MENU_IMAGE_BUCKET)
        .remove([imagePath]);
      if (removeError) {
        status = `Bundling "${product.name}" sudah dihapus, tetapi file gambarnya gagal dihapus: ${describeError(removeError)}`;
        statusType = "warn";
      }
    }
    window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
      detail: { table: "products", source: "bundle-manager" }
    }));
    try {
      await loadKasirProducts();
    } catch (error) {
      reportError(
        error,
        `Bundling "${product.name}" sudah dihapus, tetapi daftar bundling gagal dimuat ulang: `
      );
      return;
    }
    setStatus(status, statusType);
  } catch (error) {
    reportError(error, "Gagal menghapus bundling: ");
  } finally {
    applying.value = false;
  }
}

function openVariantGroupManager() {
  if (!canManageVariantGroups() || applying.value) return;
  closeVariantGroupEditor();
  isManagingVariantGroups.value = true;
}

function closeVariantGroupManager() {
  if (applying.value) return;
  closeVariantGroupEditor();
  isManagingVariantGroups.value = false;
}

function closeVariantGroupEditor() {
  isEditingVariantGroup.value = false;
  variantGroupOldName.value = "";
  variantGroupNameDraft.value = "";
  selectedVariantRecipeIds.value = [];
  variantGroupSearch.value = "";
}

function editVariantGroup(group = null) {
  if (!canManageVariantGroups() || applying.value) return;
  isEditingVariantGroup.value = true;
  variantGroupOldName.value = group?.name || "";
  variantGroupNameDraft.value = group?.name || "";
  selectedVariantRecipeIds.value = group
    ? group.recipes.map(recipe => recipe.id)
    : [];
  variantGroupSearch.value = "";
}

function isVariantMenuDisabled(recipe) {
  const selectedGroup = variantGroupOldName.value
    ? recipeKey(variantGroupOldName.value)
    : "";
  const recipeGroup = recipeKey(recipe.variant_group_name);
  if (recipeGroup && recipeGroup !== selectedGroup) return true;
  if (selectedVariantRecipeIds.value.includes(recipe.id)) return false;

  const selectedRecipe = sharedRecipes.value.find(item =>
    selectedVariantRecipeIds.value.includes(item.id)
  );
  return Boolean(selectedRecipe && selectedRecipe.menu_group !== recipe.menu_group);
}

async function reloadVariantGroupData() {
  await loadSharedRecipes();
}

async function saveVariantGroup() {
  const name = String(variantGroupNameDraft.value || "").trim().replace(/\s+/g, " ");
  if (!canManageVariantGroups() || !isEditingVariantGroup.value || applying.value || !supabase) return;
  if (!name || name.length > 80) {
    setStatus("Nama grup varian wajib diisi dan maksimal 80 karakter.", "error");
    return;
  }
  if (selectedVariantRecipeIds.value.length < 2) {
    setStatus("Pilih minimal dua menu untuk membuat grup varian.", "error");
    return;
  }

  applying.value = true;
  try {
    const { error } = await supabase.rpc("manage_kasir_menu_variant_group", {
      p_recipe_area: sharedRecipeArea.value,
      p_old_group_name: variantGroupOldName.value || null,
      p_new_group_name: name,
      p_recipe_ids: selectedVariantRecipeIds.value
    });
    if (error) throw error;
    await reloadVariantGroupData();
    closeVariantGroupEditor();
    setStatus(`Grup varian ${name} berhasil disimpan.`, "good");
  } catch (error) {
    reportError(error, "Gagal menyimpan grup varian: ");
  } finally {
    applying.value = false;
  }
}

async function deleteVariantGroup(group) {
  if (!canManageVariantGroups() || applying.value || !supabase) return;
  const confirmed = await requestConfirmation(
    `Hapus grup varian "${group.name}"? Menu tetap ada dan akan tampil sendiri-sendiri di Kasir.`,
    { confirmLabel: "Hapus grup", tone: "danger" }
  );
  if (!confirmed) return;

  applying.value = true;
  try {
    const { error } = await supabase.rpc("manage_kasir_menu_variant_group", {
      p_recipe_area: sharedRecipeArea.value,
      p_old_group_name: group.name,
      p_new_group_name: null,
      p_recipe_ids: []
    });
    if (error) throw error;
    await reloadVariantGroupData();
    setStatus(`Grup varian ${group.name} dihapus. Menu tetap tersedia sebagai menu terpisah.`, "good");
  } catch (error) {
    reportError(error, "Gagal menghapus grup varian: ");
  } finally {
    applying.value = false;
  }
}

function getKasirProductImageUrl(imagePath) {
  const reference = String(imagePath || "").trim();
  if (!reference) return "";
  if (/^https?:\/\//i.test(reference)) return reference;
  return supabase?.storage.from(KASIR_MENU_IMAGE_BUCKET).getPublicUrl(reference).data.publicUrl || "";
}

async function loadSharedRecipes() {
  if (!supabase) throw new Error("Layanan aplikasi belum tersedia.");
  const recipeArea = sharedRecipeArea.value;
  const { data, error } = await supabase
    .from("barista_recipes_shared")
    .select("id, recipe_area, menu_group, variant_group_name, name, category, ingredients, kasir_modifiers, is_prep_recipe, yield_quantity, yield_unit, source_name, is_active, updated_at")
    .eq("recipe_area", recipeArea)
    .order("name", { ascending: true });
  if (error) throw error;
  if (recipeArea !== sharedRecipeArea.value) return;

  const sharedRows = data || [];
  archivedSharedRecipeIds.value = new Set(
    sharedRows.filter(recipe => recipe.is_active === false).map(recipe => recipe.id)
  );
  const validSharedRows = [];
  const incompleteSharedRecipes = [];
  for (const recipe of sharedRows.filter(item => isTester() || item.is_active !== false)) {
    try {
      validSharedRows.push(...normalizeSharedRecipes([recipe]));
    } catch (error) {
      if (!(error instanceof Error) || !/^Bahan \d+ pada resep /.test(error.message) ||
          recipe.is_prep_recipe === true) {
        throw error;
      }
      const [incompleteRecipe] = normalizeSharedRecipes([{
        ...recipe,
        ingredients: []
      }]);
      incompleteRecipe.ingredients = recipe.ingredients;
      incompleteSharedRecipes.push(incompleteRecipe);
      console.error(`Resep "${recipe.name}" memiliki takaran yang belum lengkap:`, error);
    }
  }
  const { recipes: validRecipes, duplicates } = partitionSharedRecipes(
    validSharedRows
  );
  const recipeNames = new Set(validRecipes.map(recipe =>
    recipe.name.toLocaleLowerCase("id-ID").replace(/\s+/g, " ")
  ));
  for (const recipe of incompleteSharedRecipes) {
    const key = recipe.name.toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
    if (recipeNames.has(key)) duplicates.push(recipe);
    else {
      recipeNames.add(key);
      validRecipes.push(recipe);
    }
  }
  if (recipeArea !== sharedRecipeArea.value) return;
  sharedRecipeRows.value = validRecipes;
  duplicateSharedRecipes.value = duplicates;
  if (isAdmin()) {
    await Promise.all([
      syncKasirMenuProducts(sharedRecipes.value, recipeArea),
      loadMenuCategories()
    ]);
    if (recipeArea !== sharedRecipeArea.value) return;
  }
  if (isAdmin() || isBarista() || isKitchen()) {
    await loadKasirProducts(recipeArea);
  }
  if (recipeArea !== sharedRecipeArea.value) return;
  if (recipeArea === "kitchen" && !sharedRecipes.value.length) {
    setStatus("Belum ada resep Kitchen. Resep akan muncul setelah ditambahkan.", "notice");
    return;
  }
  if (duplicates.length) {
    setStatus(
      `${duplicates.length} resep memiliki judul duplikat. Arsipkan versi duplikat agar checkout menu tersebut dapat digunakan.`,
      "warn"
    );
    return;
  }
  if (incompleteSharedRecipes.length) {
    setStatus(
      `${incompleteSharedRecipes.length} resep memiliki takaran yang belum lengkap. Perbaiki resep sebelum menghitung pemakaian bahannya.`,
      "warn"
    );
  }
}

function findCatalogItem(ingredientName, area) {
  return resolveRecipeInventoryItem(ingredientName, area, catalogs.value, RECIPE_ALIASES);
}

function ingredientAreaLabel(ingredientName, sourceArea) {
  const resolved = findCatalogItem(ingredientName, sourceArea);
  const area = resolved?.area ||
    (RECIPE_INVENTORY_AREAS.includes(sourceArea) ? sourceArea : "barista");
  return translate(RECIPE_AREA_LABELS[area] || area);
}

function ingredientNote(sourceArea, note) {
  if (note) return note;
  return sourceArea && !RECIPE_INVENTORY_AREAS.includes(sourceArea)
    ? sourceArea
    : translate("Takaran belum lengkap");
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
    let expandedIngredients;
    try {
      expandedIngredients = expandRecipeIngredients(
        recipes.value,
        recipe.id,
        quantitySold,
        [],
        true
      );
    } catch (error) {
      incomplete.push({
        recipe: recipe.name,
        area: recipe.recipe_area,
        quantitySold,
        ingredient: "Racikan",
        note: error instanceof Error ? translate(error.message) : translate("Komposisi racikan tidak valid.")
      });
      continue;
    }
    for (const [ingredient, amount, unit, sourceArea, sourceNote] of expandedIngredients) {
      const requestedArea = RECIPE_INVENTORY_AREAS.includes(sourceArea) ? sourceArea : undefined;
      const note = sourceNote || (sourceArea && !requestedArea ? sourceArea : "");
      const inventoryMatch = findCatalogItem(ingredient, requestedArea);
      const area = inventoryMatch?.area ||
        (requestedArea || "barista");
      if (!Number.isFinite(amount) || !unit) {
        incomplete.push({
          recipe: recipe.name,
          area,
          quantitySold,
          ingredient,
          note: `${Number.isFinite(amount) ? `${amount} ` : ""}${note || translate("Takaran atau satuan tidak tercantum.")}`
        });
        continue;
      }

      const totalAmount = amount;
      if (!inventoryMatch) {
        const key = `${area}|${recipeKey(ingredient)}|${normalizeUnit(unit)}`;
        const entry = unmatched.get(key) || {
          area,
          name: ingredient,
          amount: 0,
          unit: normalizeUnit(unit)
        };
        entry.amount += totalAmount;
        unmatched.set(key, entry);
        continue;
      }

      const inventoryItem = inventoryMatch.item;
      const key = `${inventoryMatch.area}|${inventoryItem.name}`;
      if (unitIssues.has(key)) continue;
      const existing = totals.get(key);
      const catalogUnit = String(inventoryItem.unit || "").trim();
      const targetUnit = catalogUnit || existing?.unit || normalizeUnit(unit);
      const converted = convertQuantity(totalAmount, unit, targetUnit);
      if (converted === null) {
        totals.delete(key);
        unitIssues.set(key, {
          area: inventoryMatch.area,
          name: inventoryItem.name,
          sourceUnit: normalizeUnit(unit),
          targetUnit: normalizeUnit(targetUnit)
        });
        continue;
      }
      totals.set(key, {
        area: inventoryMatch.area,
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
      `${ingredientAreaLabel(item.name, item.area)} — ${item.name}: ${formatAmount(item.amount)} ${item.unit} — ${translate("belum cocok dengan inventory")}`
    ),
    ...[...usage.unitIssues.values()].map(item =>
      `${ingredientAreaLabel(item.name, item.area)} — ${item.name}: ${translate("satuan resep")} ${item.sourceUnit} ${translate("tidak cocok dengan satuan inventory")} ${item.targetUnit}`
    ),
    ...usage.incomplete.map(item =>
      `${item.recipe}: ${ingredientAreaLabel(item.ingredient, item.area)} — ${item.ingredient} (${item.note})`
    )
  ];
}

function formatAmount(value) {
  return Number(value).toLocaleString(language.value === "en" ? "en-US" : "id-ID", { maximumFractionDigits: 3 });
}

function recipeEditorDraftKey(area = sharedRecipeArea.value) {
  return `${RECIPE_EDITOR_DRAFT_KEY_PREFIX}.${props.user.id}.${area}`;
}

function isRecipeEditorOpen() {
  return isCreatingRecipe.value || Boolean(editingRecipeId.value);
}

function persistRecipeEditorDraft() {
  if (!props.user?.id || !isRecipeEditorOpen()) {
    if (props.user?.id) localStorage.removeItem(recipeEditorDraftKey());
    return;
  }
  localStorage.setItem(recipeEditorDraftKey(), JSON.stringify({
    editingRecipeId: editingRecipeId.value,
    isCreatingRecipe: isCreatingRecipe.value,
    recipeDraft: recipeDraft.value,
    isAddingSubcategory: isAddingSubcategory.value,
    subcategoryDraft: subcategoryDraft.value
  }));
}

function restoreRecipeEditorDraft() {
  if (!props.user?.id || (!isAdmin() && !isTester())) return;
  const key = recipeEditorDraftKey();
  const saved = localStorage.getItem(key);
  if (!saved) return;

  let draft;
  try {
    draft = parseRecipeEditorDraft(saved, recipes.value);
  } catch (error) {
    localStorage.removeItem(key);
    reportError(error);
    return;
  }

  editingRecipeId.value = draft.editingRecipeId;
  isCreatingRecipe.value = draft.isCreatingRecipe;
  recipeDraft.value = draft.recipeDraft;
  isAddingSubcategory.value = draft.isAddingSubcategory;
  subcategoryDraft.value = draft.subcategoryDraft;
  setStatus(`Draft resep ${recipeDraft.value.name || "baru"} dipulihkan dari penyimpanan perangkat.`, "good");
}

watch(
  [editingRecipeId, isCreatingRecipe, recipeDraft, isAddingSubcategory, subcategoryDraft],
  () => {
    if (recipeEditorDraftSaveTimer) {
      clearTimeout(recipeEditorDraftSaveTimer);
      recipeEditorDraftSaveTimer = null;
    }
    if (!isRecipeEditorOpen()) {
      persistRecipeEditorDraft();
      return;
    }
    recipeEditorDraftSaveTimer = setTimeout(() => {
      recipeEditorDraftSaveTimer = null;
      persistRecipeEditorDraft();
    }, RECIPE_EDITOR_DRAFT_SAVE_DELAY_MS);
  },
  { deep: true }
);

function startEditingRecipe(recipe) {
  if (!canEditRecipe(recipe)) {
    return reportError("Akun ini tidak memiliki akses untuk mengedit resep pada area ini.");
  }
  recipeEditError.value = "";
  isCreatingRecipe.value = false;
  editingRecipeId.value = recipe.id;
  recipeDraft.value = {
    name: recipe.name,
    category: recipe.category,
    menu_group: recipe.menu_group || inferMenuGroup(recipe.category),
    variant_group_name: recipe.variant_group_name || "",
    is_prep_recipe: recipe.is_prep_recipe,
    yield_quantity: String(recipe.yield_quantity || 1),
    yield_unit: recipe.yield_unit || "porsi",
    ingredients: recipe.ingredients.map(entry => {
      if (entry?.type === "choice") {
        return {
          type: "choice",
          id: entry.id,
          name: entry.name,
          options: entry.options.map(option => ({
            id: option.id,
            area: option.area,
            name: option.name,
            amount: String(option.amount),
            unit: option.unit
          }))
        };
      }
      if (entry?.type === "component") {
        return {
          type: "component",
          recipe_id: entry.recipe_id,
          amount: String(entry.amount),
          unit: entry.unit
        };
      }
      const [name, amount, unit, sourceArea] = entry;
      const resolved = findCatalogItem(name, sourceArea);
      return {
        type: "inventory",
        area: resolved?.area || (RECIPE_INVENTORY_AREAS.includes(sourceArea) ? sourceArea : "barista"),
        name: resolved?.item.name || "",
        amount: Number.isFinite(amount) ? String(amount) : "",
        unit: String(unit || resolved?.item.unit || "g")
      };
    })
  };
}

function startCreatingRecipe() {
  if (!isTester() && !isAdmin() && !canCreateSharedPrepRecipe(props.role)) {
    return reportError("Akun ini tidak memiliki akses untuk menambahkan menu utama. Resep racikan tetap dapat ditambahkan.");
  }
  if (applying.value) return;
  isCreatingRecipe.value = true;
  editingRecipeId.value = "";
  recipeEditError.value = "";
  recipeDraft.value = {
    name: "",
    category: "",
    menu_group: menuGroups.value.includes(sharedRecipeArea.value === "kitchen" ? "Makanan" : "Minuman")
      ? (sharedRecipeArea.value === "kitchen" ? "Makanan" : "Minuman")
      : menuGroups.value[0] || "",
    variant_group_name: "",
    is_prep_recipe: canCreateSharedPrepRecipe(props.role),
    yield_quantity: "1",
    yield_unit: "porsi",
    ingredients: [{
      type: "inventory",
      area: sharedRecipeArea.value === "kitchen" ? "kitchen" : "barista",
      name: "",
      amount: "",
      unit: "g"
    }]
  };
  isAddingSubcategory.value = false;
  subcategoryDraft.value = "";
}

function changeRecipeMenuGroup() {
  recipeDraft.value.category = "";
  isAddingSubcategory.value = false;
  subcategoryDraft.value = "";
}

function startAddingSubcategory() {
  recipeEditError.value = "";
  subcategoryDraft.value = "";
  isAddingSubcategory.value = true;
}

function useNewSubcategory() {
  const name = subcategoryDraft.value.trim();
  if (!name || name.length > 40) {
    recipeEditError.value = "Nama subkategori wajib diisi dan maksimal 40 karakter.";
    return;
  }
  const existing = menuCategories.value.find(item => recipeKey(item.name) === recipeKey(name));
  if (existing && existing.menu_group !== recipeDraft.value.menu_group) {
    recipeEditError.value =
      `Subkategori "${existing.name}" sudah digunakan untuk kelompok ${existing.menu_group}.`;
    return;
  }
  recipeDraft.value.category = existing?.name || name;
  isAddingSubcategory.value = false;
  subcategoryDraft.value = "";
  recipeEditError.value = "";
}

function addRecipeIngredient() {
  recipeDraft.value.ingredients.push({
    type: "inventory",
    area: sharedRecipeArea.value === "kitchen" ? "kitchen" : "barista",
    name: "",
    amount: "",
    unit: "g"
  });
}

function addRecipeComponent() {
  if (recipeDraft.value.is_prep_recipe || !prepRecipes.value.length) return;
  recipeDraft.value.ingredients.push({
    type: "component",
    recipe_id: "",
    amount: "1",
    unit: "porsi"
  });
}

function addRecipeChoice() {
  if (recipeDraft.value.is_prep_recipe) return;
  const defaultArea = sharedRecipeArea.value === "kitchen" ? "kitchen" : "barista";
  recipeDraft.value.ingredients.push({
    type: "choice",
    id: crypto.randomUUID(),
    name: "Beans",
    options: [0, 1].map(() => ({
      id: crypto.randomUUID(),
      area: defaultArea,
      name: "",
      amount: "",
      unit: "g"
    }))
  });
}

function addRecipeChoiceOption(choice) {
  const defaultArea = sharedRecipeArea.value === "kitchen" ? "kitchen" : "barista";
  choice.options.push({
    id: crypto.randomUUID(),
    area: defaultArea,
    name: "",
    amount: "",
    unit: "g"
  });
}

function removeRecipeChoiceOption(choice, index) {
  if (choice.options.length <= 2) return;
  choice.options.splice(index, 1);
}

function changeRecipeChoiceArea(option) {
  option.name = "";
  option.unit = "g";
}

function selectRecipeChoiceOption(option, inventoryItem) {
  option.name = inventoryItem.name;
  if (inventoryItem?.unit) option.unit = inventoryItem.unit;
}

function canManageRecipeModifiers(recipe) {
  if (!recipe || recipe.is_prep_recipe) return false;
  return isAdmin() ||
    (recipe.recipe_area === "barista" && isBarista()) ||
    (recipe.recipe_area === "kitchen" && isKitchen());
}

function modifierTargetItems(recipe, area) {
  if (area === "racikan") {
    const componentIngredients = (recipe?.ingredients || [])
      .filter(ingredient => ingredient?.type === "component");
    return componentIngredients
      .filter(ingredient =>
        componentIngredients.filter(item => item.recipe_id === ingredient.recipe_id).length === 1
      )
      .map(ingredient => prepRecipes.value.find(item => item.id === ingredient.recipe_id))
      .filter(Boolean)
      .map(component => ({
        id: component.id,
        name: component.name,
        unit: component.yield_unit,
        component_recipe_id: component.id
      }));
  }
  const ingredientNames = new Set((recipe?.ingredients || [])
    .filter(Array.isArray)
    .filter(ingredient => (ingredient[3] || recipe.recipe_area) === area)
    .map(ingredient => String(ingredient[0] || "").toLocaleLowerCase("id-ID")));
  return (catalogs.value[area] || []).filter(item =>
    ingredientNames.has(item.name.toLocaleLowerCase("id-ID"))
  );
}

function recipeModifierAreas(recipe) {
  const areas = RECIPE_INVENTORY_AREAS.filter(area =>
    modifierTargetItems(recipe, area).length
  );
  if (modifierTargetItems(recipe, "racikan").length) areas.push("racikan");
  areas.push("text");
  return areas;
}

function openRecipeModifierEditor(recipe) {
  if (!canManageRecipeModifiers(recipe)) {
    return reportError("Akun ini tidak memiliki akses untuk mengubah Opsi Kasir pada resep ini.");
  }
  modifierEditorRecipe.value = recipe;
  recipeModifierDraft.value = (recipe.kasir_modifiers || []).map(modifier => ({
    ...modifier,
    amount: modifier.amount == null ? "" : String(modifier.amount)
  }));
}

function addRecipeModifier() {
  const recipe = modifierEditorRecipe.value;
  const availableAreas = recipeModifierAreas(recipe);
  const area = availableAreas[0] || recipe?.recipe_area || "barista";
  const firstTarget = modifierTargetItems(recipe, area)[0];
  recipeModifierDraft.value.push({
    id: crypto.randomUUID(),
    name: "",
    area,
    ingredient_name: "",
    amount: "",
    component_recipe_id: "",
    scale_mode: area === "text" ? "text" : "proportional",
    unit: area === "text" ? "" : firstTarget?.unit || "g"
  });
}

function changeRecipeModifierArea(modifier) {
  modifier.ingredient_name = "";
  modifier.component_recipe_id = "";
  modifier.scale_mode = modifier.area === "text" ? "text" : "proportional";
  modifier.amount = "";
  modifier.unit = modifier.area === "text"
    ? ""
    : modifier.area === "racikan"
      ? modifierTargetItems(modifierEditorRecipe.value, modifier.area)[0]?.unit || "g"
      : "g";
}

function selectRecipeModifierIngredient(modifier, inventoryItem) {
  modifier.ingredient_name = inventoryItem.name;
  modifier.component_recipe_id = modifier.area === "racikan"
    ? inventoryItem.component_recipe_id || inventoryItem.id
    : "";
  if (inventoryItem.unit) modifier.unit = inventoryItem.unit;
}

function removeRecipeModifier(index) {
  recipeModifierDraft.value.splice(index, 1);
}

function closeRecipeModifierEditor() {
  if (applying.value) return;
  modifierEditorRecipe.value = null;
  recipeModifierDraft.value = [];
}

async function saveRecipeModifiers() {
  const recipe = modifierEditorRecipe.value;
  if (!canManageRecipeModifiers(recipe) || !supabase) {
    return reportError("Opsi Kasir hanya dapat diatur oleh role yang berhak.");
  }
  if (applying.value) return;
  recipeEditError.value = "";
  try {
    const modifiers = normalizeRecipeModifiers(
      recipeModifierDraft.value,
      recipe.name,
      catalogs.value
    );
    const labels = new Set();
    for (const modifier of modifiers) {
      let recipeUnit;
      let targetKey;
      if (modifier.area === "text") {
        targetKey = `text|${modifier.id}`;
      } else if (modifier.area === "racikan") {
        const targetComponents = recipe.ingredients.filter(ingredient =>
          ingredient?.type === "component" &&
          ingredient.recipe_id === modifier.component_recipe_id
        );
        const component = prepRecipes.value.find(item =>
          item.id === modifier.component_recipe_id &&
          item.recipe_area === recipe.recipe_area
        );
        if (targetComponents.length !== 1 || !component ||
            recipeKey(component.name) !== recipeKey(modifier.ingredient_name)) {
          throw new Error(`Modifier "${modifier.name}" harus terhubung ke tepat satu racikan langsung.`);
        }
        recipeUnit = component.yield_unit;
        targetKey = `racikan|${component.id}`;
      } else {
        const targetIngredients = recipe.ingredients.filter(ingredient =>
          Array.isArray(ingredient) &&
          (ingredient[3] || recipe.recipe_area) === modifier.area &&
          String(ingredient[0]).toLocaleLowerCase("id-ID") ===
            modifier.ingredient_name.toLocaleLowerCase("id-ID")
        );
        if (targetIngredients.length !== 1) {
          throw new Error(
            `Modifier "${modifier.name}" harus terhubung ke tepat satu bahan langsung di resep.`
          );
        }
        recipeUnit = targetIngredients[0][2];
        targetKey = `${modifier.area}|${modifier.ingredient_name.toLocaleLowerCase("id-ID")}`;
      }
      if (modifier.area !== "text" &&
          convertQuantity(1, modifier.unit, recipeUnit) === null) {
        throw new Error(`Satuan modifier "${modifier.name}" tidak cocok dengan resep.`);
      }
      const labelKey = modifier.area === "text"
        ? `text|${recipeKey(modifier.name)}`
        : `${targetKey}|${recipeKey(modifier.name)}`;
      if (labels.has(labelKey)) {
        throw new Error(`Nama opsi "${modifier.name}" duplikat untuk target ini.`);
      }
      labels.add(labelKey);
    }

    applying.value = true;
    const { error } = await supabase.rpc("set_kasir_recipe_modifiers", {
      p_recipe_id: recipe.id,
      p_modifiers: modifiers
    });
    if (error) throw error;

    const nextRecipe = { ...recipe, kasir_modifiers: modifiers };
    sharedRecipeRows.value = sharedRecipeRows.value.map(item =>
      item.id === recipe.id ? nextRecipe : item
    );
    modifierEditorRecipe.value = nextRecipe;
    if (isAdmin()) await syncKasirMenuProducts(sharedRecipes.value, recipe.recipe_area);
    setStatus(`Opsi Kasir untuk ${recipe.name} berhasil disimpan.`, "good");
    applying.value = false;
    closeRecipeModifierEditor();
  } catch (error) {
    console.error("Gagal menyimpan opsi Kasir:", error);
    recipeEditError.value = error.message;
  } finally {
    applying.value = false;
  }
}

function selectRecipeComponent(ingredient) {
  const component = prepRecipes.value.find(recipe => recipe.id === ingredient.recipe_id);
  ingredient.unit = component?.yield_unit || "";
}

function removeRecipeIngredient(index) {
  recipeDraft.value.ingredients.splice(index, 1);
}

function recipeUnitOptions(ingredient) {
  if (ingredient.area === "racikan") {
    const component = prepRecipes.value.find(recipe =>
      recipe.id === ingredient.component_recipe_id
    );
    return [component?.yield_unit || ingredient.unit].filter(Boolean);
  }
  const inventoryItem = catalogs.value[ingredient.area]
    ?.find(item => item.name === ingredient.name);
  return [...new Set([
    inventoryItem?.unit,
    ingredient.unit,
    "g",
    "kg",
    "ml",
    "l",
    "pcs"
  ].filter(Boolean))];
}

function selectRecipeIngredient(ingredient, inventoryItem) {
  ingredient.name = inventoryItem.name;
  if (inventoryItem?.unit) ingredient.unit = inventoryItem.unit;
}

function changeRecipeIngredientArea(ingredient) {
  ingredient.name = "";
  ingredient.unit = "g";
}

function closeRecipeEditor(force = false) {
  if (applying.value && !force) return;
  if (recipeEditorDraftSaveTimer) {
    clearTimeout(recipeEditorDraftSaveTimer);
    recipeEditorDraftSaveTimer = null;
  }
  if (props.user?.id) localStorage.removeItem(recipeEditorDraftKey());
  editingRecipeId.value = "";
  isCreatingRecipe.value = false;
  recipeDraft.value = {
    name: "",
    category: "",
    menu_group: "Minuman",
    variant_group_name: "",
    is_prep_recipe: false,
    yield_quantity: "1",
    yield_unit: "porsi",
    ingredients: []
  };
  isAddingSubcategory.value = false;
  subcategoryDraft.value = "";
  recipeEditError.value = "";
}

async function saveRecipeEdit() {
  const canSave = isCreatingRecipe.value
    ? isAdmin() || isTester() ||
      (canCreateSharedPrepRecipe(props.role) && recipeDraft.value.is_prep_recipe)
    : isTester() || canEditSharedRecipe(props.role, editingRecipe.value);
  if (!canSave || (!isCreatingRecipe.value && !editingRecipe.value)) {
    return reportError("Akun ini tidak memiliki akses untuk mengedit resep pada area ini. Resep racikan tetap dapat ditambahkan.");
  }
  if (applying.value) return;
  recipeEditError.value = "";
  try {
    const shared = isSharedRecipeUser();
    const recipeName = isCreatingRecipe.value
      ? String(recipeDraft.value.name || "").trim()
      : shared
        ? String(recipeDraft.value.name || "").trim()
        : editingRecipe.value.name;
    let recipeCategory = shared || isCreatingRecipe.value
      ? String(recipeDraft.value.category || "").trim()
      : editingRecipe.value.category;
    const menuGroup = shared ? String(recipeDraft.value.menu_group || "") : "";
    const variantGroupName = shared && !recipeDraft.value.is_prep_recipe
      ? String(recipeDraft.value.variant_group_name || "").trim()
      : "";
    const isPrepRecipe = shared && recipeDraft.value.is_prep_recipe;
    if (!recipeName || recipeName.length > 80) {
      throw new Error("Judul menu wajib diisi dan maksimal 80 karakter.");
    }
    if ((isPrepRecipe && !recipeCategory) || recipeCategory.length > 40) {
      throw new Error(isPrepRecipe
        ? "Jenis racikan wajib diisi dan maksimal 40 karakter."
        : "Subkategori maksimal 40 karakter.");
    }
    if (shared) {
      if (!menuGroups.value.includes(menuGroup)) {
        throw new Error("Pilih kelompok menu yang tersedia di Kelola Kategori.");
      }
      if (variantGroupName.length > 80) {
        throw new Error("Nama grup varian maksimal 80 karakter.");
      }
      if (!isPrepRecipe && recipeCategory) {
        const existingCategory = menuCategories.value.find(item =>
          recipeKey(item.name) === recipeKey(recipeCategory)
        );
        if (existingCategory && existingCategory.menu_group !== menuGroup) {
          throw new Error(
            `Subkategori "${existingCategory.name}" sudah digunakan untuk kelompok ${existingCategory.menu_group}.`
          );
        }
        if (existingCategory) recipeCategory = existingCategory.name;
      }
      if (recipes.value.some(recipe =>
        recipe.id !== editingRecipe.value?.id &&
        recipeKey(recipe.name) === recipeKey(recipeName)
      )) {
        throw new Error(`Menu "${recipeName}" sudah ada.`);
      }
    }
    const ingredients = shared
      ? normalizeRecipeComposition(
          recipeDraft.value.ingredients,
          catalogs.value,
          prepRecipes.value
        )
      : normalizeRecipeIngredients(recipeDraft.value.ingredients, catalogs.value);
    const inventoryIngredients = ingredients.flatMap(ingredient => {
      if (ingredient?.type === "component") return [];
      if (ingredient?.type === "choice") {
        return ingredient.options.map(option => [
          option.name,
          option.amount,
          option.unit,
          option.area
        ]);
      }
      return [ingredient];
    });
    for (const ingredient of inventoryIngredients) {
      const [name, , unit, area] = ingredient;
      const inventoryItem = catalogs.value[area].find(item => item.name === name);
      const inventoryUnit = String(inventoryItem?.unit || unit).trim();
      if (convertQuantity(1, unit, inventoryUnit) === null) {
        throw new Error(`Satuan ${unit} tidak cocok dengan satuan ${inventoryUnit} pada ${name} (${area}).`);
      }
    }
    const yieldQuantity = isPrepRecipe
        ? Number(String(recipeDraft.value.yield_quantity || "").trim().replace(",", "."))
        : 1;
    const yieldUnit = String(recipeDraft.value.yield_unit || "").trim();
    if (isPrepRecipe && (!Number.isFinite(yieldQuantity) || yieldQuantity <= 0 || !yieldUnit || yieldUnit.length > 20)) {
        throw new Error("Hasil racikan harus memiliki jumlah dan satuan yang valid.");
    }
    if (isPrepRecipe && ingredients.length === 0) {
        throw new Error("Tambahkan minimal satu bahan inventory langsung ke racikan.");
    }
    if (isPrepRecipe && ingredients.some(entry =>
      entry?.type === "component" || entry?.type === "choice"
    )) {
        throw new Error("Racikan batch hanya boleh berisi bahan inventory langsung.");
    }

    if (isCreatingRecipe.value) {
      const newRecipe = {
        id: `${shared ? "shared" : "custom"}-${crypto.randomUUID()}`,
        ...(shared ? { recipe_area: sharedRecipeArea.value } : {}),
        ...(shared ? { menu_group: menuGroup } : {}),
        ...(shared ? { variant_group_name: variantGroupName } : {}),
        ...(shared ? { is_prep_recipe: isPrepRecipe, yield_quantity: yieldQuantity, yield_unit: yieldUnit || "porsi" } : {}),
        name: recipeName,
        category: recipeCategory,
        ingredients
      };
      if (shared) {
        applying.value = true;
        await persistSharedRecipe(newRecipe);
      } else {
        const nextCustomRecipes = normalizeCustomRecipes([
          ...customRecipes.value,
          newRecipe
        ]);
        localStorage.setItem(CUSTOM_RECIPES_KEY, JSON.stringify(nextCustomRecipes));
        customRecipes.value = nextCustomRecipes;
      }
      closeRecipeEditor(true);
      setStatus(
        shared
          ? `${isPrepRecipe ? "Racikan" : "Menu"} ${recipeName} ditambahkan dan dibagikan ke semua perangkat ${RECIPE_AREA_LABELS[sharedRecipeArea.value]}.`
          : `Menu ${recipeName} ditambahkan ke resep Testing.`,
        "good"
      );
      return;
    }

    if (shared) {
      applying.value = true;
      await persistSharedRecipe({
        id: editingRecipe.value.id,
        recipe_area: sharedRecipeArea.value,
        menu_group: menuGroup,
        variant_group_name: variantGroupName,
        is_prep_recipe: isPrepRecipe,
        yield_quantity: isPrepRecipe ? yieldQuantity : 1,
        yield_unit: isPrepRecipe ? yieldUnit : "porsi",
        name: recipeName,
        category: recipeCategory,
        ingredients
      });
      closeRecipeEditor(true);
      setStatus(
        `Resep ${recipeName} diperbarui dan dibagikan ke semua perangkat ${RECIPE_AREA_LABELS[sharedRecipeArea.value]}.`,
        "good"
      );
      return;
    }

    const nextOverrides = normalizeRecipeOverrides(recipeSourceRecipes.value, {
      ...recipeOverrides.value,
      [editingRecipeId.value]: { ingredients }
    });
    const previousOverrides = recipeOverrides.value;
    const previousOverridesStorage = localStorage.getItem(RECIPE_OVERRIDES_KEY);
    const previousInventoryStorage = localStorage.getItem(TESTING_INVENTORY_KEY);
    const previousSalesStorage = localStorage.getItem(RECIPE_SALES_KEY);
    const previousSales = recipeSalesByDate.value;
    localStorage.setItem(RECIPE_OVERRIDES_KEY, JSON.stringify(nextOverrides));
    recipeOverrides.value = nextOverrides;
    try {
      const result = persistRecipeSalesAndOut(recipeDate.value, currentSales.value);
      const warnings = usageWarnings(result.usage);
      closeRecipeEditor();
      setStatus(warnings.length
        ? `Resep ${recipeName} disimpan dan Out dihitung ulang. ${warnings.length} bahan perlu ditinjau.`
        : `Resep ${recipeName} disimpan dan Out dihitung ulang otomatis.`,
      warnings.length ? "warn" : "good");
    } catch (error) {
      try {
        restoreLocalStorageValue(RECIPE_OVERRIDES_KEY, previousOverridesStorage);
        restoreLocalStorageValue(TESTING_INVENTORY_KEY, previousInventoryStorage);
        restoreLocalStorageValue(RECIPE_SALES_KEY, previousSalesStorage);
        recipeOverrides.value = previousOverrides;
        recipeSalesByDate.value = previousSales;
      } catch (rollbackError) {
        throw new Error(
          `${error.message} Gagal memulihkan perubahan resep lokal: ${rollbackError.message}`
        );
      }
      throw error;
    }
  } catch (error) {
    console.error("Gagal menyimpan perubahan resep:", error);
    recipeEditError.value = error.message;
  } finally {
    applying.value = false;
  }
}

function updateRecipeQuantity(recipeId, delta) {
  if (!isTester()) return reportError("Simulasi resep hanya tersedia untuk akun Testing.");
  if (applying.value) return;
  const sales = { ...currentSales.value };
  const next = Math.max(0, (Number(sales[recipeId]) || 0) + delta);
  if (next === 0) delete sales[recipeId];
  else sales[recipeId] = next;
  applying.value = true;
  try {
    const result = persistRecipeSalesAndOut(recipeDate.value, sales);
    const warnings = usageWarnings(result.usage);
    setStatus(warnings.length
      ? `Jumlah menu diperbarui; Out yang cocok ikut diperbarui otomatis. ${warnings.length} bahan perlu ditinjau.`
      : `Jumlah menu diperbarui dan Out inventory ikut berubah otomatis.`,
    warnings.length ? "warn" : "good");
  } catch (error) {
    reportError(error, "Gagal memperbarui jumlah terjual dan Out otomatis: ");
  } finally {
    applying.value = false;
  }
}

function incrementAllRecipes() {
  if (!isTester()) return reportError("Simulasi resep hanya tersedia untuk akun Testing.");
  if (applying.value) return;
  if (!recipes.value.length) return reportError("Data resep tidak ditemukan.");
  const sales = { ...currentSales.value };
  for (const recipe of recipes.value) sales[recipe.id] = (Number(sales[recipe.id]) || 0) + 1;
  applying.value = true;
  try {
    const result = persistRecipeSalesAndOut(recipeDate.value, sales);
    const warnings = usageWarnings(result.usage);
    setStatus(warnings.length
      ? `Jumlah terjual ditambah untuk semua menu; Out yang cocok diperbarui otomatis. ${warnings.length} bahan perlu ditinjau.`
      : `Jumlah terjual ditambah untuk semua menu; Out inventory diperbarui otomatis.`,
    warnings.length ? "warn" : "good");
  } catch (error) {
    reportError(error, "Gagal memperbarui jumlah terjual dan Out otomatis: ");
  } finally {
    applying.value = false;
  }
}

async function resetRecipeSales() {
  if (!isTester()) return reportError("Simulasi resep hanya tersedia untuk akun Testing.");
  if (applying.value || !recipeSaleCount.value) return;
  const confirmed = await requestConfirmation(
    `Reset semua jumlah menu terjual pada ${recipeDate.value} menjadi 0? Out resep pada tanggal ini akan dihapus, tetapi Out manual tetap dipertahankan.`,
    { confirmLabel: "Reset penjualan", tone: "danger" }
  );
  if (!confirmed) return;

  applying.value = true;
  try {
    persistRecipeSalesAndOut(recipeDate.value, {});
    setStatus(
      `Semua jumlah terjual pada ${recipeDate.value} direset ke 0. Out resep dihapus dan Out manual tetap dipertahankan.`,
      "good"
    );
  } catch (error) {
    reportError(error, "Gagal mereset jumlah terjual dan Out resep: ");
  } finally {
    applying.value = false;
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
    throw new Error(access.message || "Draft Out inventory tidak dapat diubah.");
  }

  const usage = calculateRecipeUsage(sales);
  const database = readLocalInventory();
  const hasPreviousApplied = database.records.some(record =>
    record.date === date &&
    RECIPE_INVENTORY_AREAS.includes(record.area) &&
    Object.values(record.recipeOutApplied || {}).some(value => Number(value) > 0)
  );
  if (usage.totals.size === 0 && !hasPreviousApplied) {
    return { usage, applied: false };
  }

  database.records = applyRecipeUsageToRecords(
    database.records,
    date,
    usage,
    catalogs.value
  );
  localStorage.setItem(TESTING_INVENTORY_KEY, JSON.stringify(database));
  return { usage, applied: true };
}

function restoreLocalStorageValue(key, value) {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
}

async function persistSharedRecipe(recipe) {
  const recipeArea = isAdmin() ? sharedRecipeArea.value : recipe.recipe_area;
  if (!props.user?.id || !supabase ||
      !canEditSharedRecipe(props.role, { ...recipe, recipe_area: recipeArea })) {
    throw new Error("Akun ini tidak memiliki akses untuk menyimpan perubahan resep pada area ini.");
  }
  const { id, ...recipeFields } = recipe;
  const recipeValues = {
    ...recipeFields,
    recipe_area: recipeArea,
    updated_by: props.user.id
  };
  const isExistingRecipe = sharedRecipeRows.value.some(item => item.id === id);
  const result = isExistingRecipe
    ? await supabase
      .from("barista_recipes_shared")
      .update(recipeValues)
      .eq("id", id)
      .select("id")
      .maybeSingle()
    : await supabase
      .from("barista_recipes_shared")
      .insert({ id, ...recipeValues })
      .select("id")
      .single();
  const { data, error } = result;
  if (error) throw error;
  if (!data) throw new Error("Resep tidak ditemukan atau role tidak memiliki akses untuk menyimpannya.");
  const nextSharedRows = [
    ...sharedRecipeRows.value.filter(item => item.id !== recipe.id),
    recipe
  ];
  sharedRecipeRows.value = normalizeSharedRecipes(nextSharedRows);
  if (isAdmin()) {
    await syncKasirMenuProducts(sharedRecipes.value, sharedRecipeArea.value);
    await loadMenuCategories();
    await loadKasirProducts(sharedRecipeArea.value);
  }
}

function canArchiveRecipe(recipe) {
  return isAdmin() && !archivedSharedRecipeIds.value.has(recipe.id);
}

async function archiveSharedRecipe(recipe) {
  if (!canArchiveRecipe(recipe) || applying.value || !supabase || !props.user?.id) return;
  const dependentRecipe = sharedRecipeRows.value.find(item =>
    item.is_active !== false &&
    item.ingredients.some(entry => entry?.type === "component" && entry.recipe_id === recipe.id)
  );
  if (recipe.is_prep_recipe && dependentRecipe) {
    reportError(`Racikan ${recipe.name} masih digunakan oleh ${dependentRecipe.name}. Hapus atau ganti racikan dari menu tersebut terlebih dahulu.`);
    return;
  }
  const confirmed = await requestConfirmation(
    `Hapus menu "${recipe.name}" dari daftar Resep dan Kasir? Riwayat transaksi dan rincian resep lama tetap disimpan.`,
    { confirmLabel: "Hapus menu", tone: "danger" }
  );
  if (!confirmed) return;

  applying.value = true;
  try {
    const { data, error } = await supabase
      .from("barista_recipes_shared")
      .update({
        is_active: false,
        updated_by: props.user.id,
        updated_at: new Date().toISOString()
      })
      .eq("id", recipe.id)
      .select("id")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Resep tidak ditemukan atau tidak dapat diubah oleh akun ini.");

    await loadSharedRecipes();
    setStatus(
      `Menu ${recipe.name} dihapus dari daftar Resep dan Kasir.`,
      "good"
    );
  } catch (error) {
    reportError(error, "Gagal menghapus menu: ");
  } finally {
    applying.value = false;
  }
}

function parseKasirPriceDraft(product) {
  const rawPrice = String(kasirPriceDrafts.value[String(product.id)] ?? "").trim();
  const price = rawPrice ? Number(rawPrice) : Number.NaN;
  return Number.isFinite(price) && price >= 0 && price <= MAX_KASIR_PRICE
    ? price
    : null;
}

function parseKasirMenuStockDraft(product) {
  return parseKasirStockValue(kasirStockDrafts.value[String(product.id)]);
}

function parseKasirVariantStockDraft(product) {
  return parseKasirStockValue(kasirVariantStockDrafts.value[String(product.id)]);
}

function parseKasirStockValue(value) {
  const rawStock = String(value ?? "").trim();
  if (!rawStock) return 0;
  const stock = Number(rawStock);
  return Number.isSafeInteger(stock) && stock >= 0 && stock <= MAX_KASIR_MENU_STOCK
    ? stock
    : null;
}

function refreshKasirProductsIfNeeded() {
  if (!refreshKasirProductsAfterApply.value) return;
  refreshKasirProductsAfterApply.value = false;
  void loadKasirProducts().catch(error =>
    reportError(error, "Gagal memuat ulang harga Kasir: ")
  );
}

async function removeBaristaMenuImage(recipe) {
  const product = kasirProductForRecipe(recipe);
  await removeKasirMenuProductImage(product, recipe.name);
}

async function removeBundleImage(bundle) {
  await removeKasirMenuProductImage(bundle, bundle.name);
}

async function removeKasirMenuProductImage(product, productName) {
  if (!isAdmin() || !product?.image_url || applying.value || !supabase) return;

  const confirmed = await requestConfirmation(
    `Hapus gambar menu "${productName}"?`,
    { confirmLabel: "Hapus gambar", tone: "danger" }
  );
  if (!confirmed) return;

  const imagePath = String(product.image_url);
  applying.value = true;
  try {
    const { error } = await supabase.rpc("update_barista_menu_image", {
      p_product_id: product.id,
      p_image_path: null
    });
    if (error) throw error;

    product.image_url = null;
    if (imagePath.startsWith(`${product.recipe_area}/${product.id}/`)) {
      const { error: removeError } = await supabase
        .storage
        .from(KASIR_MENU_IMAGE_BUCKET)
        .remove([imagePath]);
      if (removeError) {
        setStatus(
          `Gambar ${productName} sudah dilepas dari menu, tetapi file lama gagal dihapus: ${describeError(removeError)}`,
          "warn"
        );
        return;
      }
    }

    setStatus(`Gambar ${productName} berhasil dihapus.`, "good");
  } catch (error) {
    reportError(error, `Gagal menghapus gambar ${productName}: `);
  } finally {
    applying.value = false;
    refreshKasirProductsIfNeeded();
  }
}

async function saveMenuStock(recipe) {
  const product = kasirProductForRecipe(recipe);
  if (!canManageMenuAvailability() || !product || applying.value || !supabase) return;
  const stock = parseKasirMenuStockDraft(product);
  if (stock === null) {
    reportError(`Stok ${recipe.name} harus berupa bilangan bulat antara 0 dan ${MAX_KASIR_MENU_STOCK}.`);
    return;
  }

  applying.value = true;
  try {
    const { error } = await supabase.rpc("manage_barista_menu_availability", {
      p_product_id: product.id,
      p_action: "set_stock",
      p_stock: stock
    });
    if (error) throw error;
    const groupName = recipeKey(product.variant_group_name);
    const affectedProducts = groupName
      ? kasirProducts.value.filter(item =>
          item.recipe_area === product.recipe_area &&
          recipeKey(item.variant_group_name) === groupName
        )
      : [product];
    for (const item of affectedProducts) {
      item.menu_stock_limit = stock;
      item.menu_stock_remaining = stock;
      item.is_sold_out = false;
      item.variant_group_is_sold_out = false;
      kasirStockDrafts.value[String(item.id)] = "";
    }
    setStatus(
      stock === 0
        ? `Stok ${recipe.name} diatur unlimited.`
        : `Stok ${recipe.name} diatur menjadi ${stock}.`,
      "good"
    );
  } catch (error) {
    reportError(error, `Gagal mengatur stok ${recipe.name}: `);
  } finally {
    applying.value = false;
    refreshKasirProductsIfNeeded();
  }
}

async function saveVariantMenuStock(recipe) {
  const product = kasirProductForRecipe(recipe);
  if (!canManageMenuAvailability() || !product?.variant_group_name || applying.value || !supabase) return;
  const stock = parseKasirVariantStockDraft(product);
  if (stock === null) {
    reportError(`Stok varian ${recipe.name} harus berupa bilangan bulat antara 0 dan ${MAX_KASIR_MENU_STOCK}.`);
    return;
  }

  applying.value = true;
  try {
    const { error } = await supabase.rpc("manage_barista_menu_availability", {
      p_product_id: product.id,
      p_action: "set_variant_stock",
      p_stock: stock
    });
    if (error) throw error;
    product.variant_stock_limit = stock;
    product.variant_stock_remaining = stock;
    product.is_sold_out = false;
    product.variant_group_is_sold_out = false;
    kasirVariantStockDrafts.value[String(product.id)] = "";
    setStatus(
      stock === 0
        ? `Batas stok varian ${recipe.name} diatur unlimited.`
        : `Stok varian ${recipe.name} diatur menjadi ${stock}.`,
      "good"
    );
  } catch (error) {
    reportError(error, `Gagal mengatur stok varian ${recipe.name}: `);
  } finally {
    applying.value = false;
    refreshKasirProductsIfNeeded();
  }
}

async function setMenuSoldOut(recipe, soldOut) {
  const product = kasirProductForRecipe(recipe);
  if (!canManageMenuAvailability() || !product || applying.value || !supabase) return;

  applying.value = true;
  try {
    const { error } = await supabase.rpc("manage_barista_menu_availability", {
      p_product_id: product.id,
      p_action: soldOut ? "sold_out" : "cancel_sold_out"
    });
    if (error) throw error;
    product.is_sold_out = soldOut;
    const hasSharedStock = Boolean(product.variant_group_name);
    if (!soldOut) kasirStockDrafts.value[String(product.id)] = "";
    setStatus(
      soldOut
        ? `${recipe.name} ditandai Sold Out di Kasir.`
        : hasSharedStock
          ? `${recipe.name} tersedia kembali; stok bersama tetap sama.`
          : `${recipe.name} tersedia kembali dengan stok unlimited.`,
      "good"
    );
  } catch (error) {
    reportError(
      error,
      soldOut
        ? `Gagal menandai ${recipe.name} Sold Out: `
        : `Gagal membatalkan Sold Out ${recipe.name}: `
    );
  } finally {
    applying.value = false;
    refreshKasirProductsIfNeeded();
  }
}

async function setVariantGroupSoldOut(recipe, soldOut) {
  const product = kasirProductForRecipe(recipe);
  if (!canManageMenuAvailability() || !product?.variant_group_name || applying.value || !supabase) return;
  const groupName = recipeKey(product.variant_group_name);

  applying.value = true;
  try {
    const { error } = await supabase.rpc("manage_barista_menu_availability", {
      p_product_id: product.id,
      p_action: soldOut ? "group_sold_out" : "group_cancel_sold_out"
    });
    if (error) throw error;
    for (const item of kasirProducts.value) {
      if (
        item.recipe_area === product.recipe_area &&
        recipeKey(item.variant_group_name) === groupName
      ) {
        item.variant_group_is_sold_out = soldOut;
      }
    }
    setStatus(
      soldOut
        ? `Semua varian dalam grup ${product.variant_group_name} ditandai Sold Out.`
        : `Sold Out grup ${product.variant_group_name} dibatalkan; status tiap varian dan stok tetap.`,
      "good"
    );
  } catch (error) {
    reportError(error, "Gagal mengatur Sold Out grup: ");
  } finally {
    applying.value = false;
    refreshKasirProductsIfNeeded();
  }
}

function onRecipeMenuImageFileChange(recipe, event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = "";
  if (file) void uploadBaristaMenuImage(recipe, file);
}

function onRecipeMenuImageDragOver(recipe) {
  if (!applying.value) {
    draggedRecipeImageProductId.value = String(kasirProductForRecipe(recipe)?.id || "");
  }
}

function onRecipeMenuImageDragLeave(recipe, event) {
  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
  const productId = String(kasirProductForRecipe(recipe)?.id || "");
  if (draggedRecipeImageProductId.value === productId) draggedRecipeImageProductId.value = "";
}

function onRecipeMenuImageDrop(recipe, event) {
  draggedRecipeImageProductId.value = "";
  if (applying.value) return;
  const file = event.dataTransfer?.files?.[0];
  if (file) void uploadBaristaMenuImage(recipe, file);
}

function onBundleImageFileChange(bundle, event) {
  const input = event.target;
  const file = input.files?.[0];
  input.value = "";
  if (file) void uploadBundleImage(bundle, file);
}

function onBundleImageDragOver(bundle) {
  if (!applying.value) draggedRecipeImageProductId.value = String(bundle.id);
}

function onBundleImageDragLeave(bundle, event) {
  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
  if (draggedRecipeImageProductId.value === String(bundle.id)) {
    draggedRecipeImageProductId.value = "";
  }
}

function onBundleImageDrop(bundle, event) {
  draggedRecipeImageProductId.value = "";
  if (applying.value) return;
  const file = event.dataTransfer?.files?.[0];
  if (file) void uploadBundleImage(bundle, file);
}

async function uploadBaristaMenuImage(recipe, file) {
  await uploadKasirMenuProductImage(kasirProductForRecipe(recipe), recipe.name, file);
}

async function uploadBundleImage(bundle, file) {
  await uploadKasirMenuProductImage(bundle, bundle.name, file);
}

async function uploadKasirMenuProductImage(product, productName, file) {
  if (!file) return;

  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
    reportError("Format gambar harus JPG, PNG, atau WebP.");
    return;
  }
  if (file.size <= 0 || file.size > MAX_KASIR_MENU_IMAGE_SIZE) {
    reportError("Ukuran gambar harus lebih dari 0 dan maksimal 10 MB.");
    return;
  }

  if (!isAdmin() || !props.recipeImageUploadsEnabled || !product || applying.value || !supabase) return;

  const imageArea = String(product.recipe_area || "");
  if (!["barista", "kitchen"].includes(imageArea)) {
    reportError(`Area gambar menu ${productName} tidak valid.`);
    return;
  }
  const imagePath = `${imageArea}/${product.id}/${crypto.randomUUID()}.webp`;
  const previousImagePath = String(product.image_url || "");
  let uploaded = false;
  applying.value = true;
  try {
    const compressedImage = await compressRecipeMenuImage(file);
    const storage = supabase.storage.from(KASIR_MENU_IMAGE_BUCKET);
    const { error: uploadError } = await storage.upload(imagePath, compressedImage, {
      cacheControl: "3600",
      contentType: "image/webp",
      upsert: false
    });
    if (uploadError) {
      const message = describeError(uploadError);
      if (message.toLowerCase().includes("row-level security")) {
        throw new Error(
          `${message} Pastikan policy bucket kasir-menu-images dari supabase_setup.sql versi terbaru sudah diterapkan.`
        );
      }
      throw uploadError;
    }
    uploaded = true;

    const { error: saveError } = await supabase.rpc("update_barista_menu_image", {
      p_product_id: product.id,
      p_image_path: imagePath
    });
    if (saveError) {
      const { error: cleanupError } = await storage.remove([imagePath]);
      uploaded = false;
      if (cleanupError) {
        throw new Error(
          `${describeError(saveError)} Gagal membersihkan file sementara ${imagePath}: ${describeError(cleanupError)}`
        );
      }
      throw saveError;
    }

    uploaded = false;
    product.image_url = imagePath;
    let status = `Gambar ${productName} berhasil disimpan sebagai WebP (${Math.round(compressedImage.size / 1024)} KB).`;
    let statusType = "good";
    if (previousImagePath.startsWith(`${imageArea}/${product.id}/`) &&
        previousImagePath !== imagePath) {
      const { error: removeError } = await storage.remove([previousImagePath]);
      if (removeError) {
        status = `Gambar baru ${productName} tersimpan, tetapi gambar lama gagal dihapus: ${describeError(removeError)}`;
        statusType = "warn";
      }
    }
    setStatus(status, statusType);
  } catch (error) {
    let message = describeError(error);
    if (uploaded) {
      const { error: cleanupError } = await supabase.storage
        .from(KASIR_MENU_IMAGE_BUCKET)
        .remove([imagePath]);
      if (cleanupError) {
        message += ` Gagal membersihkan file sementara ${imagePath}: ${describeError(cleanupError)}`;
      }
    }
    reportError(message, `Gagal mengunggah gambar ${productName}: `);
  } finally {
    applying.value = false;
    refreshKasirProductsIfNeeded();
  }
}

async function saveKasirProductPrice(recipe) {
  const product = kasirProductForRecipe(recipe);
  if (!isAdmin() || !product || applying.value || !supabase) return;
  const price = parseKasirPriceDraft(product);
  if (price === null) {
    reportError("Harga harus berupa angka antara 0 dan 9.999.999.999,99.");
    return;
  }

  applying.value = true;
  try {
    const { error } = await supabase.rpc("update_kasir_product_price", {
      p_product_id: product.id,
      p_price: price
    });
    if (error) throw error;
    product.price = Math.round(price * 100) / 100;
    kasirPriceDrafts.value[String(product.id)] = String(product.price);
    setStatus(`Harga ${recipe.name} berhasil disinkronkan ke Kasir.`, "good");
  } catch (error) {
    reportError(error, "Gagal menyimpan harga produk: ");
  } finally {
    applying.value = false;
    refreshKasirProductsIfNeeded();
  }
}

async function saveAllKasirProductPrices() {
  if (!isAdmin() || applying.value || !supabase) return;
  const productsToSave = changedKasirProducts.value;
  if (!productsToSave.length) return;

  const invalidProducts = productsToSave.filter(product =>
    parseKasirPriceDraft(product) === null
  );
  if (invalidProducts.length) {
    reportError(
      `Periksa harga yang belum valid: ${invalidProducts.map(product => product.name).join(", ")}.`
    );
    return;
  }

  applying.value = true;
  try {
    const results = await Promise.allSettled(productsToSave.map(async product => {
      const price = parseKasirPriceDraft(product);
      const { error } = await supabase.rpc("update_kasir_product_price", {
        p_product_id: product.id,
        p_price: price
      });
      if (error) throw error;
      return { product, price: Math.round(price * 100) / 100 };
    }));

    let savedCount = 0;
    const failures = [];
    results.forEach((result, index) => {
      if (result.status === "fulfilled") {
        const { product, price } = result.value;
        product.price = price;
        kasirPriceDrafts.value[String(product.id)] = String(price);
        savedCount += 1;
      } else {
        failures.push(
          `${productsToSave[index].name}: ${describeError(result.reason)}`
        );
      }
    });

    if (failures.length) {
      reportError(
        `Harga tersimpan sebagian (${savedCount}/${productsToSave.length}). Gagal: ${failures.join("; ")}`
      );
    } else {
      setStatus(`Berhasil menyimpan ${savedCount} harga Kasir.`, "good");
    }
  } finally {
    applying.value = false;
    refreshKasirProductsIfNeeded();
  }
}

function persistRecipeSalesAndOut(date, sales) {
  const previousInventory = localStorage.getItem(TESTING_INVENTORY_KEY);
  const previousSales = localStorage.getItem(RECIPE_SALES_KEY);
  try {
    const result = applyUsageToLocalInventory(date, sales);
    const updatedSales = { ...recipeSalesByDate.value, [date]: sales };
    saveRecipeSales(updatedSales);
    recipeSalesByDate.value = updatedSales;
    return result;
  } catch (error) {
    try {
      restoreLocalStorageValue(TESTING_INVENTORY_KEY, previousInventory);
      restoreLocalStorageValue(RECIPE_SALES_KEY, previousSales);
    } catch (rollbackError) {
      throw new Error(
        `${error.message} Gagal memulihkan data lokal setelah perubahan gagal: ${rollbackError.message}`
      );
    }
    throw error;
  }
}

async function applyRecipeSales(date, sales, confirmWarnings) {
  if (!isTester()) throw new Error("Simulasi resep hanya tersedia untuk akun Testing.");
  const usage = calculateRecipeUsage(sales);
  const issueCount = usage.unmatched.size + usage.unitIssues.size + usage.incomplete.length;
  if (issueCount && confirmWarnings) {
    const accepted = await requestConfirmation(
      `${issueCount} bahan atau takaran belum dapat dihitung dengan aman. Hanya bahan yang cocok akan diterapkan ke draft Out area inventory terkait. Lanjutkan?`,
      { confirmLabel: "Lanjutkan" }
    );
    if (!accepted) return false;
  }

  const result = persistRecipeSalesAndOut(date, sales);
  const warnings = usageWarnings(result.usage);
  const targetArea = [...usage.totals.values()][0]?.area || "barista";
  setStatus(warnings.length
    ? `Penjualan disimpan; Out yang cocok diperbarui otomatis. ${warnings.length} bahan perlu ditinjau.`
    : "Penjualan disimpan dan Out inventory diperbarui otomatis.",
  warnings.length ? "warn" : "good");
  if (result.applied) emit("navigate-inventory", { date, area: targetArea, shift: "Middle" });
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
  const accepted = await requestConfirmation(
    `Terapkan ${Object.keys(counts).length} menu yang cocok dari ${pendingImport.value.fileName} ke draft Out inventory terkait tanggal ${salesDate.value}?\n` +
    "Penjualan menggunakan Total Sold dikurangi Total Refunded. Angka penjualan lokal menggantikan angka resep yang sebelumnya digunakan pada tanggal ini; penghitungan ulang tidak menggandakan Out." +
    (unmatchedCount ? `\n${unmatchedCount} item tanpa resep akan dilewati.` : "") +
    (incompleteCount ? `\n${incompleteCount} bahan atau takaran belum dapat dihitung dan akan dilewati (lihat daftar di preview).` : ""),
    { title: "Konfirmasi penerapan", confirmLabel: "Terapkan" }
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

watch(
  () => props.mode,
  () => {
    pendingImport.value = null;
  }
);

watch(selectedRecipeArea, (recipeArea, previousArea) => {
  if (!isAdmin() || recipeArea === previousArea || props.mode !== "recipes") return;
  category.value = "";
  statusMessage.value = "";
  closeRecipeEditor(true);
  void loadSharedRecipes()
    .then(restoreRecipeEditorDraft)
    .catch(error => reportError(error, "Gagal memuat ulang resep: "));
});

onMounted(async () => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  if ((props.mode === "salesUpload" && !isTester()) ||
      (props.mode === "recipes" && !isTester() && !isSharedRecipeUser())) {
    reportError("Upload Penjualan hanya tersedia untuk Testing; resep bersama tersedia untuk Admin, Barista, Kitchen, dan Testing.");
    return;
  }
  try {
    if (isTester()) {
      recipeSalesByDate.value = readRecipeSales();
      customRecipes.value = readCustomRecipes();
      const database = readLocalInventory();
      const detachedRecords = detachRecipeOutWithoutSales(
        database.records,
        recipeSalesByDate.value
      );
      if (detachedRecords.some((record, index) => record !== database.records[index])) {
        // Older versions reset sales counts on exit but retained their Out contribution.
        database.records = detachedRecords;
        localStorage.setItem(TESTING_INVENTORY_KEY, JSON.stringify(database));
      }
    }
    await Promise.all([
      loadCatalogs(),
      isSharedRecipeUser() || isTester() ? loadSharedRecipes() : Promise.resolve()
    ]);
    restoreRecipeEditorDraft();
    if (isTester()) recipeOverrides.value = readRecipeOverrides();
    if (!recipes.value.length && sharedRecipeArea.value !== "kitchen") {
      setStatus("Data resep tidak tersedia. Pastikan resep awal sudah tersedia.", "warn");
    } else if (isTester()) {
      const activeSales = currentSales.value;
      if (Object.values(activeSales).some(quantity => Number(quantity) > 0)) {
        const result = persistRecipeSalesAndOut(recipeDate.value, activeSales);
        const warnings = usageWarnings(result.usage);
        if (warnings.length) {
          setStatus(`Out resep disinkronkan; ${warnings.length} bahan perlu ditinjau.`, "warn");
        }
      }
    }
  } catch (error) {
    reportError(error, "Gagal memuat data resep atau katalog: ");
  }
});

function onSharedDataUpdated(event) {
  if (event.detail?.table === "inventory_catalog_items") {
    void loadCatalogs().catch(error => reportError(error, "Gagal memuat ulang katalog inventory: "));
  }
  if (["categories", "kasir_menu_groups"].includes(event.detail?.table) && isAdmin()) {
    void loadMenuCategories().catch(error =>
      reportError(error, "Gagal memuat ulang kategori Kasir: ")
    );
  }
  if (event.detail?.table === "barista_recipes_shared" &&
      (isSharedRecipeUser() || isTester())) {
    void loadSharedRecipes().catch(error => reportError(error, "Gagal memuat ulang resep bersama: "));
  }
  if (event.detail?.table === "products" &&
      event.detail?.source !== "bundle-manager" &&
      (isAdmin() || isBarista() || isKitchen())) {
    if (applying.value) {
      refreshKasirProductsAfterApply.value = true;
      return;
    }
    void loadKasirProducts().catch(error => reportError(error, "Gagal memuat ulang harga Kasir: "));
  }
}

onBeforeUnmount(() => {
  if (recipeEditorDraftSaveTimer) clearTimeout(recipeEditorDraftSaveTimer);
  persistRecipeEditorDraft();
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="recipes-sales-page">
    <header class="page-heading">
      <div>
        <p class="eyebrow">
          {{ mode === "salesUpload" ? translate("IMPOR CAFEKU · TESTING") : isTester() ? translate("SIMULASI LOKAL TESTING") : isAdmin() ? translate("KELOLA RESEP & HARGA KASIR") : `${translate("RESEP BERSAMA")} ${sharedRecipeArea === "kitchen" ? "KITCHEN" : "BARISTA"}` }}
        </p>
        <h1>{{ mode === "recipes"
          ? isManagingBundles
            ? translate("Kelola Bundling")
            : isManagingVariantGroups
              ? translate("Kelola Grup Varian")
              : `${translate("Resep")} ${sharedRecipeArea === "kitchen" ? "Kitchen" : "Barista"}`
          : translate("Upload Penjualan") }}</h1>
        <p class="muted">
          {{ mode === "recipes"
            ? isManagingBundles
              ? translate("Buat paket dari menu resep yang sudah ada. Bundling tampil sebagai satu kartu Kasir dan pemakaian bahan mengikuti resep komponennya.")
              : isManagingVariantGroups
                ? translate("Gabungkan menu yang memakai stok dasar yang sama. Resep dan harga tiap menu tetap terpisah.")
                : isTester()
                ? translate("Masukkan jumlah menu terjual untuk menghitung pemakaian bahan resep.")
                : isAdmin()
                  ? `${translate("Kelola menu")} ${sharedRecipeArea === "kitchen" ? "Kitchen" : "Barista"}, ${translate("takaran resep dan harga produk yang langsung digunakan Kasir.")}`
                  : isBarista()
                    ? translate("Atur Sold Out dan stok menu Barista, edit resep area sendiri, dan tambah racikan. Harga dan menu jual tetap dikelola Admin.")
                    : isKitchen()
                      ? translate("Atur stok dan Sold Out menu Kitchen, edit resep area sendiri, dan tambah racikan. Harga dan menu jual tetap dikelola Admin.")
                      : translate("Lihat judul, kategori, dan takaran resep bersama.")
            : translate("Impor Excel CafeKu, cocokkan menu dengan resep, lalu hitung pemakaian bahan.") }}
        </p>
      </div>
      <div v-if="mode === 'recipes'" class="recipe-header-actions">
        <button
          v-if="isManagingBundles"
          class="secondary-button"
          type="button"
          :disabled="applying"
          @click="closeBundleManager"
        >
          {{ translate("Kembali ke Resep") }}
        </button>
        <button
          v-else-if="isManagingVariantGroups"
          class="secondary-button"
          type="button"
          :disabled="applying"
          @click="closeVariantGroupManager"
        >
          {{ translate("Kembali ke Resep") }}
        </button>
        <button
          v-else-if="!isManagingBundles && canManageVariantGroups()"
          class="secondary-button"
          type="button"
          :disabled="applying"
          @click="openVariantGroupManager"
        >
          <Layers3 aria-hidden="true" />
          {{ translate("Kelola Grup Varian") }}
        </button>
        <button
          v-if="!isManagingBundles && !isManagingVariantGroups && isAdmin()"
          class="secondary-button"
          type="button"
          :disabled="applying"
          @click="openBundleManager"
        >
          <PackagePlus aria-hidden="true" />
          {{ translate("Kelola Bundling") }}
        </button>
        <button
          v-if="!isManagingBundles && !isManagingVariantGroups && (isAdmin() || isTester() || canCreateSharedPrepRecipe(props.role))"
          class="secondary-button"
          type="button"
          :disabled="applying"
          @click="startCreatingRecipe"
        >
          <Plus aria-hidden="true" />
          {{ translate(canCreateSharedPrepRecipe(props.role) ? "Tambah Racikan" : "Tambah Menu / Racikan") }}
        </button>
        <button
          v-if="!isManagingBundles && !isManagingVariantGroups && isAdmin()"
          class="primary-button"
          type="button"
          :disabled="applying || !changedKasirProducts.length"
          @click="saveAllKasirProductPrices"
        >
          <Save aria-hidden="true" />
          {{ translate("Simpan semua perubahan") }}
          <span v-if="changedKasirProducts.length">({{ changedKasirProducts.length }})</span>
        </button>
        <button
          v-if="!isManagingBundles && !isManagingVariantGroups && isTester()"
          class="secondary-button"
          type="button"
          :disabled="!recipeSaleCount || applying"
          :title="translate('Reset jumlah terjual pada tanggal simulasi yang dipilih')"
          @click="resetRecipeSales"
        >
          {{ translate("Reset Terjual") }}
        </button>
        <button
          v-if="!isManagingBundles && !isManagingVariantGroups && isTester()"
          class="secondary-button"
          type="button"
          :disabled="!recipes.length || applying"
          @click="incrementAllRecipes"
        >
          {{ translate("+1 Semua Menu") }}
        </button>
      </div>
    </header>

    <p v-if="statusMessage && statusType !== 'error'" class="notice" :class="statusType" role="status">{{ translate(statusMessage) }}</p>

    <template v-if="mode === 'recipes'">
      <section v-if="isManagingBundles" class="variant-groups-page bundle-management-page">
        <section class="card variant-group-create-card">
          <header class="variant-groups-heading">
            <div>
              <h2>{{ translate("Paket Bundling") }}</h2>
              <p class="muted">
                {{ translate("Pilih kelompok Kasir, tentukan nama dan harga paket, lalu pilih minimal dua menu resep tanpa pilihan bahan Kasir.") }}
              </p>
            </div>
            <button
              v-if="!isEditingBundle"
              class="primary-button"
              type="button"
              :disabled="applying || !menuGroups.length"
              @click="startCreatingBundle"
            >
              {{ translate("Buat Bundling") }}
            </button>
          </header>
          <p v-if="!menuGroups.length" class="notice warning">
            {{ translate("Tambahkan kelompok menu terlebih dahulu di Kelola Kategori.") }}
          </p>
        </section>

        <section class="card variant-group-list-card">
          <div class="variant-groups-heading">
            <h2>{{ translate("Daftar Bundling") }}</h2>
            <span>{{ bundles.length }} {{ translate("paket") }}</span>
          </div>
          <p v-if="!bundles.length" class="muted">{{ translate("Belum ada bundling.") }}</p>
          <div v-else class="variant-group-list">
            <article v-for="bundle in bundles" :key="bundle.id" class="variant-group-entry">
              <header class="variant-group-entry-heading">
                <div class="variant-group-entry-main">
                  <h3>{{ bundle.name }}</h3>
                  <small>{{ bundle.menu_group }} · {{ formatRupiah(bundle.price) }}</small>
                  <small>
                    {{ (bundle.bundle_components || []).map(component => bundleRecipeName(component.recipe_id)).join(" + ") }}
                  </small>
                </div>
                <div class="variant-group-entry-actions">
                  <button class="secondary-button" type="button" :disabled="applying" @click="startEditingBundle(bundle)">
                    {{ translate("Edit") }}
                  </button>
                  <button class="archive-recipe-button" type="button" :disabled="applying" @click="deleteBundle(bundle)">
                    {{ translate("Hapus permanen") }}
                  </button>
                </div>
              </header>
              <div class="bundle-product-controls">
                <img
                  v-if="bundle.image_url"
                  class="recipe-image-preview"
                  :src="getKasirProductImageUrl(bundle.image_url)"
                  :alt="bundle.name"
                />
                <div v-if="isAdmin() && props.recipeImageUploadsEnabled" class="recipe-image-upload-group">
                  <label
                    class="secondary-button recipe-image-upload"
                    :class="{ 'is-drag-over': draggedRecipeImageProductId === String(bundle.id) }"
                    @dragenter.prevent="onBundleImageDragOver(bundle)"
                    @dragover.prevent="onBundleImageDragOver(bundle)"
                    @dragleave.prevent="onBundleImageDragLeave(bundle, $event)"
                    @drop.prevent="onBundleImageDrop(bundle, $event)"
                  >
                    <span>{{ translate(bundle.image_url ? "Ganti Gambar" : "Unggah Gambar") }}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      :aria-label="`${translate('Unggah gambar')} ${bundle.name}`"
                      :disabled="applying"
                      @change="onBundleImageFileChange(bundle, $event)"
                    />
                  </label>
                  <small class="recipe-image-limit">
                    {{ translate("Maks. 250 KB setelah kompresi.") }} {{ translate("atau jatuhkan gambar ke tombol.") }}
                  </small>
                </div>
                <button
                  v-if="isAdmin() && bundle.image_url"
                  class="recipe-image-delete"
                  type="button"
                  :disabled="applying"
                  @click="removeBundleImage(bundle)"
                >
                  {{ translate("Hapus Gambar") }}
                </button>
              </div>
            </article>
          </div>
        </section>

        <Transition name="variant-group-modal">
          <div v-if="isEditingBundle" class="variant-group-modal-backdrop" @click.self="!applying && (isEditingBundle = false)">
            <section
              class="card variant-group-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="bundle-editor-title"
            >
              <header class="variant-group-dialog-heading">
                <div>
                  <h2 id="bundle-editor-title">
                    {{ translate(editingBundleId ? "Edit Bundling" : "Buat Bundling") }}
                  </h2>
                  <p class="muted">{{ translate("Bundling menggunakan resep menu yang sudah ada.") }}</p>
                </div>
                <button class="variant-group-close" type="button" :disabled="applying" @click="isEditingBundle = false">×</button>
              </header>
              <form class="variant-group-form" @submit.prevent="saveBundle">
                <label>
                  {{ translate("Nama bundling") }}
                  <input v-model="bundleDraft.name" maxlength="80" required :disabled="applying" />
                </label>
                <div class="bundle-form-row">
                  <label>
                    {{ translate("Kelompok Kasir") }}
                    <select v-model="bundleDraft.menu_group" required :disabled="applying">
                      <option v-for="group in menuGroups" :key="group" :value="group">{{ translate(group) }}</option>
                    </select>
                  </label>
                  <label>
                    {{ translate("Harga paket") }}
                    <input
                      v-model="bundleDraft.price"
                      type="number"
                      min="0.01"
                      :max="MAX_KASIR_PRICE"
                      step="0.01"
                      required
                      :disabled="applying"
                    />
                  </label>
                </div>
                <fieldset class="bundle-recipe-picker">
                  <legend>{{ translate("Pilih isi paket") }} ({{ bundleDraft.recipe_ids.length }}/20)</legend>
                  <label class="bundle-recipe-search">
                    {{ translate("Cari nama menu") }}
                    <input
                      v-model="bundleRecipeSearch"
                      type="search"
                      :aria-label="translate('Cari nama menu')"
                      :placeholder="translate('Cari menu...')"
                      :disabled="applying"
                    />
                  </label>
                  <div v-if="visibleBundleRecipes.length" class="bundle-recipe-list">
                    <label v-for="recipe in visibleBundleRecipes" :key="recipe.id" class="variant-group-menu-option">
                      <input
                        v-model="bundleDraft.recipe_ids"
                        type="checkbox"
                        :value="recipe.id"
                        :disabled="applying || (!bundleDraft.recipe_ids.includes(recipe.id) && bundleDraft.recipe_ids.length >= 20)"
                      />
                      <span>
                        <strong>{{ recipe.name }}</strong>
                        <small>{{ recipe.recipe_area === "kitchen" ? "Kitchen" : "Barista" }} · {{ recipe.category || translate("Tanpa subkategori") }}</small>
                      </span>
                    </label>
                  </div>
                  <p v-else-if="bundleRecipes.length" class="muted">
                    {{ translate("Tidak ada menu yang cocok.") }}
                  </p>
                  <p v-if="!bundleRecipes.length" class="muted">
                    {{ translate("Belum ada menu resep tetap yang bisa dipilih.") }}
                  </p>
                  <p v-if="hasMissingBundleRecipes" class="notice warning">
                    {{ translate("Ada menu bundling yang sudah tidak tersedia. Pilih menu pengganti sebelum menyimpan.") }}
                  </p>
                  <p v-if="bundleDraft.recipe_ids.length < 2" class="muted">
                    {{ translate("Pilih minimal dua menu.") }}
                  </p>
                </fieldset>
                <p v-if="recipeEditError" class="notice error" role="alert">{{ translate(recipeEditError) }}</p>
                <div class="variant-group-form-actions">
                  <button class="secondary-button" type="button" :disabled="applying" @click="isEditingBundle = false">
                    {{ translate("Batal") }}
                  </button>
                  <button class="primary-button" type="submit" :disabled="applying || hasMissingBundleRecipes">
                    {{ applying ? translate("Menyimpan...") : translate("Simpan Bundling") }}
                  </button>
                </div>
              </form>
            </section>
          </div>
        </Transition>
      </section>
      <section v-else-if="isManagingVariantGroups" class="variant-groups-page">
        <section class="card variant-group-create-card">
          <header class="variant-groups-heading">
            <div>
              <h2>{{ translate("Grup varian") }} · {{ sharedRecipeArea === "kitchen" ? "Kitchen" : "Barista" }}</h2>
              <p class="muted">{{ translate("Satu menu hanya dapat menjadi anggota satu grup. Pilih menu dengan kelompok yang sama.") }}</p>
            </div>
            <button
              v-if="!isEditingVariantGroup"
              class="primary-button"
              type="button"
              :disabled="applying"
              @click="editVariantGroup()"
            >
              {{ translate("Tambah grup varian") }}
            </button>
          </header>

        </section>

        <section class="card variant-group-list-card">
          <div class="variant-groups-heading">
            <h2>{{ translate("Daftar grup varian") }}</h2>
            <span>{{ variantGroups.length }} {{ translate("grup") }}</span>
          </div>
          <p v-if="!variantGroups.length" class="muted">{{ translate("Belum ada grup varian. Tambahkan grup dan pilih minimal dua menu.") }}</p>
          <div v-else class="variant-group-list">
            <article v-for="group in variantGroups" :key="recipeKey(group.name)" class="variant-group-entry">
              <header class="variant-group-entry-heading">
                <div class="variant-group-entry-main">
                  <div class="variant-group-entry-title">
                    <h3>{{ group.name }}</h3>
                  </div>
                  <div v-if="kasirProductForRecipe(group.recipes[0])" class="variant-group-entry-shared-controls">
                    <input
                      v-model="kasirStockDrafts[String(kasirProductForRecipe(group.recipes[0]).id)]"
                      type="number"
                      min="0"
                      :max="MAX_KASIR_MENU_STOCK"
                      step="1"
                      :aria-label="`${translate('Atur stok')} ${group.name}`"
                      :placeholder="translate('Kosong/0 = unlimited')"
                      :disabled="applying"
                    />
                    <button class="secondary-button" type="button" :disabled="applying" @click="saveMenuStock(group.recipes[0])">
                      {{ translate("Atur Stok") }}
                    </button>
                    <button
                      :class="kasirProductForRecipe(group.recipes[0]).variant_group_is_sold_out ? 'secondary-button' : 'sold-out-button'"
                      type="button"
                      :disabled="applying"
                      @click="setVariantGroupSoldOut(group.recipes[0], !kasirProductForRecipe(group.recipes[0]).variant_group_is_sold_out)"
                    >
                      {{ translate(kasirProductForRecipe(group.recipes[0]).variant_group_is_sold_out
                        ? "Batalkan Sold Out stok bersama"
                        : "Sold Out stok bersama") }}
                    </button>
                  </div>
                </div>
                <div class="variant-group-entry-actions">
                  <button
                    class="variant-group-toggle"
                    type="button"
                    :aria-label="`${translate(isVariantGroupExpanded(group) ? 'Sembunyikan menu grup' : 'Tampilkan menu grup')} ${group.name}`"
                    :aria-expanded="isVariantGroupExpanded(group)"
                    :aria-controls="variantGroupPanelId(group)"
                    @click="toggleVariantGroup(group)"
                  >
                    <span aria-hidden="true" :class="{ expanded: isVariantGroupExpanded(group) }"></span>
                  </button>
                  <button class="secondary-button" type="button" :disabled="applying" @click="editVariantGroup(group)">
                    {{ translate("Edit") }}
                  </button>
                  <button class="archive-recipe-button" type="button" :disabled="applying" @click="deleteVariantGroup(group)">
                    {{ translate("Hapus grup") }}
                  </button>
                </div>
              </header>
              <Transition name="variant-group-details">
                <div
                  v-if="isVariantGroupExpanded(group)"
                  :id="variantGroupPanelId(group)"
                  class="variant-group-details"
                >
                  <div class="variant-group-details-inner">
                      <div class="variant-group-variants">
                        <article v-for="recipe in group.recipes" :key="recipe.id" class="variant-group-variant">
                          <div>
                            <strong>{{ recipe.name }}</strong>
                            <small>{{ recipe.category || translate("Tanpa subkategori") }}</small>
                          </div>
                          <div v-if="kasirProductForRecipe(recipe)" class="variant-group-variant-availability">
                    <small>
                      {{ kasirProductForRecipe(recipe).variant_group_is_sold_out
                        ? translate("Stok bersama Sold Out")
                        : kasirProductForRecipe(recipe).is_sold_out
                        ? translate("Sold Out")
                        : kasirProductForRecipe(recipe).variant_stock_limit > 0 &&
                            kasirProductForRecipe(recipe).variant_stock_remaining <= 0
                          ? translate("Stok varian habis")
                          : kasirProductForRecipe(recipe).menu_stock_limit > 0 &&
                            kasirProductForRecipe(recipe).menu_stock_remaining <= 0
                          ? translate("Stok bersama habis")
                          : translate("Tersedia") }}
                    </small>
                    <small>
                      {{ kasirProductForRecipe(recipe).variant_stock_limit > 0
                        ? `${translate("Stok varian")}: ${kasirProductForRecipe(recipe).variant_stock_remaining} ${translate("dari")} ${kasirProductForRecipe(recipe).variant_stock_limit}`
                        : translate("Stok varian unlimited") }}
                    </small>
                    <input
                      v-model="kasirVariantStockDrafts[String(kasirProductForRecipe(recipe).id)]"
                      type="number"
                      min="0"
                      :max="MAX_KASIR_MENU_STOCK"
                      step="1"
                      :aria-label="`${translate('Atur stok varian')} ${recipe.name}`"
                      :placeholder="translate('Kosong/0 = unlimited')"
                      :disabled="applying"
                    />
                    <button
                      class="secondary-button"
                      type="button"
                      :disabled="applying"
                      @click="saveVariantMenuStock(recipe)"
                    >
                      {{ translate("Atur Stok Varian") }}
                    </button>
                    <button
                      :class="kasirProductForRecipe(recipe).is_sold_out ? 'secondary-button' : 'sold-out-button'"
                      type="button"
                      :disabled="applying"
                      @click="setMenuSoldOut(recipe, !kasirProductForRecipe(recipe).is_sold_out)"
                    >
                      {{ translate(kasirProductForRecipe(recipe).is_sold_out ? "Cancel Sold Out" : "Sold Out") }}
                    </button>
                        </div>
                      </article>
                    </div>
                    <div v-if="kasirProductForRecipe(group.recipes[0])" class="variant-group-stock-summary">
                      <strong>{{ translate("Stok bersama") }}</strong>
                      <small>
                        {{ kasirProductForRecipe(group.recipes[0]).menu_stock_limit > 0
                          ? `${translate("Sisa")} ${kasirProductForRecipe(group.recipes[0]).menu_stock_remaining} ${translate("dari")} ${kasirProductForRecipe(group.recipes[0]).menu_stock_limit}`
                          : translate("Stok unlimited") }}
                      </small>
                      <small>{{ kasirProductForRecipe(group.recipes[0]).variant_group_is_sold_out
                        ? translate("Stok bersama Sold Out untuk semua varian.")
                        : translate("Sold Out bisa diatur per varian atau seluruh grup.") }}</small>
                    </div>
                  </div>
                </div>
              </Transition>
            </article>
          </div>
        </section>
        <Transition name="variant-group-modal">
          <div
            v-if="isEditingVariantGroup"
            class="variant-group-modal-backdrop"
            @click.self="closeVariantGroupEditor"
          >
            <section
              class="card variant-group-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="variant-group-editor-title"
            >
              <header class="variant-group-dialog-heading">
                <div>
                  <h2 id="variant-group-editor-title">
                    {{ translate(variantGroupOldName ? "Edit grup varian" : "Tambah grup varian") }}
                  </h2>
                  <p class="muted">
                    {{ translate("Pilih minimal dua menu dari kelompok yang sama.") }}
                  </p>
                </div>
                <button
                  class="secondary-button"
                  type="button"
                  :aria-label="translate('Tutup')"
                  :disabled="applying"
                  @click="closeVariantGroupEditor"
                >
                  {{ translate("Tutup") }}
                </button>
              </header>
              <form class="variant-group-form" @submit.prevent="saveVariantGroup">
                <label>
                  {{ translate("Nama grup") }}
                  <input
                    v-model="variantGroupNameDraft"
                    maxlength="80"
                    :placeholder="translate('Contoh: Cheese Roll Stick')"
                    :disabled="applying"
                    required
                  />
                </label>
                <label>
                  {{ translate("Cari menu untuk dimasukkan") }}
                  <input
                    v-model="variantGroupSearch"
                    type="search"
                    :placeholder="translate('Nama menu')"
                    :disabled="applying"
                  />
                </label>
                <p class="muted">
                  {{ selectedVariantRecipeIds.length }} {{ translate("menu dipilih") }}.
                  {{ translate("Semua menu dalam grup harus berada pada kelompok Makanan atau Minuman yang sama.") }}
                </p>
                <div v-if="variantGroupMenuChoices.length" class="variant-group-menu-list">
                  <label
                    v-for="recipe in variantGroupMenuChoices"
                    :key="recipe.id"
                    class="variant-group-menu-option"
                    :class="{ disabled: isVariantMenuDisabled(recipe) }"
                  >
                    <input
                      v-model="selectedVariantRecipeIds"
                      type="checkbox"
                      :value="recipe.id"
                      :disabled="applying || isVariantMenuDisabled(recipe)"
                    />
                    <span>
                      <strong>{{ recipe.name }}</strong>
                      <small>{{ recipe.menu_group }} · {{ recipe.category || translate("Tanpa subkategori") }}</small>
                    </span>
                    <small
                      v-if="recipe.variant_group_name && recipeKey(recipe.variant_group_name) !== recipeKey(variantGroupOldName)"
                      class="variant-group-owner"
                    >
                      {{ translate("Sudah masuk grup:") }} {{ recipe.variant_group_name }}
                    </small>
                  </label>
                </div>
                <p v-else class="muted">{{ translate("Tidak ada menu yang cocok.") }}</p>
                <div class="variant-group-form-actions">
                  <button class="secondary-button" type="button" :disabled="applying" @click="closeVariantGroupEditor">
                    {{ translate("Batal") }}
                  </button>
                  <button class="primary-button" type="submit" :disabled="applying || selectedVariantRecipeIds.length < 2">
                    {{ applying ? translate("Menyimpan...") : translate("Simpan grup") }}
                  </button>
                </div>
              </form>
            </section>
          </div>
        </Transition>
      </section>

      <template v-else>
      <section v-if="isAdmin() && duplicateSharedRecipes.length" class="notice warning duplicate-recipes">
        <div>
          <strong>{{ translate("Ada resep dengan judul duplikat") }}</strong>
          <p>{{ translate("Duplikat membuat checkout membingungkan. Hapus versi yang tidak dipakai.") }}</p>
        </div>
        <ul>
          <li v-for="recipe in duplicateSharedRecipes" :key="recipe.id">
            <div>
              <strong>{{ recipe.name }}</strong>
              <small>{{ recipe.category || "-" }} · {{ recipe.ingredients.map(entry => entry?.type === "component"
                ? `${entry.name} ${entry.amount} ${entry.unit}`
                : entry?.type === "choice"
                  ? `${entry.name}: ${entry.options.map(option => option.name).join(" / ")}`
                  : `${entry[0]} ${entry[1] ?? ""} ${entry[2] || ""}`.trim()).join(", ") }}</small>
            </div>
            <button
              class="archive-recipe-button"
              type="button"
              :disabled="applying || !canArchiveRecipe(recipe)"
              @click="archiveSharedRecipe(recipe)"
            >
              {{ applying ? translate("Memproses...") : translate("Hapus duplikat") }}
            </button>
          </li>
        </ul>
      </section>
      <p v-if="isAdmin() && !props.recipeImageUploadsEnabled" class="notice warning">
        {{ translate("Unggah gambar resep saat ini tidak tersedia untuk outlet ini. Gambar yang sudah ada tetap tampil dan dapat dihapus.") }}
      </p>
      <div class="toolbar card" :class="{ 'toolbar-barista': isSharedRecipeUser(), 'toolbar-admin': isAdmin() }">
        <label v-if="isTester()">
          {{ translate("Tanggal simulasi") }}
          <input v-model="recipeDate" type="date" />
        </label>
        <label v-if="isAdmin()">
          {{ translate("Area resep") }}
          <select v-model="selectedRecipeArea" :disabled="applying">
            <option value="barista">Barista</option>
            <option value="kitchen">Kitchen</option>
          </select>
        </label>
        <label>
          {{ translate("Kategori") }}
          <select v-model="category">
            <option value="">{{ translate("Semua kategori") }}</option>
            <option
              v-if="categories.some(name => !name)"
              :value="UNCATEGORIZED_FILTER"
            >
              -
            </option>
            <option v-for="name in categories.filter(Boolean)" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <label class="search-field">
          {{ translate("Cari menu") }}
          <span class="recipe-search-control">
            <Search aria-hidden="true" />
            <input v-model="search" type="search" :placeholder="translate('Nama menu')" />
          </span>
        </label>
        <div v-if="isTester()" class="sale-total"><strong>{{ recipeSaleCount }}</strong><span>{{ translate("porsi") }}</span></div>
      </div>
      <p class="muted recipe-count" role="status" aria-live="polite">
        {{ visibleMenuCount }} {{ translate("menu ditampilkan") }}
        <span v-if="category">
          · {{ translate("Kategori") }}:
          {{ category === UNCATEGORIZED_FILTER ? translate("Tanpa kategori") : category }}
        </span>
      </p>

      <div
        v-if="!editingRecipe && !isCreatingRecipe && !modifierEditorRecipe"
        class="recipe-menu-list"
        :class="{
          'recipe-menu-list--staff': !isAdmin() && canManageMenuAvailability(),
          'recipe-menu-list--tester': isTester()
        }"
      >
        <article
          v-for="recipe in visibleRecipes"
          :key="recipe.id"
          class="recipe-menu-card"
          :aria-label="recipe.name"
        >
          <div class="recipe-menu-overview">
            <div class="recipe-menu-product">
              <div class="recipe-menu-avatar">
                <img
                  v-if="kasirProductForRecipe(recipe)?.image_url"
                  :src="getKasirProductImageUrl(kasirProductForRecipe(recipe).image_url)"
                  alt=""
                />
                <span v-else>{{ recipeInitials(recipe.name) }}</span>
              </div>
              <div class="recipe-menu-name">
                <h3>{{ recipe.name }}</h3>
                <span class="recipe-menu-category">
                  {{ recipe.is_prep_recipe ? translate("Racikan") : recipe.category || "-" }}
                </span>
                <small v-if="recipe.is_prep_recipe" class="recipe-type-label">
                  {{ translate("hasil") }} {{ recipe.yield_quantity }} {{ recipe.yield_unit }}
                </small>
              </div>
            </div>
            <section class="recipe-menu-ingredients">
              <h4>{{ translate("Takaran resep per menu") }}</h4>
              <div class="recipe-ingredient-tags">
                  <span v-if="recipe.is_prep_recipe && !recipe.ingredients.length" class="muted">{{ translate("Belum ada bahan racikan") }}</span>
                  <span v-else-if="!recipe.is_prep_recipe && !recipe.ingredients.length" class="muted">{{ translate("Tidak menggunakan bahan inventory") }}</span>
                  <span v-for="(entry, index) in recipe.ingredients" :key="`${recipe.id}-${index}`" class="recipe-ingredient-tag">
                    <template v-if="entry?.type === 'choice'">
                      {{ entry.name }}:
                      <span v-for="(option, optionIndex) in entry.options" :key="option.id">
                        {{ optionIndex ? " / " : "" }}{{ option.name }} {{ option.amount }} {{ option.unit }}
                      </span>
                      <small class="ingredient-area">· {{ translate("pilihan Kasir") }}</small>
                    </template>
                    <template v-if="entry?.type === 'component'">
                      {{ entry.name }}: {{ entry.amount }} {{ entry.unit }} · {{ translate("racikan") }}
                    </template>
                    <template v-else-if="entry?.type !== 'choice'">
                      {{ entry[0] }}:
                      <span v-if="Number.isFinite(entry[1]) && entry[2]">{{ entry[1] }} {{ entry[2] }}</span>
                      <span v-else class="pill">{{ Number.isFinite(entry[1]) ? `${entry[1]} ` : "" }}{{ ingredientNote(entry[3], entry[4]) }}</span>
                      <small class="ingredient-area">· {{ ingredientAreaLabel(entry[0], entry[3]) }}</small>
                    </template>
                  </span>
              </div>
            </section>
          </div>
          <section v-if="isTester()" class="recipe-menu-section recipe-menu-sales">
            <h4>{{ translate("Terjual") }}</h4>
                  <div class="quantity-control" role="group" :aria-label="`${translate('Porsi terjual')} ${recipe.name}`">
                    <button
                      type="button"
                      :aria-label="`${translate('Kurangi')} ${recipe.name} ${translate('terjual')}`"
                      :disabled="applying || !(Number(currentSales[recipe.id]) > 0)"
                      @click="updateRecipeQuantity(recipe.id, -1)"
                    >&minus;</button>
                    <output aria-live="polite">{{ currentSales[recipe.id] || 0 }}</output>
                    <button
                      type="button"
                      :aria-label="`${translate('Tambah')} ${recipe.name} ${translate('terjual')}`"
                      :disabled="applying"
                      @click="updateRecipeQuantity(recipe.id, 1)"
                    >+</button>
                  </div>
          </section>
          <section v-if="isAdmin()" class="recipe-menu-section recipe-menu-price">
            <h4>{{ translate("Harga Kasir") }}</h4>
                  <span v-if="recipe.is_prep_recipe" class="muted">{{ translate("Racikan internal") }}</span>
                  <div v-else-if="kasirProductForRecipe(recipe)" class="recipe-price-editor">
                    <span>{{ getOutletCurrencySymbol() }}</span>
                    <input
                      v-model="kasirPriceDrafts[String(kasirProductForRecipe(recipe).id)]"
                      type="number"
                      min="0"
                      :max="MAX_KASIR_PRICE"
                      step="0.01"
                      :aria-label="`${translate('Harga Kasir')} ${recipe.name}`"
                      :disabled="applying"
                    />
                    <button
                      class="secondary-button"
                      type="button"
                      :disabled="applying"
                      @click="saveKasirProductPrice(recipe)"
                    >{{ translate("Simpan") }}</button>
                  </div>
                  <span v-else class="muted">{{ translate("Produk belum tersinkron") }}</span>
          </section>
          <section v-if="canManageMenuAvailability()" class="recipe-menu-section recipe-menu-availability">
            <h4>{{ translate("Ketersediaan Kasir") }}</h4>
                  <span v-if="recipe.is_prep_recipe" class="muted">{{ translate("Racikan internal") }}</span>
                  <div v-else-if="kasirProductForRecipe(recipe)" class="recipe-availability-editor">
                    <small
                      class="recipe-availability-status"
                      :class="{ 'is-unavailable': !isKasirProductAvailable(kasirProductForRecipe(recipe)) }"
                    >
                      {{ kasirProductForRecipe(recipe).variant_group_is_sold_out
                        ? translate("Stok bersama Sold Out")
                        : kasirProductForRecipe(recipe).is_sold_out
                        ? translate("Sold Out")
                        : kasirProductForRecipe(recipe).variant_stock_limit > 0 &&
                            kasirProductForRecipe(recipe).variant_stock_remaining <= 0
                          ? translate("Stok varian habis")
                          : kasirProductForRecipe(recipe).menu_stock_limit > 0 &&
                              kasirProductForRecipe(recipe).menu_stock_remaining <= 0
                            ? translate("Stok bersama habis")
                            : translate("Tersedia") }}
                    </small>
                    <small v-if="!kasirProductForRecipe(recipe).variant_group_name">
                      {{ kasirProductForRecipe(recipe).menu_stock_limit > 0
                        ? `${translate("Stok:")} ${kasirProductForRecipe(recipe).menu_stock_remaining} ${translate("dari")} ${kasirProductForRecipe(recipe).menu_stock_limit}`
                        : translate("Stok unlimited") }}
                    </small>
                    <small v-if="kasirProductForRecipe(recipe).variant_group_name">
                      {{ translate("Stok bersama:") }} {{ kasirProductForRecipe(recipe).variant_group_name }}
                    </small>
                    <small v-if="kasirProductForRecipe(recipe).variant_group_name">
                      {{ kasirProductForRecipe(recipe).menu_stock_limit > 0
                        ? `${translate("Stok bersama")}: ${kasirProductForRecipe(recipe).menu_stock_remaining} ${translate("dari")} ${kasirProductForRecipe(recipe).menu_stock_limit}`
                        : translate("Stok bersama unlimited") }}
                    </small>
                    <small v-if="kasirProductForRecipe(recipe).variant_group_name">
                      {{ kasirProductForRecipe(recipe).variant_stock_limit > 0
                        ? `${translate("Stok varian")}: ${kasirProductForRecipe(recipe).variant_stock_remaining} ${translate("dari")} ${kasirProductForRecipe(recipe).variant_stock_limit}`
                        : translate("Stok varian unlimited") }}
                    </small>
                    <details class="recipe-stock-details">
                      <summary>{{ translate("Atur stok & Sold Out") }}</summary>
                    <button
                      v-if="canManageVariantGroups() && kasirProductForRecipe(recipe).variant_group_name"
                      class="secondary-button"
                      type="button"
                      :disabled="applying"
                      @click="openVariantGroupManager"
                    >{{ translate("Kelola grup") }}</button>
                    <template v-if="!isAdmin() || !kasirProductForRecipe(recipe).variant_group_name">
                    <div class="recipe-availability-stock">
                      <input
                        v-model="kasirStockDrafts[String(kasirProductForRecipe(recipe).id)]"
                        type="number"
                        min="0"
                        :max="MAX_KASIR_MENU_STOCK"
                        step="1"
                        :aria-label="`${translate(kasirProductForRecipe(recipe).variant_group_name ? 'Atur stok bersama' : 'Atur stok')} ${recipe.name}`"
                        :placeholder="translate('Kosong/0 = unlimited')"
                        :disabled="applying"
                      />
                      <button
                        class="secondary-button"
                        type="button"
                        :disabled="applying"
                        @click="saveMenuStock(recipe)"
                      >{{ translate("Atur Stok") }}</button>
                    </div>
                    <div v-if="kasirProductForRecipe(recipe).variant_group_name" class="recipe-availability-stock">
                      <input
                        v-model="kasirVariantStockDrafts[String(kasirProductForRecipe(recipe).id)]"
                        type="number"
                        min="0"
                        :max="MAX_KASIR_MENU_STOCK"
                        step="1"
                        :aria-label="`${translate('Atur stok varian')} ${recipe.name}`"
                        :placeholder="translate('Stok varian')"
                        :disabled="applying"
                      />
                      <button
                        class="secondary-button"
                        type="button"
                        :disabled="applying"
                        @click="saveVariantMenuStock(recipe)"
                      >{{ translate("Atur Stok Varian") }}</button>
                    </div>
                    <button
                      :class="kasirProductForRecipe(recipe).is_sold_out ? 'secondary-button' : 'sold-out-button'"
                      type="button"
                      :disabled="applying"
                      @click="setMenuSoldOut(recipe, !kasirProductForRecipe(recipe).is_sold_out)"
                    >
                      {{ translate(kasirProductForRecipe(recipe).is_sold_out ? "Cancel Sold Out" : "Sold Out") }}
                    </button>
                    <button
                      v-if="kasirProductForRecipe(recipe).variant_group_name"
                      :class="kasirProductForRecipe(recipe).variant_group_is_sold_out ? 'secondary-button' : 'sold-out-button'"
                      type="button"
                      :disabled="applying"
                      @click="setVariantGroupSoldOut(recipe, !kasirProductForRecipe(recipe).variant_group_is_sold_out)"
                    >
                      {{ translate(kasirProductForRecipe(recipe).variant_group_is_sold_out
                        ? "Batalkan Sold Out stok bersama"
                        : "Sold Out stok bersama") }}
                    </button>
                    </template>
                    </details>
                    <div v-if="isAdmin() && props.recipeImageUploadsEnabled" class="recipe-image-upload-group">
                      <label
                        class="secondary-button recipe-image-upload"
                        :class="{ 'is-drag-over': draggedRecipeImageProductId === String(kasirProductForRecipe(recipe).id) }"
                        @dragenter.prevent="onRecipeMenuImageDragOver(recipe)"
                        @dragover.prevent="onRecipeMenuImageDragOver(recipe)"
                        @dragleave.prevent="onRecipeMenuImageDragLeave(recipe, $event)"
                        @drop.prevent="onRecipeMenuImageDrop(recipe, $event)"
                      >
                        <span>{{ translate(kasirProductForRecipe(recipe).image_url ? "Ubah Gambar" : "Unggah Gambar") }}</span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          :aria-label="`${translate('Unggah gambar')} ${recipe.name}`"
                          :disabled="applying"
                          @change="onRecipeMenuImageFileChange(recipe, $event)"
                        />
                      </label>
                      <small class="recipe-image-limit">
                        {{ translate("Maks. 250 KB setelah kompresi.") }} {{ translate("atau jatuhkan gambar ke tombol.") }}
                      </small>
                    </div>
                    <button
                      v-if="isAdmin() && kasirProductForRecipe(recipe).image_url"
                      class="recipe-image-delete"
                      type="button"
                      :disabled="applying"
                      @click="removeBaristaMenuImage(recipe)"
                    >{{ translate("Hapus Gambar") }}</button>
                  </div>
                  <span v-else class="muted">{{ translate("Produk belum tersedia karena belum disinkronkan.") }}</span>
          </section>
          <div v-if="isAdmin() || isTester() || isBarista() || isKitchen()" class="recipe-menu-actions">
            <div class="recipe-actions">
                    <button
                      v-if="canManageRecipeModifiers(recipe)"
                      class="secondary-button edit-recipe-button"
                      type="button"
                      :disabled="applying"
                      @click="openRecipeModifierEditor(recipe)"
                    >
                      {{ translate("Opsi Kasir") }}{{ recipe.kasir_modifiers?.length ? ` (${recipe.kasir_modifiers.length})` : "" }}
                    </button>
                    <button
                      v-if="canEditRecipe(recipe)"
                      class="secondary-button edit-recipe-button"
                      type="button"
                      :aria-label="`${translate('Edit resep')} ${recipe.name}`"
                      :disabled="applying"
                      @click="startEditingRecipe(recipe)"
                    >{{ translate("Edit resep") }}</button>
                    <button
                      v-if="canArchiveRecipe(recipe)"
                      class="archive-recipe-button"
                      type="button"
                      :aria-label="`${translate('Hapus menu')} ${recipe.name}`"
                      :disabled="applying"
                      @click="archiveSharedRecipe(recipe)"
                    >{{ translate("Hapus menu") }}</button>
            </div>
          </div>
        </article>
        <p v-if="!visibleRecipes.length" class="recipe-empty-state">
          {{ translate(!recipes.length && sharedRecipeArea === "kitchen" ? "Belum ada resep Kitchen." : "Tidak ada menu yang cocok.") }}
        </p>
      </div>

      <div
        v-if="editingRecipe || isCreatingRecipe"
        class="recipe-modal-backdrop"
        @click.self="closeRecipeEditor()"
      >
        <section
          class="card recipe-editor"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recipe-edit-title"
        >
          <header class="recipe-editor-heading">
            <div>
              <h2 id="recipe-edit-title">
                {{ isCreatingRecipe ? translate(recipeDraft.is_prep_recipe ? "Tambah Racikan" : "Tambah Menu") : `${translate("Edit resep")} ${editingRecipe.name}` }}
              </h2>
              <p class="muted">
                {{ recipeDraft.is_prep_recipe
                  ? translate("Catat bahan mentah dan jumlah hasil batch racikan.")
                  : translate("Bahan racikan dihitung proporsional ke hasil batch, lalu setiap bahan mentah masuk ke Out inventory saat menu terjual.") }}
              </p>
            </div>
            <button
              class="secondary-button"
              type="button"
              :aria-label="translate('Tutup edit resep')"
              :disabled="applying"
              @click="closeRecipeEditor()"
            >
              {{ translate("Tutup") }}
            </button>
          </header>
          <form @submit.prevent="saveRecipeEdit">
            <div v-if="isAdmin() || isCreatingRecipe" class="recipe-details-fields">
              <label v-if="isAdmin()">
                <span>{{ translate("Jenis") }}</span>
                <select v-model="recipeDraft.is_prep_recipe" :disabled="applying">
                  <option :value="false">{{ translate("Menu siap saji") }}</option>
                  <option :value="true">{{ translate("Racikan bahan (batch)") }}</option>
                </select>
              </label>
              <label>
                <span>{{ translate(recipeDraft.is_prep_recipe ? "Nama racikan" : "Judul menu") }}</span>
                <input
                  v-model="recipeDraft.name"
                  :aria-label="translate(recipeDraft.is_prep_recipe ? 'Nama racikan' : 'Judul menu')"
                  maxlength="80"
                  :disabled="applying"
                  required
                />
              </label>
              <template v-if="isAdmin() && !recipeDraft.is_prep_recipe">
                <label>
                  <span>{{ translate("Kelompok menu") }}</span>
                  <select
                    v-model="recipeDraft.menu_group"
                    :aria-label="translate('Kelompok menu')"
                    :disabled="applying"
                    required
                    @change="changeRecipeMenuGroup"
                  >
                    <option v-for="group in menuGroups" :key="group" :value="group">
                      {{ translate(group) }}
                    </option>
                  </select>
                </label>
                <div class="subcategory-field">
                  <label>
                    <span>{{ translate("Subkategori") }}</span>
                    <select
                      v-model="recipeDraft.category"
                      :aria-label="translate('Subkategori menu')"
                      :disabled="applying"
                    >
                      <option value="">{{ translate("- (Tanpa subkategori)") }}</option>
                      <option
                        v-if="recipeDraft.category && !subcategoriesForDraft.includes(recipeDraft.category)"
                        :value="recipeDraft.category"
                      >
                        {{ recipeDraft.category }}
                      </option>
                      <option v-for="name in subcategoriesForDraft" :key="name" :value="name">
                        {{ name }}
                      </option>
                    </select>
                  </label>
                  <button
                    v-if="!isAddingSubcategory"
                    class="secondary-button subcategory-add-button"
                    type="button"
                    :disabled="applying"
                    @click="startAddingSubcategory"
                  >
                    {{ translate("+ Subkategori") }}
                  </button>
                </div>
                <div v-if="isAddingSubcategory" class="subcategory-create">
                  <label>
                    <span>{{ translate("Nama subkategori baru") }}</span>
                    <input
                      v-model="subcategoryDraft"
                      :aria-label="translate('Nama subkategori baru')"
                      maxlength="40"
                      :disabled="applying"
                    />
                  </label>
                  <button
                    class="secondary-button"
                    type="button"
                    :disabled="applying"
                    @click="useNewSubcategory"
                  >
                    {{ translate("Gunakan") }}
                  </button>
                </div>
              </template>
              <label v-else-if="isAdmin()">
                <span>{{ translate("Jenis racikan") }}</span>
                <input
                  v-model="recipeDraft.category"
                  :aria-label="translate('Jenis racikan')"
                  maxlength="40"
                  :placeholder="translate('Contoh: Bumbu')"
                  :disabled="applying"
                  required
                />
              </label>
              <label v-else>
                <span>{{ translate(canCreateSharedPrepRecipe(props.role) ? "Jenis racikan" : "Kategori") }}</span>
                <input
                  v-model="recipeDraft.category"
                  :aria-label="translate(canCreateSharedPrepRecipe(props.role) ? 'Jenis racikan' : 'Kategori menu')"
                  list="recipe-category-options"
                  maxlength="40"
                  :disabled="applying"
                  required
                />
                <datalist id="recipe-category-options">
                  <option v-for="name in categories" :key="name" :value="name" />
                </datalist>
              </label>
              <label v-if="recipeDraft.is_prep_recipe">
                <span>{{ translate("Hasil racikan") }}</span>
                <input
                  v-model="recipeDraft.yield_quantity"
                  :aria-label="translate('Jumlah hasil racikan')"
                  type="number"
                  min="0.000001"
                  step="any"
                  :disabled="applying"
                  required
                />
              </label>
              <label v-if="recipeDraft.is_prep_recipe">
                <span>{{ translate("Satuan hasil") }}</span>
                <input
                  v-model="recipeDraft.yield_unit"
                  :aria-label="translate('Satuan hasil racikan')"
                  maxlength="20"
                  :disabled="applying"
                  required
                />
              </label>
            </div>
            <div
              v-if="!isAdmin() && !isCreatingRecipe && recipeDraft.is_prep_recipe"
              class="recipe-details-fields"
            >
              <label>
                <span>{{ translate("Hasil racikan") }}</span>
                <input
                  v-model="recipeDraft.yield_quantity"
                  :aria-label="translate('Jumlah hasil racikan')"
                  type="number"
                  min="0.000001"
                  step="any"
                  :disabled="applying"
                  required
                />
              </label>
              <label>
                <span>{{ translate("Satuan hasil") }}</span>
                <input
                  v-model="recipeDraft.yield_unit"
                  :aria-label="translate('Satuan hasil racikan')"
                  maxlength="20"
                  :disabled="applying"
                  required
                />
              </label>
            </div>
            <div class="recipe-ingredient-list">
              <div
                v-for="(ingredient, index) in recipeDraft.ingredients"
                :key="index"
                class="recipe-ingredient-row"
              >
                <template v-if="ingredient.type === 'choice'">
                  <label>
                    <span>{{ translate("Nama pilihan di Kasir") }}</span>
                    <input
                      v-model="ingredient.name"
                      :aria-label="`${translate('Nama pilihan bahan baris')} ${index + 1}`"
                      maxlength="80"
                      :disabled="applying"
                      required
                    />
                  </label>
                  <div class="recipe-choice-options">
                    <strong>{{ translate("Opsi bahan (Kasir memilih satu)") }}</strong>
                    <div
                      v-for="(option, optionIndex) in ingredient.options"
                      :key="option.id"
                      class="recipe-choice-option"
                    >
                      <label>
                        <span>{{ translate("Opsi") }} {{ optionIndex + 1 }} · {{ translate("area") }}</span>
                        <select
                          v-model="option.area"
                          :aria-label="`${translate('Area opsi')} ${optionIndex + 1} ${translate('pilihan')} ${index + 1}`"
                          :disabled="applying"
                          required
                          @change="changeRecipeChoiceArea(option)"
                        >
                          <option v-for="area in RECIPE_INVENTORY_AREAS" :key="area" :value="area">
                            {{ translate(RECIPE_AREA_LABELS[area]) }}
                          </option>
                        </select>
                      </label>
                      <label>
                        <span>{{ translate("Bahan inventory") }}</span>
                        <InventoryItemPicker
                          v-model="option.name"
                          :items="catalogs[option.area]"
                          :aria-label="`${translate('Bahan opsi')} ${optionIndex + 1} ${translate('pilihan')} ${index + 1}`"
                          :placeholder="translate('Pilih bahan')"
                          :disabled="applying"
                          @select="selectRecipeChoiceOption(option, $event)"
                        />
                      </label>
                      <label>
                        <span>{{ translate("Takaran per menu") }}</span>
                        <input
                          v-model="option.amount"
                          :aria-label="`${translate('Takaran opsi')} ${optionIndex + 1} ${translate('pilihan')} ${index + 1}`"
                          type="number"
                          min="0"
                          step="any"
                          :disabled="applying"
                          required
                        />
                      </label>
                      <label>
                        <span>{{ translate("Satuan") }}</span>
                        <select
                          v-model="option.unit"
                          :aria-label="`${translate('Satuan')} ${translate('opsi')} ${optionIndex + 1}`"
                          :disabled="applying"
                          required
                        >
                          <option v-for="unit in recipeUnitOptions(option)" :key="unit" :value="unit">
                            {{ unit }}
                          </option>
                        </select>
                      </label>
                      <button
                        class="remove-ingredient-button"
                        type="button"
                        :aria-label="`${translate('Hapus opsi')} ${optionIndex + 1} ${translate('pilihan')} ${index + 1}`"
                        :disabled="applying || ingredient.options.length <= 2"
                        @click="removeRecipeChoiceOption(ingredient, optionIndex)"
                      >{{ translate("Hapus opsi") }}</button>
                    </div>
                    <button
                      class="secondary-button"
                      type="button"
                      :disabled="applying"
                      @click="addRecipeChoiceOption(ingredient)"
                    >
                      {{ translate("Tambah opsi") }}
                    </button>
                  </div>
                </template>
                <template v-else-if="ingredient.type === 'component'">
                  <label>
                    <span>{{ translate("Racikan") }}</span>
                    <select
                      v-model="ingredient.recipe_id"
                      :aria-label="`${translate('Racikan bahan baris')} ${index + 1}`"
                      :disabled="applying"
                      required
                      @change="selectRecipeComponent(ingredient)"
                    >
                      <option value="" disabled>{{ translate("Pilih racikan") }}</option>
                      <option
                        v-for="component in prepRecipes.filter(item => item.recipe_area === sharedRecipeArea)"
                        :key="component.id"
                        :value="component.id"
                      >
                        {{ component.name }} ({{ translate("hasil") }} {{ component.yield_quantity }} {{ component.yield_unit }})
                      </option>
                    </select>
                  </label>
                  <label>
                    <span>{{ translate("Jumlah per menu") }}</span>
                    <input
                      v-model="ingredient.amount"
                      :aria-label="`${translate('Jumlah racikan baris')} ${index + 1}`"
                      type="number"
                      min="0"
                      step="any"
                      :disabled="applying"
                      required
                    />
                  </label>
                  <span class="recipe-component-unit">{{ ingredient.unit || translate("Satuan hasil racikan") }}</span>
                </template>
                <template v-else>
                <label>
                  <span>{{ translate("Ambil dari") }}</span>
                  <select
                    v-model="ingredient.area"
                    :aria-label="`${translate('Area inventory bahan baris')} ${index + 1}`"
                    :disabled="applying"
                    required
                    @change="changeRecipeIngredientArea(ingredient)"
                  >
                    <option v-for="area in RECIPE_INVENTORY_AREAS" :key="area" :value="area">
                      {{ translate(RECIPE_AREA_LABELS[area]) }}
                    </option>
                  </select>
                </label>
                <label>
                  <span>{{ translate("Bahan") }} {{ index + 1 }}</span>
                  <InventoryItemPicker
                    v-model="ingredient.name"
                    :items="catalogs[ingredient.area]"
                    :aria-label="`${translate('Bahan resep baris')} ${index + 1}`"
                    :placeholder="translate('Pilih bahan Daily Inventory')"
                    :disabled="applying"
                    @select="selectRecipeIngredient(ingredient, $event)"
                  />
                </label>
                <label>
                  <span>{{ translate("Takaran per menu") }}</span>
                  <input
                    v-model="ingredient.amount"
                    :aria-label="`${translate('Takaran bahan baris')} ${index + 1}`"
                    type="number"
                    min="0"
                    step="any"
                    :disabled="applying"
                    required
                  />
                </label>
                <label>
                  <span>{{ translate("Satuan") }}</span>
                  <select
                    v-model="ingredient.unit"
                    :aria-label="`${translate('Satuan bahan baris')} ${index + 1}`"
                    :disabled="applying"
                    required
                  >
                    <option v-for="unit in recipeUnitOptions(ingredient)" :key="unit" :value="unit">
                      {{ unit }}
                    </option>
                  </select>
                </label>
                </template>
                <button
                  class="remove-ingredient-button"
                  type="button"
                  :aria-label="`${translate('Hapus bahan baris')} ${index + 1}`"
                  :disabled="applying"
                  @click="removeRecipeIngredient(index)"
                >{{ translate("Hapus") }}</button>
              </div>
            </div>
            <div class="recipe-editor-add-actions">
              <button class="secondary-button" type="button" :disabled="applying" @click="addRecipeIngredient">
                {{ translate("Tambah bahan inventory") }}
              </button>
              <button
                v-if="canAddRecipeComposition() && !recipeDraft.is_prep_recipe"
                class="secondary-button"
                type="button"
                :disabled="applying"
                @click="addRecipeChoice"
              >
                {{ translate("Tambah pilihan bahan Kasir") }}
              </button>
              <button
                v-if="canAddRecipeComposition() && !recipeDraft.is_prep_recipe && prepRecipes.some(item => item.recipe_area === sharedRecipeArea)"
                class="secondary-button"
                type="button"
                :disabled="applying"
                @click="addRecipeComponent"
              >
                {{ translate("Tambah racikan") }}
              </button>
            </div>
            <div class="recipe-editor-actions">
              <button class="secondary-button" type="button" :disabled="applying" @click="closeRecipeEditor()">{{ translate("Batal") }}</button>
              <button class="primary-button" type="submit" :disabled="applying">
                {{ translate(isCreatingRecipe ? "Tambah Menu" : "Simpan resep") }}
              </button>
            </div>
          </form>
        </section>
      </div>

      <div
        v-if="modifierEditorRecipe"
        class="recipe-modal-backdrop"
        @click.self="closeRecipeModifierEditor()"
      >
        <section
          class="card recipe-editor recipe-modifier-editor"
          role="dialog"
          aria-modal="true"
          aria-labelledby="recipe-modifier-title"
        >
          <header class="recipe-editor-heading">
            <div>
              <h2 id="recipe-modifier-title">{{ translate("Opsi Kasir") }} · {{ modifierEditorRecipe.name }}</h2>
              <p class="muted">
                {{ translate("Pilih target bahan atau racikan untuk mengubah takaran, atau pilih Teks saja untuk menambah opsi yang hanya menjadi catatan pesanan.") }}
              </p>
            </div>
            <button
              class="secondary-button"
              type="button"
              :disabled="applying"
              @click="closeRecipeModifierEditor()"
            >{{ translate("Tutup") }}</button>
          </header>
          <form @submit.prevent="saveRecipeModifiers">
            <p v-if="!recipeModifierAreas(modifierEditorRecipe).length" class="notice warn">
              {{ translate("Resep ini belum memiliki target opsi Kasir.") }}
            </p>
            <div class="recipe-ingredient-list">
              <div
                v-for="(modifier, index) in recipeModifierDraft"
                :key="modifier.id"
                class="recipe-ingredient-row"
              >
                <label>
                  <span>{{ translate("Jenis target") }}</span>
                  <select
                    v-model="modifier.area"
                    :aria-label="`${translate('Jenis target modifier')} ${index + 1}`"
                    :disabled="applying"
                    required
                    @change="changeRecipeModifierArea(modifier)"
                  >
                    <option
                      v-for="area in recipeModifierAreas(modifierEditorRecipe)"
                      :key="area"
                      :value="area"
                    >
                      {{ translate(RECIPE_AREA_LABELS[area] || area) }}
                    </option>
                  </select>
                </label>
                <label v-if="modifier.area !== 'text'">
                  <span>{{ translate("Bahan atau racikan yang takarannya diubah") }}</span>
                  <InventoryItemPicker
                    v-model="modifier.ingredient_name"
                    :items="modifierTargetItems(modifierEditorRecipe, modifier.area)"
                    :aria-label="`${translate('Barang modifier')} ${index + 1}`"
                    :placeholder="translate('Pilih target dari resep')"
                    :disabled="applying"
                    @select="selectRecipeModifierIngredient(modifier, $event)"
                  />
                </label>
                <label>
                  <span>{{ translate("Nama opsi") }}</span>
                  <input
                    v-model="modifier.name"
                    :aria-label="`${translate('Nama opsi modifier')} ${index + 1}`"
                    maxlength="80"
                    :placeholder="translate(modifier.area === 'text' ? 'Contoh: Long Shot / Strong' : 'Contoh: Less Sweet')"
                    :disabled="applying"
                    required
                  />
                </label>
                <label v-if="modifier.area !== 'text'">
                  <span>{{ translate("Takaran akhir per menu") }}</span>
                  <input
                    v-model="modifier.amount"
                    :aria-label="`${translate('Takaran modifier')} ${index + 1}`"
                    type="number"
                    min="0.000001"
                    step="any"
                    :disabled="applying"
                    required
                  />
                </label>
                <label v-if="modifier.area !== 'text'">
                  <span>{{ translate("Satuan") }}</span>
                  <select
                    v-model="modifier.unit"
                    :aria-label="`${translate('Satuan modifier')} ${index + 1}`"
                    :disabled="applying"
                    required
                  >
                    <option v-for="unit in recipeUnitOptions(modifier)" :key="unit" :value="unit">
                      {{ unit }}
                    </option>
                  </select>
                </label>
                <label v-if="modifier.area === 'racikan'" class="recipe-modifier-mode">
                  <span>{{ translate("Cara hitung racikan") }}</span>
                  <select
                    v-model="modifier.scale_mode"
                    :aria-label="`${translate('Cara hitung racikan modifier')} ${index + 1}`"
                    :disabled="applying"
                    required
                  >
                    <option value="proportional">{{ translate("Takaran dan bahan ikut berubah") }}</option>
                    <option value="yield_only">{{ translate("Hasil berubah, dosis bahan tetap") }}</option>
                  </select>
                </label>
                <p
                  v-if="modifier.area === 'racikan' && modifier.scale_mode === 'yield_only'"
                  class="recipe-modifier-mode-help"
                >
                  {{ translate("Pemakaian bahan mengikuti racikan normal per minuman; jumlah bahan tetap dikalikan dengan jumlah menu yang dipesan.") }}
                </p>
                <p
                  v-if="modifier.area === 'text'"
                  class="recipe-modifier-mode-help"
                >
                  {{ translate("Kasir dapat memilih opsi ini sebagai catatan pesanan. Opsi tidak mengubah takaran atau pemakaian inventory.") }}
                </p>
                <button
                  class="remove-ingredient-button"
                  type="button"
                  :aria-label="`${translate('Hapus modifier')} ${index + 1}`"
                  :disabled="applying"
                  @click="removeRecipeModifier(index)"
                >{{ translate("Hapus") }}</button>
              </div>
            </div>
            <div class="recipe-editor-add-actions">
              <button
                class="secondary-button"
                type="button"
                :disabled="applying || !recipeModifierAreas(modifierEditorRecipe).length"
                @click="addRecipeModifier"
              >{{ translate("Tambah opsi (Less Sweet / Less Ice / Strong)") }}</button>
            </div>
            <p class="muted">
              {{ translate("Kasir dapat memilih beberapa penyesuaian untuk bahan yang berbeda; untuk satu bahan hanya satu opsi yang dapat dipilih.") }}
            </p>
            <div class="recipe-editor-actions">
              <button class="secondary-button" type="button" :disabled="applying" @click="closeRecipeModifierEditor()">{{ translate("Batal") }}</button>
              <button class="primary-button" type="submit" :disabled="applying">
                {{ applying ? translate("Menyimpan...") : translate("Simpan opsi Kasir") }}
              </button>
            </div>
          </form>
        </section>
      </div>

      <div v-if="isTester()" class="summary-grid">
        <section class="card">
          <h2>{{ translate("Pemakaian bahan per area inventory") }}</h2>
          <ul v-if="recipeTotals.length">
            <li v-for="item in recipeTotals" :key="`${item.area}-${item.name}`">
              {{ ingredientAreaLabel(item.name, item.area) }} — {{ item.name }}:
              {{ formatAmount(item.amount) }} {{ item.unit }}
            </li>
          </ul>
          <p v-else class="muted">{{ translate("Belum ada bahan yang dapat dipetakan.") }}</p>
        </section>
        <section v-if="recipeWarnings.length" class="card warning-card">
          <h2>{{ translate("Perlu ditinjau") }}</h2>
          <ul><li v-for="(warning, index) in recipeWarnings" :key="index">{{ warning }}</li></ul>
        </section>
      </div>
      <div v-if="isTester()" class="action-row">
        <span class="muted">{{ translate("Perubahan jumlah terjual langsung memperbarui Out di area inventory bahan; resep dan jumlah tetap tersimpan saat berpindah halaman.") }}</span>
      </div>
      </template>
    </template>

    <template v-else>
      <section class="card upload-card">
        <div class="upload-toolbar">
          <label>
            {{ translate("File penjualan (.xlsx)") }}
            <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" @change="readSalesFile" />
          </label>
          <label>
            {{ translate("Tanggal operasional") }}
            <input v-model="salesDate" type="date" />
          </label>
          <button class="secondary-button" type="button" :disabled="loading" @click="readSalesFile()">
            {{ loading ? translate("Membaca...") : translate("Baca Excel") }}
          </button>
        </div>
        <p class="muted">
          {{ detectedFilenameDate
            ? translate("Tanggal awal diambil dari nama file (DD-MM-YYYY); Anda tetap dapat mengubahnya.")
            : translate("Pilih file Excel. Tanggal akan diambil dari nama file jika tersedia dan dapat dikoreksi.") }}
        </p>
      </section>

      <section v-if="pendingImport" class="card preview-card">
        <header class="preview-heading">
          <div>
            <h2>{{ translate("Preview penjualan") }}</h2>
            <p class="muted">
              {{ salesRows.length }} {{ translate("item") }} · {{ salesSummary.matchedCount }} {{ translate("menu cocok") }} ·
              {{ translate("Total terjual") }} {{ formatAmount(salesSummary.sold) }} · {{ translate("Total refund") }} {{ formatAmount(salesSummary.refunded) }} ·
              {{ translate("Bersih") }} {{ formatAmount(salesSummary.net) }} · {{ translate("Tanggal") }} {{ salesDate }}
            </p>
          </div>
          <button class="primary-button" type="button" :disabled="!canApplySales" @click="confirmSalesImport">
            {{ applying ? translate("Menerapkan...") : translate("Terapkan ke draft inventory") }}
          </button>
        </header>
        <p class="notice warn">
          {{ translate("Dipakai: Total Sold − Total Refunded. Hanya nama menu yang cocok persis dengan resep dihitung; item lain dilewati. Impor hanya memengaruhi draft lokal akun Testing dan tidak menyimpan inventory ke data bersama.") }}
        </p>
        <div class="table-scroll">
          <table>
            <thead><tr><th>{{ translate("Nama item") }}</th><th>SKU</th><th>{{ translate("Total terjual") }}</th><th>{{ translate("Total refund") }}</th><th>{{ translate("Bersih") }}</th><th>{{ translate("Resep") }}</th></tr></thead>
            <tbody>
              <tr v-for="(row, index) in salesRows" :key="`${row.itemName}-${index}`">
                <td>{{ row.itemName }}</td>
                <td>{{ row.sku || "—" }}</td>
                <td>{{ formatAmount(row.totalSold) }}</td>
                <td>{{ formatAmount(row.totalRefunded) }}</td>
                <td>{{ formatAmount(row.netSold) }}</td>
                <td :class="row.recipeId ? 'matched' : 'unmatched'">
                  {{ row.recipeName || translate(row.netSold > 0 ? "Belum cocok — tidak dihitung" : "Tidak ada penjualan bersih") }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="salesRecipeWarnings.length" class="notice warn ingredient-warnings">
          <strong>{{ translate("Bahan resep yang belum dapat dihitung dan tidak akan masuk ke Out:") }}</strong>
          <ul><li v-for="(warning, index) in salesRecipeWarnings" :key="index">{{ warning }}</li></ul>
        </div>
        <p v-else class="notice good">{{ translate("Semua bahan dari menu yang cocok dapat dihitung dengan satuan katalog.") }}</p>
      </section>
    </template>
  </section>
</template>

<style scoped>
.recipes-sales-page { display: grid; gap: 16px; }
.page-heading, .preview-heading, .action-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.recipe-header-actions { display: flex; align-items: center; gap: 8px; }
.page-heading h1, .preview-heading h2 { margin: 0; }
.page-heading p, .preview-heading p { margin: 6px 0 0; }
.eyebrow { margin: 0 0 5px; color: #64748b; font-size: .75rem; font-weight: 700; letter-spacing: .08em; }
.muted { color: #64748b; }
.card { min-width: 0; padding: 16px; border: 1px solid #dfe7eb; border-radius: 12px; background: #fff; }
.variant-groups-page, .variant-group-form { display: grid; gap: 14px; }
.variant-group-list { display: grid; align-content: start; align-items: start; gap: 14px; }
.variant-group-modal-backdrop { position: fixed; inset: 0; z-index: 30; display: grid; place-items: center; padding: 16px; background: rgb(15 23 42 / 55%); }
.variant-group-dialog { width: min(940px, 100%); max-height: min(90vh, 850px); overflow-y: auto; box-shadow: 0 24px 70px rgb(15 23 42 / 28%); }
.variant-group-dialog-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
.variant-group-dialog-heading h2 { margin: 0; }
.variant-group-dialog-heading p { margin: 5px 0 0; }
.variant-group-modal-enter-active, .variant-group-modal-leave-active { transition: opacity .2s ease; }
.variant-group-modal-enter-from, .variant-group-modal-leave-to { opacity: 0; }
.variant-group-modal-enter-active .variant-group-dialog, .variant-group-modal-leave-active .variant-group-dialog { transition: opacity .2s ease, transform .2s ease; }
.variant-group-modal-enter-from .variant-group-dialog, .variant-group-modal-leave-to .variant-group-dialog { opacity: 0; transform: translateY(12px) scale(.98); }
.variant-groups-heading, .variant-group-entry-heading { display: flex; align-items: center; justify-content: space-between; gap: 14px; }
.variant-groups-heading h2, .variant-group-entry-heading h3 { margin: 0; }
.variant-group-entry-heading { flex-wrap: wrap; }
.variant-group-entry-main { display: flex; min-width: 0; flex: 1 1 540px; flex-wrap: wrap; align-items: center; gap: 12px; }
.variant-group-entry-title { min-width: 0; flex: 0 1 180px; }
.variant-group-entry-title h3 { overflow-wrap: anywhere; }
.variant-group-entry-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.variant-group-entry-shared-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.variant-group-entry-shared-controls input { width: 140px !important; min-height: 38px; }
.bundle-recipe-picker { display: grid; min-width: 0; gap: 8px; margin: 0; padding: 12px; border: 1px solid #dfe7eb; border-radius: 9px; }
.bundle-recipe-search { display: grid; gap: 6px; color: #53656c; font-size: .85rem; font-weight: 650; }
.bundle-recipe-search input { width: 100%; min-width: 0; }
.bundle-recipe-list { display: grid; gap: 4px; max-height: min(310px, 45vh); overflow-y: auto; overscroll-behavior: contain; padding-right: 4px; }
.variant-group-toggle { display: grid; width: 38px; height: 38px; flex: 0 0 38px; place-items: center; padding: 0; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; color: #1e293b; cursor: pointer; }
.variant-group-toggle span { width: 8px; height: 8px; border-right: 2px solid currentColor; border-bottom: 2px solid currentColor; transform: rotate(45deg); transition: transform .2s ease; }
.variant-group-toggle span.expanded { transform: rotate(225deg); }
.variant-groups-heading p { margin: 5px 0 0; }
.variant-group-menu-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 8px; max-height: min(420px, 46vh); overflow-y: auto; }
.variant-group-menu-option { display: flex !important; min-width: 0; align-items: center; gap: 10px !important; padding: 10px; border: 1px solid #dfe7eb; border-radius: 9px; background: #fff; cursor: pointer; }
.variant-group-menu-option input[type="checkbox"] { width: 18px; min-width: 18px; height: 18px; min-height: 18px; flex: 0 0 18px; padding: 0; accent-color: #0f766e; }
.variant-group-menu-option > span { display: grid; min-width: 0; gap: 3px; flex: 1; }
.variant-group-menu-option small, .variant-group-owner { color: #64748b; font-size: .78rem; }
.variant-group-menu-option.disabled { background: #f8fafc; cursor: not-allowed; opacity: .68; }
.variant-group-form-actions, .variant-group-entry-actions, .variant-group-stock-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.variant-group-form-actions { justify-content: flex-end; padding-top: 12px; border-top: 1px solid #e8eef1; }
.variant-group-entry { display: grid; align-self: start; align-content: start; gap: 10px; padding: 14px; border: 1px solid #e2e8f0; border-radius: 10px; }
.variant-group-entry-heading { width: 100%; align-self: start; }
.bundle-product-controls { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 12px; }
.bundle-product-controls > .recipe-image-preview { width: min(220px, 100%); flex: 0 1 220px; }
.bundle-product-controls > .recipe-image-upload-group { min-width: 170px; flex: 0 1 190px; }
.variant-group-stock-summary { display: grid; gap: 3px; padding-top: 10px; border-top: 1px solid #e8eef1; }
.variant-group-stock-summary small { color: #64748b; }
.variant-group-details-inner { min-height: 0; overflow: hidden; }
.variant-group-details-enter-active, .variant-group-details-leave-active { display: grid; overflow: hidden; transition: grid-template-rows .24s ease, opacity .18s ease; }
.variant-group-details-enter-from, .variant-group-details-leave-to { grid-template-rows: 0fr; opacity: 0; }
.variant-group-details-enter-to, .variant-group-details-leave-from { grid-template-rows: 1fr; opacity: 1; }
.variant-group-variants { display: grid; gap: 8px; }
.variant-group-variant { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 11px; border: 1px solid #e2e8f0; border-radius: 8px; }
.variant-group-variant > div:first-child, .variant-group-variant-availability { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.variant-group-variant-availability input { width: 130px; }
.variant-group-variant small { color: #64748b; }
.toolbar { display: grid; grid-template-columns: minmax(150px, .7fr) minmax(180px, .8fr) minmax(180px, 1fr) auto; align-items: end; gap: 12px; }
.toolbar-barista { grid-template-columns: minmax(180px, .8fr) minmax(220px, 1fr); }
.toolbar-admin { grid-template-columns: minmax(150px, .7fr) minmax(180px, .8fr) minmax(220px, 1fr); }
.recipe-count { margin: -8px 0 0; font-size: .9rem; }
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
.recipe-price-editor { display: flex; min-width: 190px; align-items: center; gap: 6px; }
.recipe-price-editor > span { color: #64748b; font-size: .85rem; }
.recipe-price-editor input { min-width: 100px; }
.recipe-price-editor button { min-height: 36px; padding: 6px 9px; white-space: nowrap; }
.recipe-availability-editor { display: grid; min-width: 220px; gap: 7px; }
.recipe-availability-status { color: #475569; }
.recipe-availability-stock { display: flex; align-items: center; gap: 6px; }
.recipe-availability-stock input { min-width: 120px; }
.recipe-availability-stock button, .recipe-availability-editor > button { min-height: 36px; padding: 6px 9px; white-space: nowrap; }
.recipe-image-preview { width: 100%; height: 88px; border-radius: 8px; object-fit: cover; background: #e8f4f0; }
.recipe-image-upload { position: relative; display: inline-flex; min-height: 36px; align-items: center; justify-content: center; overflow: hidden; padding: 6px 10px; white-space: nowrap; }
.recipe-image-upload.is-drag-over { outline: 2px dashed #24755c; outline-offset: 2px; background: #e8f5ef; }
.recipe-image-upload input { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; padding: 0; opacity: 0; cursor: pointer; }
.recipe-image-upload-group { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
.recipe-image-limit { max-width: 180px; color: #64748b; font-size: .75rem; line-height: 1.35; }
.recipe-image-delete { min-height: 36px; padding: 6px 10px; border: 1px solid #e8caca; border-radius: 8px; background: #fff6f6; color: #a33; font: inherit; font-size: .86rem; font-weight: 700; white-space: nowrap; cursor: pointer; }
.recipe-image-delete:hover:not(:disabled) { background: #f7e5e5; }
.recipe-image-delete:disabled { cursor: not-allowed; opacity: .55; }
.sold-out-button { min-height: 36px; padding: 6px 10px; border: 1px solid #e8caca; border-radius: 8px; background: #fff6f6; color: #a33; font: inherit; font-size: .86rem; font-weight: 700; white-space: nowrap; }
.sold-out-button:hover:not(:disabled) { background: #f7e5e5; }
.sold-out-button:disabled { cursor: not-allowed; opacity: .55; }
.pill { color: #9a3412; }
.edit-recipe-button { min-height: 36px; padding: 6px 10px; white-space: nowrap; }
.recipe-actions { display: flex; flex-wrap: wrap; gap: 7px; }
.archive-recipe-button { min-height: 36px; padding: 6px 10px; border: 1px solid #e8caca; border-radius: 8px; background: #fff6f6; color: #a33; font: inherit; font-size: .86rem; font-weight: 700; white-space: nowrap; }
.archive-recipe-button:hover:not(:disabled) { background: #f7e5e5; }
.archive-recipe-button:disabled { cursor: not-allowed; opacity: .55; }
.duplicate-recipes { display: grid; gap: 10px; }
.duplicate-recipes p { margin: 4px 0 0; }
.duplicate-recipes ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.duplicate-recipes li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-top: 8px; border-top: 1px solid #fed7aa; }
.duplicate-recipes li > div { display: grid; gap: 3px; }
.duplicate-recipes small { color: #64748b; }
.recipe-modal-backdrop { position: fixed; inset: 0; z-index: 20; display: grid; place-items: center; padding: 16px; background: rgb(15 23 42 / 55%); }
.recipe-editor { width: min(1120px, 100%); max-height: min(90vh, 900px); overflow-y: auto; }
.recipe-editor-heading, .recipe-editor-actions { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.recipe-editor-heading { margin-bottom: 18px; }
.recipe-editor-heading h2 { margin: 0; }
.recipe-editor-heading p { margin: 6px 0 0; }
.recipe-editor form { display: grid; gap: 14px; }
.recipe-details-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.subcategory-field { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; }
.subcategory-create { display: grid; grid-column: 1 / -1; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 10px; }
.recipe-ingredient-list { display: grid; gap: 10px; }
.recipe-ingredient-row { display: grid; grid-template-columns: minmax(110px, .4fr) minmax(200px, 1fr) minmax(130px, .55fr) minmax(100px, .4fr) auto; align-items: end; gap: 10px; padding: 12px; border: 1px solid #e2e8f0; border-radius: 9px; }
.recipe-ingredient-row label { min-width: 0; }
.recipe-modifier-mode, .recipe-modifier-mode-help { grid-column: 1 / -1; }
.recipe-modifier-mode-help { margin: 0; color: #64748b; font-size: .88rem; }
.recipe-choice-options { grid-column: 1 / -1; display: grid; gap: 10px; }
.recipe-choice-option { display: grid; grid-template-columns: repeat(4, minmax(120px, 1fr)) auto; align-items: end; gap: 8px; padding: 10px; border: 1px solid #e2e8f0; border-radius: 8px; }
.recipe-component-unit, .recipe-type-label { color: #64748b; font-size: .82rem; }
.recipe-type-label { display: block; margin-top: 3px; }
.recipe-editor-add-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.remove-ingredient-button { min-height: 42px; padding: 8px 10px; border: 1px solid #fecaca; border-radius: 8px; background: #fff; color: #b91c1c; font: inherit; cursor: pointer; }
.recipe-editor-actions { justify-content: flex-end; padding-top: 12px; border-top: 1px solid #e8eef1; }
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
.recipes-sales-page .page-heading { align-items: flex-end; }
.recipes-sales-page .page-heading h1 { color: #0f172a; font-size: clamp(24px, 3vw, 30px); letter-spacing: -.045em; }
.recipes-sales-page .eyebrow { color: #047857; font-size: 11px; letter-spacing: .13em; text-transform: uppercase; }
.recipe-header-actions { flex-wrap: wrap; justify-content: flex-end; }
.recipe-header-actions > button { display: inline-flex; min-height: 38px; align-items: center; justify-content: center; gap: 7px; padding: 8px 12px; border-radius: 10px; font-size: 11px; }
.recipe-header-actions > button svg { width: 14px; height: 14px; }
.recipes-sales-page .primary-button { background: #059669; }
.recipes-sales-page .primary-button:hover:not(:disabled) { background: #047857; }
.recipes-sales-page .toolbar.card { padding: 14px; border: 1px solid #e2e8f0; border-radius: 16px; background: #fff; box-shadow: 0 6px 18px rgb(15 23 42 / 4%); }
.recipes-sales-page .toolbar label { gap: 6px; color: #64748b; font-size: 10px; font-weight: 750; letter-spacing: .04em; text-transform: uppercase; }
.recipes-sales-page .toolbar input,
.recipes-sales-page .toolbar select { min-height: 40px; border-color: #dbe4ea; border-radius: 9px; background: #f8fafc; font-size: 12px; }
.recipe-search-control { display: flex; min-height: 40px; align-items: center; gap: 8px; padding: 0 10px; border: 1px solid #dbe4ea; border-radius: 9px; background: #f8fafc; }
.recipe-search-control svg { width: 15px; height: 15px; flex: 0 0 auto; color: #94a3b8; }
.recipes-sales-page .recipe-search-control input { min-height: 36px; padding: 6px 0; border: 0; background: transparent; letter-spacing: normal; text-transform: none; }
.recipe-search-control:focus-within { border-color: #059669; box-shadow: 0 0 0 3px rgb(5 150 105 / 12%); }
.recipes-sales-page .table-card { overflow: hidden; border-color: #e2e8f0; border-radius: 16px; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.recipes-sales-page .table-card th { padding: 12px; background: #f8fafc; color: #64748b; font-size: 10px; font-weight: 750; letter-spacing: .06em; text-transform: uppercase; }
.recipes-sales-page .table-card td { padding: 12px; border-color: #f1f5f9; }
.recipe-editor { padding: 0; border-color: #e2e8f0; border-radius: 16px; box-shadow: 0 24px 70px rgb(15 23 42 / 28%); }
.recipe-editor-heading { position: sticky; z-index: 2; top: 0; align-items: flex-start; margin: 0; padding: 16px 20px; border-bottom: 1px solid #e2e8f0; background: #fff; }
.recipe-editor form { padding: 16px 20px; background: #f8fafc; }
.recipe-editor .recipe-details-fields { padding: 14px; border: 1px solid #e2e8f0; border-radius: 14px; background: #fff; }
.recipe-editor-actions { position: sticky; z-index: 2; bottom: -16px; padding: 12px 0; background: #fff; }
.recipe-ingredient-row { border-color: #e2e8f0; border-radius: 12px; }
.recipe-menu-list { display: grid; min-width: 0; gap: 14px; }
.recipe-menu-card {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(300px, 1.35fr) minmax(100px, .55fr) minmax(140px, .8fr) minmax(118px, .65fr);
  align-items: center;
  gap: 14px;
  padding: 16px;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 8px 22px rgb(15 23 42 / 4%);
}
.recipe-menu-list--staff .recipe-menu-card { grid-template-columns: minmax(300px, 1.4fr) minmax(160px, .8fr) minmax(118px, .65fr); }
.recipe-menu-list--staff .recipe-menu-availability { grid-column: 2; }
.recipe-menu-list--staff .recipe-menu-actions { grid-column: 3; }
.recipe-menu-list--tester .recipe-menu-card { grid-template-columns: minmax(300px, 1.4fr) minmax(100px, .55fr) minmax(118px, .65fr); }
.recipe-menu-list--tester .recipe-menu-sales { grid-column: 2; }
.recipe-menu-list--tester .recipe-menu-actions { grid-column: 3; }
.recipe-menu-overview {
  display: grid;
  min-width: 0;
  grid-template-columns: minmax(130px, .8fr) minmax(160px, 1.1fr);
  align-items: center;
  gap: 12px;
}
.recipe-menu-product { display: flex; min-width: 0; align-items: center; gap: 12px; }
.recipe-menu-avatar {
  display: grid;
  width: 64px;
  height: 64px;
  flex: 0 0 64px;
  overflow: hidden;
  place-items: center;
  border-radius: 16px;
  background: linear-gradient(145deg, #0ea5e9, #0f766e);
  color: #fff;
  font-size: 19px;
  font-weight: 800;
}
.recipe-menu-avatar img { width: 100%; height: 100%; object-fit: cover; }
.recipe-menu-name { display: grid; min-width: 0; justify-items: start; gap: 5px; }
.recipe-menu-name h3 { margin: 0; color: #0f172a; font-size: 15px; line-height: 1.3; overflow-wrap: anywhere; }
.recipe-menu-category { padding: 3px 9px; border: 1px solid #d1fae5; border-radius: 999px; background: #ecfdf5; color: #047857; font-size: 10px; font-weight: 700; }
.recipe-menu-name small { color: #64748b; font-size: 10px; }
.recipe-menu-ingredients, .recipe-menu-section { display: grid; min-width: 0; align-content: center; gap: 7px; }
.recipe-menu-card h4 { margin: 0; color: #94a3b8; font-size: 9px; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; }
.recipe-ingredient-tags { display: flex; min-width: 0; flex-wrap: wrap; align-content: center; gap: 5px; }
.recipe-ingredient-tag { padding: 5px 8px; border: 1px solid #e0f2fe; border-radius: 8px; background: #f0f9ff; color: #0369a1; font-size: 10px; line-height: 1.35; }
.recipe-ingredient-tag .ingredient-area { color: #64748b; }
.recipe-menu-price .recipe-price-editor { min-width: 0; flex-wrap: wrap; gap: 5px; }
.recipe-menu-price .recipe-price-editor input { width: 54px; min-width: 0; flex: 1 1 54px; min-height: 36px; padding: 6px; text-align: right; }
.recipe-menu-price .recipe-price-editor button { min-height: 36px; padding: 6px 9px; }
.recipe-menu-availability { align-content: start; }
.recipe-menu-availability .recipe-availability-editor { min-width: 0; gap: 6px; }
.recipe-menu-availability .recipe-availability-status { display: inline-flex; width: fit-content; align-items: center; gap: 6px; padding: 5px 9px; border: 1px solid #d1fae5; border-radius: 999px; background: #ecfdf5; color: #047857; font-size: 10px; font-weight: 750; }
.recipe-menu-availability .recipe-availability-status::before { width: 7px; height: 7px; border-radius: 50%; background: #10b981; content: ""; }
.recipe-menu-availability .recipe-availability-status.is-unavailable { border-color: #ffe4e6; background: #fff1f2; color: #be123c; }
.recipe-menu-availability .recipe-availability-status.is-unavailable::before { background: #f43f5e; }
.recipe-menu-availability .recipe-availability-editor > small:not(.recipe-availability-status) { color: #94a3b8; font-size: 9px; line-height: 1.35; }
.recipe-menu-availability .recipe-image-upload-group { width: 100%; align-items: stretch; }
.recipe-menu-availability .recipe-image-upload { width: 100%; min-width: 0; }
.recipe-menu-availability .recipe-image-limit { max-width: none; font-size: 9px; }
.recipe-stock-details { min-width: 0; padding-top: 2px; }
.recipe-stock-details summary { color: #475569; font-size: 10px; font-weight: 700; cursor: pointer; }
.recipe-stock-details > button,
.recipe-stock-details > .recipe-availability-stock,
.recipe-stock-details > button.sold-out-button { margin-top: 7px; }
.recipe-stock-details .recipe-availability-stock { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px; }
.recipe-stock-details .recipe-availability-stock input { width: 100%; min-width: 0; min-height: 34px; padding: 6px; font-size: 10px; }
.recipe-stock-details .recipe-availability-stock button,
.recipe-stock-details > button { min-height: 32px; padding: 5px 7px; font-size: 10px; white-space: normal; }
.recipe-menu-actions { min-width: 0; }
.recipe-menu-actions .recipe-actions { display: grid; gap: 7px; }
.recipe-menu-actions .edit-recipe-button,
.recipe-menu-actions .archive-recipe-button { width: 100%; min-width: 0; min-height: 34px; padding: 6px 8px; border-radius: 9px; font-size: 10px; }
.recipe-menu-actions .edit-recipe-button { border-color: #d1fae5; background: #ecfdf5; color: #047857; }
.recipe-menu-actions .archive-recipe-button { border-color: #ffe4e6; background: #fff1f2; color: #e11d48; }
.recipe-empty-state { padding: 32px 16px; border: 1px dashed #cbd5e1; border-radius: 14px; color: #64748b; text-align: center; }
@media (max-width: 720px) {
  .toolbar { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .toolbar-admin { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bundle-product-controls > .recipe-image-preview { flex-basis: 100%; max-width: 320px; }
  .bundle-product-controls > .recipe-image-upload-group { flex-basis: 100%; }
  .variant-groups-heading, .variant-group-entry-heading { align-items: stretch; flex-direction: column; }
  .variant-group-entry-main { width: 100%; flex: 0 1 auto; align-items: stretch; flex-direction: column; }
  .variant-group-entry-title { flex: 0 1 auto; }
  .variant-group-entry-shared-controls { width: 100%; }
  .variant-group-entry-shared-controls input { width: 120px !important; }
  .variant-group-entry-actions { width: 100%; justify-content: flex-end; }
  .variant-group-menu-list { grid-template-columns: 1fr; }
  .search-field { grid-column: 1 / -1; }
  .upload-toolbar { grid-template-columns: 1fr; }
  .recipe-details-fields { grid-template-columns: 1fr; }
  .recipe-choice-option { grid-template-columns: 1fr; }
  .subcategory-create { grid-template-columns: 1fr; }
  .recipe-ingredient-row { grid-template-columns: 1fr; }
  .page-heading, .preview-heading, .action-row { align-items: stretch; flex-direction: column; }
  .page-heading > button, .preview-heading > button, .action-row > button,
  .recipe-header-actions { width: 100%; }
  .recipe-header-actions { flex-direction: column; }
  .recipe-header-actions > button { width: 100%; }
  .recipe-menu-card { grid-template-columns: minmax(0, 1fr); align-items: stretch; }
  .recipe-menu-overview { grid-template-columns: minmax(0, .8fr) minmax(0, 1fr); }
  .recipe-menu-section, .recipe-menu-actions { grid-column: 1; }
  .recipe-menu-list--staff .recipe-menu-availability,
  .recipe-menu-list--staff .recipe-menu-actions,
  .recipe-menu-list--tester .recipe-menu-sales,
  .recipe-menu-list--tester .recipe-menu-actions { grid-column: 1; }
  .recipe-menu-actions .recipe-actions { grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); }
  th, td { padding: 9px; }
}
@media (max-width: 480px) {
  .recipe-menu-overview { grid-template-columns: minmax(0, 1fr); }
  .recipe-menu-card { padding: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .variant-group-modal-enter-active, .variant-group-modal-leave-active,
  .variant-group-modal-enter-active .variant-group-dialog,
  .variant-group-modal-leave-active .variant-group-dialog { transition-duration: .01ms; }
  .variant-group-details-enter-active, .variant-group-details-leave-active,
  .variant-group-toggle span { transition-duration: .01ms; }
}
</style>
