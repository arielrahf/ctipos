<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";

defineProps({
  logoutError: { type: String, default: "" }
});
const emit = defineEmits(["logout"]);

const activeView = ref("menu");
const searchQuery = ref("");
const selectedMenuGroup = ref("Semua");
const selectedSubcategory = ref("Semua");
const orderType = ref("Dine In");
const products = ref([]);
const cart = ref([]);
const orders = ref([]);
const stockDrafts = ref({});
const loadingProducts = ref(false);
const loadingOrders = ref(false);
const savingStock = ref(false);
const checkingOut = ref(false);
const deletingOrderId = ref(null);
const checkoutRequestId = ref("");
const errorMessage = ref("");
const statusMessage = ref("");

const menuGroups = ["Semua", "Makanan", "Minuman"];
const subcategories = computed(() => selectedMenuGroup.value === "Semua"
  ? []
  : [...new Set(products.value
      .filter(product => product.menu_group === selectedMenuGroup.value)
      .map(product => product.category_name)
      .filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, "id"))
);
const filteredProducts = computed(() => products.value.filter(product => {
  const matchesMenuGroup = selectedMenuGroup.value === "Semua" ||
    product.menu_group === selectedMenuGroup.value;
  const matchesSubcategory = selectedMenuGroup.value === "Semua" ||
    selectedSubcategory.value === "Semua" ||
    product.category_name === selectedSubcategory.value;
  const matchesSearch = String(product.name || "")
    .toLocaleLowerCase("id-ID")
    .includes(searchQuery.value.trim().toLocaleLowerCase("id-ID"));
  return matchesMenuGroup && matchesSubcategory && matchesSearch;
}));
const menuTitle = computed(() => selectedMenuGroup.value === "Semua"
  ? "Menu"
  : selectedSubcategory.value === "Semua"
    ? selectedMenuGroup.value
    : selectedSubcategory.value
);
const subtotal = computed(() => cart.value.reduce(
  (total, item) => total + Number(item.price) * item.quantity,
  0
));
const changedStockProducts = computed(() => products.value.filter(product =>
  String(stockDrafts.value[product.id] ?? "") !== String(product.stock_ready)
));
const invalidStock = computed(() => products.value.some(product => {
  const value = stockDrafts.value[product.id];
  return value === "" || !Number.isSafeInteger(Number(value)) || Number(value) < 0;
}));

function formatRupiah(value) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function selectMenuGroup(group) {
  selectedMenuGroup.value = group;
  selectedSubcategory.value = "Semua";
}

async function loadProducts() {
  loadingProducts.value = true;
  errorMessage.value = "";
  try {
    if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
    const { data: productRows, error: productsError } = await supabase
      .from("products")
      .select("id, name, description, price, category_id, stock_ready, stock_sold, image_url, is_active")
      .eq("is_active", true)
      .order("id", { ascending: true });
    if (productsError) throw productsError;
    const { data: categoryRows, error: categoriesError } = await supabase
      .from("categories")
      .select("id, name, menu_group")
      .order("name", { ascending: true });
    if (categoriesError) throw categoriesError;

    const categoryById = new Map(categoryRows.map(category => [
      String(category.id),
      category
    ]));
    const loadedProducts = productRows.map(product => ({
      ...product,
      category_name: categoryById.get(String(product.category_id))?.name || null,
      menu_group: categoryById.get(String(product.category_id))?.menu_group || "Minuman",
      price: Number(product.price),
      stock_ready: Number(product.stock_ready),
      stock_sold: Number(product.stock_sold)
    }));
    products.value = loadedProducts;
    stockDrafts.value = Object.fromEntries(loadedProducts.map(product => [
      product.id,
      String(Number(product.stock_ready))
    ]));
  } catch (error) {
    console.error("Gagal memuat menu Kasir:", error);
    errorMessage.value = `Menu gagal dimuat: ${error.message}`;
  } finally {
    loadingProducts.value = false;
  }
}

