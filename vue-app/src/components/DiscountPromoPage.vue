<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";
import { getOutletCurrencySymbol } from "../domain/currency.js";

const props = defineProps({
  editable: { type: Boolean, default: false }
});

const promotionTypes = [
  { value: "discount_percentage", label: "Diskon seluruh transaksi" },
  { value: "discount_category", label: "Diskon kategori" },
  { value: "buy_x_get_y", label: "Beli X dapat Y" },
  { value: "minimum_spend_gifts", label: "Minimal belanja dapat hadiah" }
];
const products = ref([]);
const menuGroups = ref([]);
const categories = ref([]);
const promotions = ref([]);
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref("");
const statusMessage = ref("");
const showForm = ref(false);
const visibilitySavingId = ref(null);
watchForToast(errorMessage);

function createEmptyForm() {
  return {
    code: "",
    title: "",
    promotion_type: "discount_percentage",
    discount_percentage: "10",
    qualifying_menu_group: "",
    qualifying_category_ids: [],
    buy_quantity: "2",
    reward_quantity: "1",
    qualifying_product_ids: [],
    reward_product_ids: [],
    spend_tiers: [
      { minimum_spend: "50000", gift_quantity: "1" },
      { minimum_spend: "100000", gift_quantity: "2" }
    ],
    is_active: true,
    show_in_cashier: true
  };
}

const form = ref(createEmptyForm());
const editingId = ref(null);
const eligibleCategories = computed(() =>
  categories.value.filter(category =>
    category.menu_group === form.value.qualifying_menu_group
  )
);

function describeError(error) {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && error.message) return error.message;
  return String(error);
}

function numberList(values) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map(value => Number(value))
    .filter(value => Number.isSafeInteger(value) && value > 0))];
}

function validateForm() {
  const code = String(form.value.code || "").trim().toUpperCase();
  const title = String(form.value.title || "").trim();
  if (!/^[A-Z0-9%_-]{3,32}$/.test(code)) {
    return { error: "Kode harus 3–32 karakter dan hanya boleh berisi huruf, angka, %, _ atau -." };
  }
  if (!title || title.length > 80) {
    return { error: "Nama Diskon/Promo wajib diisi dan maksimal 80 karakter." };
  }

  const payload = {
    code,
    title,
    promotion_type: form.value.promotion_type,
    discount_percentage: null,
    qualifying_menu_group: null,
    qualifying_category_ids: [],
    buy_quantity: null,
    reward_quantity: null,
    qualifying_product_ids: numberList(form.value.qualifying_product_ids),
    reward_product_ids: numberList(form.value.reward_product_ids),
    spend_tiers: [],
    is_active: Boolean(form.value.is_active),
    show_in_cashier: Boolean(form.value.show_in_cashier)
  };

  if (payload.promotion_type === "discount_percentage") {
    const percentage = Number(form.value.discount_percentage);
    if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
      return { error: "Persentase diskon harus lebih dari 0 dan maksimal 100." };
    }
    payload.discount_percentage = percentage;
    payload.qualifying_product_ids = [];
    payload.reward_product_ids = [];
  } else if (payload.promotion_type === "discount_category") {
    const percentage = Number(form.value.discount_percentage);
    if (!Number.isFinite(percentage) || percentage <= 0 || percentage > 100) {
      return { error: "Persentase diskon harus lebih dari 0 dan maksimal 100." };
    }
    payload.qualifying_category_ids = numberList(form.value.qualifying_category_ids);
    if (!menuGroups.value.includes(form.value.qualifying_menu_group)) {
      return { error: "Pilih kelompok menu untuk diskon kategori." };
    }
    const availableCategoryIds = new Set(
      eligibleCategories.value.map(category => String(category.id))
    );
    if (payload.qualifying_category_ids.some(id => !availableCategoryIds.has(String(id)))) {
      return { error: "Pilih subkategori yang termasuk dalam kelompok menu tersebut." };
    }
    payload.discount_percentage = percentage;
    payload.qualifying_menu_group = form.value.qualifying_menu_group;
    payload.qualifying_product_ids = [];
    payload.reward_product_ids = [];
  } else if (payload.promotion_type === "buy_x_get_y") {
    const buyQuantity = Number(form.value.buy_quantity);
    const rewardQuantity = Number(form.value.reward_quantity);
    if (!Number.isInteger(buyQuantity) || buyQuantity < 1 || buyQuantity > 100 ||
      !Number.isInteger(rewardQuantity) || rewardQuantity < 1 || rewardQuantity > 100) {
      return { error: "Jumlah beli dan jumlah hadiah harus bilangan bulat antara 1 dan 100." };
    }
    if (!payload.qualifying_product_ids.length || !payload.reward_product_ids.length) {
      return { error: "Pilih produk yang dihitung untuk syarat beli dan produk yang boleh menjadi hadiah." };
    }
    payload.buy_quantity = buyQuantity;
    payload.reward_quantity = rewardQuantity;
    payload.qualifying_menu_group = null;
    payload.qualifying_category_ids = [];
  } else if (payload.promotion_type === "minimum_spend_gifts") {
    if (!payload.reward_product_ids.length) {
      return { error: "Pilih produk yang boleh menjadi hadiah." };
    }
    const tiers = form.value.spend_tiers.map(tier => ({
      minimum_spend: Number(tier.minimum_spend),
      gift_quantity: Number(tier.gift_quantity)
    })).sort((left, right) => left.minimum_spend - right.minimum_spend);
    if (!tiers.length || tiers.some((tier, index) =>
      !Number.isSafeInteger(tier.minimum_spend) || tier.minimum_spend < 1 ||
      !Number.isInteger(tier.gift_quantity) || tier.gift_quantity < 1 ||
      (index > 0 && tiers[index - 1].minimum_spend === tier.minimum_spend)
    )) {
      return { error: "Setiap tingkat minimal belanja harus unik dan memiliki jumlah hadiah yang valid." };
    }
    payload.spend_tiers = tiers;
    payload.qualifying_menu_group = null;
    payload.qualifying_category_ids = [];
  } else {
    return { error: "Jenis Diskon/Promo tidak valid." };
  }

  return { payload };
}

