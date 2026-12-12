<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";

const props = defineProps({
  role: { type: String, required: true }
});

const tickets = ref([]);
const loading = ref(true);
const activeTab = ref("active");
const completingTicketId = ref("");
const errorMessage = ref("");
let ticketLoadRequestId = 0;

function ticketItems(ticket) {
  return Array.isArray(ticket.items) ? ticket.items : [];
}

function recipeIngredients(item) {
  return Array.isArray(item?.recipe?.ingredients) ? item.recipe.ingredients : [];
}

function selectedRecipeOptions(item, choice) {
  const selection = (item?.recipe_choices || []).find(entry =>
    String(entry.choice_id) === String(choice.id)
  );
  const selectedOption = choice.options?.find(option =>
    String(option.id) === String(selection?.option_id)
  );
  return selectedOption ? [selectedOption] : (choice.options || []);
}

function recipeIngredientValues(item, ingredient) {
  const isComponent = ingredient?.type === "component";
  const name = isComponent
    ? ingredient.name
    : Array.isArray(ingredient)
      ? ingredient[0]
      : ingredient?.name;
  const amount = isComponent
    ? ingredient.amount
    : Array.isArray(ingredient)
      ? ingredient[1]
      : ingredient?.amount;
  const unit = isComponent
    ? ingredient.unit
    : Array.isArray(ingredient)
      ? ingredient[2]
      : ingredient?.unit;
  const area = isComponent
    ? "racikan"
    : Array.isArray(ingredient)
      ? ingredient[3] || item?.recipe?.area
      : ingredient?.area || item?.recipe?.area;
  const modifier = (item?.recipe?.modifiers || []).find(entry => {
    if (isComponent) {
      return entry.area === "racikan" &&
        String(entry.component_recipe_id) === String(ingredient.recipe_id);
    }
    return entry.area === area &&
      String(entry.ingredient_name || "").trim().toLocaleLowerCase("id-ID") ===
        String(name || "").trim().toLocaleLowerCase("id-ID");
  });

  if (!modifier || (isComponent && modifier.scale_mode === "yield_only")) {
    return { amount, unit };
  }
  return { amount: modifier.amount, unit: modifier.unit };
}

function formatRecipeAmount(amount) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount)) return String(amount ?? "");
  return new Intl.NumberFormat(language.value === "en" ? "en-US" : "id-ID", {
    maximumFractionDigits: 3
  }).format(numericAmount);
}

function ticketNumber(ticket) {
  return ticket.display_order_number || ticket.order_id;
}

function formatCreatedAt(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(language.value === "en" ? "en-US" : "id-ID", {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

async function loadTickets() {
  if (!supabase) {
    errorMessage.value = translate("Layanan aplikasi belum tersedia.");
    loading.value = false;
    return;
  }

  loading.value = true;
  errorMessage.value = "";
  const requestId = ++ticketLoadRequestId;
  const isHistory = activeTab.value === "history";
  try {
    const { data, error } = await supabase
      .from("kasir_preparation_orders")
      .select("id, order_id, station, display_order_number, customer_name, order_type, items, status, created_at, completed_at")
      .eq("station", props.role)
      .eq("status", isHistory ? "completed" : "pending")
      .order(isHistory ? "completed_at" : "created_at", { ascending: !isHistory });
    if (error) throw error;
    if (requestId !== ticketLoadRequestId) return;
    tickets.value = data || [];
  } catch (error) {
    if (requestId !== ticketLoadRequestId) return;
    console.error("Gagal memuat antrean pesanan:", error);
    errorMessage.value = `${translate("Antrean pesanan gagal dimuat:")} ${error.message}`;
  } finally {
    if (requestId === ticketLoadRequestId) loading.value = false;
  }
}

function selectTab(tab) {
  if (activeTab.value === tab) return;
  activeTab.value = tab;
  tickets.value = [];
  void loadTickets();
}

async function completeTicket(ticket) {
  if (completingTicketId.value) return;
  if (!supabase) {
    errorMessage.value = translate("Layanan aplikasi belum tersedia.");
    return;
  }
  completingTicketId.value = ticket.id;
  errorMessage.value = "";
  try {
    const { error } = await supabase.rpc("complete_kasir_preparation_order", {
      p_ticket_id: ticket.id
    });
    if (error) throw error;
    tickets.value = tickets.value.filter(item => item.id !== ticket.id);
  } catch (error) {
    console.error("Gagal menyelesaikan tiket pesanan:", error);
    errorMessage.value = `${translate("Pesanan gagal diselesaikan:")} ${error.message}`;
  } finally {
    completingTicketId.value = "";
  }
}

function onDataUpdated(event) {
  if (event.detail?.table === "kasir_preparation_orders") {
    void loadTickets();
  }
}

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onDataUpdated);
  void loadTickets();
});