function addToCart(product) {
  const existingItem = cart.value.find(item => item.id === product.id);
  const requestedQuantity = (existingItem?.quantity || 0) + 1;
  if (requestedQuantity > Number(product.stock_ready)) {
    errorMessage.value = `Stok ${product.name} tidak mencukupi. Tersedia ${Number(product.stock_ready)}.`;
    return;
  }
  errorMessage.value = "";
  checkoutRequestId.value = "";
  if (existingItem) {
    existingItem.quantity = requestedQuantity;
  } else {
    cart.value.push({
      id: product.id,
      name: product.name,
      price: Number(product.price),
      quantity: 1
    });
  }
}

function changeQuantity(productId, amount) {
  const item = cart.value.find(cartItem => cartItem.id === productId);
  const product = products.value.find(menuItem => menuItem.id === productId);
  if (!item || !product) return;
  const nextQuantity = item.quantity + amount;
  if (nextQuantity > Number(product.stock_ready)) {
    errorMessage.value = `Stok ${product.name} tidak mencukupi. Tersedia ${Number(product.stock_ready)}.`;
    return;
  }
  errorMessage.value = "";
  checkoutRequestId.value = "";
  if (nextQuantity <= 0) {
    cart.value = cart.value.filter(cartItem => cartItem.id !== productId);
  } else {
    item.quantity = nextQuantity;
  }
}

function removeFromCart(productId) {
  checkoutRequestId.value = "";
  cart.value = cart.value.filter(item => item.id !== productId);
}

function setOrderType(value) {
  if (orderType.value !== value) checkoutRequestId.value = "";
  orderType.value = value;
}

async function checkout() {
  if (!cart.value.length || checkingOut.value) return;
  checkingOut.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
    if (!checkoutRequestId.value) checkoutRequestId.value = crypto.randomUUID();
    const { data: result, error } = await supabase.rpc("checkout_kasir_order", {
      p_checkout_id: checkoutRequestId.value,
      p_order_type: orderType.value,
      p_items: cart.value.map(item => ({
        product_id: item.id,
        quantity: item.quantity
      }))
    });
    if (error) throw error;
    if (!result?.order_id) throw new Error("Respons checkout Supabase tidak valid.");
    statusMessage.value = `Transaksi #${result.order_id} berhasil · ${formatRupiah(result.total)}.`;
    cart.value = [];
    checkoutRequestId.value = "";
    await loadProducts();
    if (activeView.value === "history") await loadOrders();
  } catch (error) {
    console.error("Checkout Kasir gagal:", error);
    errorMessage.value = `Checkout gagal: ${error.message}`;
  } finally {
    checkingOut.value = false;
  }
}

async function deleteOrder(order) {
  if (deletingOrderId.value !== null) return;
  const confirmed = window.confirm(
    `Batalkan transaksi #${order.id}? Stok menu akan dikembalikan, Out bahan resep dibalikkan, dan riwayat transaksi dihapus.`
  );
  if (!confirmed) return;

  deletingOrderId.value = order.id;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
    const { error } = await supabase.rpc("delete_kasir_order", {
      p_order_id: order.id
    });
    if (error) throw error;
    orders.value = orders.value.filter(item => item.id !== order.id);
    await loadProducts();
    statusMessage.value = `Transaksi #${order.id} dibatalkan; stok menu dan Out bahan sudah dikembalikan.`;
  } catch (error) {
    console.error("Gagal membatalkan transaksi Kasir:", error);
    errorMessage.value = `Transaksi gagal dibatalkan: ${error.message}`;
  } finally {
    deletingOrderId.value = null;
  }
}

async function loadOrders() {
  loadingOrders.value = true;
  errorMessage.value = "";
  try {
    if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
    const { data, error } = await supabase
      .from("orders")
      .select("id, order_type, total, created_at")
      .order("id", { ascending: false })
      .limit(100);
    if (error) throw error;
    orders.value = data;
  } catch (error) {
    console.error("Gagal memuat transaksi Kasir:", error);
    errorMessage.value = `Daftar transaksi gagal dimuat: ${error.message}`;
  } finally {
    loadingOrders.value = false;
  }
}