async function loadData() {
  if (!supabase) {
    errorMessage.value = "Layanan aplikasi belum tersedia.";
    return;
  }
  loading.value = true;
  errorMessage.value = "";
  try {
    const [
      { data: promotionRows, error: promotionError },
      { data: productRows, error: productError },
      { data: categoryRows, error: categoriesError },
      { data: groupRows, error: groupsError }
    ] =
      await Promise.all([
        supabase
          .from("kasir_promotions")
          .select("id, code, title, promotion_type, discount_percentage, qualifying_menu_group, qualifying_category_ids, buy_quantity, reward_quantity, qualifying_product_ids, reward_product_ids, spend_tiers, is_active, show_in_cashier, sort_order")
          .order("sort_order", { ascending: true })
          .order("id", { ascending: true }),
        supabase
          .from("products")
          .select("id, name, price")
          .eq("is_active", true)
          .order("name", { ascending: true }),
        supabase
          .from("categories")
          .select("id, name, menu_group")
          .order("menu_group", { ascending: true })
          .order("name", { ascending: true }),
        supabase
          .from("kasir_menu_groups")
          .select("name")
          .order("name", { ascending: true })
      ]);
    if (promotionError) throw promotionError;
    if (productError) throw productError;
    if (categoriesError) throw categoriesError;
    if (groupsError) throw groupsError;
    promotions.value = promotionRows || [];
    products.value = productRows || [];
    categories.value = categoryRows || [];
    menuGroups.value = (groupRows || []).map(group => group.name);
  } catch (error) {
    console.error("Gagal memuat Diskon/Promo:", error);
    errorMessage.value = `Diskon/Promo gagal dimuat: ${describeError(error)}`;
  } finally {
    loading.value = false;
  }
}

function productName(productId) {
  return products.value.find(product => Number(product.id) === Number(productId))?.name ||
    `Produk #${productId}`;
}

function productNames(productIds) {
  const ids = numberList(productIds);
  return ids.length ? ids.map(productName).join(", ") : translate("Semua produk");
}

function promotionTypeLabel(type) {
  const label = promotionTypes.find(item => item.value === type)?.label;
  return label ? translate(label) : translate("Jenis tidak dikenal");
}