onUnmounted(() => {
  ticketLoadRequestId += 1;
  window.removeEventListener("kopinisihub:data-updated", onDataUpdated);
});
</script>

<template>
  <section class="page-section preparation-orders-page">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate(role === "barista" ? "BARISTA" : "KITCHEN") }}</p>
        <h1>{{ translate("Pesanan") }}</h1>
        <p class="muted">{{ translate("Pesanan baru untuk bagian kamu muncul otomatis di sini.") }}</p>
      </div>
      <button class="secondary-button" type="button" :disabled="loading" @click="loadTickets">
        {{ translate(loading ? "Memuat..." : "Muat ulang") }}
      </button>
    </div>

    <div class="preparation-order-tabs" role="tablist" :aria-label="translate('Filter pesanan')">
      <button
        class="preparation-order-tab"
        :class="{ active: activeTab === 'active' }"
        type="button"
        role="tab"
        :aria-selected="activeTab === 'active'"
        @click="selectTab('active')"
      >
        {{ translate("Aktif") }}
      </button>
      <button
        class="preparation-order-tab"
        :class="{ active: activeTab === 'history' }"
        type="button"
        role="tab"
        :aria-selected="activeTab === 'history'"
        @click="selectTab('history')"
      >
        {{ translate("Riwayat") }}
      </button>
    </div>

    <p v-if="errorMessage" class="notice error" role="alert">{{ translate(errorMessage) }}</p>
    <p v-if="loading && !tickets.length" class="muted" role="status">{{ translate("Memuat pesanan...") }}</p>
    <p v-else-if="!tickets.length" class="card preparation-orders-empty">
      {{ translate(activeTab === "history" ? "Belum ada riwayat pesanan." : "Belum ada pesanan yang perlu dibuat.") }}
    </p>

    <div v-else class="preparation-orders-list">
      <article v-for="ticket in tickets" :key="ticket.id" class="card preparation-order-ticket">
        <header class="preparation-order-heading">
          <div>
            <p class="eyebrow">#{{ ticketNumber(ticket) }}</p>
            <h2>{{ ticket.customer_name || translate("Pelanggan") }}</h2>
          </div>
          <div class="preparation-order-badges">
            <span class="preparation-order-type">{{ translate(ticket.order_type) }}</span>
            <span v-if="activeTab === 'history'" class="preparation-order-status">
              {{ translate("Selesai") }}
            </span>
          </div>
        </header>

        <p class="preparation-order-time">
          {{ translate(activeTab === "history" ? "Selesai pada:" : "Masuk:") }}
          {{ formatCreatedAt(activeTab === "history" ? ticket.completed_at : ticket.created_at) }}
        </p>
        <ul class="preparation-order-items">
          <li v-for="(item, index) in ticketItems(ticket)" :key="`${item.name}-${index}`">
            <span>{{ item.name }}</span>
            <strong>× {{ item.quantity }}</strong>
            <small v-if="item.notes">{{ item.notes }}</small>
            <section
              v-if="activeTab === 'active' && recipeIngredients(item).length"
              class="preparation-order-recipe"
            >
              <strong>
                {{ translate("Rincian resep") }}
                <span v-if="item.recipe.name">· {{ item.recipe.name }}</span>
              </strong>
              <small>{{ translate("Takaran sesuai resep per menu.") }}</small>
              <small v-if="item.recipe.options?.length">
                {{ translate("Penyesuaian:") }} {{ item.recipe.options.join(", ") }}
              </small>
              <ul>
                <li
                  v-for="(ingredient, ingredientIndex) in recipeIngredients(item)"
                  :key="`${ingredient.name}-${ingredientIndex}`"
                >
                  <template v-if="ingredient?.type === 'choice'">
                    <span>
                      {{ ingredient.name }}:
                      <span
                        v-for="(option, optionIndex) in selectedRecipeOptions(item, ingredient)"
                        :key="option.id"
                      >
                        {{ optionIndex ? " / " : "" }}{{ option.name }}
                        {{ formatRecipeAmount(option.amount) }} {{ option.unit }}
                      </span>
                      <small>· {{ translate("pilihan Kasir") }}</small>
                    </span>
                  </template>
                  <template v-else-if="ingredient?.type === 'component'">
                    <span>
                      {{ ingredient.name }}:
                      {{ formatRecipeAmount(recipeIngredientValues(item, ingredient).amount) }}
                      {{ recipeIngredientValues(item, ingredient).unit }} · {{ translate("racikan") }}
                    </span>
                  </template>
                  <template v-else>
                    <span>
                      {{ Array.isArray(ingredient) ? ingredient[0] : ingredient.name }}:
                      {{ formatRecipeAmount(recipeIngredientValues(item, ingredient).amount) }}
                      {{ recipeIngredientValues(item, ingredient).unit }}
                    </span>
                  </template>
                </li>
              </ul>
            </section>
            <small v-else-if="activeTab === 'active'">
              {{ translate("Rincian resep tidak tersimpan untuk pesanan ini.") }}
            </small>
          </li>
        </ul>

        <button
          v-if="activeTab === 'active'"
          class="primary-button preparation-order-complete"
          type="button"
          :disabled="Boolean(completingTicketId)"
          @click="completeTicket(ticket)"
        >
          {{
            completingTicketId === ticket.id
              ? translate("Menyelesaikan...")
              : language === "en" ? "Done" : "Selesai"
          }}
        </button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.preparation-orders-page {
  display: grid;
  align-content: start;
  gap: 16px;
}

