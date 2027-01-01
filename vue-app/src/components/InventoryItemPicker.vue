<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { translate } from "../domain/language.js";

const props = defineProps({
  modelValue: { type: String, default: "" },
  items: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
  placeholder: { type: String, default: "Pilih bahan Daily Inventory" },
  ariaLabel: { type: String, required: true }
});
const emit = defineEmits(["update:modelValue", "select"]);

const isOpen = ref(false);
const searchQuery = ref("");
const searchInput = ref(null);
const rootElement = ref(null);
const filteredItems = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase("id-ID");
  if (!query) return props.items;
  return props.items.filter(item =>
    `${item.name} ${item.unit || ""}`.toLocaleLowerCase("id-ID").includes(query)
  );
});

function openPicker() {
  if (props.disabled) return;
  isOpen.value = true;
  searchQuery.value = "";
  nextTick(() => searchInput.value?.focus());
}

function closePicker() {
  isOpen.value = false;
  searchQuery.value = "";
}

function selectItem(item) {
  emit("update:modelValue", item.name);
  emit("select", item);
  closePicker();
}

function handleKeydown(event) {
  if (event.key === "Escape") {
    closePicker();
  } else if (event.key === "Enter") {
    event.preventDefault();
    if (filteredItems.value.length === 1) {
      selectItem(filteredItems.value[0]);
    }
  }
}

function handleOutsidePointerDown(event) {
  if (rootElement.value && !rootElement.value.contains(event.target)) {
    closePicker();
  }
}

onMounted(() => document.addEventListener("pointerdown", handleOutsidePointerDown));
onBeforeUnmount(() => document.removeEventListener("pointerdown", handleOutsidePointerDown));
</script>

<template>
  <div ref="rootElement" class="inventory-item-picker">
    <button
      class="inventory-item-picker-trigger"
      type="button"
      :disabled="disabled"
      :aria-label="ariaLabel"
      :aria-expanded="isOpen"
      aria-haspopup="listbox"
      @click="isOpen ? closePicker() : openPicker()"
    >
      <span :class="{ 'inventory-item-picker-placeholder': !modelValue }">
        {{ modelValue || placeholder }}
      </span>
      <span aria-hidden="true">⌄</span>
    </button>
    <div v-if="isOpen" class="inventory-item-picker-menu">
      <input
        ref="searchInput"
        v-model="searchQuery"
        type="search"
        :aria-label="`${translate('Cari')} ${ariaLabel}`"
        :placeholder="translate('Ketik nama bahan...')"
        @keydown="handleKeydown"
      />
      <div class="inventory-item-picker-options" role="listbox" :aria-label="ariaLabel">
        <button
          v-for="item in filteredItems"
          :key="item.id || item.name"
          type="button"
          role="option"
          :aria-selected="modelValue === item.name"
          @click="selectItem(item)"
        >
          {{ item.name }}{{ item.unit ? ` (${item.unit})` : "" }}
        </button>
        <p v-if="!filteredItems.length" class="inventory-item-picker-empty">
          {{ translate("Bahan tidak ditemukan.") }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.inventory-item-picker { position: relative; }
.inventory-item-picker-trigger { display: flex; width: 100%; min-height: 42px; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; color: #0f172a; font: inherit; text-align: left; cursor: pointer; }
.inventory-item-picker-trigger:disabled { opacity: .55; cursor: not-allowed; }
.inventory-item-picker-placeholder { color: #64748b; }
.inventory-item-picker-menu { position: absolute; z-index: 20; top: calc(100% + 4px); left: 0; width: 100%; min-width: 220px; padding: 8px; border: 1px solid #cbd5e1; border-radius: 8px; background: #fff; box-shadow: 0 8px 24px rgb(15 23 42 / 14%); }
.inventory-item-picker-menu input { box-sizing: border-box; width: 100%; min-height: 38px; margin-bottom: 6px; padding: 7px 9px; border: 1px solid #cbd5e1; border-radius: 6px; font: inherit; }
.inventory-item-picker-options { display: grid; max-height: 220px; overflow-y: auto; }
.inventory-item-picker-options button { padding: 8px; border: 0; border-radius: 5px; background: transparent; color: #0f172a; font: inherit; text-align: left; cursor: pointer; }
.inventory-item-picker-options button:hover, .inventory-item-picker-options button[aria-selected="true"] { background: #e0f2f1; }
.inventory-item-picker-empty { margin: 0; padding: 8px; color: #64748b; font-size: .9rem; }
</style>