function promotionDescription(promotion) {
  if (promotion.promotion_type === "discount_percentage") {
    return `${translate("Diskon")} ${Number(promotion.discount_percentage)}% ${translate("seluruh transaksi")}`;
  }
  if (promotion.promotion_type === "discount_category") {
    const selectedCategories = numberList(promotion.qualifying_category_ids)
      .map(categoryId => categories.value.find(category =>
        Number(category.id) === categoryId
      )?.name)
      .filter(Boolean);
    const categoryScope = selectedCategories.length
      ? selectedCategories.join(", ")
      : translate("semua subkategori");
    return `${translate("Diskon")} ${Number(promotion.discount_percentage)}% · ${promotion.qualifying_menu_group} · ${categoryScope}`;
  }
  if (promotion.promotion_type === "buy_x_get_y") {
    return `${translate("Beli")} ${promotion.buy_quantity} (${productNames(promotion.qualifying_product_ids)}), ${translate("dapat")} ${promotion.reward_quantity} ${translate("gratis dari:")} ${productNames(promotion.reward_product_ids)}`;
  }
  const tiers = Array.isArray(promotion.spend_tiers) ? promotion.spend_tiers : [];
  const tierDescription = tiers
    .map(tier => `≥ ${getOutletCurrencySymbol()}${Number(tier.minimum_spend).toLocaleString(language.value === "en" ? "en-US" : "id-ID")}: ${tier.gift_quantity} ${translate("hadiah")}`)
    .join(" · ");
  const qualifying = numberList(promotion.qualifying_product_ids).length
    ? productNames(promotion.qualifying_product_ids)
    : translate("subtotal seluruh produk");
  return `${tierDescription} · ${translate("Syarat:")} ${qualifying} · ${translate("Hadiah:")} ${productNames(promotion.reward_product_ids)}`;
}

function editPromotion(promotion) {
  editingId.value = promotion.id;
  showForm.value = true;
  form.value = {
    code: promotion.code,
    title: promotion.title,
    promotion_type: promotion.promotion_type,
    discount_percentage: String(promotion.discount_percentage ?? 10),
    qualifying_menu_group: promotion.qualifying_menu_group || "",
    qualifying_category_ids: numberList(promotion.qualifying_category_ids).map(String),
    buy_quantity: String(promotion.buy_quantity ?? 2),
    reward_quantity: String(promotion.reward_quantity ?? 1),
    qualifying_product_ids: numberList(promotion.qualifying_product_ids).map(String),
    reward_product_ids: numberList(promotion.reward_product_ids).map(String),
    spend_tiers: (Array.isArray(promotion.spend_tiers) && promotion.spend_tiers.length
      ? promotion.spend_tiers
      : [{ minimum_spend: 50000, gift_quantity: 1 }])
      .map(tier => ({
        minimum_spend: String(tier.minimum_spend),
        gift_quantity: String(tier.gift_quantity)
      })),
    is_active: Boolean(promotion.is_active),
    show_in_cashier: promotion.show_in_cashier !== false
  };
  statusMessage.value = "";
}

function resetForm() {
  editingId.value = null;
  showForm.value = false;
  form.value = createEmptyForm();
  errorMessage.value = "";
  statusMessage.value = "";
}

function addSpendTier() {
  form.value.spend_tiers.push({ minimum_spend: "", gift_quantity: "" });
}

function removeSpendTier(index) {
  if (form.value.spend_tiers.length > 1) form.value.spend_tiers.splice(index, 1);
}

async function togglePromotionVisibility(promotion) {
  if (!props.editable || saving.value || visibilitySavingId.value !== null) return;
  if (!supabase) {
    errorMessage.value = "Layanan aplikasi belum tersedia.";
    return;
  }

  const nextVisibility = promotion.show_in_cashier === false;
  visibilitySavingId.value = promotion.id;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { error } = await supabase
      .from("kasir_promotions")
      .update({
        show_in_cashier: nextVisibility,
        updated_at: new Date().toISOString()
      })
      .eq("id", promotion.id)
      .select("id")
      .single();
    if (error) throw error;
    promotion.show_in_cashier = nextVisibility;
    statusMessage.value = nextVisibility
      ? `Kode ${promotion.code} akan ditampilkan di Kasir.`
      : `Kode ${promotion.code} disembunyikan dari daftar Kasir, tetapi tetap dapat digunakan dengan mengetik kodenya.`;
    window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
      detail: { table: "kasir_promotions" }
    }));
  } catch (error) {
    console.error("Gagal mengubah tampilan Diskon/Promo di Kasir:", error);
    errorMessage.value = `Pengaturan tampil di Kasir gagal disimpan: ${describeError(error)}`;
  } finally {
    visibilitySavingId.value = null;
  }
}

