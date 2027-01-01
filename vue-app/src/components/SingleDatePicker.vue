<script setup>
import { computed, ref, useId } from "vue";
import { language, translate } from "../domain/language.js";

const props = defineProps({
  modelValue: { type: String, default: "" },
  label: { type: String, default: "" },
  loading: { type: Boolean, default: false },
  max: { type: String, default: "" }
});
const emit = defineEmits(["update:modelValue"]);

const popoverId = useId();
const isOpen = ref(false);
const fallbackMonth = props.modelValue || props.max || new Date().toISOString().slice(0, 10);
const calendarMonth = ref(fallbackMonth.slice(0, 7));

const label = computed(() => props.modelValue ? formatDate(props.modelValue) : translate("Pilih tanggal"));
const monthLabel = computed(() => {
  const [year, month] = calendarMonth.value.split("-").map(Number);
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(year, month - 1, 1)));
});
const days = computed(() => {
  const [year, month] = calendarMonth.value.split("-").map(Number);
  const firstOffset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - firstOffset + 1;
    return day < 1 || day > daysInMonth
      ? { date: "", day: "" }
      : { date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`, day };
  });
});

function formatDate(value) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function toggle() {
  if (props.loading) return;
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    calendarMonth.value = (props.modelValue || props.max || new Date().toISOString().slice(0, 10)).slice(0, 7);
  }
}

function moveMonth(amount) {
  const [year, month] = calendarMonth.value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + amount, 1));
  calendarMonth.value = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function selectDate(date) {
  if (!date || props.loading) return;
  if (props.max && date > props.max) return;
  emit("update:modelValue", date);
  isOpen.value = false;
}
</script>

<template>
  <div class="single-date-picker" @keydown.esc="isOpen = false">
    <span v-if="label" class="single-date-label">{{ translate(label) }}</span>
    <button
      type="button"
      class="single-date-trigger"
      :disabled="loading"
      aria-haspopup="dialog"
      :aria-controls="popoverId"
      :aria-expanded="isOpen"
      @click="toggle"
    >
      <span>{{ label }}</span>
      <span aria-hidden="true">▾</span>
    </button>
    <Teleport to="body">
      <div v-if="isOpen" class="single-date-backdrop" @click.self="isOpen = false">
        <div :id="popoverId" class="single-date-popover" role="dialog" aria-modal="true" @click.stop>
          <div class="single-date-heading">
            <button type="button" :aria-label="translate('Bulan sebelumnya')" @click="moveMonth(-1)">‹</button>
            <strong>{{ monthLabel }}</strong>
            <button type="button" :aria-label="translate('Bulan berikutnya')" @click="moveMonth(1)">›</button>
          </div>
          <div class="single-date-weekdays" aria-hidden="true">
            <span v-for="day in ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']" :key="day">{{ translate(day) }}</span>
          </div>
          <div class="single-date-days">
            <button
              v-for="(day, index) in days"
              :key="`${calendarMonth}-${index}`"
              type="button"
              :class="{ 'is-selected': day.date === modelValue }"
              :disabled="!day.date || (max && day.date > max)"
              @click="selectDate(day.date)"
            >
              {{ day.day }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.single-date-picker { position: relative; display: grid; width: 190px; min-width: 190px; max-width: 190px; gap: 5px; }
.single-date-label { color: #53665e; font-size: 12px; font-weight: 700; }
.single-date-trigger { display: flex; width: 100%; min-height: 38px; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border: 1px solid #d5dfda; border-radius: 9px; background: #fff; color: #20352d; font: inherit; font-size: 13px; cursor: pointer; }
.single-date-backdrop { position: fixed; z-index: 3000; inset: 0; display: grid; place-items: center; padding: 16px; background: rgb(15 31 34 / 46%); }
.single-date-popover { width: 320px; max-width: calc(100vw - 32px); padding: 12px; border: 1px solid #d5dfda; border-radius: 12px; background: #fff; box-shadow: 0 24px 70px rgb(22 46 36 / 28%); }
.single-date-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; text-transform: capitalize; }
.single-date-heading button { width: 32px; height: 32px; border: 1px solid #d5dfda; border-radius: 8px; background: #fff; color: #36544a; font-size: 20px; }
.single-date-weekdays, .single-date-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 3px; text-align: center; }
.single-date-weekdays { margin-bottom: 4px; color: #64746d; font-size: 10px; font-weight: 800; }
.single-date-weekdays span { padding: 4px 0; }
.single-date-days button { min-width: 0; min-height: 34px; padding: 0; border: 0; border-radius: 8px; background: #fff; color: #30473d; font: inherit; font-size: 12px; }
.single-date-days button:hover:not(:disabled) { background: #eaf4ef; color: #176b58; }
.single-date-days button.is-selected { background: #176b58; color: #fff; }
.single-date-days button:disabled { opacity: 0; cursor: default; }
</style>