.preparation-orders-empty {
  padding: 22px;
  color: #64736d;
}

.preparation-order-tabs {
  display: flex;
  gap: 8px;
  border-bottom: 1px solid #dfe8e3;
}

.preparation-order-tab {
  min-height: 40px;
  padding: 8px 14px;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: #64736d;
  cursor: pointer;
  font: inherit;
  font-weight: 700;
}

.preparation-order-tab.active {
  border-bottom-color: #24653e;
  color: #24653e;
}

.preparation-orders-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 310px), 1fr));
  align-items: start;
  gap: 14px;
}

.preparation-order-ticket {
  display: grid;
  gap: 12px;
  padding: 16px;
}

.preparation-order-heading {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.preparation-order-heading .eyebrow,
.preparation-order-heading h2,
.preparation-order-time {
  margin: 0;
}

.preparation-order-heading h2 {
  margin-top: 4px;
  font-size: 18px;
}

.preparation-order-badges {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.preparation-order-type {
  flex: 0 0 auto;
  padding: 5px 9px;
  border-radius: 999px;
  background: #e9f4ed;
  color: #24653e;
  font-size: 12px;
  font-weight: 700;
}

.preparation-order-status {
  flex: 0 0 auto;
  padding: 5px 9px;
  border-radius: 999px;
  background: #e4f4e8;
  color: #23603a;
  font-size: 12px;
  font-weight: 700;
}

.preparation-order-time {
  color: #64736d;
  font-size: 12px;
}

.preparation-order-items {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.preparation-order-items li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 4px 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid #e6ece9;
}

.preparation-order-items li > span {
  font-weight: 700;
}

.preparation-order-items li > strong {
  white-space: nowrap;
}

.preparation-order-items small {
  grid-column: 1 / -1;
  color: #64736d;
  overflow-wrap: anywhere;
}

.preparation-order-recipe {
  grid-column: 1 / -1;
  display: grid;
  gap: 5px;
  padding: 9px 10px;
  border: 1px solid #e1ebe4;
  border-radius: 8px;
  background: #f6faf7;
}

.preparation-order-recipe > strong {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 12px;
}

.preparation-order-recipe > small {
  color: #64736d;
  font-size: 11px;
}

.preparation-order-recipe ul {
  display: grid;
  gap: 4px;
  margin: 0;
  padding: 0;
  color: #47574f;
  font-size: 12px;
  list-style: none;
}

.preparation-order-recipe li {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 0;
  border: 0;
}

.preparation-order-recipe li span:last-child {
  flex: 0 0 auto;
  text-align: right;
}

.preparation-order-complete {
  justify-self: stretch;
}

@media (prefers-reduced-motion: reduce) {
  .preparation-order-ticket {
    scroll-behavior: auto;
  }
}
</style>
