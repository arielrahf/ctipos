<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { supabase } from "../supabase";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";

defineProps({
  user: { type: Object, required: true }
});

const menuGroups = ["Makanan", "Minuman"];
const categories = ref([]);
const newCategory = ref({ name: "", menu_group: "Minuman" });
const editingCategoryId = ref(null);
const editDraft = ref({ name: "", menu_group: "Minuman" });
const pending = ref(false);
const saving = ref(false);
const errorMessage = ref("");
watchForToast(errorMessage);
const statusMessage = ref("");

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
    errorMessage.value = "Konfigurasi Supabase belum tersedia.";
    return false;
  }

  pending.value = true;
  errorMessage.value = "";
  try {
    const [categoriesResult, recipesResult, productsResult] = await Promise.all([
      supabase
        .from("categories")
        .select("id, name, menu_group")
        .order("menu_group", { ascending: true })
        .order("name", { ascending: true }),
      supabase
        .from("barista_recipes_shared")
        .select("category")
        .eq("is_active", true),
      supabase
        .from("products")
        .select("category_id")
        .eq("is_active", true)
    ]);
    const queryError = categoriesResult.error || recipesResult.error || productsResult.error;
    if (queryError) throw queryError;

    const recipeCounts = new Map();
    for (const recipe of recipesResult.data || []) {
      const key = categoryNameKey(recipe.category);
      if (key) recipeCounts.set(key, (recipeCounts.get(key) || 0) + 1);
    }
    const productCounts = new Map();
    for (const product of productsResult.data || []) {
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
  if (!menuGroups.includes(menuGroup)) {
    return "Pilih kelompok menu Makanan atau Minuman.";
  }
  return "";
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
  errorMessage.value = "";
  statusMessage.value = "";
}

function cancelEditing() {
  editingCategoryId.value = null;
  editDraft.value = { name: "", menu_group: "Minuman" };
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

async function deleteCategory(category) {
  if (saving.value) return;
  if (category.recipeCount || category.productCount) {
    errorMessage.value =
      `Subkategori "${category.name}" masih dipakai ${category.recipeCount} resep dan ${category.productCount} produk. Pindahkan menu terlebih dahulu.`;
    return;
  }
  const confirmed = await requestConfirmation(`Hapus subkategori "${category.name}"?`, {
    confirmLabel: "Hapus subkategori",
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
  if (event.detail?.table === "categories" && !saving.value) {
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
        <p class="eyebrow">MENU KASIR</p>
        <h1>Kelola Kategori</h1>
        <p class="muted">
          Tambah, ubah nama, atau pindahkan subkategori antara kelompok Makanan dan Minuman.
          Kelompok utama di Kasir tetap.
        </p>
      </div>
      <button class="secondary-button" type="button" :disabled="pending || saving" @click="loadCategories">
        {{ pending ? "Memuat..." : "Muat ulang" }}
      </button>
    </div>

    <p v-if="statusMessage" class="notice" role="status">{{ statusMessage }}</p>

    <section class="card category-create-card">
      <h2>Tambah subkategori</h2>
      <form class="category-form" @submit.prevent="saveNewCategory">
        <label>
          Nama subkategori
          <input
            v-model="newCategory.name"
            aria-label="Nama subkategori baru"
            maxlength="40"
            placeholder="Contoh: Hot Coffee"
            :disabled="saving"
            required
          />
        </label>
        <label>
          Kelompok menu
          <select v-model="newCategory.menu_group" aria-label="Kelompok menu subkategori baru" :disabled="saving">
            <option v-for="group in menuGroups" :key="group" :value="group">{{ group }}</option>
          </select>
        </label>
        <button class="primary-button" type="submit" :disabled="saving">
          {{ saving ? "Menyimpan..." : "Tambah subkategori" }}
        </button>
      </form>
    </section>

    <section class="card category-list-card">
      <div class="category-list-heading">
        <h2>Daftar subkategori</h2>
        <span>{{ categories.length }} kategori</span>
      </div>
      <p v-if="pending && !categories.length" class="muted">Memuat daftar kategori...</p>
      <p v-else-if="!categories.length" class="muted">Belum ada subkategori.</p>
      <div v-else class="category-list">
        <article v-for="category in categories" :key="category.id" class="category-entry">
          <template v-if="editingCategoryId === category.id">
            <div class="category-edit-grid">
              <label>
                Nama subkategori
                <input v-model="editDraft.name" maxlength="40" :disabled="saving" />
              </label>
              <label>
                Kelompok menu
                <select v-model="editDraft.menu_group" :disabled="saving">
                  <option v-for="group in menuGroups" :key="group" :value="group">{{ group }}</option>
                </select>
              </label>
              <div class="category-actions">
                <button class="primary-button" type="button" :disabled="saving" @click="saveCategory(category)">
                  {{ saving ? "Menyimpan..." : "Simpan" }}
                </button>
                <button class="secondary-button" type="button" :disabled="saving" @click="cancelEditing">
                  Batal
                </button>
              </div>
            </div>
          </template>
          <template v-else>
            <div class="category-entry-details">
              <strong>{{ category.name }}</strong>
              <span>{{ category.menu_group }} · {{ category.recipeCount }} resep · {{ category.productCount }} produk</span>
            </div>
            <div class="category-actions">
              <button class="secondary-button" type="button" :disabled="saving" @click="startEditing(category)">
                Edit
              </button>
              <button
                class="category-delete-button"
                type="button"
                :disabled="saving || category.recipeCount > 0 || category.productCount > 0"
                @click="deleteCategory(category)"
              >
                Hapus
              </button>
            </div>
            <small v-if="category.recipeCount || category.productCount" class="category-delete-note">
              Pindahkan resep/produk terlebih dahulu untuk menghapus kategori ini.
            </small>
          </template>
        </article>
      </div>
    </section>
  </section>
</template>

<style scoped>
.category-create-card, .category-list-card { margin-bottom: 14px; }
.category-create-card h2, .category-list-heading h2 { margin: 0; font-size: 17px; }
.category-form, .category-edit-grid {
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
@media (max-width: 720px) {
  .category-form, .category-edit-grid { grid-template-columns: 1fr; }
  .category-form > button { width: 100%; }
}
</style>