async function saveStock() {
  if (savingStock.value || invalidStock.value || !changedStockProducts.value.length) return;
  savingStock.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
    for (const product of changedStockProducts.value) {
      const stockReady = Number(stockDrafts.value[product.id]);
      const { error } = await supabase.rpc("update_kasir_product_stock", {
        p_product_id: product.id,
        p_stock_ready: stockReady
      });
      if (error) throw error;
      product.stock_ready = stockReady;
    }
    statusMessage.value = "Perubahan stok berhasil disimpan.";
  } catch (error) {
    console.error("Gagal menyimpan stok Kasir:", error);
    errorMessage.value = `Stok gagal disimpan: ${error.message}`;
  } finally {
    savingStock.value = false;
  }
}

function onSharedDataUpdated(event) {
  if (event.detail?.table === "products") void loadProducts();
}

watch(activeView, view => {
  errorMessage.value = "";
  statusMessage.value = "";
  if (view === "menu") void loadProducts();
  if (view === "stock") void loadProducts();
  if (view === "history") void loadOrders();
});

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadProducts();
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <main class="kasir-page" :class="{ 'kasir-menu-view': activeView === 'menu' }">
    <header class="kasir-heading">
      <div>
        <p class="kasir-eyebrow">KOPINISI · POINT OF SALE</p>
        <h1>Kasir</h1>
      </div>
      <div class="kasir-heading-actions">
        <nav class="kasir-tabs" aria-label="Menu Kasir">
          <button type="button" :class="{ active: activeView === 'menu' }" @click="activeView = 'menu'">
            ☕ Menu
          </button>
          <button type="button" :class="{ active: activeView === 'history' }" @click="activeView = 'history'">
            📋 History
          </button>
          <button type="button" :class="{ active: activeView === 'stock' }" @click="activeView = 'stock'">
            📦 Stok
          </button>
        </nav>
        <button class="kasir-logout" type="button" @click="emit('logout')">Keluar</button>
      </div>
    </header>

    <p v-if="logoutError" class="kasir-notice error" role="alert">{{ logoutError }}</p>
    <p v-if="errorMessage" class="kasir-notice error" role="alert">{{ errorMessage }}</p>
    <p v-if="statusMessage" class="kasir-notice success" role="status">{{ statusMessage }}</p>

    <div v-if="activeView === 'menu'" class="kasir-layout">
      <main class="kasir-menu">
        <div class="kasir-search">
          <label class="sr-only" for="kasir-search">Cari menu</label>
          <input id="kasir-search" v-model="searchQuery" type="search" placeholder="Cari menu..." />
        </div>
        <div class="kasir-categories" aria-label="Kelompok menu">
          <button
            v-for="group in menuGroups"
            :key="group"
            type="button"
            :class="{ active: selectedMenuGroup === group }"
            @click="selectMenuGroup(group)"
          >
            {{ group }}
          </button>
        </div>
        <div
          v-if="selectedMenuGroup !== 'Semua'"
          class="kasir-categories kasir-subcategories"
          :aria-label="`Subkategori ${selectedMenuGroup}`"
        >
          <button
            type="button"
            :class="{ active: selectedSubcategory === 'Semua' }"
            @click="selectedSubcategory = 'Semua'"
          >
            Semua {{ selectedMenuGroup }}
          </button>
          <button
            v-for="subcategory in subcategories"
            :key="subcategory"
            type="button"
            :class="{ active: selectedSubcategory === subcategory }"
            @click="selectedSubcategory = subcategory"
          >
            {{ subcategory }}
          </button>
        </div>
        <div class="kasir-menu-title">
          <h2>{{ menuTitle }}</h2>
          <button class="kasir-refresh" type="button" :disabled="loadingProducts" @click="loadProducts">
            {{ loadingProducts ? "Memuat..." : "Muat ulang" }}
          </button>
        </div>
        <p v-if="loadingProducts && !products.length" class="kasir-empty">Memuat menu...</p>
        <p v-else-if="!products.length" class="kasir-empty">
          Menu belum tersinkron ke Supabase. Minta Admin membuka halaman Resep, lalu muat ulang.
        </p>
        <p v-else-if="!filteredProducts.length" class="kasir-empty">Menu tidak ditemukan.</p>
        <div v-else class="kasir-products">
          <button
            v-for="product in filteredProducts"
            :key="product.id"
            class="kasir-product"
            type="button"
            :disabled="Number(product.stock_ready) <= 0 || Number(product.price) <= 0"
            :aria-label="`Tambah ${product.name} ke keranjang`"
            @click="addToCart(product)"
          >
            <img
              v-if="product.image_url"
              class="kasir-product-image"
              :src="product.image_url"
              :alt="product.name"
            />
            <div v-else class="kasir-product-image kasir-product-placeholder">☕</div>
            <div class="kasir-product-info">
              <h3>{{ product.name }}</h3>
              <p>{{ product.description || product.category_name || "Menu KoPinisi" }}</p>
              <strong>{{ Number(product.price) > 0 ? formatRupiah(product.price) : "Harga belum diatur" }}</strong>
              <small v-if="Number(product.price) <= 0 && Number(product.stock_ready) <= 0">
                Harga dan stok belum diatur
              </small>
              <small v-else-if="Number(product.price) <= 0">Harga belum diatur</small>
              <small v-else-if="Number(product.stock_ready) <= 0">Stok belum diatur</small>
              <small v-else>Stok: {{ Number(product.stock_ready) }} · klik untuk tambah</small>
            </div>
          </button>
        </div>
      </main>

      <aside class="kasir-cart" aria-label="Keranjang">
        <h2>Keranjang</h2>
        <div class="kasir-order-type" role="group" aria-label="Jenis pesanan">
          <button type="button" :class="{ active: orderType === 'Dine In' }" @click="setOrderType('Dine In')">
            Dine In
          </button>
          <button type="button" :class="{ active: orderType === 'Take Away' }" @click="setOrderType('Take Away')">
            Take Away
          </button>
        </div>
        <div class="kasir-cart-items">
          <p v-if="!cart.length" class="kasir-empty">Belum ada menu dipilih.</p>
          <article v-for="item in cart" :key="item.id" class="kasir-cart-item">
            <div>
              <strong>{{ item.name }}</strong>
              <small>{{ formatRupiah(item.price) }}</small>
            </div>
            <div class="kasir-quantity">
              <button type="button" :aria-label="`Kurangi ${item.name}`" @click="changeQuantity(item.id, -1)">−</button>
              <span>{{ item.quantity }}</span>
              <button type="button" :aria-label="`Tambah ${item.name}`" @click="changeQuantity(item.id, 1)">+</button>
              <button class="remove" type="button" :aria-label="`Hapus ${item.name}`" @click="removeFromCart(item.id)">×</button>
            </div>
          </article>
        </div>
        <div class="kasir-summary">
          <div class="kasir-summary-row"><span>Subtotal</span><span>{{ formatRupiah(subtotal) }}</span></div>
          <div class="kasir-summary-row"><span>Pajak</span><span>{{ formatRupiah(0) }}</span></div>
          <div class="kasir-summary-row total"><strong>Total</strong><strong>{{ formatRupiah(subtotal) }}</strong></div>
          <button class="kasir-checkout" type="button" :disabled="!cart.length || checkingOut" @click="checkout">
            {{ checkingOut ? "Memproses..." : "Checkout" }}
          </button>
        </div>
      </aside>
    </div>

    <section v-else-if="activeView === 'stock'" class="kasir-stock">
      <div class="kasir-subheading">
        <div>
          <h2>Stok Menu</h2>
          <p>Kelola stok tersedia dan jumlah terjual.</p>
        </div>
        <button class="kasir-refresh" type="button" :disabled="loadingProducts" @click="loadProducts">
          {{ loadingProducts ? "Memuat..." : "Muat ulang" }}
        </button>
      </div>
      <p v-if="loadingProducts" class="kasir-empty">Memuat data stok...</p>
      <div v-else class="kasir-table-wrap">
        <table class="kasir-table">
          <thead><tr><th>No</th><th>Nama Menu</th><th>Stok Tersedia</th><th>Stok Terjual</th></tr></thead>
          <tbody>
            <tr v-for="(product, index) in products" :key="product.id">
              <td>{{ index + 1 }}</td>
              <td>{{ product.name }}</td>
              <td>
                <input
                  v-model="stockDrafts[product.id]"
                  type="number"
                  min="0"
                  step="1"
                  :aria-label="`Stok tersedia ${product.name}`"
                />
              </td>
              <td>{{ Number(product.stock_sold).toLocaleString("id-ID") }}</td>
            </tr>
            <tr v-if="!products.length && !loadingProducts">
              <td colspan="4" class="kasir-empty">Belum ada data menu.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="kasir-save-row">
        <span>{{ products.length }} menu</span>
        <button
          class="kasir-checkout"
          type="button"
          :disabled="savingStock || invalidStock || !changedStockProducts.length"
          @click="saveStock"
        >
          {{ savingStock ? "Menyimpan..." : "Simpan perubahan" }}
        </button>
      </div>
    </section>

    <section v-else class="kasir-orders">
      <div class="kasir-subheading">
        <div>
          <h2>History</h2>
          <p>Riwayat transaksi terbaru.</p>
        </div>
        <button class="kasir-refresh" type="button" :disabled="loadingOrders" @click="loadOrders">
          {{ loadingOrders ? "Memuat..." : "Muat ulang" }}
        </button>
      </div>
      <p v-if="loadingOrders" class="kasir-empty">Memuat transaksi...</p>
      <div v-else class="kasir-table-wrap">
        <table class="kasir-table">
          <thead><tr><th>No. Pesanan</th><th>Jenis</th><th>Total</th><th>Waktu</th><th>Aksi</th></tr></thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id">
              <td>#{{ order.id }}</td>
              <td>{{ order.order_type }}</td>
              <td>{{ formatRupiah(order.total) }}</td>
              <td>{{ order.created_at ? new Date(order.created_at).toLocaleString("id-ID") : "—" }}</td>
              <td>
                <button
                  class="kasir-delete-order"
                  type="button"
                  :disabled="deletingOrderId !== null"
                  @click="deleteOrder(order)"
                >
                  {{ deletingOrderId === order.id ? "Membatalkan..." : "Hapus" }}
                </button>
              </td>
            </tr>
            <tr v-if="!orders.length && !loadingOrders">
              <td colspan="5" class="kasir-empty">Belum ada transaksi.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </main>
