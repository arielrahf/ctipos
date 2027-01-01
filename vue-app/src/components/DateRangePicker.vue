<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from "vue";
import { language, translate } from "../domain/language.js";
import { getJakartaDate } from "../domain/bookkeeping.js";

const props = defineProps({
  startDate: { type: String, default: "" },
  endDate: { type: String, default: "" },
  loading: { type: Boolean, default: false },
  clearable: { type: Boolean, default: false }
});
const emit = defineEmits(["select", "clear"]);

const today = getJakartaDate();
const popoverId = useId();
const pickerElement = ref(null);
const isOpen = ref(false);
const showCustomCalendar = ref(false);
const popoverStyle = ref({});
const selectedPreset = ref("");
const draftStartDate = ref(props.startDate);
const draftEndDate = ref(props.endDate);
const calendarMonth = ref((props.startDate || today).slice(0, 7));

const datePresets = [
  { value: "yesterday", label: "Kemarin" },
  { value: "threeDays", label: "3 Hari" },
  { value: "sevenDays", label: "7 Hari" },
  { value: "oneMonth", label: "1 Bulan" }
];

const dateRangeLabel = computed(() =>
  props.startDate && props.endDate
    ? `${formatDate(props.startDate)} - ${formatDate(props.endDate)}`
    : translate("Pilih rentang tanggal")
);
const calendarMonthLabel = computed(() => {
  const [year, month] = calendarMonth.value.split("-").map(Number);
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(Date.UTC(year, month - 1, 1)));
});
const calendarDays = computed(() => {
  const [year, month] = calendarMonth.value.split("-").map(Number);
  const firstDayOffset = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: 42 }, (_, index) => {
    const day = index - firstDayOffset + 1;
    if (day < 1 || day > daysInMonth) return { date: "", day: "" };
    return {
      date: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      day
    };
  });
});

function updatePopoverPosition() {
  if (!isOpen.value) return;
  const trigger = pickerElement.value?.querySelector(".date-range-trigger");
  const popover = document.getElementById(popoverId);
  if (!trigger || !popover) return;

  const triggerRect = trigger.getBoundingClientRect();
  const popoverRect = popover.getBoundingClientRect();
  const margin = 8;
  const viewportWidth = document.documentElement.clientWidth;
  const availableBelow = Math.max(0, window.innerHeight - triggerRect.bottom - margin);
  const availableAbove = Math.max(0, triggerRect.top - margin);
  const placeAbove = popover.scrollHeight > availableBelow && availableAbove > availableBelow;
  const availableHeight = placeAbove ? availableAbove : availableBelow;
  const left = Math.min(
    Math.max(margin, triggerRect.left),
    Math.max(margin, viewportWidth - popoverRect.width - margin)
  );
  const top = placeAbove
    ? triggerRect.top - Math.min(popover.scrollHeight, availableHeight) - 6
    : triggerRect.bottom + 6;

  popoverStyle.value = {
    top: `${Math.max(margin, top)}px`,
    left: `${left}px`,
    maxHeight: `${availableHeight}px`
  };
}

watch(
  () => [props.startDate, props.endDate],
  ([startDate, endDate]) => {
    if (!startDate && !endDate) selectedPreset.value = "";
  }
);

watch(
  [isOpen, showCustomCalendar],
  async ([open]) => {
    if (!open) {
      popoverStyle.value = {};
      return;
    }
    await nextTick();
    updatePopoverPosition();
  }
);

onMounted(() => {
  window.addEventListener("resize", updatePopoverPosition);
  document.addEventListener("scroll", updatePopoverPosition, true);
});

onBeforeUnmount(() => {
  window.removeEventListener("resize", updatePopoverPosition);
  document.removeEventListener("scroll", updatePopoverPosition, true);
});

function formatDate(value) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function shiftDate(value, days) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function shiftMonth(value, months) {
  const [year, month, day] = value.split("-").map(Number);
  const shiftedMonth = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(
    shiftedMonth.getUTCFullYear(),
    shiftedMonth.getUTCMonth() + 1,
    0
  )).getUTCDate();
  return new Date(Date.UTC(
    shiftedMonth.getUTCFullYear(),
    shiftedMonth.getUTCMonth(),
    Math.min(day, lastDay)
  )).toISOString().slice(0, 10);
}

function emitRange(startDate, endDate) {
  selectedPreset.value = "custom";
  isOpen.value = false;
  showCustomCalendar.value = false;
  emit("select", { start: startDate, end: endDate });
}

