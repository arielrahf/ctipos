<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { supabase } from "../supabase";
import { translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { normalizeKasirMenuRows } from "../domain/recipes.js";
import { watchForToast } from "../domain/toast.js";

const props = defineProps({
  user: { type: Object, required: true }
});

const menuGroups = ref([]);
const categories = ref([]);
const sharedRecipes = ref([]);
const kasirProducts = ref([]);
const newCategory = ref({ name: "", menu_group: "Minuman" });
const newMenuGroup = ref("");
const editingMenuGroup = ref("");
const menuGroupDraft = ref("");
const editingCategoryId = ref(null);
const editingCategory = computed(() =>
  categories.value.find(item => item.id === editingCategoryId.value) || null
);
const editDraft = ref({ name: "", menu_group: "Minuman" });
const selectedRecipeIds = ref([]);
const keptCategoryRecipeIds = ref([]);
const keptCategoryProductIds = ref([]);
const recipeSearch = ref("");
const pending = ref(false);
const saving = ref(false);
const errorMessage = ref("");
watchForToast(errorMessage);
const statusMessage = ref("");
const currentCategoryRecipes = computed(() => {
  const category = categories.value.find(item => item.id === editingCategoryId.value);
  if (!category) return [];
  return sharedRecipes.value.filter(recipe =>
    categoryNameKey(recipe.category) === categoryNameKey(category.name) &&
    !recipe.is_prep_recipe
  );
});
const currentCategoryProducts = computed(() => {
  const category = categories.value.find(item => item.id === editingCategoryId.value);
  if (!category) return [];
  const categoryRecipeIds = new Set(currentCategoryRecipes.value.map(recipe => String(recipe.id)));
  return kasirProducts.value.filter(product =>
    String(product.category_id) === String(category.id) &&
    !categoryRecipeIds.has(String(product.shared_recipe_id || ""))
  );
});
const hasCategoryRecipeChanges = computed(() => {
  const keptIds = new Set(keptCategoryRecipeIds.value.map(String));
  return currentCategoryRecipes.value.some(recipe => !keptIds.has(String(recipe.id)));
});
const hasCategoryProductChanges = computed(() => {
  const keptIds = new Set(keptCategoryProductIds.value.map(String));
  return currentCategoryProducts.value.some(product => !keptIds.has(String(product.id)));
});
const availableRecipes = computed(() => {
  const category = categories.value.find(item => item.id === editingCategoryId.value);
  const search = recipeSearch.value.trim().toLocaleLowerCase("id-ID");
  if (!category) return [];
  return sharedRecipes.value.filter(recipe => {
    const matchesSearch = !search ||
      recipe.name.toLocaleLowerCase("id-ID").includes(search);
    return recipe.is_prep_recipe !== true &&
      recipe.menu_group === editDraft.value.menu_group &&
      categoryNameKey(recipe.category) !== categoryNameKey(category.name) &&
      matchesSearch;
  });
});

function describeError(error) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object") {
    const parts = [error.message, error.details, error.hint]
      .filter(value => typeof value === "string" && value);
    if (error.code) parts.push(`Kode: ${error.code}`);
    return parts.join(" — ") || JSON.stringify(error);
  }
  return String(error);
}

function categoryNameKey(name) {
  return String(name || "").trim().toLocaleLowerCase("id-ID");
}

async function loadCategories() {
  if (!supabase) {
    errorMessage.value = "Layanan aplikasi belum tersedia.";
    return false;
  }

  pending.value = true;
  errorMessage.value = "";
  try {
    const [categoriesResult, recipesResult, productsResult, menuGroupsResult] = await Promise.all([
      supabase
        .from("categories")
        .select("id, name, menu_group")
        .order("menu_group", { ascending: true })
        .order("name", { ascending: true }),
      supabase
        .from("barista_recipes_shared")
        .select("id, recipe_area, menu_group, name, category, is_prep_recipe, is_active")
        .eq("is_active", true),
      supabase
        .from("products")
        .select("id, name, category_id, recipe_area, shared_recipe_id, is_active"),
      supabase
        .from("kasir_menu_groups")
        .select("name")
        .order("name", { ascending: true })
    ]);
    const queryError = categoriesResult.error || recipesResult.error ||
      productsResult.error || menuGroupsResult.error;
    if (queryError) throw queryError;

    menuGroups.value = (menuGroupsResult.data || []).map(group => group.name);
    if (!menuGroups.value.includes(newCategory.value.menu_group)) {
      newCategory.value.menu_group = menuGroups.value[0] || "";
    }
    sharedRecipes.value = recipesResult.data || [];
    kasirProducts.value = productsResult.data || [];
    const recipeCounts = new Map();
    for (const recipe of sharedRecipes.value) {
      const key = categoryNameKey(recipe.category);
      if (key) recipeCounts.set(key, (recipeCounts.get(key) || 0) + 1);
    }
    const productCounts = new Map();
    for (const product of kasirProducts.value.filter(item => item.is_active)) {
      const key = String(product.category_id ?? "");
      if (key) productCounts.set(key, (productCounts.get(key) || 0) + 1);
    }
    categories.value = (categoriesResult.data || []).map(category => ({
      ...category,
      recipeCount: recipeCounts.get(categoryNameKey(category.name)) || 0,
      productCount: productCounts.get(String(category.id)) || 0
    }));
    return true;
  } catch (error) {
    console.error("Gagal memuat kategori Kasir:", error);
    errorMessage.value = `Kategori gagal dimuat: ${describeError(error)}`;
    return false;
  } finally {
    pending.value = false;
  }
}