async function savePromotion() {
  if (!props.editable || saving.value || visibilitySavingId.value !== null) return;
  const validated = validateForm();
  if (validated.error) {
    errorMessage.value = validated.error;
    return;
  }
  if (!supabase) {
    errorMessage.value = "Layanan aplikasi belum tersedia.";
    return;
  }

  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    let request = supabase.from("kasir_promotions");
    if (editingId.value) {
      request = request.update({
        ...validated.payload,
        updated_at: new Date().toISOString()
      }).eq("id", editingId.value);
    } else {
      request = request.insert(validated.payload);
    }
    const { error } = await request;
    if (error) throw error;
    const successMessage =
      `Kode ${validated.payload.code} berhasil ${editingId.value ? "diperbarui" : "ditambahkan"}.`;
    resetForm();
    statusMessage.value = successMessage;
    await loadData();
    window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
      detail: { table: "kasir_promotions" }
    }));
  } catch (error) {
    console.error("Gagal menyimpan Diskon/Promo:", error);
    errorMessage.value = `Diskon/Promo gagal disimpan: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

async function deletePromotion(promotion) {
  if (!props.editable || saving.value || visibilitySavingId.value !== null) return;
  const confirmed = await requestConfirmation(`${translate("Hapus kode")} ${promotion.code}?`, {
    confirmLabel: translate("Hapus"),
    tone: "danger"
  });
  if (!confirmed) return;
  saving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { error } = await supabase
      .from("kasir_promotions")
      .delete()
      .eq("id", promotion.id);
    if (error) throw error;
    promotions.value = promotions.value.filter(item => item.id !== promotion.id);
    if (editingId.value === promotion.id) resetForm();
    statusMessage.value = `Kode ${promotion.code} berhasil dihapus.`;
    window.dispatchEvent(new CustomEvent("kopinisihub:data-updated", {
      detail: { table: "kasir_promotions" }
    }));
  } catch (error) {
    console.error("Gagal menghapus Diskon/Promo:", error);
    errorMessage.value = `Diskon/Promo gagal dihapus: ${describeError(error)}`;
  } finally {
    saving.value = false;
  }
}

function onSharedDataUpdated(event) {
  if (event.detail?.table === "products" || event.detail?.table === "kasir_promotions") {
    void loadData();
  }
}

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadData();
});

onBeforeUnmount(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="page-section discount-promo-page" :class="{ 'discount-promo-readonly': !editable }">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("PENGATURAN KASIR") }}</p>
        <h1>{{ translate("Diskon/Promo") }}</h1>
        <p class="muted">
          {{ translate("Atur kode diskon dan promo. Kode yang disembunyikan dari daftar Kasir tetap dapat digunakan dengan mengetiknya.") }}
        </p>
      </div>
      <div class="discount-promo-heading-actions">
        <button class="secondary-button" type="button" :disabled="loading || saving" @click="loadData">
          {{ loading ? translate("Memuat...") : translate("Muat ulang") }}
        </button>
        <button
          v-if="editable && !showForm"
          class="primary-button"
          type="button"
          :disabled="loading || saving"
          @click="showForm = true"
        >
          {{ translate("Tambah Diskon/Promo") }}
        </button>
      </div>
    </div>

    <p v-if="!editable" class="notice discount-promo-readonly-notice" role="status">
      {{ translate("Mode pratinjau. Pengaturan tidak tersedia untuk diubah dari akun ini.") }}
    </p>
    <p v-if="errorMessage" class="notice error-notice" role="alert">{{ translate(errorMessage) }}</p>
    <p v-if="statusMessage" class="notice" role="status">{{ translate(statusMessage) }}</p>

    <Teleport to="body">
      <Transition name="discount-promo-modal">
        <div
          v-if="editable && showForm"
          class="discount-promo-modal-backdrop"
          @click.self="!saving && resetForm()"
        >
          <section
            class="discount-promo-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="discount-promo-modal-title"
            @keydown.esc.stop="!saving && resetForm()"
          >
            <div class="discount-promo-form-heading">
              <h2 id="discount-promo-modal-title">{{ translate(editingId ? "Ubah Diskon/Promo" : "Tambah Diskon/Promo") }}</h2>
              <button
                class="secondary-button"
                type="button"
                :disabled="saving"
                @click="resetForm"
              >
                {{ translate(editingId ? "Batal ubah" : "Tutup") }}
              </button>
            </div>
            <form class="discount-promo-form" @submit.prevent="savePromotion">
              <label>
                {{ translate("Kode") }}
                <input v-model="form.code" maxlength="32" :placeholder="translate('Contoh: DISKON10%')" :disabled="saving" required />
              </label>
              <label>
                {{ translate("Nama") }}
                <input v-model="form.title" maxlength="80" :placeholder="translate('Contoh: Diskon 10%')" :disabled="saving" required />
              </label>
              <label>
                {{ translate("Jenis") }}
                <select v-model="form.promotion_type" :disabled="saving">
                  <option v-for="type in promotionTypes" :key="type.value" :value="type.value">
                    {{ translate(type.label) }}
                  </option>
                </select>
              </label>

              <label v-if="['discount_percentage', 'discount_category'].includes(form.promotion_type)">
                {{ translate("Persentase diskon (%)") }}
                <input
                  v-model="form.discount_percentage"
                  type="number"
                  min="0.01"
                  max="100"
                  step="0.01"
                  :disabled="saving"
                  required
                />
              </label>

              <template v-if="form.promotion_type === 'discount_category'">
                <label>
                  {{ translate("Kelompok menu") }}
                  <select
                    v-model="form.qualifying_menu_group"
                    :disabled="saving"
                    required
                    @change="form.qualifying_category_ids = []"
                  >
                    <option value="" disabled>{{ translate("Pilih kelompok menu") }}</option>
                    <option v-for="group in menuGroups" :key="group" :value="group">
                      {{ group }}
                    </option>
                  </select>
                </label>
                <label class="discount-promo-wide">
                  {{ translate("Subkategori (opsional)") }}
                  <select
                    v-model="form.qualifying_category_ids"
                    multiple
                    size="5"
                    :disabled="saving || !form.qualifying_menu_group"
                  >
                    <option
                      v-for="category in eligibleCategories"
                      :key="category.id"
                      :value="String(category.id)"
                    >
                      {{ category.name }}
                    </option>
                  </select>
                  <small>{{ translate("Kosongkan subkategori untuk menerapkan diskon ke semua subkategori pada kelompok menu ini.") }}</small>
                </label>
              </template>

              <template v-else-if="form.promotion_type === 'buy_x_get_y'">
                <label>
                  {{ translate("Jumlah produk yang harus dibeli") }}
                  <input v-model="form.buy_quantity" type="number" min="1" max="100" step="1" :disabled="saving" required />
                </label>
                <label>
                  {{ translate("Jumlah produk gratis") }}
                  <input v-model="form.reward_quantity" type="number" min="1" max="100" step="1" :disabled="saving" required />
                </label>
                <label class="discount-promo-wide">
                  {{ translate("Produk yang dihitung sebagai pembelian") }}
                  <select v-model="form.qualifying_product_ids" multiple size="5" :disabled="saving">
                    <option v-for="product in products" :key="product.id" :value="String(product.id)">
                      {{ product.name }} · {{ Number(product.price).toLocaleString(language === "en" ? "en-US" : "id-ID") }}
                    </option>
                  </select>
                  <small>{{ translate("Pilih semua produk yang boleh dihitung untuk syarat beli.") }}</small>
                </label>
                <label class="discount-promo-wide">
                  {{ translate("Produk yang boleh menjadi hadiah") }}
                  <select v-model="form.reward_product_ids" multiple size="5" :disabled="saving">
                    <option v-for="product in products" :key="product.id" :value="String(product.id)">
                      {{ product.name }} · {{ Number(product.price).toLocaleString(language === "en" ? "en-US" : "id-ID") }}
                    </option>
                  </select>
                  <small>{{ translate("Kasir memilih produk hadiah dari daftar ini saat promo diterapkan.") }}</small>
                </label>
              </template>

              <template v-else-if="form.promotion_type === 'minimum_spend_gifts'">
                <label class="discount-promo-wide">
                  {{ translate("Produk yang dihitung dalam minimal belanja") }}
                  <select v-model="form.qualifying_product_ids" multiple size="5" :disabled="saving">
                    <option v-for="product in products" :key="product.id" :value="String(product.id)">
                      {{ product.name }} · {{ Number(product.price).toLocaleString(language === "en" ? "en-US" : "id-ID") }}
                    </option>
                  </select>
                  <small>{{ translate("Kosongkan untuk menghitung subtotal semua produk dalam keranjang.") }}</small>
                </label>
                <label class="discount-promo-wide">
                  {{ translate("Produk yang boleh menjadi hadiah") }}
                  <select v-model="form.reward_product_ids" multiple size="5" :disabled="saving">
                    <option v-for="product in products" :key="product.id" :value="String(product.id)">
                      {{ product.name }} · {{ Number(product.price).toLocaleString(language === "en" ? "en-US" : "id-ID") }}
                    </option>
                  </select>
                </label>
                <div class="discount-promo-tiers discount-promo-wide">
                  <div class="discount-promo-tiers-heading">
                    <h3>{{ translate("Tingkat minimal belanja") }}</h3>
                    <button class="secondary-button" type="button" :disabled="saving" @click="addSpendTier">
                      {{ translate("Tambah tingkat") }}
                    </button>
                  </div>
                  <div v-for="(tier, index) in form.spend_tiers" :key="index" class="discount-promo-tier">
                    <label>
                      {{ translate("Minimal belanja") }} ({{ getOutletCurrencySymbol() }})
                      <input v-model="tier.minimum_spend" type="number" min="1" step="1" :disabled="saving" required />
                    </label>
                    <label>
                      {{ translate("Jumlah produk gratis") }}
                      <input v-model="tier.gift_quantity" type="number" min="1" step="1" :disabled="saving" required />
                    </label>
                    <button
                      class="discount-promo-remove-tier"
                      type="button"
                      :disabled="saving || form.spend_tiers.length === 1"
                      @click="removeSpendTier(index)"
                    >
                      {{ translate("Hapus tingkat") }}
                    </button>
                  </div>
                </div>
              </template>

              <div class="discount-promo-cashier-setting discount-promo-wide">
                <div>
                  <strong>{{ translate("Tampil di Kasir") }}</strong>
                  <small>{{ translate("Jika disembunyikan, kode tetap bisa dipakai dengan mengetik manual.") }}</small>
                </div>
                <div class="discount-promo-switch-control">
                  <span>{{ translate(form.show_in_cashier ? "Tampil" : "Disembunyikan") }}</span>
                  <button
                    class="discount-promo-switch"
                    :class="{ enabled: form.show_in_cashier }"
                    type="button"
                    role="switch"
                    :aria-checked="form.show_in_cashier"
                    :aria-label="translate('Tampil di Kasir')"
                    :disabled="saving"
                    @click="form.show_in_cashier = !form.show_in_cashier"
                  >
                    <span></span>
                  </button>
                </div>
              </div>
              <label class="discount-promo-active">
                <input v-model="form.is_active" type="checkbox" :disabled="saving" />
                {{ translate("Kode aktif di Kasir") }}
              </label>
              <div class="discount-promo-form-actions discount-promo-wide">
                <button class="primary-button" type="submit" :disabled="saving || loading">
                  {{ saving ? translate("Menyimpan...") : editingId ? translate("Simpan perubahan") : translate("Tambah kode") }}
                </button>
              </div>
            </form>
          </section>
        </div>
      </Transition>
    </Teleport>

    <section class="card discount-promo-list-card">
      <div class="discount-promo-list-heading">
        <h2>{{ translate("Daftar Diskon/Promo") }}</h2>
        <span>{{ promotions.length }} {{ translate("kode") }}</span>
      </div>
      <div class="discount-promo-table-wrap">
        <table class="discount-promo-table">
          <thead>
            <tr>
              <th>{{ translate("Kode") }}</th>
              <th>{{ translate("Nama") }}</th>
              <th>{{ translate("Jenis") }}</th>
              <th>{{ translate("Status") }}</th>
              <th>{{ translate("Tampil di Kasir") }}</th>
              <th v-if="editable" class="discount-promo-actions-header">{{ translate("Aksi") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="loading && !promotions.length">
              <td :colspan="editable ? 6 : 5" class="discount-promo-table-empty">{{ translate("Memuat daftar Diskon/Promo...") }}</td>
            </tr>
            <tr v-else-if="!promotions.length">
              <td :colspan="editable ? 6 : 5" class="discount-promo-table-empty">{{ translate("Belum ada kode Diskon/Promo.") }}</td>
            </tr>
            <tr v-for="promotion in promotions" v-else :key="promotion.id">
              <td>
                <span class="discount-promo-code">{{ promotion.code }}</span>
              </td>
              <td class="discount-promo-name">{{ promotion.title }}</td>
              <td class="discount-promo-description">
                <strong>{{ promotionTypeLabel(promotion.promotion_type) }}</strong>
                <span>{{ promotionDescription(promotion) }}</span>
              </td>
              <td>
                <span class="discount-promo-status" :class="{ inactive: !promotion.is_active }">
                  {{ translate(promotion.is_active ? "Aktif" : "Nonaktif") }}
                </span>
              </td>
              <td>
                <div class="discount-promo-switch-control">
                  <span>{{ translate(promotion.show_in_cashier !== false ? "Tampil" : "Disembunyikan") }}</span>
                  <button
                    class="discount-promo-switch"
                    :class="{ enabled: promotion.show_in_cashier !== false }"
                    type="button"
                    role="switch"
                    :aria-checked="promotion.show_in_cashier !== false"
                    :aria-label="`${translate('Tampil di Kasir')}: ${promotion.code}`"
                    :disabled="!editable || saving || visibilitySavingId !== null"
                    @click="togglePromotionVisibility(promotion)"
                  >
                    <span></span>
                  </button>
                </div>
              </td>
              <td v-if="editable" class="discount-promo-row-actions">
                <button class="secondary-button" type="button" :disabled="saving || visibilitySavingId !== null" @click="editPromotion(promotion)">
                  {{ translate("Ubah") }}
                </button>
                <button class="discount-promo-delete" type="button" :disabled="saving || visibilitySavingId !== null" @click="deletePromotion(promotion)">
                  {{ translate("Hapus") }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<style scoped>
.discount-promo-page { display: grid; min-width: 0; width: 100%; gap: 18px; }
.discount-promo-page h2, .discount-promo-page h3 { margin: 0; }
.discount-promo-page h2 { font-size: 17px; }
.discount-promo-list-card { min-width: 0; margin: 0; }
.discount-promo-modal-backdrop {
  position: fixed;
  z-index: 1200;
  inset: 0;
  display: grid;
  place-items: center;
  overflow-y: auto;
  padding: 18px;
  background: rgb(15 23 42 / 58%);
}
.discount-promo-modal {
  display: grid;
  width: min(100%, 820px);
  max-height: calc(100dvh - 36px);
  gap: 16px;
  overflow-y: auto;
  padding: 22px;
  border: 1px solid #e1e9e9;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 24px 70px rgb(0 0 0 / 28%);
}
.discount-promo-heading-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
.discount-promo-form-heading, .discount-promo-list-heading, .discount-promo-tiers-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.discount-promo-list-heading { margin-bottom: 12px; }
.discount-promo-list-heading span { color: #6b7b82; font-size: 12px; }
.discount-promo-form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 0;
}
.discount-promo-form label, .discount-promo-tier label {
  display: grid;
  gap: 6px;
  color: #53656c;
  font-size: 12px;
  font-weight: 650;
}
.discount-promo-form input:not([type="checkbox"]), .discount-promo-form select {
  width: 100%;
  min-height: 40px;
}
.discount-promo-form select[multiple] { min-height: 116px; }
.discount-promo-form small { color: #74828a; font-weight: 500; }
.discount-promo-wide { grid-column: 1 / -1; }
.discount-promo-active {
  display: flex !important;
  align-items: center;
  gap: 8px !important;
}
.discount-promo-active input { width: 18px; height: 18px; accent-color: #16735f; }
.discount-promo-cashier-setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px;
  border: 1px solid #e6ece9;
  border-radius: 10px;
  background: #f8faf9;
}
.discount-promo-cashier-setting > div:first-child { display: grid; gap: 4px; }
.discount-promo-cashier-setting strong { color: #23332d; font-size: 13px; }
.discount-promo-cashier-setting small { color: #74828a; font-size: 11px; }
.discount-promo-switch-control { display: flex; align-items: center; gap: 9px; white-space: nowrap; }
.discount-promo-switch-control > span { color: #53656c; font-size: 11px; font-weight: 650; }
.discount-promo-switch {
  position: relative;
  width: 48px;
  min-width: 48px;
  height: 27px;
  padding: 3px;
  border: 0;
  border-radius: 999px;
  background: #b7c1bd;
  cursor: pointer;
  transition: background .16s ease;
}
.discount-promo-switch.enabled { background: #10a873; }
.discount-promo-switch > span {
  display: block;
  width: 21px;
  height: 21px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px rgb(15 23 42 / 25%);
  transition: transform .16s ease;
}
.discount-promo-switch.enabled > span { transform: translateX(21px); }
.discount-promo-switch:disabled { cursor: not-allowed; opacity: .6; }
.discount-promo-switch:focus-visible { outline: 3px solid rgb(22 115 95 / 30%); outline-offset: 2px; }
.discount-promo-tiers { display: grid; gap: 10px; }
.discount-promo-tiers-heading { margin-bottom: 2px; }
.discount-promo-tiers-heading h3 { font-size: 14px; }
.discount-promo-tier {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  align-items: end;
  gap: 10px;
  padding: 10px;
  border: 1px solid #e6ece9;
  border-radius: 10px;
}
.discount-promo-remove-tier, .discount-promo-delete {
  min-height: 40px;
  padding: 8px 12px;
  border: 1px solid #f1c7c4;
  border-radius: 10px;
  background: #fff;
  color: #a43535;
  font-weight: 700;
}
.discount-promo-remove-tier:disabled, .discount-promo-delete:disabled {
  cursor: not-allowed;
  opacity: .55;
}
.discount-promo-form-actions { display: flex; justify-content: flex-end; }
.discount-promo-form-actions button { min-height: 42px; }
.discount-promo-table-wrap {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-color: #94a3b8 #e2e8f0;
  scrollbar-width: thin;
  -webkit-overflow-scrolling: touch;
}
.discount-promo-table-wrap::-webkit-scrollbar { height: 8px; }
.discount-promo-table-wrap::-webkit-scrollbar-thumb { border-radius: 999px; background: #94a3b8; }
.discount-promo-table-wrap::-webkit-scrollbar-track { background: #e2e8f0; }
.discount-promo-table { width: 100%; min-width: 850px; border-collapse: collapse; text-align: left; }
.discount-promo-table th {
  padding: 12px 14px;
  border-bottom: 1px solid #e8e1d8;
  background: #f7f3ed;
  color: #6f665d;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: .08em;
  text-transform: uppercase;
}
.discount-promo-table th:first-child, .discount-promo-table td:first-child { padding-left: 18px; }
.discount-promo-table th:last-child, .discount-promo-table td:last-child { padding-right: 18px; }
.discount-promo-table td {
  padding: 14px;
  border-bottom: 1px solid #eee9e2;
  color: #53615c;
  font-size: 12px;
  vertical-align: middle;
}
.discount-promo-table tbody tr:last-child td { border-bottom: 0; }
.discount-promo-table tbody tr:hover { background: #fcfaf7; }
.discount-promo-table-empty { padding: 24px !important; color: #74828a !important; text-align: center; }
.discount-promo-code {
  display: inline-block;
  padding: 5px 9px;
  border: 1px solid #e5ddd3;
  border-radius: 8px;
  background: #f6f1eb;
  color: #49382d;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  font-weight: 800;
}
.discount-promo-name { color: #23332d !important; font-weight: 700; }
.discount-promo-description { min-width: 240px; }
.discount-promo-description strong, .discount-promo-description span { display: block; }
.discount-promo-description strong { color: #16735f; font-size: 11px; }
.discount-promo-description span { margin-top: 4px; color: #74828a; line-height: 1.5; }
.discount-promo-status {
  display: inline-flex;
  padding: 4px 9px;
  border: 1px solid #cfe7d8;
  border-radius: 999px;
  background: #eef7f1;
  color: #276247;
  font-size: 10px;
  font-weight: 750;
}
.discount-promo-status.inactive { border-color: #e1e4e2; background: #f0f2f1; color: #65716c; }
.discount-promo-actions-header, .discount-promo-row-actions { text-align: right; white-space: nowrap; }
.discount-promo-row-actions .secondary-button { min-height: 34px; padding: 6px 10px; }
.discount-promo-row-actions button + button { margin-left: 5px; }
.discount-promo-readonly .discount-promo-list-card { background: #f3f5f4; }
.discount-promo-readonly-notice { color: #59645f; background: #eef1ef; border-color: #dce2df; }
.discount-promo-modal-enter-active,
.discount-promo-modal-leave-active { transition: opacity .18s ease; }
.discount-promo-modal-enter-active .discount-promo-modal,
.discount-promo-modal-leave-active .discount-promo-modal {
  transition: opacity .18s ease, transform .2s cubic-bezier(.2, .8, .2, 1);
}
.discount-promo-modal-enter-from,
.discount-promo-modal-leave-to { opacity: 0; }
.discount-promo-modal-enter-from .discount-promo-modal,
.discount-promo-modal-leave-to .discount-promo-modal { opacity: 0; transform: translateY(12px) scale(.97); }
@media (max-width: 640px) {
  .discount-promo-form { grid-template-columns: 1fr; }
  .discount-promo-wide { grid-column: auto; }
  .discount-promo-tier { grid-template-columns: 1fr 1fr; }
  .discount-promo-remove-tier { grid-column: 1 / -1; }
  .discount-promo-heading-actions { justify-content: flex-start; }
  .discount-promo-modal-backdrop { align-items: end; padding: 10px; }
  .discount-promo-modal { max-height: calc(100dvh - 20px); padding: 16px; border-radius: 16px 16px 12px 12px; }
  .discount-promo-form-heading { align-items: flex-start; }
}
@media (prefers-reduced-motion: reduce) {
  .discount-promo-modal-enter-active,
  .discount-promo-modal-leave-active,
  .discount-promo-modal-enter-active .discount-promo-modal,
  .discount-promo-modal-leave-active .discount-promo-modal { transition: none; }
}
</style>