</template>

<style scoped>
.kasir-page {
  --kasir-primary: #16735f;
  --kasir-primary-dark: #105d4d;
  --kasir-soft: #e8f4f0;
  --kasir-border: #dfe7e6;
  --kasir-ink: #172a33;
  --kasir-muted: #6b7b82;
  min-height: 100vh;
  padding: clamp(16px, 2.4vw, 36px);
  background:
    linear-gradient(160deg, rgba(216, 238, 230, 0.65), transparent 34rem),
    #f3f6f7;
  color: var(--kasir-ink);
}

.kasir-heading, .kasir-subheading, .kasir-menu-title, .kasir-save-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.kasir-heading { margin-bottom: 20px; }
.kasir-heading h1 { margin: 3px 0 0; font-size: 25px; }
.kasir-eyebrow { margin: 0; color: var(--kasir-primary); font-size: 11px; font-weight: 800; letter-spacing: .12em; }
.kasir-heading-actions { display: flex; align-items: center; gap: 10px; }
.kasir-tabs, .kasir-categories, .kasir-order-type { display: flex; flex-wrap: wrap; gap: 8px; }
.kasir-categories {
  width: 100%;
  flex-wrap: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
}
.kasir-categories button { flex: 0 0 auto; white-space: nowrap; }
.kasir-tabs button, .kasir-categories button, .kasir-order-type button, .kasir-refresh, .kasir-logout {
  min-height: 38px;
  padding: 8px 13px;
  border: 1px solid var(--kasir-border);
  border-radius: 20px;
  background: #fff;
  color: var(--kasir-ink);
}
.kasir-tabs button.active, .kasir-categories button.active, .kasir-order-type button.active {
  border-color: var(--kasir-primary);
  background: var(--kasir-primary);
  color: white;
}
.kasir-logout { border-color: transparent; background: var(--kasir-soft); color: var(--kasir-primary-dark); font-weight: 700; }
.kasir-logout:hover { background: #d7eee6; }
.kasir-notice { margin: 12px 0; padding: 11px 13px; border-radius: 9px; font-size: 13px; }
.kasir-notice.error { background: #fff0ef; color: #9f3430; }
.kasir-notice.success { background: #eff6f4; color: #31574e; }
.kasir-layout { display: grid; min-height: calc(100vh - 145px); grid-template-columns: minmax(0, 1fr) 300px; gap: 18px; align-items: stretch; }
.kasir-menu, .kasir-cart, .kasir-stock, .kasir-orders {
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--kasir-border);
  border-radius: 14px;
  background: #fff;
}
.kasir-search { margin-bottom: 15px; }
.kasir-search input { border-radius: 22px; }
.kasir-categories { margin-bottom: 20px; }
.kasir-subcategories { margin-top: -12px; }
.kasir-subcategories button { min-height: 34px; padding: 6px 11px; font-size: 13px; }
.kasir-menu-title { margin-bottom: 12px; }
.kasir-menu-title h2, .kasir-cart h2, .kasir-subheading h2 { margin: 0; font-size: 19px; }
.kasir-refresh { min-height: 34px; padding: 6px 11px; }
.kasir-products { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 12px; }
.kasir-product { display: flex; min-width: 0; flex-direction: column; padding: 11px; border: 1px solid var(--kasir-border); border-radius: 12px; background: #fff; color: inherit; cursor: pointer; font: inherit; text-align: left; transition: border-color .15s, background .15s, transform .15s; }
.kasir-product:hover:not(:disabled) { transform: translateY(-2px); border-color: var(--kasir-primary); background: #f7fbf9; }
.kasir-product:focus-visible { outline: 3px solid var(--kasir-primary); outline-offset: 2px; }
.kasir-product:disabled { cursor: not-allowed; opacity: .65; }
.kasir-product-image { width: 100%; height: 100px; border-radius: 8px; object-fit: cover; background: var(--kasir-soft); }
.kasir-product-placeholder { display: grid; place-items: center; font-size: 38px; }
.kasir-product-info { display: grid; flex: 1; align-content: start; gap: 6px; padding: 10px 0; }
.kasir-product-info h3 { margin: 0; font-size: 14px; }
.kasir-product-info p, .kasir-product-info small, .kasir-subheading p { margin: 0; color: var(--kasir-muted); font-size: 12px; }
.kasir-product-info strong { color: var(--kasir-primary-dark); font-size: 13px; }
.kasir-checkout { min-height: 40px; padding: 9px 13px; border: 0; border-radius: 22px; background: var(--kasir-primary); color: #fff; font-weight: 700; }
.kasir-checkout:hover:not(:disabled) { background: var(--kasir-primary-dark); }
.kasir-checkout:disabled { cursor: not-allowed; opacity: .55; }
.kasir-delete-order { min-height: 32px; padding: 6px 11px; border: 1px solid #e8caca; border-radius: 8px; background: #fff6f6; color: #a33; font-weight: 700; }
.kasir-delete-order:hover:not(:disabled) { background: #f7e5e5; }
.kasir-delete-order:disabled { cursor: not-allowed; opacity: .55; }
.kasir-cart { display: flex; flex-direction: column; }
.kasir-cart h2 { margin-bottom: 16px; }
.kasir-order-type { margin-bottom: 15px; }
.kasir-order-type button { flex: 1; padding-inline: 5px; font-size: 12px; }
.kasir-cart-items { flex: 1; min-height: 100px; }
.kasir-empty { padding: 22px 8px; color: #9a9088; text-align: center; font-size: 13px; }
.kasir-cart-item { display: grid; gap: 9px; margin-bottom: 10px; padding: 11px; border-radius: 9px; background: #f3f8f6; }
.kasir-cart-item > div:first-child { display: grid; gap: 4px; }
.kasir-cart-item strong { font-size: 13px; }
.kasir-cart-item small { color: var(--kasir-primary-dark); }
.kasir-quantity { display: flex; align-items: center; gap: 8px; }
.kasir-quantity button { width: 27px; height: 27px; border: 0; border-radius: 6px; background: var(--kasir-soft); color: var(--kasir-primary-dark); }
.kasir-quantity button.remove { margin-left: auto; background: #f1dede; color: #a33; }
.kasir-summary { margin-top: 15px; padding: 14px; border-radius: 11px; background: #f3f8f6; }
.kasir-summary-row { display: flex; justify-content: space-between; margin-bottom: 12px; color: #75675e; font-size: 13px; }
.kasir-summary-row.total { margin: 0 0 15px; padding-top: 13px; border-top: 1px solid var(--kasir-border); color: var(--kasir-ink); font-size: 15px; }
.kasir-summary .kasir-checkout { width: 100%; }
.kasir-subheading { margin-bottom: 18px; }
.kasir-subheading p { margin-top: 5px; }
.kasir-table-wrap { overflow-x: auto; border: 1px solid var(--kasir-border); border-radius: 10px; }
.kasir-table { width: 100%; border-collapse: collapse; background: white; }
.kasir-table th, .kasir-table td { padding: 12px; border-bottom: 1px solid var(--kasir-border); text-align: left; }
.kasir-table th { background: #f3f8f6; font-size: 12px; }
.kasir-table td input { max-width: 140px; min-height: 36px; }
.kasir-save-row { margin-top: 14px; color: var(--kasir-muted); font-size: 13px; }
.kasir-save-row .kasir-checkout { border-radius: 10px; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }

@media (max-width: 900px) {
  .kasir-layout { grid-template-columns: minmax(0, 1fr); }
  .kasir-cart { min-height: 320px; }
}

@media (min-width: 761px) {
  .kasir-page.kasir-menu-view {
    display: flex;
    height: 100vh;
    height: 100dvh;
    min-height: 0;
    flex-direction: column;
    overflow: hidden;
  }

  .kasir-page.kasir-menu-view .kasir-layout {
    flex: 1 1 auto;
    min-height: 0;
    grid-template-columns: minmax(0, 1fr) 300px;
  }

  .kasir-page.kasir-menu-view .kasir-menu {
    display: flex;
    min-height: 0;
    flex-direction: column;
  }

  .kasir-page.kasir-menu-view .kasir-search,
  .kasir-page.kasir-menu-view .kasir-categories,
  .kasir-page.kasir-menu-view .kasir-menu-title {
    flex: 0 0 auto;
  }

  .kasir-page.kasir-menu-view .kasir-products {
    min-height: 0;
    flex: 1 1 auto;
    align-content: start;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .kasir-page.kasir-menu-view .kasir-cart {
    min-height: 0;
    overflow: hidden;
  }

  .kasir-page.kasir-menu-view .kasir-cart-items {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
}

@media (min-width: 761px) and (max-width: 1300px) {
  .kasir-page.kasir-menu-view {
    padding: clamp(8px, 1vw, 14px);
  }

  .kasir-page.kasir-menu-view .kasir-layout {
    grid-template-columns: minmax(0, 1fr) 210px;
    gap: 8px;
  }

  .kasir-page.kasir-menu-view .kasir-menu,
  .kasir-page.kasir-menu-view .kasir-cart {
    padding: 10px;
  }

  .kasir-page.kasir-menu-view .kasir-products {
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: 8px;
  }
}

@media (max-width: 600px) {
  .kasir-heading, .kasir-subheading { align-items: flex-start; flex-direction: column; }
  .kasir-heading-actions { width: 100%; align-items: stretch; flex-direction: column; }
  .kasir-tabs { width: 100%; }
  .kasir-tabs button { flex: 1; }
  .kasir-logout { align-self: flex-end; }
  .kasir-menu, .kasir-cart, .kasir-stock, .kasir-orders { padding: 13px; }
  .kasir-products { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