function togglePicker() {
  if (props.loading) return;
  isOpen.value = !isOpen.value;
  if (!isOpen.value) return;
  showCustomCalendar.value = false;
  draftStartDate.value = props.startDate;
  draftEndDate.value = props.endDate;
  calendarMonth.value = (props.startDate || today).slice(0, 7);
}

function chooseDatePreset(preset) {
  const ranges = {
    yesterday: [shiftDate(today, -1), shiftDate(today, -1)],
    threeDays: [shiftDate(today, -2), today],
    sevenDays: [shiftDate(today, -6), today],
    oneMonth: [shiftMonth(today, -1), today]
  };
  const range = ranges[preset];
  if (!range) return;
  selectedPreset.value = preset;
  isOpen.value = false;
  emit("select", { start: range[0], end: range[1] });
}

function openCustomCalendar() {
  showCustomCalendar.value = true;
  selectedPreset.value = "custom";
  draftStartDate.value = props.startDate;
  draftEndDate.value = props.endDate;
  calendarMonth.value = (props.startDate || today).slice(0, 7);
}

function clearDateRange() {
  isOpen.value = false;
  showCustomCalendar.value = false;
  selectedPreset.value = "";
  emit("clear");
}

function moveCalendarMonth(amount) {
  const [year, month] = calendarMonth.value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + amount, 1));
  calendarMonth.value = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function selectCalendarDate(date) {
  if (!date || props.loading) return;
  if (!draftStartDate.value || draftEndDate.value || date < draftStartDate.value) {
    draftStartDate.value = date;
    draftEndDate.value = "";
    return;
  }
  draftEndDate.value = date;
  emitRange(draftStartDate.value, date);
}

function isCalendarDateInRange(date) {
  return Boolean(
    date &&
    draftStartDate.value &&
    draftEndDate.value &&
    date >= draftStartDate.value &&
    date <= draftEndDate.value
  );
}

function isCalendarDateSelected(date) {
  return date === draftStartDate.value || date === draftEndDate.value;
}
</script>

<template>
  <div ref="pickerElement" class="date-range-picker" @keydown.esc="isOpen = false">
    <span class="date-range-label">{{ translate("Rentang tanggal") }}</span>
    <button
      type="button"
      class="date-range-trigger"
      :disabled="loading"
      aria-haspopup="dialog"
      :aria-controls="popoverId"
      :aria-expanded="isOpen"
      @click="togglePicker"
    >
      <span>{{ dateRangeLabel }}</span>
      <span aria-hidden="true">▾</span>
    </button>
    <span v-if="loading" class="date-range-loading" role="status">{{ translate("Memuat...") }}</span>
    <Teleport to="body">
      <div
        v-if="isOpen"
        :id="popoverId"
        class="date-range-popover"
        :style="popoverStyle"
        role="dialog"
        :aria-label="translate('Pilih rentang tanggal')"
        @click.stop
        @keydown.esc.stop="isOpen = false"
      >
        <div class="date-range-presets" :aria-label="translate('Pilihan rentang tanggal')">
          <button
            v-for="preset in datePresets"
            :key="preset.value"
            type="button"
            class="date-range-preset"
            :class="{ 'is-active': selectedPreset === preset.value }"
            :disabled="loading"
            @click="chooseDatePreset(preset.value)"
          >
            {{ translate(preset.label) }}
          </button>
          <button
            type="button"
            class="date-range-preset date-range-preset-custom"
            :class="{ 'is-active': showCustomCalendar }"
            :disabled="loading"
            @click="openCustomCalendar"
          >
            {{ translate("Custom Tanggal") }}
          </button>
        </div>
        <button
          v-if="clearable"
          type="button"
          class="date-range-clear"
          :disabled="loading || (!startDate && !endDate)"
          @click="clearDateRange"
        >
          {{ translate("Hapus filter tanggal") }}
        </button>

        <div v-if="showCustomCalendar" class="date-range-calendar">
          <div class="date-range-calendar-heading">
            <button
              type="button"
              :aria-label="translate('Bulan sebelumnya')"
              :disabled="calendarMonth <= '2000-01'"
              @click="moveCalendarMonth(-1)"
            >
              ‹
            </button>
            <strong>{{ calendarMonthLabel }}</strong>
            <button
              type="button"
              :aria-label="translate('Bulan berikutnya')"
              :disabled="calendarMonth >= today.slice(0, 7)"
              @click="moveCalendarMonth(1)"
            >
              ›
            </button>
          </div>
          <p class="date-range-calendar-instruction">
            {{ translate(draftEndDate ? "Klik tanggal untuk mulai memilih rentang baru" : "Pilih tanggal akhir") }}
          </p>
          <div class="date-range-calendar-weekdays" aria-hidden="true">
            <span v-for="day in ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']" :key="day">
              {{ translate(day) }}
            </span>
          </div>
          <div class="date-range-calendar-days">
            <button
              v-for="(day, index) in calendarDays"
              :key="`${calendarMonth}-${index}`"
              type="button"
              class="date-range-calendar-day"
              :class="{
                'is-in-range': isCalendarDateInRange(day.date),
                'is-selected': isCalendarDateSelected(day.date)
              }"
              :disabled="loading || !day.date || day.date > today"
              :aria-pressed="isCalendarDateSelected(day.date)"
              @click="selectCalendarDate(day.date)"
            >
              {{ day.day }}
            </button>
          </div>
          <p class="date-range-calendar-selection" aria-live="polite">
            {{ draftStartDate ? formatDate(draftStartDate) : translate("Pilih tanggal mulai") }}
            <span> - </span>
            {{ draftEndDate ? formatDate(draftEndDate) : translate("Pilih tanggal akhir") }}
          </p>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.date-range-picker { position: relative; display: grid; min-width: min(100%, 260px); flex: 0 1 300px; gap: 5px; }