function validateCategory(name, menuGroup) {
  const normalizedName = String(name || "").trim();
  if (!normalizedName || normalizedName.length > 40) {
    return "Nama subkategori wajib diisi dan maksimal 40 karakter.";
  }
  if (!menuGroups.value.includes(menuGroup)) {
    return "Pilih kelompok menu yang tersedia.";
  }
  return "";
}

async function saveMenuGroup(action, name, newName = "") {
  if (saving.value) return;
  const normalizedName = String(name || "").trim();
  const normalizedNewName = String(newName || "").trim();
  if (!normalizedName || (action === "update" && !normalizedNewName)) {
    errorMessage.value = "Nama kelompok menu wajib diisi dan maksimal 40 karakter.";
    return;
  }
  if (normalizedName.length > 40 || normalizedNewName.length > 40) {
    errorMessage.value = "Nama kelompok menu wajib diisi dan maksimal 40 karakter.";
    return;
  }
  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { error } = await supabase.rpc("manage_kasir_menu_group", {
      p_action: action,
      p_name: normalizedName,
      p_new_name: action === "update" ? normalizedNewName : null
    });
    if (error) throw error;
    editingMenuGroup.value = "";
    menuGroupDraft.value = "";
    newMenuGroup.value = "";
    statusMessage.value = action === "create"
      ? `Kelompok menu "${normalizedName}" berhasil ditambahkan.`
      : action === "update"
        ? `Kelompok menu "${normalizedNewName}" berhasil diperbarui.`
        : `Kelompok menu "${normalizedName}" berhasil dihapus.`;
    for (const table of ["kasir_menu_groups", "categories", "barista_recipes_shared", "products"]) {
      window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
        detail: { table }
      }));
    }
    await loadCategories();
  } catch (error) {
    console.error("Gagal mengelola kelompok menu:", error);
    errorMessage.value = `Kelompok menu gagal diperbarui: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

function startEditingMenuGroup(name) {
  editingMenuGroup.value = name;
  menuGroupDraft.value = name;
  errorMessage.value = "";
  statusMessage.value = "";
}

async function deleteMenuGroup(name) {
  const confirmed = await requestConfirmation(`Hapus kelompok menu "${name}"?`, {
    confirmLabel: "Hapus kelompok"
  });
  if (!confirmed) return;
  await saveMenuGroup("delete", name);
}

async function saveNewCategory() {
  if (saving.value) return;
  const name = String(newCategory.value.name || "").trim();
  const validationError = validateCategory(name, newCategory.value.menu_group);
  if (validationError) {
    errorMessage.value = validationError;
    return;
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { error } = await supabase.rpc("manage_kasir_category", {
      p_action: "create",
      p_name: name,
      p_menu_group: newCategory.value.menu_group
    });
    if (error) throw error;
    newCategory.value = { name: "", menu_group: "Minuman" };
    statusMessage.value = `Subkategori "${name}" berhasil ditambahkan.`;
    await loadCategories();
  } catch (error) {
    console.error("Gagal menambahkan subkategori:", error);
    errorMessage.value = `Subkategori gagal ditambahkan: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

function startEditing(category) {
  editingCategoryId.value = category.id;
  editDraft.value = { name: category.name, menu_group: category.menu_group };
  selectedRecipeIds.value = [];
  keptCategoryRecipeIds.value = currentCategoryRecipes.value.map(recipe => String(recipe.id));
  keptCategoryProductIds.value = currentCategoryProducts.value.map(product => String(product.id));
  recipeSearch.value = "";
  errorMessage.value = "";
  statusMessage.value = "";
}

function cancelEditing() {
  editingCategoryId.value = null;
  editDraft.value = { name: "", menu_group: "Minuman" };
  selectedRecipeIds.value = [];
  keptCategoryRecipeIds.value = [];
  keptCategoryProductIds.value = [];
  recipeSearch.value = "";
}

async function saveCategory(category) {
  if (saving.value) return;
  const name = String(editDraft.value.name || "").trim();
  const validationError = validateCategory(name, editDraft.value.menu_group);
  if (validationError) {
    errorMessage.value = validationError;
    return;
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { error } = await supabase.rpc("manage_kasir_category", {
      p_action: "update",
      p_category_id: category.id,
      p_name: name,
      p_menu_group: editDraft.value.menu_group
    });
    if (error) throw error;
    cancelEditing();
    statusMessage.value = `Subkategori "${name}" berhasil diperbarui.`;
    await loadCategories();
  } catch (error) {
    console.error("Gagal memperbarui subkategori:", error);
    errorMessage.value = `Subkategori gagal diperbarui: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

function canAssignRecipes(category) {
  return String(editDraft.value.name || "").trim() === category.name &&
    editDraft.value.menu_group === category.menu_group;
}

async function assignRecipes(category) {
  if (saving.value || !selectedRecipeIds.value.length) return;
  if (!canAssignRecipes(category)) {
    errorMessage.value = "Simpan perubahan nama atau kelompok kategori terlebih dahulu.";
    return;
  }
  if (!props.user?.id) {
    errorMessage.value = "Akun pengguna tidak tersedia untuk memperbarui menu.";
    return;
  }

  const selectedIds = [...new Set(selectedRecipeIds.value.map(String))];
  const selectedRecipes = sharedRecipes.value.filter(recipe =>
    selectedIds.includes(String(recipe.id)) &&
    recipe.is_prep_recipe !== true &&
    recipe.menu_group === category.menu_group &&
    categoryNameKey(recipe.category) !== categoryNameKey(category.name)
  );
  if (selectedRecipes.length !== selectedIds.length) {
    errorMessage.value = "Daftar menu berubah. Muat ulang kategori lalu pilih menu kembali.";
    return;
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  let assignedRecipeIds = [];
  let assignmentComplete = false;
  let productsSynced = false;
  try {
    const { data, error } = await supabase
      .from("barista_recipes_shared")
      .update({
        category: category.name,
        menu_group: category.menu_group,
        updated_by: props.user.id,
        updated_at: new Date().toISOString()
      })
      .in("id", selectedIds)
      .eq("is_active", true)
      .select("id");
    if (error) throw error;
    assignedRecipeIds = (data || []).map(recipe => String(recipe.id));
    if (assignedRecipeIds.length !== selectedIds.length) {
      throw new Error("Sebagian menu tidak berhasil diperbarui. Muat ulang data sebelum mencoba kembali.");
    }
    assignmentComplete = true;

    const selectedIdSet = new Set(assignedRecipeIds);
    sharedRecipes.value = sharedRecipes.value.map(recipe =>
      selectedIdSet.has(String(recipe.id))
        ? { ...recipe, category: category.name, menu_group: category.menu_group }
        : recipe
    );
    selectedRecipeIds.value = [];
    recipeSearch.value = "";

    const affectedAreas = [...new Set(selectedRecipes.map(recipe => recipe.recipe_area))];
    for (const recipeArea of affectedAreas) {
      const menus = normalizeKasirMenuRows(
        sharedRecipes.value.filter(recipe =>
          recipe.recipe_area === recipeArea && recipe.is_active !== false
        ),
        recipeArea
      );
      const { error: syncError } = await supabase.rpc(
        "sync_kasir_products_from_barista_recipes",
        { p_menus: menus, p_recipe_area: recipeArea }
      );
      if (syncError) throw syncError;
    }
    productsSynced = true;

    if (!await loadCategories()) {
      throw new Error("Perubahan tersimpan, tetapi daftar kategori gagal dimuat ulang.");
    }
    statusMessage.value =
      `${selectedRecipes.length} menu berhasil dipindahkan ke kategori "${category.name}" dan disinkronkan ke Kasir.`;
  } catch (error) {
    console.error("Gagal menambahkan menu resep ke kategori:", error);
    if (assignedRecipeIds.length && !productsSynced) await loadCategories();
    errorMessage.value = !assignmentComplete
      ? assignedRecipeIds.length
        ? `Sebagian menu mungkin sudah dipindahkan. Muat ulang data: ${describeError(error)}`
        : `Menu gagal dipindahkan ke kategori: ${describeError(error)}`
      : productsSynced
        ? `Menu sudah dipindahkan dan disinkronkan ke Kasir, tetapi daftar kategori gagal dimuat ulang: ${describeError(error)}`
        : `Menu sudah dipindahkan ke kategori, tetapi sinkronisasi Kasir gagal: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

async function saveCategoryRecipes(category) {
  if (saving.value) return;
  const keptIds = new Set(keptCategoryRecipeIds.value.map(String));
  const removedRecipes = currentCategoryRecipes.value.filter(recipe =>
    !keptIds.has(String(recipe.id))
  );
  if (!removedRecipes.length) return;
  if (!props.user?.id) {
    errorMessage.value = "Akun pengguna tidak tersedia untuk memperbarui menu.";
    return;
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  let removedRecipeIds = [];
  let removalComplete = false;
  let productsSynced = false;
  try {
    const removedIds = removedRecipes.map(recipe => String(recipe.id));
    const { data, error } = await supabase
      .from("barista_recipes_shared")
      .update({
        category: "",
        menu_group: category.menu_group,
        updated_by: props.user.id,
        updated_at: new Date().toISOString()
      })
      .in("id", removedIds)
      .eq("is_active", true)
      .select("id");
    if (error) throw error;
    removedRecipeIds = (data || []).map(recipe => String(recipe.id));
    if (removedRecipeIds.length !== removedIds.length) {
      throw new Error("Sebagian menu tidak berhasil dikeluarkan. Muat ulang data sebelum mencoba kembali.");
    }
    removalComplete = true;

    const removedIdSet = new Set(removedRecipeIds);
    sharedRecipes.value = sharedRecipes.value.map(recipe =>
      removedIdSet.has(String(recipe.id))
        ? { ...recipe, category: "", menu_group: category.menu_group }
        : recipe
    );
    keptCategoryRecipeIds.value = currentCategoryRecipes.value.map(recipe => String(recipe.id));

    const affectedAreas = [...new Set(removedRecipes.map(recipe => recipe.recipe_area))];
    for (const recipeArea of affectedAreas) {
      const menus = normalizeKasirMenuRows(
        sharedRecipes.value.filter(recipe =>
          recipe.recipe_area === recipeArea && recipe.is_active !== false
        ),
        recipeArea
      );
      const { error: syncError } = await supabase.rpc(
        "sync_kasir_products_from_barista_recipes",
        { p_menus: menus, p_recipe_area: recipeArea }
      );
      if (syncError) throw syncError;
    }
    productsSynced = true;

    if (!await loadCategories()) {
      throw new Error("Perubahan tersimpan, tetapi daftar kategori gagal dimuat ulang.");
    }
    statusMessage.value =
      `${removedRecipes.length} menu berhasil dikeluarkan dari kategori "${category.name}" dan disinkronkan ke Kasir.`;
  } catch (error) {
    console.error("Gagal mengeluarkan menu resep dari kategori:", error);
    if (removedRecipeIds.length && !productsSynced) await loadCategories();
    errorMessage.value = !removalComplete
      ? removedRecipeIds.length
        ? `Sebagian menu mungkin sudah dikeluarkan. Muat ulang data: ${describeError(error)}`
        : `Menu gagal dikeluarkan dari kategori: ${describeError(error)}`
      : productsSynced
        ? `Menu sudah dikeluarkan dan disinkronkan ke Kasir, tetapi daftar kategori gagal dimuat ulang: ${describeError(error)}`
        : `Menu sudah dikeluarkan dari kategori, tetapi sinkronisasi Kasir gagal: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

async function saveCategoryProducts(category) {
  if (saving.value) return;
  const keptIds = new Set(keptCategoryProductIds.value.map(String));
  const removedProducts = currentCategoryProducts.value.filter(product =>
    !keptIds.has(String(product.id))
  );
  if (!removedProducts.length) return;

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  let removalComplete = false;
  try {
    const removedIds = removedProducts.map(product => String(product.id));
    const { data, error } = await supabase.rpc("remove_kasir_products_from_category", {
      p_category_id: category.id,
      p_product_ids: removedIds
    });
    if (error) throw error;
    if (Number(data) !== removedIds.length) {
      throw new Error("Sebagian produk tidak berhasil dikeluarkan. Muat ulang data sebelum mencoba kembali.");
    }
    removalComplete = true;

    const removedIdSet = new Set(removedIds);
    kasirProducts.value = kasirProducts.value.map(product =>
      removedIdSet.has(String(product.id))
        ? { ...product, category_id: null }
        : product
    );
    keptCategoryProductIds.value = currentCategoryProducts.value.map(product => String(product.id));
    if (!await loadCategories()) {
      throw new Error("Perubahan tersimpan, tetapi daftar kategori gagal dimuat ulang.");
    }
    statusMessage.value =
      `${removedProducts.length} produk berhasil dikeluarkan dari kategori "${category.name}".`;
  } catch (error) {
    console.error("Gagal mengeluarkan produk dari kategori:", error);
    if (!removalComplete && removedProducts.length) await loadCategories();
    errorMessage.value = removalComplete
      ? `Produk sudah dikeluarkan dari kategori, tetapi daftar kategori gagal dimuat ulang: ${describeError(error)}`
      : `Produk gagal dikeluarkan dari kategori: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

async function deleteCategory(category) {
  if (saving.value) return;
  if (category.recipeCount || category.productCount) {
    errorMessage.value =
      `Subkategori "${category.name}" masih dipakai ${category.recipeCount} resep dan ${category.productCount} produk. Pindahkan menu terlebih dahulu.`;
    return;
  }
  const confirmed = await requestConfirmation(`${translate("Hapus subkategori")} "${category.name}"?`, {
    confirmLabel: translate("Hapus subkategori"),
    tone: "danger"
  });
  if (!confirmed) return;

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { error } = await supabase.rpc("manage_kasir_category", {
      p_action: "delete",
      p_category_id: category.id
    });
    if (error) throw error;
    statusMessage.value = `Subkategori "${category.name}" berhasil dihapus.`;
    await loadCategories();
  } catch (error) {
    console.error("Gagal menghapus subkategori:", error);
    errorMessage.value = `Subkategori gagal dihapus: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

function onSharedDataUpdated(event) {
  if (["categories", "barista_recipes_shared", "products", "kasir_menu_groups"].includes(event.detail?.table) && !saving.value) {
    void loadCategories();
  }
}

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadCategories();
});

onBeforeUnmount(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="page-section categories-page">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("MENU KASIR") }}</p>
        <h1>{{ translate("Kelola Kategori") }}</h1>
        <p class="muted">
          {{ translate("Kelola kelompok utama dan subkategori yang tampil di Kasir.") }}
        </p>
      </div>
      <button class="secondary-button" type="button" :disabled="pending || saving" @click="loadCategories">
        {{ pending ? translate("Memuat...") : translate("Muat ulang") }}
      </button>
    </div>

    <p v-if="statusMessage && !editingCategory" class="notice" role="status">{{ translate(statusMessage) }}</p>

    <section class="card category-list-card">
      <div class="category-list-heading">
        <div>
          <h2>{{ translate("Kelompok utama Kasir") }}</h2>
          <span>{{ translate("Tambah atau ubah tab kategori utama yang tampil di Kasir.") }}</span>
        </div>
        <span>{{ menuGroups.length }} {{ translate("kelompok") }}</span>
      </div>
      <form class="category-form" @submit.prevent="saveMenuGroup('create', newMenuGroup)">
        <label>
          {{ translate("Nama kelompok baru") }}
          <input
            v-model="newMenuGroup"
            maxlength="40"
            :placeholder="translate('Contoh: Bundling')"
            :disabled="saving"
            required
          />
        </label>
        <button class="primary-button" type="submit" :disabled="saving">
          {{ saving ? translate("Menyimpan...") : translate("Tambah kelompok") }}
        </button>
      </form>
      <p v-if="!menuGroups.length" class="muted">{{ translate("Belum ada kelompok menu.") }}</p>
      <div v-else class="category-list menu-group-list">
        <article v-for="group in menuGroups" :key="group" class="category-entry">
          <template v-if="editingMenuGroup === group">
            <label class="menu-group-edit-field">
              {{ translate("Nama kelompok") }}
              <input v-model="menuGroupDraft" maxlength="40" :disabled="saving" />
            </label>
            <div class="category-actions">
              <button
                class="primary-button"
                type="button"
                :disabled="saving"
                @click="saveMenuGroup('update', group, menuGroupDraft)"
              >
                {{ translate("Simpan") }}
              </button>
              <button class="secondary-button" type="button" :disabled="saving" @click="editingMenuGroup = ''">
                {{ translate("Batal") }}
              </button>
            </div>
          </template>
          <template v-else>
            <div class="category-entry-details"><strong>{{ group }}</strong></div>
            <div class="category-actions">
              <button class="secondary-button" type="button" :disabled="saving" @click="startEditingMenuGroup(group)">
                {{ translate("Edit") }}
              </button>
              <button class="category-delete-button" type="button" :disabled="saving" @click="deleteMenuGroup(group)">
                {{ translate("Hapus") }}
              </button>
            </div>
          </template>
        </article>
      </div>
    </section>

    <section class="card category-create-card">
      <h2>{{ translate("Tambah subkategori") }}</h2>
      <form class="category-form" @submit.prevent="saveNewCategory">
        <label>
          {{ translate("Nama subkategori") }}
          <input
            v-model="newCategory.name"
            :aria-label="translate('Nama subkategori baru')"
            maxlength="40"
            :placeholder="translate('Contoh: Hot Coffee')"
            :disabled="saving"
            required
          />
        </label>
        <label>
          {{ translate("Kelompok menu") }}
          <select v-model="newCategory.menu_group" :aria-label="translate('Kelompok menu subkategori baru')" :disabled="saving">
            <option v-for="group in menuGroups" :key="group" :value="group">{{ translate(group) }}</option>
          </select>
        </label>
        <button class="primary-button" type="submit" :disabled="saving">
          {{ saving ? translate("Menyimpan...") : translate("Tambah subkategori") }}
        </button>
      </form>
    </section>

    <section class="card category-list-card">
      <div class="category-list-heading">
        <h2>{{ translate("Daftar subkategori") }}</h2>
        <span>{{ categories.length }} {{ translate("kategori") }}</span>
      </div>
      <p v-if="pending && !categories.length" class="muted">{{ translate("Memuat daftar kategori...") }}</p>
      <p v-else-if="!categories.length" class="muted">{{ translate("Belum ada subkategori.") }}</p>
      <div v-else class="category-list">
        <article v-for="category in categories" :key="category.id" class="category-entry">
          <div class="category-entry-details">
            <strong>{{ category.name }}</strong>
            <span>{{ translate(category.menu_group) }} · {{ category.recipeCount }} {{ translate("resep") }} · {{ category.productCount }} {{ translate("produk") }}</span>
          </div>
          <div class="category-actions">
            <button class="secondary-button" type="button" :disabled="saving" @click="startEditing(category)">
              {{ translate("Edit") }}
            </button>
            <button
              class="category-delete-button"
              type="button"
              :disabled="saving || category.recipeCount > 0 || category.productCount > 0"
              @click="deleteCategory(category)"
            >
              {{ translate("Hapus") }}
            </button>
          </div>
          <small v-if="category.recipeCount || category.productCount" class="category-delete-note">
            {{ translate("Pindahkan resep/produk terlebih dahulu untuk menghapus kategori ini.") }}
          </small>
        </article>
      </div>
    </section>

    <Transition name="category-modal">
      <div
        v-if="editingCategory"
        class="category-modal-backdrop"
        @click.self="!saving && cancelEditing()"
      >
        <section
          class="category-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="category-modal-title"
          @keydown.esc.stop="!saving && cancelEditing()"
        >
          <div class="category-modal-heading">
            <div>
              <h2 id="category-modal-title">{{ translate("Edit subkategori") }}</h2>
              <p>{{ editingCategory.name }}</p>
            </div>
            <button
              class="category-modal-close"
              type="button"
              :aria-label="translate('Tutup')"
              :disabled="saving"
              @click="cancelEditing"
            >×</button>
          </div>
          <p v-if="statusMessage" class="notice" role="status">{{ translate(statusMessage) }}</p>
          <template v-if="editingCategory">
            <div class="category-edit-grid">
              <label>
                {{ translate("Nama subkategori") }}
                <input v-model="editDraft.name" maxlength="40" :disabled="saving" />
              </label>
              <label>
                {{ translate("Kelompok menu") }}
                <select v-model="editDraft.menu_group" :disabled="saving">
                  <option v-for="group in menuGroups" :key="group" :value="group">{{ translate(group) }}</option>
                </select>
              </label>
            </div>
            <section class="category-recipe-manager" :aria-label="translate('Menu resep kategori')">
              <div>
                <h3>{{ translate("Menu resep dalam kategori ini") }}</h3>
                <p v-if="!currentCategoryRecipes.length" class="muted">
                  {{ translate("Belum ada menu resep dalam kategori ini.") }}
                </p>
                <ul v-else class="category-recipe-current-list">
                  <li v-for="recipe in currentCategoryRecipes" :key="recipe.id">
                    <label class="category-recipe-current-option">
                      <input
                        v-model="keptCategoryRecipeIds"
                        type="checkbox"
                        :value="String(recipe.id)"
                        :disabled="saving"
                      />
                      <span>{{ recipe.name }}</span>
                      <small>{{ recipe.recipe_area === "kitchen" ? "Kitchen" : "Barista" }}</small>
                    </label>
                  </li>
                </ul>
                <button
                  v-if="currentCategoryRecipes.length"
                  class="primary-button"
                  type="button"
                  :disabled="saving || !hasCategoryRecipeChanges"
                  @click="saveCategoryRecipes(editingCategory)"
                >
                  {{ saving ? translate("Menyimpan...") : translate("Simpan perubahan menu") }}
                </button>
              </div>
              <div class="category-product-manager">
                <h3>{{ translate("Produk Kasir dalam kategori ini") }}</h3>
                <p v-if="!currentCategoryProducts.length" class="muted">
                  {{ translate("Belum ada produk Kasir dalam kategori ini.") }}
                </p>
                <ul v-else class="category-recipe-current-list">
                  <li v-for="product in currentCategoryProducts" :key="product.id">
                    <label class="category-recipe-current-option">
                      <input
                        v-model="keptCategoryProductIds"
                        type="checkbox"
                        :value="String(product.id)"
                        :disabled="saving"
                      />
                      <span>{{ product.name }}</span>
                      <small>
                        {{ product.is_active ? translate("Aktif") : translate("Diarsipkan") }}
                        · {{ product.recipe_area === "kitchen" ? "Kitchen" : "Barista" }}
                      </small>
                    </label>
                  </li>
                </ul>
                <button
                  v-if="currentCategoryProducts.length"
                  class="primary-button"
                  type="button"
                  :disabled="saving || !hasCategoryProductChanges"
                  @click="saveCategoryProducts(editingCategory)"
                >
                  {{ saving ? translate("Menyimpan...") : translate("Simpan perubahan produk") }}
                </button>
              </div>
              <div class="category-recipe-add">
                <h3>{{ translate("Tambahkan menu dari resep") }}</h3>
                <p class="muted">
                  {{ translate("Pilih menu") }} {{ translate(editDraft.menu_group) }} {{ translate("yang ingin dimasukkan.") }}
                  {{ translate("Menu yang dipilih akan dipindahkan dari kategori sebelumnya.") }}
                </p>
                <p v-if="!canAssignRecipes(editingCategory)" class="category-recipe-save-note">
                  {{ translate("Simpan perubahan nama atau kelompok kategori sebelum menambahkan menu.") }}
                </p>
                <label class="category-recipe-search">
                  {{ translate("Cari menu") }}
                  <input v-model="recipeSearch" type="search" :placeholder="translate('Ketik nama menu...')" :disabled="saving" />
                </label>
                <div v-if="availableRecipes.length" class="category-recipe-options">
                  <label v-for="recipe in availableRecipes" :key="recipe.id" class="category-recipe-option">
                    <input
                      v-model="selectedRecipeIds"
                      type="checkbox"
                      :value="String(recipe.id)"
                      :disabled="saving || !canAssignRecipes(editingCategory)"
                    />
                    <span>{{ recipe.name }}</span>
                    <small>{{ recipe.recipe_area === "kitchen" ? "Kitchen" : "Barista" }}</small>
                  </label>
                </div>
                <p v-else class="muted">
                  {{ translate("Tidak ada menu resep lain untuk kelompok") }} {{ translate(editDraft.menu_group) }}.
                </p>
                <button
                  class="primary-button"
                  type="button"
                  :disabled="saving || !selectedRecipeIds.length || !canAssignRecipes(editingCategory)"
                  @click="assignRecipes(editingCategory)"
                >
                  {{ saving ? translate("Menyimpan...") : `${translate("Tambahkan menu terpilih")} (${selectedRecipeIds.length})` }}
                </button>
              </div>
            </section>
          </template>
          <div class="category-modal-actions">
            <button class="secondary-button" type="button" :disabled="saving" @click="cancelEditing">
              {{ translate("Batal") }}
            </button>
            <button class="primary-button" type="button" :disabled="saving" @click="saveCategory(editingCategory)">
              {{ saving ? translate("Menyimpan...") : translate("Simpan") }}
            </button>
          </div>
        </section>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.categories-page > .section-heading { align-items: flex-end; }
.categories-page > .section-heading h1 { color: #0f172a; font-size: clamp(24px, 3vw, 30px); letter-spacing: -.045em; }
.categories-page > .section-heading .eyebrow { color: #047857; font-size: 11px; letter-spacing: .13em; }
.categories-page .card { border-color: #e2e8f0; border-radius: 16px; background: #fff; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.category-create-card, .category-list-card { margin-bottom: 14px; }
.category-create-card h2, .category-list-heading h2 { margin: 0; font-size: 17px; }
.category-form {
  display: grid;
  grid-template-columns: minmax(180px, 1fr) minmax(160px, .7fr) auto;
  align-items: end;
  gap: 10px;
  margin-top: 14px;
}
.category-form label, .category-edit-grid label {
  display: grid;
  gap: 6px;
  color: #53656c;
  font-size: 12px;
  font-weight: 650;
}
.category-edit-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.category-form button, .category-actions button { min-height: 42px; }
.category-list-heading, .category-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.category-list-heading { margin-bottom: 12px; }
.category-list-heading span, .category-entry-details span { color: #6b7b82; font-size: 12px; }
.category-list { display: grid; }
.category-entry {
  flex-wrap: wrap;
  padding: 12px 0;
  border-top: 1px solid #edf1f0;
}
.category-entry-details { display: grid; gap: 4px; min-width: 180px; }
.category-actions { display: flex; flex-wrap: wrap; gap: 7px; }
.category-delete-button {
  min-height: 40px;
  padding: 9px 13px;
  border: 1px solid #f1c7c4;
  border-radius: 10px;
  background: #fff;
  color: #a43535;
  font-weight: 700;
}
.category-delete-note { flex-basis: 100%; color: #7d5b19; }
.category-edit-grid { width: 100%; margin: 0; }
.category-recipe-manager {
  display: grid;
  width: 100%;
  gap: 16px;
  padding-top: 14px;
  border-top: 1px solid #edf1f0;
}
.category-recipe-manager h3, .category-product-manager h3 { margin: 0 0 6px; font-size: 14px; }
.category-recipe-manager p { margin: 0; }
.category-product-manager { display: grid; gap: 8px; }
.category-recipe-current-list { display: grid; gap: 5px; margin: 8px 0; padding: 0; list-style: none; }
.category-recipe-current-option { display: flex; min-height: 30px; align-items: center; gap: 9px; cursor: pointer; }
.category-recipe-current-option input, .category-recipe-option input { width: 18px; min-width: 18px; height: 18px; min-height: 18px; margin: 0; padding: 0; accent-color: #087e72; }
.category-recipe-current-option > span, .category-recipe-option small, .category-recipe-current-option small { color: #6b7b82; font-size: 11px; }
.category-recipe-current-option > span { flex: 1; color: inherit; font-size: inherit; }
.category-recipe-add { display: grid; gap: 9px; }
.category-recipe-save-note { color: #7d5b19; font-size: 12px; }
.category-recipe-search { display: grid; gap: 6px; color: #53656c; font-size: 12px; font-weight: 650; }
.category-recipe-search input { min-height: 38px; padding: 8px 10px; }
.category-recipe-options { display: grid; max-height: 240px; gap: 4px; overflow-y: auto; padding: 6px 10px; border: 1px solid #edf1f0; border-radius: 9px; }
.category-recipe-option { display: flex; min-height: 36px; align-items: center; gap: 9px; cursor: pointer; }
.category-recipe-option span { flex: 1; }
.category-recipe-add > button { justify-self: start; }
.category-modal-backdrop { position: fixed; z-index: 1200; inset: 0; display: grid; place-items: center; overflow-y: auto; padding: 16px; background: rgb(18 38 41 / 52%); }
.category-modal { display: grid; width: min(100%, 760px); max-height: calc(100dvh - 32px); gap: 16px; overflow-y: auto; padding: 20px; border: 1px solid #e1e9e9; border-radius: 16px; background: #fff; box-shadow: 0 24px 70px rgb(0 0 0 / 28%); }
.category-modal-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.category-modal-heading h2, .category-modal-heading p { margin: 0; }
.category-modal-heading h2 { font-size: 19px; }
.category-modal-heading p { margin-top: 5px; color: #6b7b82; font-size: 13px; }
.category-modal-close { width: 34px; height: 34px; flex: 0 0 auto; border: 0; border-radius: 50%; background: #f1f5f4; color: #53656c; font-size: 23px; cursor: pointer; }
.category-modal-close:disabled { cursor: wait; opacity: .6; }
.category-modal-actions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 12px; border-top: 1px solid #edf1f0; }
.category-modal-actions button { min-height: 40px; }
.category-modal-enter-active, .category-modal-leave-active { transition: opacity .18s ease; }
.category-modal-enter-active .category-modal, .category-modal-leave-active .category-modal { transition: opacity .18s ease, transform .2s cubic-bezier(.2, .8, .2, 1); }
.category-modal-enter-from, .category-modal-leave-to { opacity: 0; }
.category-modal-enter-from .category-modal, .category-modal-leave-to .category-modal { opacity: 0; transform: translateY(10px) scale(.97); }
@media (max-width: 720px) {
  .category-form, .category-edit-grid { grid-template-columns: 1fr; }
  .category-form > button { width: 100%; }
  .category-recipe-add > button { width: 100%; }
  .category-modal { padding: 16px; }
  .category-modal-actions { flex-direction: column-reverse; }
  .category-modal-actions button { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .category-modal-enter-active, .category-modal-leave-active,
  .category-modal-enter-active .category-modal, .category-modal-leave-active .category-modal {
    transition: none;
  }
}
</style>
