<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import logoUrl from "../../../Kopinis Hub trans.webp";
import KasirPaymentPage from "./KasirPaymentPage.vue";
import OrderDetailsDialog from "./OrderDetailsDialog.vue";

const KASIR_MENU_IMAGE_BUCKET = "kasir-menu-images";

defineProps({
  logoutError: { type: String, default: "" }
});
const emit = defineEmits(["logout"]);

const activeView = ref("menu");
const searchQuery = ref("");
const selectedMenuGroup = ref("Semua");
const selectedSubcategory = ref("Semua");
const orderType = ref("");
const customerName = ref("");
const customerDialogStep = ref("");
const customerNameDraft = ref("");
const customerDialogError = ref("");
const draftOrderType = ref("");
const products = ref([]);
const kasirCharges = ref([]);
const chargesLoaded = ref(false);
const chargesLoading = ref(false);
const chargesError = ref("");
const paymentMethods = ref([]);
const paymentMethodsLoading = ref(false);
const paymentMethodsError = ref("");
const selectedPaymentMethodId = ref(null);
const cashReceivedInput = ref("");
const cart = ref([]);
const editingCartItem = ref(null);
const draftCustomizationOptions = ref([]);
const draftCustomizationNote = ref("");
const orders = ref([]);
const selectedOrder = ref(null);
const loadingProducts = ref(false);
const loadingOrders = ref(false);
const checkingOut = ref(false);
const checkoutRequestId = ref("");
const completedOrder = ref(null);
const receiptWarning = ref("");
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
const taxCharges = computed(() => kasirCharges.value.filter(charge => charge.charge_type === "tax"));
const additionalFeeCharges = computed(() =>
  kasirCharges.value.filter(charge => charge.charge_type === "additional_fee")
);
const taxTotal = computed(() => taxCharges.value.reduce(
  (total, charge) => total + chargeAmount(charge),
  0
));
const additionalFeeTotal = computed(() => additionalFeeCharges.value.reduce(
  (total, charge) => total + chargeAmount(charge),
  0
));
const grandTotal = computed(() => subtotal.value + taxTotal.value + additionalFeeTotal.value);
const selectedPaymentMethod = computed(() => paymentMethods.value.find(
  method => String(method.id) === String(selectedPaymentMethodId.value)
) || null);
const isCashSelected = computed(() =>
  String(selectedPaymentMethod.value?.title || "").trim().toLocaleLowerCase("id-ID") === "tunai"
);
const cashReceivedAmount = computed(() => {
  const amount = Number(cashReceivedInput.value);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : 0;
});
const cashChangeDue = computed(() => Math.max(0, cashReceivedAmount.value - grandTotal.value));
const paymentPreview = computed(() => completedOrder.value || {
  orderId: null,
  customerName: customerName.value,
  orderType: orderType.value,
  createdAt: "",
  items: cart.value.map(item => ({
    id: item.cartItemId,
    name: item.name,
    quantity: item.quantity,
    price: Number(item.price),
    subtotal: Number(item.price) * item.quantity,
    notes: cartItemNotes(item)
  })),
  charges: [
    ...taxCharges.value.map(charge => ({
      id: `tax-${charge.id}`,
      title: charge.title,
      percentage: Number(charge.percentage),
      amount: chargeAmount(charge)
    })),
    ...additionalFeeCharges.value.map(charge => ({
      id: `fee-${charge.id}`,
      title: charge.title,
      percentage: Number(charge.percentage),
      amount: chargeAmount(charge)
    }))
  ],
  subtotal: subtotal.value,
  total: grandTotal.value,
  cashReceived: cashReceivedAmount.value,
  changeDue: cashChangeDue.value,
  paymentMethodTitle: selectedPaymentMethod.value?.title || ""
});

function chargeAmount(charge) {
  return Math.round(subtotal.value * Number(charge.percentage) / 100);
}

function formatRupiah(value) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function getProductImageUrl(imageReference) {
  const reference = String(imageReference || "").trim();
  if (!reference) return "";
  if (/^https?:\/\//i.test(reference)) return reference;
  return supabase?.storage.from(KASIR_MENU_IMAGE_BUCKET).getPublicUrl(reference).data.publicUrl || "";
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
    const [productsResult, categoriesResult] = await Promise.all([
      supabase
        .from("products")
        .select("id, name, description, price, category_id, image_url, is_active, is_sold_out, menu_stock_limit, menu_stock_remaining")
        .eq("is_active", true)
        .order("id", { ascending: true }),
      supabase
        .from("categories")
        .select("id, name, menu_group")
        .order("name", { ascending: true })
    ]);
    const { data: productRows, error: productsError } = productsResult;
    if (productsError) throw productsError;
    const { data: categoryRows, error: categoriesError } = categoriesResult;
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
      image_url: getProductImageUrl(product.image_url),
      is_sold_out: Boolean(product.is_sold_out),
      menu_stock_limit: Number(product.menu_stock_limit),
      menu_stock_remaining: Number(product.menu_stock_remaining)
    }));
    products.value = loadedProducts;
  } catch (error) {
    console.error("Gagal memuat menu Kasir:", error);
    errorMessage.value = `Menu gagal dimuat: ${error.message}`;
  } finally {
    loadingProducts.value = false;
  }
}