.date-range-label { color: #53665e; font-size: 12px; font-weight: 700; }
.date-range-trigger { display: flex; width: 100%; min-height: 36px; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border: 1px solid #d5dfda; border-radius: 9px; background: #fff; color: #20352d; font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
.date-range-trigger span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.date-range-trigger span:last-child { color: #64746d; }
.date-range-trigger:disabled, .date-range-preset:disabled { cursor: wait; opacity: .6; }
.date-range-loading { color: #64746d; font-size: 11px; }
.date-range-popover { position: fixed; z-index: 1000; width: min(320px, calc(100vw - 32px)); max-height: min(80vh, 560px); overflow-y: auto; padding: 10px; border: 1px solid #d5dfda; border-radius: 10px; background: #fff; box-shadow: 0 10px 24px rgb(22 46 36 / 16%); }
.date-range-presets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.date-range-preset { min-height: 32px; padding: 6px 8px; border: 1px solid #d5dfda; border-radius: 8px; background: #fff; color: #36544a; cursor: pointer; font: inherit; font-size: 12px; }
.date-range-preset.is-active { border-color: #176b58; background: #eaf4ef; color: #176b58; }
.date-range-preset-custom { grid-column: 1 / -1; }
.date-range-clear { width: 100%; margin-top: 6px; padding: 6px; border: 0; background: transparent; color: #64746d; cursor: pointer; font: inherit; font-size: 11px; }
.date-range-clear:disabled { cursor: default; opacity: .5; }
.date-range-calendar { display: grid; gap: 8px; margin-top: 10px; padding-top: 10px; border-top: 1px solid #e3ebe7; }
.date-range-calendar-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: #20352d; font-size: 13px; text-transform: capitalize; }
.date-range-calendar-heading button { width: 30px; min-height: 30px; padding: 0; border: 1px solid #d5dfda; border-radius: 8px; background: #fff; color: #36544a; cursor: pointer; font-size: 19px; line-height: 1; }
.date-range-calendar-heading button:disabled { cursor: not-allowed; opacity: .4; }
.date-range-calendar-instruction, .date-range-calendar-selection { margin: 0; color: #64746d; font-size: 11px; }
.date-range-calendar-weekdays, .date-range-calendar-days { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; text-align: center; }
.date-range-calendar-weekdays { color: #64746d; font-size: 10px; font-weight: 700; }
.date-range-calendar-weekdays span { padding: 3px 0; }
.date-range-calendar-day { min-width: 0; min-height: 30px; padding: 0; border: 0; border-radius: 7px; background: #fff; color: #30473d; cursor: pointer; font: inherit; font-size: 12px; }
.date-range-calendar-day.is-in-range { border-radius: 0; background: #eaf4ef; color: #176b58; }
.date-range-calendar-day.is-selected { border-radius: 8px; background: #176b58; color: #fff; }
.date-range-calendar-day:disabled { cursor: default; opacity: 0; }
@media (max-width: 760px) {
  .date-range-picker { flex-basis: auto; }
}
</style>
