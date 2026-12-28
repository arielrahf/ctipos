<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";

const props = defineProps({
  id: { type: String, required: true },
  modelValue: { type: [Number, String], default: "" },
  options: { type: Array, required: true },
  ariaLabel: { type: String, required: true }
});
const emit = defineEmits(["update:modelValue"]);

const rootElement = ref(null);
const isOpen = ref(false);
const opensAbove = ref(false);
const activeIndex = ref(0);
const selectedOption = computed(() =>
  props.options.find(option => option.value === props.modelValue) || null
);
const selectedLabel = computed(() => selectedOption.value?.label || "");

function optionId(index) {
  return `${props.id}-option-${index}`;
}

function firstEnabledIndex(startIndex, direction) {
  const optionCount = props.options.length;
  for (let offset = 0; offset < optionCount; offset += 1) {
    const index = (startIndex + direction * offset + optionCount) % optionCount;
    if (!props.options[index].disabled) return index;
  }
  return -1;
}

function updatePlacement() {
  const trigger = rootElement.value?.querySelector(".printer-settings-select-trigger");
  const dialog = rootElement.value?.closest(".kasir-printer-settings-dialog");
  if (!trigger) return;
  const triggerRect = trigger.getBoundingClientRect();
  const dialogRect = dialog?.getBoundingClientRect();
  const lowerEdge = Math.min(window.innerHeight, dialogRect?.bottom ?? window.innerHeight);
  const upperEdge = Math.max(0, dialogRect?.top ?? 0);
  const spaceBelow = lowerEdge - triggerRect.bottom;
  const spaceAbove = triggerRect.top - upperEdge;
  const menuHeight = Math.min(220, props.options.length * 40 + 12);
  opensAbove.value = spaceBelow < menuHeight && spaceAbove > spaceBelow;
}

function openMenu() {
  if (!props.options.length) return;
  const selectedIndex = props.options.findIndex(option =>
    option.value === props.modelValue && !option.disabled
  );
  activeIndex.value = selectedIndex >= 0
    ? selectedIndex
    : firstEnabledIndex(0, 1);
  isOpen.value = true;
  nextTick(updatePlacement);
}

function closeMenu() {
  isOpen.value = false;
}

function selectOption(option) {
  if (option.disabled) return;
  emit("update:modelValue", option.value);
  closeMenu();
  nextTick(() => rootElement.value?.querySelector(".printer-settings-select-trigger")?.focus());
}

function handleKeydown(event) {
  if (event.key === "Escape" && isOpen.value) {
    event.preventDefault();
    closeMenu();
    return;
  }
  if (event.key === "Tab") {
    closeMenu();
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    if (!isOpen.value) {
      openMenu();
      return;
    }
    const nextIndex = firstEnabledIndex(activeIndex.value + direction, direction);
    if (nextIndex >= 0) activeIndex.value = nextIndex;
    return;
  }
  if (event.key === "Home" || event.key === "End") {
    event.preventDefault();
    if (!isOpen.value) isOpen.value = true;
    activeIndex.value = firstEnabledIndex(
      event.key === "Home" ? 0 : props.options.length - 1,
      event.key === "Home" ? 1 : -1
    );
    nextTick(updatePlacement);
    return;
  }
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (!isOpen.value) {
      openMenu();
      return;
    }
    const option = props.options[activeIndex.value];
    if (option) selectOption(option);
  }
}

function handleOutsidePointerDown(event) {
  if (rootElement.value && !rootElement.value.contains(event.target)) closeMenu();
}

function handleWindowChange() {
  if (isOpen.value) updatePlacement();
}

onMounted(() => {
  document.addEventListener("pointerdown", handleOutsidePointerDown);
  document.addEventListener("scroll", handleWindowChange, true);
  window.addEventListener("resize", handleWindowChange);
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", handleOutsidePointerDown);
  document.removeEventListener("scroll", handleWindowChange, true);
  window.removeEventListener("resize", handleWindowChange);
});
</script>

<template>
  <div ref="rootElement" class="printer-settings-select" @keydown="handleKeydown">
    <button
      :id="id"
      class="printer-settings-select-trigger"
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      :aria-label="ariaLabel"
      :aria-expanded="isOpen"
      :aria-controls="`${id}-listbox`"
      :aria-activedescendant="isOpen ? optionId(activeIndex) : undefined"
      @click="isOpen ? closeMenu() : openMenu()"
    >
      <span>{{ selectedLabel }}</span>
      <span class="printer-settings-select-chevron" aria-hidden="true"></span>
    </button>
    <div
      v-if="isOpen"
      :id="`${id}-listbox`"
      class="printer-settings-select-menu"
      :class="{ 'opens-above': opensAbove }"
      role="listbox"
      :aria-label="ariaLabel"
    >
      <div
        v-for="(option, index) in options"
        :id="optionId(index)"
        :key="String(option.value)"
        class="printer-settings-select-option"
        :class="{
          active: index === activeIndex,
          selected: option.value === modelValue,
          disabled: option.disabled
        }"
        role="option"
        :aria-selected="option.value === modelValue"
        :aria-disabled="Boolean(option.disabled)"
        @mouseenter="activeIndex = index"
        @click="selectOption(option)"
      >
        <span>{{ option.label }}</span>
        <span v-if="option.value === modelValue" aria-hidden="true">✓</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.printer-settings-select {
  position: relative;
  width: 100%;
}

.printer-settings-select-trigger {
  display: flex;
  width: 100%;
  min-height: 40px;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border: 1px solid #dfe7e6;
  border-radius: 8px;
  background: #fff;
  color: #172a33;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.printer-settings-select-trigger:hover,
.printer-settings-select-trigger[aria-expanded="true"] {
  border-color: #16866f;
}

.printer-settings-select-trigger[aria-expanded="true"],
.printer-settings-select-trigger:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px rgb(22 134 111 / 14%);
}

.printer-settings-select-chevron {
  width: 8px;
  height: 8px;
  flex: 0 0 auto;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: translateY(-2px) rotate(45deg);
  transition: transform 140ms ease;
}

.printer-settings-select-trigger[aria-expanded="true"] .printer-settings-select-chevron {
  transform: translateY(2px) rotate(225deg);
}

.printer-settings-select-menu {
  position: absolute;
  z-index: 30;
  top: calc(100% + 5px);
  left: 0;
  display: grid;
  width: 100%;
  max-height: 220px;
  overflow-y: auto;
  padding: 5px;
  border: 1px solid #d7e3e1;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 12px 28px rgb(15 23 42 / 16%);
}

.printer-settings-select-menu.opens-above {
  top: auto;
  bottom: calc(100% + 5px);
}

.printer-settings-select-option {
  display: flex;
  min-height: 38px;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 7px;
  color: #263832;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}

.printer-settings-select-option.active,
.printer-settings-select-option:hover {
  background: #e8f4f0;
  color: #075b4c;
}

.printer-settings-select-option.selected {
  background: #e8f4f0;
  color: #075b4c;
  font-weight: 750;
}

.printer-settings-select-option.disabled {
  color: #83918d;
  cursor: not-allowed;
}
</style>