async function loadKasirCharges() {
  if (!supabase) {
    chargesLoaded.value = false;
    chargesError.value = "Konfigurasi Supabase belum tersedia.";
    return;
  }

  chargesLoading.value = true;
  chargesError.value = "";
  try {
    const { data, error } = await supabase
      .from("kasir_charges")
      .select("id, charge_type, title, percentage, is_active, sort_order")
      .eq("is_active", true)
      .order("charge_type", { ascending: true })
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    kasirCharges.value = (data || []).map(charge => {
      const percentage = Number(charge.percentage);
      if (
        !["tax", "additional_fee"].includes(charge.charge_type) ||
        !String(charge.title || "").trim() ||
        !Number.isFinite(percentage) ||
        percentage < 0 ||
        percentage > 100
      ) {
        throw new Error("Data Tax atau Additional Fee dari Supabase tidak valid.");
      }
      return { ...charge, percentage };
    });
    chargesLoaded.value = true;
  } catch (error) {
    console.error("Gagal memuat Tax dan Additional Fee:", error);
    chargesLoaded.value = false;
    chargesError.value = `Tarif Kasir gagal dimuat: ${error.message}`;
  } finally {
    chargesLoading.value = false;
  }
}

async function loadPaymentMethods() {
  if (!supabase) {
    paymentMethodsError.value = "Konfigurasi Supabase belum tersedia.";
    paymentMethods.value = [];
    selectedPaymentMethodId.value = null;
    return;
  }

  paymentMethodsLoading.value = true;
  paymentMethodsError.value = "";
  try {
    const { data, error } = await supabase
      .from("payment_methods")
      .select("id, title, is_active, sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("id", { ascending: true });
    if (error) throw error;
    const loadedMethods = (data || []).map(method => {
      const id = Number(method.id);
      const title = String(method.title || "").trim();
      if (!Number.isSafeInteger(id) || id <= 0 || !title) {
        throw new Error("Data metode pembayaran dari Supabase tidak valid.");
      }
      return { ...method, id, title };
    });
    paymentMethods.value = loadedMethods;
    if (!loadedMethods.some(method => String(method.id) === String(selectedPaymentMethodId.value))) {
      const nextMethodId = loadedMethods[0]?.id || null;
      if (String(nextMethodId) !== String(selectedPaymentMethodId.value)) {
        cashReceivedInput.value = "";
      }
      selectedPaymentMethodId.value = nextMethodId;
    }
  } catch (error) {
    console.error("Gagal memuat metode pembayaran:", error);
    paymentMethodsError.value = `Metode pembayaran gagal dimuat: ${error.message}`;
  } finally {
    paymentMethodsLoading.value = false;
  }
}

function addToCart(product) {
  const existingItem = cart.value.find(item =>
    item.id === product.id &&
    item.customizationOptions.length === 0 &&
    !item.customizationNote
  );
  const requestedQuantity = cart.value
    .filter(item => item.id === product.id)
    .reduce((total, item) => total + item.quantity, 0) + 1;
  if (product.is_sold_out) {
    errorMessage.value = `${product.name} sedang Sold Out.`;
    return;
  }
  if (product.menu_stock_limit > 0 && requestedQuantity > product.menu_stock_remaining) {
    errorMessage.value = `Stok ${product.name} tidak mencukupi. Tersisa ${product.menu_stock_remaining}.`;
    return;
  }
  errorMessage.value = "";
  checkoutRequestId.value = "";
  if (existingItem) {
    existingItem.quantity += 1;
  } else {
    cart.value.push({
      cartItemId: crypto.randomUUID(),
      id: product.id,
      name: product.name,
      price: Number(product.price),
      quantity: 1,
      customizationOptions: [],
      customizationNote: ""
    });
  }
}

function cartItemNotes(item) {
  return [
    ...item.customizationOptions,
    item.customizationNote ? `Catatan: ${item.customizationNote}` : ""
  ].filter(Boolean).join(" · ");
}

function openCartItemCustomization(item) {
  editingCartItem.value = item;
  draftCustomizationOptions.value = [...item.customizationOptions];
  draftCustomizationNote.value = item.customizationNote;
}

function saveCartItemCustomization() {
  if (!editingCartItem.value) return;
  editingCartItem.value.customizationOptions = [...draftCustomizationOptions.value];
  editingCartItem.value.customizationNote = draftCustomizationNote.value.trim();
  checkoutRequestId.value = "";
  editingCartItem.value = null;
}

function changeQuantity(cartItemId, amount) {
  const item = cart.value.find(cartItem => cartItem.cartItemId === cartItemId);
  if (!item) return;
  const nextQuantity = item.quantity + amount;
  const product = products.value.find(menuItem => menuItem.id === item.id);
  if (nextQuantity > item.quantity && product?.is_sold_out) {
    errorMessage.value = `${product.name} sedang Sold Out.`;
    return;
  }
  if (
    nextQuantity > item.quantity &&
    product?.menu_stock_limit > 0 &&
    cart.value
      .filter(cartItem => cartItem.id === product.id)
      .reduce((total, cartItem) => total + cartItem.quantity, 0) + amount >
      product.menu_stock_remaining
  ) {
    errorMessage.value = `Stok ${product.name} tidak mencukupi. Tersisa ${product.menu_stock_remaining}.`;
    return;
  }
  errorMessage.value = "";
  checkoutRequestId.value = "";
  if (nextQuantity <= 0) {
    cart.value = cart.value.filter(cartItem => cartItem.cartItemId !== cartItemId);
  } else {
    item.quantity = nextQuantity;
  }
}

function removeFromCart(cartItemId) {
  checkoutRequestId.value = "";
  cart.value = cart.value.filter(item => item.cartItemId !== cartItemId);
}

function openCustomerDialog() {
  customerNameDraft.value = customerName.value;
  draftOrderType.value = orderType.value;
  customerDialogError.value = "";
  customerDialogStep.value = "name";
}

function continueToOrderType() {
  const name = customerNameDraft.value.trim();
  if (!name || name.length > 100) {
    customerDialogError.value = "Nama pelanggan wajib diisi (maksimal 100 karakter).";
    return;
  }
  customerNameDraft.value = name;
  customerDialogError.value = "";
  customerDialogStep.value = "orderType";
}

function saveCustomerDetails() {
  if (!draftOrderType.value) {
    customerDialogError.value = "Pilih Dine In atau Take Away.";
    return;
  }
  customerName.value = customerNameDraft.value.trim();
  orderType.value = draftOrderType.value;
  checkoutRequestId.value = "";
  customerDialogError.value = "";
  customerDialogStep.value = "";
}

function checkout() {
  if (!cart.value.length || checkingOut.value) return;
  if (chargesLoading.value || !chargesLoaded.value || chargesError.value) return;
  if (!customerName.value || !orderType.value) {
    errorMessage.value = "Tambahkan pelanggan dan pilih jenis pesanan sebelum checkout.";
    return;
  }
  errorMessage.value = "";
  statusMessage.value = "";
  paymentMethodsError.value = "";
  receiptWarning.value = "";
  completedOrder.value = null;
  cashReceivedInput.value = "";
  activeView.value = "payment";
  if (!paymentMethods.value.length && !paymentMethodsLoading.value) {
    void loadPaymentMethods();
  } else if (!selectedPaymentMethodId.value && paymentMethods.value.length) {
    selectedPaymentMethodId.value = paymentMethods.value[0].id;
  }
}

function selectPaymentMethod(methodId) {
  if (!paymentMethods.value.some(method => String(method.id) === String(methodId))) return;
  if (String(selectedPaymentMethodId.value) !== String(methodId)) {
    cashReceivedInput.value = "";
  }
  selectedPaymentMethodId.value = methodId;
  errorMessage.value = "";
}

function addCashDigit(digit) {
  if (!isCashSelected.value || !/^\d$/.test(String(digit))) return;
  const next = `${cashReceivedInput.value}${digit}`.replace(/^0+(?=\d)/, "");
  if (next.length > 12) return;
  cashReceivedInput.value = next;
}

function removeCashDigit() {
  if (!isCashSelected.value) return;
  cashReceivedInput.value = cashReceivedInput.value.slice(0, -1);
}

function clearCashAmount() {
  cashReceivedInput.value = "";
}

function returnToCart() {
  if (checkingOut.value) return;
  activeView.value = "menu";
  cashReceivedInput.value = "";
  errorMessage.value = "";
}

async function loadSavedOrderDetails(orderId, requestId, fallbackReceipt) {
  try {
    const { data: savedOrder, error } = await supabase
      .from("orders")
      .select("id, customer_name, order_type, payment_method_title, subtotal, total, cash_received, change_due, created_at, order_items(id, product_name, quantity, price, subtotal, notes), order_charges(id, charge_type, charge_title, percentage, amount)")
      .eq("id", orderId)
      .single();
    if (error) throw error;
    if (checkoutRequestId.value !== requestId || completedOrder.value?.orderId !== orderId) return;
    completedOrder.value = {
      ...fallbackReceipt,
      orderId: savedOrder.id,
      customerName: savedOrder.customer_name || "—",
      orderType: savedOrder.order_type || "—",
      paymentMethodTitle: savedOrder.payment_method_title || fallbackReceipt.paymentMethodTitle,
      createdAt: savedOrder.created_at || fallbackReceipt.createdAt,
      subtotal: Number(savedOrder.subtotal),
      total: Number(savedOrder.total),
      cashReceived: Number(savedOrder.cash_received),
      changeDue: Number(savedOrder.change_due),
      items: (savedOrder.order_items || []).map(item => ({
        id: item.id,
        name: item.product_name,
        quantity: Number(item.quantity),
        price: Number(item.price),
        subtotal: Number(item.subtotal),
        notes: item.notes || ""
      })),
      charges: (savedOrder.order_charges || []).map(charge => ({
        id: charge.id,
        title: charge.charge_title,
        percentage: Number(charge.percentage),
        amount: Number(charge.amount)
      }))
    };
  } catch (error) {
    console.error("Pesanan tersimpan, tetapi detail nota gagal dimuat:", error);
    if (checkoutRequestId.value !== requestId || completedOrder.value?.orderId !== orderId) return;
    receiptWarning.value = [
      receiptWarning.value,
      `Pesanan tersimpan, tetapi rincian nota gagal dimuat: ${error.message || "Kesalahan tidak diketahui."}`
    ].filter(Boolean).join(" ");
  }
}

async function confirmPayment() {
  if (
    !cart.value.length ||
    checkingOut.value ||
    !paymentMethods.value.length ||
    !selectedPaymentMethod.value
  ) return;
  if (isCashSelected.value && cashReceivedAmount.value < grandTotal.value) {
    errorMessage.value = `Nominal tunai kurang ${formatRupiah(grandTotal.value - cashReceivedAmount.value)}.`;
    return;
  }
  checkingOut.value = true;
  errorMessage.value = "";
  receiptWarning.value = "";
  try {
    if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
    if (!checkoutRequestId.value) checkoutRequestId.value = crypto.randomUUID();
    const { data: result, error } = await supabase.rpc("checkout_kasir_order", {
      p_checkout_id: checkoutRequestId.value,
      p_customer_name: customerName.value,
      p_order_type: orderType.value,
      p_items: cart.value.map(item => ({
        product_id: item.id,
        quantity: item.quantity,
        notes: cartItemNotes(item)
      })),
      p_payment_method_id: selectedPaymentMethod.value.id,
      p_cash_received: isCashSelected.value ? cashReceivedAmount.value : null
    });
    if (error) throw error;
    if (!result?.order_id) throw new Error("Respons checkout Supabase tidak valid.");

    const preview = paymentPreview.value;
    const fallbackReceipt = {
      ...preview,
      orderId: result.order_id,
      customerName: result.customer_name || customerName.value,
      orderType: result.order_type || orderType.value,
      createdAt: result.created_at || new Date().toISOString(),
      subtotal: Number(result.subtotal ?? subtotal.value),
      total: Number(result.total ?? grandTotal.value),
      cashReceived: Number(result.cash_received ?? cashReceivedAmount.value),
      changeDue: Number(result.change_due ?? cashChangeDue.value),
      paymentMethodTitle: result.payment_method_title || selectedPaymentMethod.value.title,
      recipeMismatchCount: Number(result.recipe_mismatch_count) || 0
    };
    if (fallbackReceipt.recipeMismatchCount > 0) {
      receiptWarning.value =
        `Ada ${fallbackReceipt.recipeMismatchCount} bagian resep yang belum cocok. Checkout tetap berhasil; bahan yang cocok tetap dicatat ke Out inventory, sedangkan bagian yang tidak cocok dilewati.`;
    }
    completedOrder.value = fallbackReceipt;
    void loadSavedOrderDetails(result.order_id, checkoutRequestId.value, fallbackReceipt);
  } catch (error) {
    console.error("Checkout Kasir gagal:", error);
    errorMessage.value = `Pembayaran gagal disimpan: ${error.message}`;
  } finally {
    checkingOut.value = false;
  }
}

function finishPayment() {
  if (!completedOrder.value) return;
  statusMessage.value =
    `Transaksi #${completedOrder.value.orderId} berhasil · ${formatRupiah(completedOrder.value.total)}.`;
  cart.value = [];
  customerName.value = "";
  orderType.value = "";
  checkoutRequestId.value = "";
  selectedPaymentMethodId.value = null;
  cashReceivedInput.value = "";
  completedOrder.value = null;
  receiptWarning.value = "";
  activeView.value = "menu";
}

async function loadOrders() {
  loadingOrders.value = true;
  errorMessage.value = "";
  try {
    if (!supabase) throw new Error("Supabase belum dikonfigurasi.");
    const { data, error } = await supabase
      .from("orders")
      .select("id, customer_name, order_type, payment_method_title, subtotal, tax, additional_fee, total, cash_received, change_due, created_at, order_items(id, product_name, quantity, price, subtotal, notes), order_charges(id, charge_type, charge_title, percentage, amount)")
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

function onSharedDataUpdated(event) {
  if (["products", "categories"].includes(event.detail?.table)) void loadProducts();
  if (event.detail?.table === "kasir_charges") void loadKasirCharges();
  if (event.detail?.table === "payment_methods" && !completedOrder.value) {
    void loadPaymentMethods();
  }
}

watch(activeView, view => {
  errorMessage.value = "";
  statusMessage.value = "";
  if (view === "history") void loadOrders();
});

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void loadProducts();
  void loadKasirCharges();
  void loadPaymentMethods();
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <main
    class="kasir-page"
    :class="{
      'kasir-menu-view': activeView === 'menu',
      'kasir-payment-view': activeView === 'payment'
    }"
  >
    <header class="kasir-heading">
      <div class="kasir-brand">
        <img :src="logoUrl" alt="KoPinisi Hub" class="kasir-brand-logo" />
        <div>
          <p class="kasir-eyebrow">KOPINISI · POINT OF SALE</p>
          <h1>Kasir</h1>
        </div>
      </div>
      <div class="kasir-heading-actions">
        <nav v-if="activeView !== 'payment'" class="kasir-tabs" aria-label="Menu Kasir">
          <button type="button" :class="{ active: activeView === 'menu' }" @click="activeView = 'menu'">
            ☕ Menu
          </button>
          <button type="button" :class="{ active: activeView === 'history' }" @click="activeView = 'history'">
            📋 History
          </button>
        </nav>
        <button
          v-else
          class="kasir-payment-header-back"
          type="button"
          :disabled="checkingOut || Boolean(completedOrder)"
          @click="returnToCart"
        >
          ← Kembali ke keranjang
        </button>
        <button class="kasir-logout" type="button" @click="emit('logout')">Keluar</button>
      </div>
    </header>

    <p v-if="logoutError" class="kasir-notice error" role="alert">{{ logoutError }}</p>
    <p v-if="errorMessage" class="kasir-notice error" role="alert">{{ errorMessage }}</p>
    <p v-if="statusMessage" class="kasir-notice success" role="status">{{ statusMessage }}</p>

    <KasirPaymentPage
      v-if="activeView === 'payment'"
      :receipt="paymentPreview"
      :payment-methods="paymentMethods"
      :selected-payment-method-id="selectedPaymentMethodId"
      :cash-received="cashReceivedInput"
      :methods-loading="paymentMethodsLoading"
      :methods-error="paymentMethodsError"
      :processing="checkingOut"
      :completed="Boolean(completedOrder)"
      :receipt-warning="receiptWarning"
      @select-method="selectPaymentMethod"
      @cash-digit="addCashDigit"
      @cash-backspace="removeCashDigit"
      @cash-clear="clearCashAmount"
      @confirm="confirmPayment"
      @back="returnToCart"
      @finish="finishPayment"
      @retry="loadPaymentMethods"
    />

    <div v-else-if="activeView === 'menu'" class="kasir-layout">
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
            :disabled="Number(product.price) <= 0 || product.is_sold_out || (product.menu_stock_limit > 0 && product.menu_stock_remaining <= 0)"
            :aria-label="`Tambah ${product.name} ke keranjang`"
            @click="addToCart(product)"
          >
            <img
              v-if="product.image_url"
              class="kasir-product-image"
              :src="product.image_url"
              :alt="product.name"
              loading="lazy"
              decoding="async"
            />
            <div v-else class="kasir-product-image kasir-product-placeholder">☕</div>
            <div class="kasir-product-info">
              <h3>{{ product.name }}</h3>
              <p>{{ product.description || product.category_name || "Menu KoPinisi" }}</p>
              <strong>{{ Number(product.price) > 0 ? formatRupiah(product.price) : "Harga belum diatur" }}</strong>
              <small v-if="product.is_sold_out">Sold Out</small>
              <small v-else-if="product.menu_stock_limit > 0 && product.menu_stock_remaining <= 0">Stok habis</small>
              <small v-else-if="Number(product.price) <= 0">Harga belum diatur</small>
              <small v-else-if="product.menu_stock_limit > 0">Stok: {{ product.menu_stock_remaining }} · klik untuk tambah</small>
            </div>
          </button>
        </div>
      </main>

      <aside class="kasir-cart" aria-label="Keranjang">
        <h2>Keranjang</h2>
        <div class="kasir-cart-items">
          <p v-if="!cart.length" class="kasir-empty">Belum ada menu dipilih.</p>
          <article v-for="item in cart" :key="item.cartItemId" class="kasir-cart-item">
            <button
              class="kasir-cart-item-customize"
              type="button"
              :aria-label="`Catatan untuk ${item.name}`"
              @click="openCartItemCustomization(item)"
            >
              <strong>{{ item.name }}</strong>
              <small>{{ formatRupiah(item.price) }}</small>
              <span>{{ cartItemNotes(item) || "Tambah catatan atau pilihan" }}</span>
            </button>
            <div class="kasir-quantity">
              <button type="button" :aria-label="`Kurangi ${item.name}`" @click="changeQuantity(item.cartItemId, -1)">−</button>
              <span>{{ item.quantity }}</span>
              <button type="button" :aria-label="`Tambah ${item.name}`" @click="changeQuantity(item.cartItemId, 1)">+</button>
              <button class="remove" type="button" :aria-label="`Hapus ${item.name}`" @click="removeFromCart(item.cartItemId)">×</button>
            </div>
          </article>
        </div>
        <button
          class="kasir-customer-trigger"
          type="button"
          :aria-label="customerName ? `Ubah pelanggan ${customerName}` : 'Tambah pelanggan'"
          @click="openCustomerDialog"
        >
          {{ customerName ? `${customerName} · ${orderType}` : "+ Pelanggan" }}
        </button>
        <div class="kasir-summary">
          <div class="kasir-summary-row"><span>Subtotal</span><span>{{ formatRupiah(subtotal) }}</span></div>
          <div v-for="charge in taxCharges" :key="`tax-${charge.id}`" class="kasir-summary-row">
            <span>{{ charge.title }} ({{ Math.trunc(charge.percentage) }}%)</span>
            <span>{{ formatRupiah(chargeAmount(charge)) }}</span>
          </div>
          <div v-for="charge in additionalFeeCharges" :key="`fee-${charge.id}`" class="kasir-summary-row">
            <span>{{ charge.title }} ({{ Math.trunc(charge.percentage) }}%)</span>
            <span>{{ formatRupiah(chargeAmount(charge)) }}</span>
          </div>
          <p v-if="chargesError" class="kasir-charge-error" role="alert">
            {{ chargesError }}
            <button class="kasir-charge-retry" type="button" :disabled="chargesLoading" @click="loadKasirCharges">
              Coba lagi
            </button>
          </p>
          <p v-else-if="chargesLoading" class="kasir-charge-loading">Memuat tarif...</p>
          <div class="kasir-summary-row total">
            <strong>Total</strong>
            <strong>{{ formatRupiah(grandTotal) }}</strong>
          </div>
          <button
            class="kasir-checkout"
            type="button"
            :disabled="!cart.length || !customerName || !orderType || !chargesLoaded || chargesLoading || Boolean(chargesError) || checkingOut"
            @click="checkout"
          >
            {{ checkingOut ? "Memproses..." : "Checkout" }}
          </button>
        </div>
      </aside>
    </div>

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
          <thead><tr><th>No. Pesanan</th><th>Pelanggan</th><th>Jenis</th><th>Total</th><th>Waktu</th><th>Aksi</th></tr></thead>
          <tbody>
            <tr v-for="order in orders" :key="order.id">
              <td>#{{ order.id }}</td>
              <td>{{ order.customer_name || "—" }}</td>
              <td>{{ order.order_type }}</td>
              <td>{{ formatRupiah(order.total) }}</td>
              <td>{{ order.created_at ? new Date(order.created_at).toLocaleString("id-ID") : "—" }}</td>
              <td>
                <button
                  class="kasir-order-detail"
                  type="button"
                  @click="selectedOrder = order"
                >
                  Detail Nota
                </button>
              </td>
            </tr>
            <tr v-if="!orders.length && !loadingOrders">
              <td colspan="6" class="kasir-empty">Belum ada transaksi.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <OrderDetailsDialog :order="selectedOrder" @close="selectedOrder = null" />

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div
          v-if="customerDialogStep"
          class="kasir-customization-overlay"
          @click.self="customerDialogStep = ''"
        >
          <section
            class="kasir-customization-dialog"
            role="dialog"
            aria-modal="true"
            :aria-labelledby="customerDialogStep === 'name' ? 'kasir-customer-name-title' : 'kasir-order-type-title'"
          >
            <template v-if="customerDialogStep === 'name'">
              <h2 id="kasir-customer-name-title">Tambah Pelanggan</h2>
              <p>Tulis nama pelanggan untuk transaksi ini.</p>
              <label class="kasir-customization-note">
                Nama pelanggan
                <input
                  v-model="customerNameDraft"
                  type="text"
                  maxlength="100"
                  autocomplete="off"
                  placeholder="Nama pelanggan"
                  @keydown.enter.prevent="continueToOrderType"
                />
              </label>
            </template>
            <template v-else>
              <h2 id="kasir-order-type-title">Jenis Pesanan</h2>
              <p>Pesanan atas nama {{ customerNameDraft }}.</p>
              <div class="kasir-customer-order-types" role="group" aria-label="Pilih jenis pesanan">
                <button
                  type="button"
                  :class="{ active: draftOrderType === 'Dine In' }"
                  :aria-pressed="draftOrderType === 'Dine In'"
                  @click="draftOrderType = 'Dine In'; customerDialogError = ''"
                >
                  Dine In
                </button>
                <button
                  type="button"
                  :class="{ active: draftOrderType === 'Take Away' }"
                  :aria-pressed="draftOrderType === 'Take Away'"
                  @click="draftOrderType = 'Take Away'; customerDialogError = ''"
                >
                  Take Away
                </button>
              </div>
            </template>
            <p v-if="customerDialogError" class="kasir-customization-error" role="alert">
              {{ customerDialogError }}
            </p>
            <div class="kasir-customization-actions">
              <template v-if="customerDialogStep === 'name'">
                <button type="button" @click="customerDialogStep = ''">Batal</button>
                <button class="kasir-checkout" type="button" @click="continueToOrderType">Lanjut</button>
              </template>
              <template v-else>
                <button type="button" @click="customerDialogStep = 'name'">Kembali</button>
                <button
                  class="kasir-checkout"
                  type="button"
                  :disabled="!draftOrderType"
                  @click="saveCustomerDetails"
                >
                  Lanjut transaksi
                </button>
              </template>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>

    <Teleport to="body">
      <Transition name="kasir-popup">
        <div
          v-if="editingCartItem"
          class="kasir-customization-overlay"
          @click.self="editingCartItem = null"
        >
          <section
            class="kasir-customization-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="kasir-customization-title"
          >
            <h2 id="kasir-customization-title">Catatan {{ editingCartItem.name }}</h2>
            <p>Pilih penyesuaian untuk menu ini.</p>
            <label class="kasir-customization-option">
              <input v-model="draftCustomizationOptions" type="checkbox" value="Less sweet" />
              <span>Less sweet</span>
            </label>
            <label class="kasir-customization-option">
              <input v-model="draftCustomizationOptions" type="checkbox" value="Less ice" />
              <span>Less ice</span>
            </label>
            <label class="kasir-customization-option">
              <input v-model="draftCustomizationOptions" type="checkbox" value="Strong" />
              <span>Strong</span>
            </label>
            <label class="kasir-customization-note">
              Catatan tambahan
              <textarea
                v-model="draftCustomizationNote"
                maxlength="300"
                rows="3"
                placeholder="Contoh: es dipisah"
              ></textarea>
            </label>
            <div class="kasir-customization-actions">
              <button type="button" @click="editingCartItem = null">Batal</button>
              <button class="kasir-checkout" type="button" @click="saveCartItemCustomization">Simpan</button>
            </div>
          </section>
        </div>
      </Transition>
    </Teleport>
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

.kasir-heading, .kasir-subheading, .kasir-menu-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.kasir-brand { display: flex; min-width: 0; align-items: center; gap: 12px; }
.kasir-brand-logo { width: 72px; height: 52px; flex: 0 0 auto; object-fit: contain; }
.kasir-heading { margin-bottom: 20px; }
.kasir-heading h1 { margin: 3px 0 0; font-size: 25px; }
.kasir-eyebrow { margin: 0; color: var(--kasir-primary); font-size: 11px; font-weight: 800; letter-spacing: .12em; }
.kasir-heading-actions { display: flex; align-items: center; gap: 10px; }
.kasir-payment-header-back { min-height: 38px; padding: 8px 13px; border: 1px solid var(--kasir-border); border-radius: 20px; background: #fff; color: var(--kasir-ink); font-weight: 700; }
.kasir-payment-header-back:disabled { cursor: not-allowed; opacity: .55; }
.kasir-tabs, .kasir-categories { display: flex; flex-wrap: wrap; gap: 8px; }
.kasir-categories {
  width: 100%;
  flex-wrap: nowrap;
  overflow-x: auto;
  overflow-y: hidden;
  overscroll-behavior-x: contain;
  scrollbar-width: thin;
}
.kasir-categories button { flex: 0 0 auto; white-space: nowrap; }
.kasir-tabs button, .kasir-categories button, .kasir-refresh, .kasir-logout {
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
.kasir-layout { display: grid; min-height: calc(100vh - 145px); grid-template-columns: minmax(0, 1fr) 340px; gap: 18px; align-items: stretch; }
.kasir-menu, .kasir-cart, .kasir-orders {
  min-width: 0;
  padding: 18px;
  border: 1px solid var(--kasir-border);
  border-radius: 14px;
  background: #fff;
}
.kasir-search { margin-bottom: 15px; }
.kasir-search input { border-radius: 22px; }
.kasir-categories { margin-bottom: 20px; }
.kasir-subcategories { margin-top: -12px; flex-wrap: wrap; overflow: visible; }
.kasir-subcategories button { min-height: 32px; padding: 5px 9px; font-size: 12px; }
.kasir-menu-title { margin-bottom: 12px; }
.kasir-menu-title h2, .kasir-cart h2, .kasir-subheading h2 { margin: 0; font-size: 19px; }
.kasir-refresh { min-height: 34px; padding: 6px 11px; }
.kasir-products { display: grid; grid-template-columns: repeat(auto-fill, minmax(175px, 1fr)); gap: 12px; }
.kasir-product { position: relative; isolation: isolate; display: flex; min-width: 0; min-height: 210px; aspect-ratio: 1; flex-direction: column; overflow: hidden; padding: 0; border: 1px solid var(--kasir-border); border-radius: 12px; background: #fff; color: inherit; cursor: pointer; font: inherit; text-align: left; transition: border-color .15s, background .15s, transform .15s; }
.kasir-product::after { position: absolute; z-index: 1; inset: 32% 0 0; background: linear-gradient(180deg, transparent, rgba(0, 0, 0, .8)); content: ""; pointer-events: none; }
.kasir-product:hover:not(:disabled) { transform: translateY(-2px); border-color: var(--kasir-primary); background: #f7fbf9; }
.kasir-product:focus-visible { outline: 3px solid var(--kasir-primary); outline-offset: 2px; }
.kasir-product:disabled { cursor: not-allowed; opacity: .65; }
.kasir-product-image { position: absolute; z-index: 0; inset: 0; display: block; width: 100%; height: 100%; border-radius: 0; object-fit: cover; background: var(--kasir-soft); }
.kasir-product-placeholder { display: grid; place-items: center; background: linear-gradient(145deg, #dcefe9, #f1e7db); font-size: 72px; }
.kasir-product-info { position: relative; z-index: 2; display: grid; width: 100%; flex: 1; align-content: end; gap: 6px; padding: 14px; color: #fff; text-shadow: 0 1px 3px rgba(0, 0, 0, .55); }
.kasir-product-info h3 { margin: 0; color: #fff; font-size: 14px; }
.kasir-product-info p, .kasir-product-info small { margin: 0; color: rgba(255, 255, 255, .9); font-size: 12px; }
.kasir-subheading p { margin: 0; color: var(--kasir-muted); font-size: 12px; }
.kasir-product-info strong { color: #fff; font-size: 13px; }
.kasir-checkout { min-height: 40px; padding: 9px 13px; border: 0; border-radius: 22px; background: var(--kasir-primary); color: #fff; font-weight: 700; }
.kasir-checkout:hover:not(:disabled) { background: var(--kasir-primary-dark); }
.kasir-checkout:disabled { cursor: not-allowed; opacity: .55; }
.kasir-order-detail { min-height: 32px; padding: 6px 11px; border: 1px solid var(--kasir-border); border-radius: 8px; background: #f3f8f6; color: var(--kasir-primary-dark); font-weight: 700; white-space: nowrap; }
.kasir-order-detail:hover { background: #d7eee6; }
.kasir-cart { display: flex; flex-direction: column; }
.kasir-cart h2 { margin-bottom: 16px; }
.kasir-cart-items { flex: 1; min-height: 100px; }
.kasir-empty { padding: 22px 8px; color: #9a9088; text-align: center; font-size: 13px; }
.kasir-cart-item { display: grid; gap: 9px; margin-bottom: 10px; padding: 11px; border-radius: 9px; background: #f3f8f6; }
.kasir-cart-item-customize { display: grid; gap: 4px; padding: 0; border: 0; background: transparent; color: inherit; cursor: pointer; font: inherit; text-align: left; }
.kasir-cart-item-customize strong { font-size: 13px; }
.kasir-cart-item-customize small { color: var(--kasir-primary-dark); }
.kasir-cart-item-customize span { color: var(--kasir-muted); font-size: 11px; }
.kasir-customer-trigger { width: 100%; min-height: 40px; margin: 0 0 12px; padding: 9px 12px; border: 1px dashed var(--kasir-primary); border-radius: 9px; background: var(--kasir-soft); color: var(--kasir-primary-dark); cursor: pointer; font: inherit; font-size: 13px; font-weight: 700; overflow-wrap: anywhere; }
.kasir-customer-trigger:hover { background: #d7eee6; }
.kasir-quantity { display: flex; align-items: center; gap: 8px; }
.kasir-quantity button { width: 27px; height: 27px; border: 0; border-radius: 6px; background: var(--kasir-soft); color: var(--kasir-primary-dark); }
.kasir-quantity button.remove { margin-left: auto; background: #f1dede; color: #a33; }
.kasir-summary { max-height: 55%; margin-top: 15px; overflow-y: auto; padding: 14px; border-radius: 11px; background: #f3f8f6; }
.kasir-summary-row { display: flex; justify-content: space-between; margin-bottom: 12px; color: #75675e; font-size: 13px; }
.kasir-summary-row > span:first-child { min-width: 0; overflow-wrap: anywhere; }
.kasir-summary-row > span:last-child { flex: 0 0 auto; white-space: nowrap; }
.kasir-summary-row.total { margin: 0 0 15px; padding-top: 13px; border-top: 1px solid var(--kasir-border); color: var(--kasir-ink); font-size: 15px; }
.kasir-summary .kasir-checkout { width: 100%; }
.kasir-charge-error, .kasir-charge-loading { margin: 0 0 10px; font-size: 11px; }
.kasir-charge-error { color: #9f3430; }
.kasir-charge-retry { margin-left: 4px; padding: 2px 6px; border: 1px solid currentColor; border-radius: 5px; background: transparent; color: inherit; font: inherit; font-weight: 700; }
.kasir-charge-loading { color: var(--kasir-muted); }
.kasir-subheading { margin-bottom: 18px; }
.kasir-subheading p { margin-top: 5px; }
.kasir-table-wrap { overflow-x: auto; border: 1px solid var(--kasir-border); border-radius: 10px; }
.kasir-table { width: 100%; border-collapse: collapse; background: white; }
.kasir-table th, .kasir-table td { padding: 12px; border-bottom: 1px solid var(--kasir-border); text-align: left; }
.kasir-table th { background: #f3f8f6; font-size: 12px; }
.kasir-customization-overlay { --kasir-primary: #16735f; --kasir-primary-dark: #105d4d; --kasir-border: #dfe7e6; --kasir-ink: #172a33; --kasir-muted: #6b7b82; position: fixed; z-index: 1000; inset: 0; display: grid; place-items: center; padding: 16px; background: rgba(15, 30, 27, .48); }
.kasir-customization-dialog { display: grid; width: min(100%, 380px); gap: 12px; padding: 20px; border-radius: 14px; background: #fff; box-shadow: 0 20px 60px rgba(0, 0, 0, .2); }
.kasir-popup-enter-active, .kasir-popup-leave-active { transition: opacity .18s ease; }
.kasir-popup-enter-active .kasir-customization-dialog, .kasir-popup-leave-active .kasir-customization-dialog { transition: opacity .18s ease, transform .18s cubic-bezier(.2, .8, .2, 1); }
.kasir-popup-enter-from, .kasir-popup-leave-to { opacity: 0; }
.kasir-popup-enter-from .kasir-customization-dialog, .kasir-popup-leave-to .kasir-customization-dialog { opacity: 0; transform: translateY(12px) scale(.96); }
.kasir-customization-dialog h2, .kasir-customization-dialog p { margin: 0; }
.kasir-customization-dialog h2 { font-size: 18px; }
.kasir-customization-dialog p { color: var(--kasir-muted); font-size: 13px; }
.kasir-customization-option { display: flex; min-height: 42px; align-items: center; gap: 10px; padding: 9px 11px; border: 1px solid var(--kasir-border); border-radius: 9px; }
.kasir-customization-option input { width: 18px; height: 18px; accent-color: var(--kasir-primary); }
.kasir-customization-note { display: grid; gap: 6px; font-size: 13px; font-weight: 700; }
.kasir-customization-note input { width: 100%; min-height: 40px; padding: 9px; border: 1px solid var(--kasir-border); border-radius: 8px; font: inherit; font-weight: 400; }
.kasir-customization-note textarea { width: 100%; resize: vertical; padding: 9px; border: 1px solid var(--kasir-border); border-radius: 8px; font: inherit; }
.kasir-customer-order-types { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.kasir-customer-order-types button { min-height: 42px; padding: 9px; border: 1px solid var(--kasir-border); border-radius: 9px; background: #fff; color: var(--kasir-ink); cursor: pointer; font: inherit; font-weight: 700; }
.kasir-customer-order-types button.active { border-color: var(--kasir-primary); background: var(--kasir-primary); color: #fff; }
.kasir-customization-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.kasir-customization-actions button { min-height: 38px; padding: 8px 14px; border: 1px solid var(--kasir-border); border-radius: 20px; background: #fff; color: var(--kasir-ink); font-weight: 700; }
.kasir-customization-actions button:disabled { cursor: not-allowed; opacity: .55; }
.kasir-customization-actions .kasir-checkout { border: 0; background: var(--kasir-primary); color: #fff; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }

@media (prefers-reduced-motion: reduce) {
  .kasir-popup-enter-active,
  .kasir-popup-leave-active,
  .kasir-popup-enter-active .kasir-customization-dialog,
  .kasir-popup-leave-active .kasir-customization-dialog {
    transition-duration: .01ms;
  }
}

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

  .kasir-page.kasir-payment-view {
    display: flex;
    height: 100vh;
    height: 100dvh;
    min-height: 0;
    flex-direction: column;
    overflow: hidden;
  }

  .kasir-page.kasir-payment-view .kasir-payment-layout {
    flex: 1 1 auto;
  }

  .kasir-page.kasir-menu-view .kasir-layout {
    flex: 1 1 auto;
    min-height: 0;
    grid-template-columns: minmax(0, 1fr) 340px;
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
    grid-template-columns: minmax(0, 1fr) 250px;
    gap: 8px;
  }

  .kasir-page.kasir-menu-view .kasir-menu,
  .kasir-page.kasir-menu-view .kasir-cart {
    padding: 10px;
  }

  .kasir-page.kasir-menu-view .kasir-products {
    grid-template-columns: repeat(auto-fill, minmax(165px, 1fr));
    gap: 7px;
  }

  .kasir-page.kasir-menu-view .kasir-product {
    min-height: 200px;
  }

  .kasir-page.kasir-menu-view .kasir-product-info {
    padding: 10px;
  }
}

@media (max-width: 600px) {
  .kasir-heading, .kasir-subheading { align-items: flex-start; flex-direction: column; }
  .kasir-heading-actions { width: 100%; align-items: stretch; flex-direction: column; }
  .kasir-tabs { width: 100%; }
  .kasir-tabs button { flex: 1; }
  .kasir-logout { align-self: flex-end; }
  .kasir-menu, .kasir-cart, .kasir-orders { padding: 13px; }
  .kasir-products { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
