<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { ACCOUNT_ROLES } from "../domain/accountRoles.js";
import { isScheduleEmployeeRow } from "../domain/scheduleExcel.js";
import { buildManualWeeklySchedules } from "../domain/manualSchedule.js";
import { findScheduleEmployee, scheduleIdentity } from "../domain/scheduleIdentity.js";
import { getScheduleSwapForCell, isSwappableShiftCode } from "../domain/scheduleSwap.js";
import {
  EMPTY_OUTLET_SCHEDULE_SETTINGS,
  haveSameDivisionColors,
  isValidDivisionColor,
  isValidShiftCode,
  isOutletClosedDate,
  normalizeOutletScheduleSettings,
  validateOutletScheduleSettings
} from "../domain/scheduleSettings.js";
import { watchForToast } from "../domain/toast.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  scheduleSettings: { type: Object, required: true },
  scheduleSettingsLoading: { type: Boolean, required: true },
  isTester: { type: Boolean, required: true },
  swapRequestId: { type: String, default: "" },
  leaveRequestId: { type: String, default: "" }
});
const emit = defineEmits([
  "swap-request-focused",
  "leave-request-focused",
  "schedule-settings-updated"
]);

const RESERVED_SHIFT_OPTIONS = [
  ["", "—"],
  ["OFF", "OFF"],
  ["IZIN", "IZIN - Izin"]
];
const INVENTORY_AREAS = [
  ["waiter", "Server"],
  ["barista", "Barista"],
  ["kitchen", "Kitchen"]
];
const INVENTORY_STAGES = ["Opening", "Middle", "Closing"];
const WEEKDAYS = [
  ["Senin", 1],
  ["Selasa", 2],
  ["Rabu", 3],
  ["Kamis", 4],
  ["Jumat", 5],
  ["Sabtu", 6],
  ["Minggu", 0]
];
const DEFAULT_DIVISION_COLORS = {
  server: "#D9EDE5",
  barista: "#FCECC9",
  kitchen: "#DFE9FC",
  admin: "#F5DDEA"
};
const schedule = ref(null);
const pendingSchedule = ref(null);
const accounts = ref([]);
const availableWeeks = ref([]);
const accountsLoaded = ref(false);
const accountsError = ref("");
const pending = ref(false);
const saving = ref(false);
const hasUnsavedChanges = ref(false);
const statusMessage = ref("");
const statusType = ref("");
const errorMessage = ref("");
const swapRequests = ref([]);
const selectedWeekStart = ref("");
const swapRequestsPending = ref(false);
const requestDialog = ref(null);
const requestRecipientId = ref("");
const swapActionPending = ref(false);
const focusedSwapRequestId = ref("");
const leaveRequests = ref([]);
const leaveRequestsPending = ref(false);
const leaveDialog = ref(null);
const leaveReason = ref("");
const leaveActionPending = ref(false);
const focusedLeaveRequestId = ref("");
const shiftActionMode = ref("");
const scheduleSettingsDraft = ref(
  normalizeOutletScheduleSettings(
    props.scheduleSettings || EMPTY_OUTLET_SCHEDULE_SETTINGS
  )
);
const scheduleSettingsDirty = ref(false);
const scheduleSettingsSaving = ref(false);
const selectedShiftPreset = ref("two");
const manualScheduleOpen = ref(false);
const manualScheduleSaving = ref(false);
const manualScheduleStart = ref("");
const manualScheduleEnd = ref("");
const manualSelectedAccountIds = ref([]);
watchForToast(errorMessage);

const canManage = computed(() => ["admin", "superadmin"].includes(props.role));
const shiftTemplateEntries = computed(() =>
  Object.entries(scheduleSettingsDraft.value.shiftTemplates)
);
const shiftOptions = computed(() => [
  RESERVED_SHIFT_OPTIONS[0],
  ...shiftTemplateEntries.value.map(([code, template]) =>
    [code, `${code} - ${template.label}`]
  ),
  ...RESERVED_SHIFT_OPTIONS.slice(1)
]);
const manualScheduleAccounts = computed(() =>
  accounts.value.filter(account => Boolean(manualScheduleDivision(account)))
);
const scheduleSettingsBlocked = computed(() =>
  saving.value ||
  scheduleSettingsSaving.value ||
  pending.value ||
  hasUnsavedChanges.value ||
  isPendingPreview.value
);
const displayedSchedule = computed(() => pendingSchedule.value || schedule.value);
const employees = computed(() => displayedSchedule.value?.schedule?.employees || []);
const dates = computed(() => scheduleDates(displayedSchedule.value?.week_start));
const divisionColorEntries = computed(() => {
  const divisions = new Map([
    ["server", "Server"],
    ["barista", "Barista"],
    ["kitchen", "Kitchen"],
    ["admin", "Admin"]
  ]);
  for (const employee of employees.value) {
    const label = String(employee.division || "").trim();
    const key = normalizeDivision(label);
    if (key) divisions.set(key, divisions.get(key) || label);
  }
  for (const key of Object.keys(scheduleSettingsDraft.value.divisionColors || {})) {
    if (key) divisions.set(key, divisions.get(key) || key);
  }
  return [...divisions].map(([key, label]) => ({
    key,
    label,
    color: getDivisionColor(key)
  }));
});
const isPendingPreview = computed(() => Boolean(pendingSchedule.value));
const canUseShiftActions = computed(() =>
  !canManage.value && !pending.value && !isPendingPreview.value && Boolean(currentEmployee.value)
);
const roleDivision = computed(() => ({
  waiter: "server",
  barista: "barista",
  kitchen: "kitchen",
  admin: "admin"
}[props.role] || ""));
const currentEmployee = computed(() => findScheduleEmployee(employees.value, {
  userId: props.user.id,
  name: props.user.user_metadata?.full_name || props.user.user_metadata?.name || props.user.email,
  division: roleDivision.value
}) || employees.value.find(employee =>
  String(employee.account_id || "") === String(props.user.id) &&
  normalizeDivision(employee.division) === roleDivision.value
) || null);
const swapCandidates = computed(() => {
  if (!requestDialog.value) return [];
  return employees.value.filter(employee =>
    String(employee.account_id || "") &&
    String(employee.account_id) !== String(props.user.id) &&
    normalizeDivision(employee.division) === roleDivision.value &&
    isSwappableShiftCode(employee.shifts?.[requestDialog.value.date]) &&
    !hasPendingSwapFor(employee.account_id, requestDialog.value.date) &&
    !hasPendingLeaveForUser(employee.account_id, requestDialog.value.date)
  );
});
const receivedPendingSwapRequests = computed(() => swapRequests.value.filter(request =>
  request.status === "pending" && request.recipient_id === props.user.id
));
const sentPendingSwapRequests = computed(() => swapRequests.value.filter(request =>
  request.status === "pending" && request.requester_id === props.user.id
));
const completedSwapRequests = computed(() => swapRequests.value.filter(request =>
  request.status === "accepted" || request.status === "rejected"
));
const pendingLeaveRequests = computed(() => leaveRequests.value.filter(request =>
  request.status === "pending" && canManage.value
));
const myPendingLeaveRequests = computed(() => leaveRequests.value.filter(request =>
  request.status === "pending" && request.requester_id === props.user.id
));
const myCompletedLeaveRequests = computed(() => leaveRequests.value.filter(request =>
  request.status !== "pending" && request.requester_id === props.user.id
));

function normalizeName(value) {
  return String(unwrapCell(value) ?? "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
}

function normalizeDivision(value) {
  const division = normalizeName(value);
  return division === "waiter" ? "server" : division;
}

function getDivisionColor(value) {
  const key = normalizeDivision(value);
  return scheduleSettingsDraft.value.divisionColors?.[key] ||
    DEFAULT_DIVISION_COLORS[key] ||
    "#E7ECEA";
}

function setDivisionColor(division, color) {
  if (!canManage.value || !isValidDivisionColor(color)) return;
  scheduleSettingsDraft.value.divisionColors[division] = color.toUpperCase();
  markScheduleSettingsDirty();
}

function divisionRowStyle(division) {
  return {
    "--schedule-division-color-soft": `${getDivisionColor(division)}22`
  };
}

function isClosedScheduleDate(date) {
  return isOutletClosedDate(date, scheduleSettingsDraft.value);
}

function hasPendingSwapFor(userId, date) {
  const accountId = String(userId || "");
  return swapRequests.value.some(request =>
    request.status === "pending" &&
    request.shift_date === date &&
    (request.requester_id === accountId || request.recipient_id === accountId)
  );
}

function hasAvailableSwapCandidate(date) {
  if (isClosedScheduleDate(date)) return false;
  return employees.value.some(employee =>
    String(employee.account_id || "") &&
    String(employee.account_id) !== String(props.user.id) &&
    normalizeDivision(employee.division) === roleDivision.value &&
    isSwappableShiftCode(employee.shifts?.[date]) &&
    !hasPendingSwapFor(employee.account_id, date)
  );
}

function canOpenSwapDialog(employee, date) {
  return !canManage.value &&
    !isPendingPreview.value &&
    !isClosedScheduleDate(date) &&
    Boolean(currentEmployee.value) &&
    employee === currentEmployee.value &&
    isSwappableShiftCode(employee.shifts?.[date]) &&
    !hasPendingSwapFor(props.user.id, date) &&
    !hasPendingLeaveFor(date) &&
    hasAvailableSwapCandidate(date);
}

function hasPendingLeaveFor(date) {
  return hasPendingLeaveForUser(props.user.id, date);
}

function hasPendingLeaveForUser(userId, date) {
  const accountId = String(userId || "");
  return leaveRequests.value.some(request =>
    request.requester_id === accountId &&
    request.leave_date === date &&
    request.status === "pending"
  );
}

function canOpenLeaveDialog(employee, date) {
  return !canManage.value &&
    !isPendingPreview.value &&
    !isClosedScheduleDate(date) &&
    Boolean(currentEmployee.value) &&
    employee === currentEmployee.value &&
    isSwappableShiftCode(employee.shifts?.[date]) &&
    !hasPendingLeaveFor(date) &&
    !hasPendingSwapFor(props.user.id, date);
}

function toggleShiftAction(mode) {
  if (!canUseShiftActions.value) return;
  shiftActionMode.value = shiftActionMode.value === mode ? "" : mode;
}

function isShiftActionSelectable(employee, date) {
  if (!shiftActionMode.value) return false;
  if (shiftActionMode.value === "swap") return canOpenSwapDialog(employee, date);
  return canOpenLeaveDialog(employee, date);
}

function selectShiftActionCell(employee, date) {
  const mode = shiftActionMode.value;
  if (!mode || employee !== currentEmployee.value) return;

  if (!isShiftActionSelectable(employee, date)) {
    if (!isSwappableShiftCode(employee.shifts?.[date])) {
      setStatus("Pilih sel shift kerja yang aktif; shift OFF atau sel kosong tidak dapat dipilih.");
    } else if (mode === "swap" && !hasAvailableSwapCandidate(date)) {
      setStatus("Tidak ada pegawai lain yang memenuhi syarat untuk tukar shift pada tanggal ini.");
    } else {
      setStatus("Sel ini memiliki pengajuan aktif atau tidak dapat diproses saat ini.");
    }
    return;
  }

  shiftActionMode.value = "";
  if (mode === "swap") openSwapDialog(employee, date);
  else openLeaveDialog(employee, date);
}

function leaveRequestMatchesEmployee(request, employee) {
  const employeeId = String(employee.account_id || "");
  if (employeeId) return employeeId === request.requester_id;
  return scheduleIdentity(employee.name) === scheduleIdentity(request.employee_name);
}

function getCellLeaveRequest(employee, date) {
  return leaveRequests.value.find(request =>
    request.leave_date === date &&
    ["pending", "approved"].includes(request.status) &&
    leaveRequestMatchesEmployee(request, employee)
  ) || null;
}

function getCellLeaveClasses(employee, date) {
  const request = getCellLeaveRequest(employee, date);
  return {
    "leave-request-pending": request?.status === "pending",
    "leave-request-approved": request?.status === "approved",
    "leave-request-focused": request?.id === focusedLeaveRequestId.value
  };
}

function getCellSwapRequest(employee, date) {
  return getScheduleSwapForCell(swapRequests.value, employee, date);
}

function getCellSwapPartnerName(employee, date) {
  const request = getCellSwapRequest(employee, date);
  if (!request) return "";
  const employeeId = String(employee.account_id || "");
  const isRequester = employeeId
    ? employeeId === request.requester_id
    : scheduleIdentity(employee.name) === scheduleIdentity(request.requester_employee_name);
  return isRequester ? request.recipient_employee_name : request.requester_employee_name;
}

function getCellSwapClasses(employee, date) {
  const request = getCellSwapRequest(employee, date);
  return {
    "swap-request-pending": request?.status === "pending",
    "swap-request-accepted": request?.status === "accepted",
    "swap-request-focused": request?.id === focusedSwapRequestId.value
  };
}

function unwrapCell(value) {
  if (!value || typeof value !== "object") return value;
  if ("result" in value) return value.result;
  if ("text" in value) return value.text;
  if (Array.isArray(value.richText)) return value.richText.map(part => part.text).join("");
  return value;
}

function scheduleDates(weekStart) {
  if (!weekStart) return [];
  const start = new Date(`${weekStart}T00:00:00Z`);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + index);
    return date.toISOString().slice(0, 10);
  });
}

function scheduleDateInPeriod(date, scheduleRow = displayedSchedule.value) {
  const period = scheduleRow?.schedule?.manual_period;
  return !period || (date >= period.start_date && date <= period.end_date);
}

function dateLabel(date) {
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(`${date}T00:00:00Z`));
}

function formatShiftTime(value) {
  return String(value || "").replace(":", ".");
}

function setStatus(message, type = "warning") {
  statusMessage.value = message;
  statusType.value = type;
}

function markScheduleSettingsDirty() {
  scheduleSettingsDirty.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
}

function addShiftTemplate() {
  const templates = scheduleSettingsDraft.value.shiftTemplates;
  const candidates = [
    ...Array.from({ length: 26 }, (_, index) => String.fromCharCode(65 + index)),
    ...Array.from({ length: 30 }, (_, index) => `S${index + 1}`)
  ];
  const code = candidates.find(candidate => !templates[candidate]);
  if (!isValidShiftCode(code)) {
    errorMessage.value = "Tidak dapat membuat kode shift baru.";
    return;
  }
  templates[code] = {
    label: "Shift baru",
    start: "09:00",
    end: "17:00",
    sessions: [{ start: "09:00", end: "17:00" }],
    variants: [],
    inventoryStagesByRole: { waiter: [], barista: [], kitchen: [] }
  };
  markScheduleSettingsDirty();
}

function applySampleShiftPreset() {
  if (Object.keys(scheduleSettingsDraft.value.shiftTemplates).length) return;
  const emptyMappings = () => ({ waiter: [], barista: [], kitchen: [] });
  let sample;
  if (selectedShiftPreset.value === "kopinisi") {
    sample = {
      version: 2,
      closedDays: [0],
      shiftTemplates: {
        M: {
          label: "Morning",
          start: "09:30",
          end: "17:30",
          sessions: [{ start: "09:30", end: "17:30" }],
          variants: [],
          inventoryStagesByRole: {
            waiter: ["Opening"],
            barista: ["Opening"],
            kitchen: ["Opening", "Closing"]
          }
        },
        MD: {
          label: "Middle",
          start: "13:00",
          end: "21:00",
          sessions: [{ start: "13:00", end: "21:00" }],
          variants: [
            {
              group: "waiter",
              start: "14:00",
              end: "22:00",
              sessions: [{ start: "14:00", end: "22:00" }]
            },
            {
              group: "barista",
              start: "14:00",
              end: "22:00",
              sessions: [{ start: "14:00", end: "22:00" }]
            }
          ],
          inventoryStagesByRole: {
            waiter: ["Middle"],
            barista: ["Middle"],
            kitchen: ["Opening", "Closing"]
          }
        },
        E: {
          label: "Evening",
          start: "16:00",
          end: "00:00",
          sessions: [{ start: "16:00", end: "00:00" }],
          variants: [],
          inventoryStagesByRole: {
            waiter: ["Closing"],
            barista: ["Closing"],
            kitchen: ["Opening", "Closing"]
          }
        },
        MS: {
          label: "Morning Split",
          start: "09:30",
          end: "00:00",
          sessions: [{ start: "09:30", end: "00:00" }],
          variants: [],
          inventoryStagesByRole: emptyMappings()
        }
      }
    };
  } else {
    const makeTemplate = (label, start, end) => ({
      label,
      start,
      end,
      sessions: [{ start, end }],
      variants: [],
      inventoryStagesByRole: emptyMappings()
    });
    const shiftTemplates = selectedShiftPreset.value === "three"
      ? {
          A: makeTemplate("Pagi", "08:00", "16:00"),
          B: makeTemplate("Siang", "12:00", "20:00"),
          C: makeTemplate("Malam", "16:00", "00:00")
        }
      : {
          A: makeTemplate("Pagi", "08:00", "16:00"),
          B: makeTemplate("Sore", "16:00", "00:00")
        };
    sample = { version: 2, closedDays: [], shiftTemplates };
  }
  scheduleSettingsDraft.value = {
    ...sample,
    closedDays: [...scheduleSettingsDraft.value.closedDays],
    divisionColors: { ...scheduleSettingsDraft.value.divisionColors }
  };
  markScheduleSettingsDirty();
}

function renameShiftTemplate(oldCode, input) {
  const rawCode = typeof input === "string" ? input : input?.value;
  const resetInput = () => {
    if (input && typeof input !== "string") input.value = oldCode;
  };
  const code = String(rawCode || "").trim().toUpperCase();
  if (code === oldCode) return;
  if (
    !isValidShiftCode(code) ||
    scheduleSettingsDraft.value.shiftTemplates[code] ||
    hasShiftCodeInDisplayedSchedule(oldCode)
  ) {
    errorMessage.value = hasShiftCodeInDisplayedSchedule(oldCode)
      ? "Kode shift tidak dapat diubah selama masih dipakai jadwal yang sedang dibuka."
      : "Kode harus 1–10 karakter (huruf/angka, - atau _) dan tidak boleh OFF/IZIN.";
    resetInput();
    return;
  }
  const templates = { ...scheduleSettingsDraft.value.shiftTemplates };
  templates[code] = templates[oldCode];
  delete templates[oldCode];
  scheduleSettingsDraft.value = {
    ...scheduleSettingsDraft.value,
    shiftTemplates: templates
  };
  markScheduleSettingsDirty();
}

function hasShiftCodeInDisplayedSchedule(code) {
  return employees.value.some(employee =>
    Object.values(employee.shifts || {}).some(value =>
      String(value || "").trim().toUpperCase() === code
    )
  );
}

function removeShiftTemplate(code) {
  if (hasShiftCodeInDisplayedSchedule(code)) {
    errorMessage.value = "Ganti kode ini pada jadwal yang sedang dibuka sebelum menghapus template.";
    return;
  }
  const templates = { ...scheduleSettingsDraft.value.shiftTemplates };
  delete templates[code];
  scheduleSettingsDraft.value = {
    ...scheduleSettingsDraft.value,
    shiftTemplates: templates
  };
  markScheduleSettingsDirty();
}

function addShiftVariant(code) {
  const template = scheduleSettingsDraft.value.shiftTemplates[code];
  template.variants.push({
    group: "",
    start: template.start,
    end: template.end,
    sessions: template.sessions.map(session => ({ ...session }))
  });
  markScheduleSettingsDirty();
}

function removeShiftVariant(code, index) {
  scheduleSettingsDraft.value.shiftTemplates[code].variants.splice(index, 1);
  markScheduleSettingsDirty();
}

function addShiftSession(sessions) {
  if (sessions.length >= 2) return;
  sessions.push({ start: "20:00", end: "00:00" });
  markScheduleSettingsDirty();
}

function removeShiftSession(sessions, index) {
  if (sessions.length <= 1) return;
  sessions.splice(index, 1);
  markScheduleSettingsDirty();
}

async function getFunctionErrorMessage(error) {
  const context = error?.context;
  if (!context || typeof context.clone !== "function") {
    return error?.message || "Kesalahan tidak diketahui.";
  }

  let responseText = "";
  try {
    responseText = await context.clone().text();
  } catch {
    return error?.message || "Kesalahan tidak diketahui.";
  }
  if (!responseText.trim()) return error?.message || "Kesalahan tidak diketahui.";

  try {
    const responseBody = JSON.parse(responseText);
    return responseBody.error || responseBody.message || responseText;
  } catch {
    return responseText;
  }
}

async function saveScheduleSettings() {
  if (!canManage.value || scheduleSettingsBlocked.value || !scheduleSettingsDirty.value) return;
  scheduleSettingsSaving.value = true;
  errorMessage.value = "";
  try {
    const draft = validateOutletScheduleSettings(scheduleSettingsDraft.value);
    if (!draft) throw new Error("Periksa kode, jam, varian, dan pemetaan inventaris shift.");
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: {
        action: "save_work_schedule_settings",
        scheduleSettings: draft
      }
    });
    if (error) throw new Error(data?.error || await getFunctionErrorMessage(error));
    if (!data?.success || !data.scheduleSettings) {
      throw new Error(data?.error || "Pengaturan jadwal tidak tersimpan.");
    }

    const savedSettings = normalizeOutletScheduleSettings(data.scheduleSettings);
    if (!haveSameDivisionColors(draft.divisionColors, savedSettings.divisionColors)) {
      throw new Error(
        "Warna divisi belum didukung oleh Edge Function manage-users yang aktif. Deploy ulang fungsi tersebut, lalu simpan pengaturan lagi."
      );
    }
    scheduleSettingsDraft.value = savedSettings;
    scheduleSettingsDirty.value = false;
    emit("schedule-settings-updated", savedSettings);
    setStatus("Pengaturan jadwal outlet berhasil disimpan.", "success");
  } catch (error) {
    console.error("Gagal menyimpan pengaturan jadwal outlet:", error);
    errorMessage.value = `Pengaturan jadwal gagal disimpan: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    scheduleSettingsSaving.value = false;
  }
}

function scheduleDatabaseError(error) {
  const message = error?.message || String(error);
  if (/could not find the table.*work_schedules.*schema cache/i.test(message)) {
    return "Tabel work_schedules belum tersedia. Jalankan supabase_setup.sql di project yang sama, lalu muat ulang aplikasi.";
  }
  return message;
}

async function loadSchedule({ discardChanges = false, weekStart = "" } = {}) {
  if (hasUnsavedChanges.value && !discardChanges) {
    setStatus("Ada perubahan belum disimpan. Simpan atau batalkan sebelum memuat ulang.", "warning");
    return;
  }
  pending.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const targetWeekStart = weekStart || selectedWeekStart.value;
    let query = supabase
      .from("work_schedules")
      .select("week_start, week_end, schedule, source_file_name");
    query = targetWeekStart
      ? query.eq("week_start", targetWeekStart)
      : query.order("week_start", { ascending: false }).limit(1);
    const { data, error } = await query.maybeSingle();
    if (error) throw error;
    await loadAvailableWeeks();
    const normalized = normalizeScheduleClosedDays(data);
    schedule.value = normalized.schedule;
    selectedWeekStart.value = data?.week_start || targetWeekStart;
    hasUnsavedChanges.value = normalized.changed;
    if (normalized.changed) {
      setStatus("Shift pada hari libur outlet ditandai OFF. Simpan perubahan jadwal.", "warning");
    }
    await Promise.all([
      loadSwapRequests(selectedWeekStart.value),
      loadLeaveRequests(selectedWeekStart.value)
    ]);
  } catch (error) {
    console.error("Gagal memuat jadwal:", error);
    errorMessage.value = `Jadwal tidak dapat dimuat: ${scheduleDatabaseError(error)}`;
  } finally {
    pending.value = false;
  }
}

async function loadAvailableWeeks() {
  const { data, error } = await supabase
    .from("work_schedules")
    .select("week_start, week_end")
    .order("week_start", { ascending: false });
  if (error) throw error;
  availableWeeks.value = data || [];
}

function normalizeScheduleClosedDays(scheduleRow) {
  if (!scheduleRow?.schedule || !Array.isArray(scheduleRow.schedule.employees)) {
    return { schedule: scheduleRow, changed: false };
  }
  let changed = false;
  const weekDates = scheduleDates(scheduleRow.week_start);
  const employees = scheduleRow.schedule.employees.map(employee => {
    const shifts = { ...(employee.shifts || {}) };
    let employeeChanged = false;
    for (const date of weekDates) {
      if (
        scheduleDateInPeriod(date, scheduleRow) &&
        isClosedScheduleDate(date) &&
        shifts[date] !== "OFF"
      ) {
        shifts[date] = "OFF";
        employeeChanged = true;
        changed = true;
      }
    }
    return employeeChanged ? { ...employee, shifts } : employee;
  });
  return {
    schedule: changed
      ? { ...scheduleRow, schedule: { ...scheduleRow.schedule, employees } }
      : scheduleRow,
    changed
  };
}

async function loadSwapRequests(weekStart) {
  if (!weekStart) {
    swapRequests.value = [];
    return;
  }
  swapRequestsPending.value = true;
  try {
    const { data, error } = await supabase
      .from("schedule_shift_swap_requests")
      .select("id, week_start, shift_date, requester_id, recipient_id, division, requester_employee_name, recipient_employee_name, requester_shift_code, recipient_shift_code, status, created_at")
      .eq("week_start", weekStart)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    swapRequests.value = data || [];
  } catch (error) {
    console.error("Gagal memuat permintaan tukar shift:", error);
    errorMessage.value = `Permintaan tukar shift tidak dapat dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    swapRequestsPending.value = false;
  }
}

async function loadLeaveRequests(weekStart) {
  if (!weekStart) {
    leaveRequests.value = [];
    return;
  }
  leaveRequestsPending.value = true;
  try {
    const { data, error } = await supabase
      .from("schedule_leave_requests")
      .select("id, week_start, leave_date, requester_id, division, employee_name, shift_code, reason, status, created_at")
      .eq("week_start", weekStart)
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    leaveRequests.value = data || [];
  } catch (error) {
    console.error("Gagal memuat pengajuan izin:", error);
    errorMessage.value = `Pengajuan izin tidak dapat dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    leaveRequestsPending.value = false;
  }
}

function openSwapDialog(employee, date) {
  if (!canOpenSwapDialog(employee, date)) return;
  requestDialog.value = { date };
  requestRecipientId.value = "";
  errorMessage.value = "";
}

function closeSwapDialog() {
  if (swapActionPending.value) return;
  requestDialog.value = null;
  requestRecipientId.value = "";
}

function openLeaveDialog(employee, date) {
  if (!canOpenLeaveDialog(employee, date)) return;
  leaveDialog.value = { date };
  leaveReason.value = "";
  errorMessage.value = "";
}

function closeLeaveDialog() {
  if (leaveActionPending.value) return;
  leaveDialog.value = null;
  leaveReason.value = "";
}

async function submitLeaveRequest() {
  if (!leaveDialog.value || leaveActionPending.value) return;
  if (!leaveReason.value.trim()) {
    errorMessage.value = "Alasan izin wajib diisi.";
    return;
  }
  leaveActionPending.value = true;
  errorMessage.value = "";
  try {
    const { error } = await supabase.rpc("create_schedule_leave_request", {
      p_week_start: displayedSchedule.value.week_start,
      p_leave_date: leaveDialog.value.date,
      p_reason: leaveReason.value.trim()
    });
    if (error) throw error;
    leaveDialog.value = null;
    leaveReason.value = "";
    setStatus("Pengajuan izin berhasil dikirim dan menunggu persetujuan.", "success");
    await loadLeaveRequests(selectedWeekStart.value);
  } catch (error) {
    console.error("Gagal mengajukan izin:", error);
    errorMessage.value = `Pengajuan izin gagal dikirim: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    leaveActionPending.value = false;
  }
}

async function respondToLeaveRequest(request, approve) {
  if (!canManage.value || leaveActionPending.value || request.status !== "pending") return;
  if (hasUnsavedChanges.value || isPendingPreview.value) {
    errorMessage.value = "Simpan atau batalkan perubahan jadwal sebelum memutuskan pengajuan izin.";
    return;
  }
  leaveActionPending.value = true;
  errorMessage.value = "";
  try {
    const { error } = await supabase.rpc("respond_schedule_leave_request", {
      p_request_id: request.id,
      p_approve: approve
    });
    if (error) throw error;
    if (approve) await loadSchedule({ weekStart: selectedWeekStart.value });
    else await loadLeaveRequests(selectedWeekStart.value);
    setStatus(
      approve ? `Izin ${request.employee_name} disetujui; shift ditandai IZIN.` : `Pengajuan izin ${request.employee_name} ditolak.`,
      "success"
    );
  } catch (error) {
    console.error("Gagal memutuskan pengajuan izin:", error);
    errorMessage.value = `Keputusan izin gagal disimpan: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    leaveActionPending.value = false;
  }
}

async function submitShiftSwapRequest() {
  if (!requestDialog.value || swapActionPending.value) return;
  if (!swapCandidates.value.some(candidate =>
    String(candidate.account_id) === String(requestRecipientId.value)
  )) {
    errorMessage.value = "Pilih pegawai satu divisi dengan shift kerja pada tanggal yang sama.";
    return;
  }

  swapActionPending.value = true;
  errorMessage.value = "";
  try {
    const { error } = await supabase.rpc("create_schedule_shift_swap_request", {
      p_week_start: displayedSchedule.value.week_start,
      p_shift_date: requestDialog.value.date,
      p_recipient_id: requestRecipientId.value
    });
    if (error) throw error;
    requestDialog.value = null;
    requestRecipientId.value = "";
    setStatus("Tukar shift diajukan! Tunggu konfirmasi dari pegawai yang dipilih.", "success");
    await loadSwapRequests(selectedWeekStart.value);
  } catch (error) {
    console.error("Gagal mengajukan tukar shift:", error);
    const message = String(error.message || "");
    const reason = message.includes(
      "Tukar shift hanya dapat diajukan kepada pegawai dalam divisi yang sama."
    )
      ? "Role akun penerima tidak cocok dengan divisi pada jadwal. Pemetaan akun pegawai perlu disesuaikan."
      : message || "Kesalahan tidak diketahui.";
    errorMessage.value = `Permintaan tukar shift gagal diajukan: ${reason}`;
  } finally {
    swapActionPending.value = false;
  }
}

async function respondToShiftSwap(request, accept) {
  if (swapActionPending.value || request.status !== "pending") return;
  if (hasUnsavedChanges.value || isPendingPreview.value) {
    errorMessage.value = "Simpan atau batalkan perubahan jadwal sebelum memutuskan tukar shift.";
    return;
  }
  swapActionPending.value = true;
  errorMessage.value = "";
  try {
    const { error } = await supabase.rpc("respond_schedule_shift_swap_request", {
      p_request_id: request.id,
      p_accept: accept
    });
    if (error) throw error;
    if (accept) await loadSchedule({ weekStart: selectedWeekStart.value });
    else await loadSwapRequests(selectedWeekStart.value);
    setStatus(
      accept ? "Tukar shift diterima dan jadwal sudah diperbarui." : "Permintaan tukar shift ditolak.",
      "success"
    );
  } catch (error) {
    console.error("Gagal merespons tukar shift:", error);
    errorMessage.value = `Keputusan tukar shift gagal disimpan: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    swapActionPending.value = false;
  }
}

async function focusSwapRequest(requestId) {
  if (!requestId) return;
  focusedSwapRequestId.value = requestId;
  const { data, error } = await supabase
    .from("schedule_shift_swap_requests")
    .select("id, week_start")
    .eq("id", requestId)
    .maybeSingle();
  if (error) {
    console.error("Gagal membuka permintaan tukar shift:", error);
    errorMessage.value = `Permintaan tukar shift tidak dapat dibuka: ${error.message}`;
    return;
  }
  if (!data) {
    errorMessage.value = "Permintaan tukar shift tidak ditemukan atau sudah tidak dapat diakses.";
    return;
  }
  await loadSchedule({ weekStart: data.week_start });
  await nextTick();
  document.querySelector(`[data-swap-request-id="${requestId}"]`)?.scrollIntoView({
    behavior: "smooth",
    block: "center",
    inline: "center"
  });
  emit("swap-request-focused");
}

async function focusLeaveRequest(requestId) {
  if (!requestId) return;
  focusedLeaveRequestId.value = requestId;
  const { data, error } = await supabase
    .from("schedule_leave_requests")
    .select("id, week_start")
    .eq("id", requestId)
    .maybeSingle();
  if (error) {
    console.error("Gagal membuka pengajuan izin:", error);
    errorMessage.value = `Pengajuan izin tidak dapat dibuka: ${error.message}`;
    return;
  }
  if (!data) {
    errorMessage.value = "Pengajuan izin tidak ditemukan atau sudah tidak dapat diakses.";
    return;
  }
  await loadSchedule({ weekStart: data.week_start });
  await nextTick();
  document.querySelector(`[data-leave-request-id="${requestId}"]`)?.scrollIntoView({
    behavior: "smooth",
    block: "center",
    inline: "center"
  });
  emit("leave-request-focused");
}

function accountName(account) {
  return String(account?.display_name || "").trim() || account?.email || "Akun tanpa nama";
}

function expectedRoleForDivision(value) {
  const division = normalizeDivision(value);
  return {
    server: "waiter",
    barista: "barista",
    kitchen: "kitchen",
    admin: "admin"
  }[division] || "";
}

function accountMatchesDivision(account, division) {
  const role = String(account?.role || "").trim().toLowerCase();
  const expectedRole = expectedRoleForDivision(division);
  return role !== "superadmin" && (!expectedRole || role === expectedRole);
}

function hasAccountRoleMismatch(employee) {
  const account = accounts.value.find(item =>
    item.id === String(employee.account_id || "")
  );
  return Boolean(account && !accountMatchesDivision(account, employee.division));
}

function accountOptionLabel(account) {
  const displayName = String(account.display_name || "").trim();
  const email = String(account.email || "").trim();
  const identity = displayName && displayName !== email
    ? `${displayName} · ${email}`
    : displayName || email;
  return account.role ? `${identity} · ${account.role}` : identity;
}

function selectedAccountDisplayName(employee) {
  const account = accounts.value.find(item =>
    item.id === String(employee.account_id || "")
  );
  return account ? accountName(account) : employee.name;
}

async function loadAccounts() {
  if (!canManage.value) return;
  accountsError.value = "";
  try {
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: { action: "list_users" }
    });
    if (error) throw error;
    if (!Array.isArray(data?.users)) {
      throw new Error(data?.error || "Respons daftar akun tidak valid.");
    }
    accounts.value = data.users
      .filter(account => account?.id)
      .map(account => ({
        id: String(account.id),
        email: String(account.email || "").trim(),
        display_name: String(account.display_name || "").trim(),
        role: String(account.role || "").trim()
      }))
      .filter(account => account.role.toLowerCase() !== "superadmin");
  } catch (error) {
    console.error("Gagal memuat akun untuk pemetaan jadwal:", error);
    accountsError.value = `Daftar akun tidak dapat dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
  } finally {
    accountsLoaded.value = true;
  }
}

function excelDateToISO(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return date.toISOString().slice(0, 10);
  }
  const text = String(unwrapCell(value) || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const match = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (!match) return "";
  const [, dayText, monthText, yearText] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  const year = Number(yearText);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

async function readFile(file) {
  statusMessage.value = "";
  errorMessage.value = "";
  if (props.scheduleSettingsLoading) {
    errorMessage.value = "Tunggu sampai pengaturan jadwal outlet selesai dimuat.";
    return;
  }
  if (scheduleSettingsDirty.value) {
    errorMessage.value = "Simpan pengaturan jam shift dan hari libur sebelum mengunggah jadwal.";
    return;
  }
  if (hasUnsavedChanges.value) {
    errorMessage.value = "Simpan atau batalkan perubahan jadwal sebelum mengunggah file baru.";
    return;
  }
  pendingSchedule.value = null;
  if (!canManage.value) {
    errorMessage.value = "Akun ini tidak memiliki akses untuk mengunggah jadwal.";
    return;
  }
  if (!file) return;
  if (!/\.xlsx$/i.test(file.name)) {
    errorMessage.value = "Pilih file jadwal Excel dengan format .xlsx.";
    return;
  }

  try {
    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await file.arrayBuffer());
    const worksheet = workbook.worksheets[0];
    if (!worksheet) throw new Error("File Excel tidak memiliki sheet.");
    const rows = worksheet.getSheetValues().slice(1).map(row =>
      Array.isArray(row) ? row.slice(1) : []
    );
    const headers = (rows[0] || []).map(normalizeName);
    const numberColumn = headers.indexOf("no");
    const nameColumn = headers.indexOf("nama");
    const divisionColumn = headers.indexOf("divisi");
    const weekdays = ["senin", "selasa", "rabu", "kamis", "jumat", "sabtu", "minggu"];
    const dayColumns = weekdays.map(day => headers.indexOf(day));
    if (nameColumn < 0 || divisionColumn < 0 || dayColumns.some(column => column < 0)) {
      throw new Error("Format jadwal tidak cocok. Pastikan ada kolom Nama, Divisi, dan Senin sampai Minggu.");
    }

    const dateRow = rows[1] || [];
    const weekDates = dayColumns.map(column => excelDateToISO(dateRow[column]));
    if (weekDates.some(date => !date)) {
      throw new Error("Tanggal jadwal pada baris kedua tidak terbaca.");
    }
    const firstMillis = Date.parse(`${weekDates[0]}T00:00:00Z`);
    if (weekDates.some((date, index) =>
      Date.parse(`${date}T00:00:00Z`) !== firstMillis + index * 86400000
    )) {
      throw new Error("Tanggal jadwal harus berurutan dari Senin sampai Minggu.");
    }
    if (new Date(`${weekDates[0]}T00:00:00Z`).getUTCDay() !== 1) {
      throw new Error("Tanggal pertama pada jadwal harus hari Senin.");
    }

    const allowed = new Set([
      "",
      "OFF",
      "IZIN",
      ...Object.keys(scheduleSettingsDraft.value.shiftTemplates)
    ]);
    const scheduleColumns = {
      number: numberColumn,
      name: nameColumn,
      division: divisionColumn,
      days: dayColumns
    };
    const nextEmployees = rows.slice(2)
      .filter(row => isScheduleEmployeeRow(row, scheduleColumns, allowed))
      .map(row => {
        const name = String(row[nameColumn] || "").trim();
        if (!name) return null;
        const division = String(row[divisionColumn] || "").trim();
        if (!division) throw new Error(`Divisi untuk ${name} belum diisi.`);
        const shifts = {};
        dayColumns.forEach((column, index) => {
          const code = String(row[column] || "").trim().toUpperCase();
          if (!allowed.has(code)) throw new Error(`Kode shift "${code}" untuk ${name} tidak dikenali. Tambahkan kode tersebut pada pengaturan shift outlet terlebih dahulu.`);
          if (isClosedScheduleDate(weekDates[index])) {
            if (code && code !== "OFF") {
              const weekday = WEEKDAYS.find(([, day]) =>
                day === new Date(`${weekDates[index]}T00:00:00Z`).getUTCDay()
              )?.[0] || "libur";
              throw new Error(`Hari ${weekday} harus OFF (${name}).`);
            }
            shifts[weekDates[index]] = "OFF";
          } else {
            shifts[weekDates[index]] = code;
          }
        });
        return { name, division, shifts };
      })
      .filter(Boolean);
    if (!nextEmployees.length) throw new Error("Tidak ada nama pegawai yang ditemukan di file.");

    pendingSchedule.value = {
      week_start: weekDates[0],
      week_end: weekDates[6],
      schedule: { employees: nextEmployees },
      source_file_name: file.name
    };
    setStatus(
      `${file.name} terbaca: ${dateLabel(weekDates[0])}–${dateLabel(weekDates[6])}, ${nextEmployees.length} pegawai. Periksa pratinjau, lalu klik Submit Jadwal Excel.`,
      "success"
    );
  } catch (error) {
    console.error("Gagal membaca jadwal:", error);
    errorMessage.value = `Gagal membaca jadwal: ${error.message}`;
  }
}

async function saveSchedule() {
  if (!pendingSchedule.value || !canManage.value || saving.value) return;
  if (scheduleSettingsDirty.value || props.scheduleSettingsLoading) {
    errorMessage.value = "Simpan atau muat pengaturan outlet sebelum mengirim jadwal.";
    return;
  }
  saving.value = true;
  errorMessage.value = "";
  try {
    const upload = pendingSchedule.value;
    const { error } = await supabase
      .from("work_schedules")
      .upsert({
        week_start: upload.week_start,
        week_end: upload.week_end,
        schedule: upload.schedule,
        source_file_name: upload.source_file_name,
        uploaded_by: props.user.id,
        uploaded_by_name: props.user.user_metadata?.full_name ||
          props.user.user_metadata?.name || props.user.email
      }, { onConflict: "outlet_id,week_start" });
    if (error) throw error;
    setStatus(
      `Jadwal Excel ${dateLabel(upload.week_start)}–${dateLabel(upload.week_end)} berhasil disubmit. Pasangkan akun atau ubah shift, lalu klik Simpan Semua Perubahan.`,
      "success"
    );
    schedule.value = { ...upload };
    pendingSchedule.value = null;
    hasUnsavedChanges.value = false;
  } catch (error) {
    console.error("Gagal menyimpan jadwal:", error);
    errorMessage.value = `Gagal menyimpan jadwal: ${scheduleDatabaseError(error)}`;
  } finally {
    saving.value = false;
  }
}

function manualScheduleDivision(account) {
  return {
    waiter: "server",
    server: "server",
    barista: "barista",
    kitchen: "kitchen",
    admin: "admin"
  }[String(account?.role || "").trim().toLowerCase()] || "";
}

async function createManualSchedule() {
  if (!canManage.value || manualScheduleSaving.value || saving.value) return;
  if (props.scheduleSettingsLoading || scheduleSettingsDirty.value) {
    errorMessage.value = "Simpan atau muat pengaturan outlet sebelum membuat jadwal.";
    return;
  }
  if (hasUnsavedChanges.value || isPendingPreview.value) {
    errorMessage.value = "Simpan atau batalkan perubahan jadwal sebelum membuat jadwal baru.";
    return;
  }
  if (!manualScheduleStart.value || !manualScheduleEnd.value) {
    errorMessage.value = "Pilih tanggal mulai dan tanggal selesai jadwal.";
    return;
  }
  if (!manualSelectedAccountIds.value.length) {
    errorMessage.value = "Pilih minimal satu akun untuk dimasukkan ke jadwal.";
    return;
  }
  const selectedAccounts = manualSelectedAccountIds.value.map(id =>
    manualScheduleAccounts.value.find(account => account.id === id)
  );
  if (selectedAccounts.some(account => !account)) {
    errorMessage.value = "Akun yang dipilih tidak ditemukan. Muat ulang daftar akun.";
    return;
  }
  if (selectedAccounts.some(account => !manualScheduleDivision(account))) {
    errorMessage.value = "Ada akun dengan role yang tidak dapat dimasukkan ke jadwal.";
    return;
  }
  const employees = selectedAccounts.map(account => ({
    name: accountName(account),
    account_id: account.id,
    division: manualScheduleDivision(account)
  }));
  const rows = buildManualWeeklySchedules({
    startDate: manualScheduleStart.value,
    endDate: manualScheduleEnd.value,
    employees,
    closedDays: scheduleSettingsDraft.value.closedDays
  });
  if (!rows.length) {
    errorMessage.value = "Rentang tanggal tidak valid. Pastikan tanggal selesai tidak sebelum tanggal mulai.";
    return;
  }

  manualScheduleSaving.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { data: existingWeeks, error: existingWeeksError } = await supabase
      .from("work_schedules")
      .select("week_start")
      .lte("week_start", rows[rows.length - 1].week_end)
      .gte("week_end", rows[0].week_start);
    if (existingWeeksError) throw existingWeeksError;
    if (existingWeeks?.length) {
      const conflictWeeks = existingWeeks.map(week => dateLabel(week.week_start)).join(", ");
      throw new Error(`Jadwal sudah tersedia pada minggu: ${conflictWeeks}. Minggu tersebut tidak ditimpa; pilih rentang lain atau ubah jadwal yang sudah ada.`);
    }

    const uploadedByName = props.user.user_metadata?.full_name ||
      props.user.user_metadata?.name || props.user.email;
    const { error } = await supabase
      .from("work_schedules")
      .insert(rows.map(row => ({
        ...row,
        source_file_name: "Jadwal manual",
        uploaded_by: props.user.id,
        uploaded_by_name: uploadedByName
      })));
    if (error) throw error;

    manualScheduleOpen.value = false;
    manualSelectedAccountIds.value = [];
    await loadSchedule({ weekStart: rows[0].week_start });
    if (!errorMessage.value) {
      setStatus(
        `Jadwal ${dateLabel(manualScheduleStart.value)}–${dateLabel(manualScheduleEnd.value)} dibuat untuk ${employees.length} akun. Atur shift per tanggal, lalu simpan perubahan.`,
        "success"
      );
    }
  } catch (error) {
    console.error("Gagal membuat jadwal manual:", error);
    errorMessage.value = `Jadwal manual gagal dibuat: ${scheduleDatabaseError(error)}`;
  } finally {
    manualScheduleSaving.value = false;
  }
}

function saveEmployeeAccount(employeeIndex, selectedAccountId, selectElement) {
  if (!canManage.value || saving.value) return;
  const target = pendingSchedule.value ? pendingSchedule : schedule;
  const original = target.value;
  const employee = original?.schedule?.employees?.[employeeIndex];
  if (!employee) {
    errorMessage.value = "Data pegawai tidak valid.";
    return;
  }

  const accountId = String(selectedAccountId || "");
  const duplicate = accountId && original.schedule.employees.some((person, index) =>
    index !== employeeIndex && String(person.account_id || "") === accountId
  );
  if (duplicate) {
    errorMessage.value = "Akun tersebut sudah dipasangkan dengan pegawai lain.";
    if (selectElement) selectElement.value = employee.account_id || "";
    return;
  }
  const account = accounts.value.find(item => item.id === accountId);
  if (accountId && !account) {
    errorMessage.value = "Akun yang dipilih tidak ditemukan. Muat ulang daftar akun.";
    if (selectElement) selectElement.value = employee.account_id || "";
    return;
  }
  if (account && !accountMatchesDivision(account, employee.division)) {
    errorMessage.value =
      `Role akun ${account.role} tidak sesuai dengan divisi ${employee.division}. Pilih akun dengan role yang cocok.`;
    if (selectElement) selectElement.value = employee.account_id || "";
    return;
  }

  const manualName = String(employee.unlinked_name || employee.name || "").trim();
  const updated = {
    ...original,
    schedule: {
      ...original.schedule,
      employees: original.schedule.employees.map((person, index) => {
        if (index !== employeeIndex) return person;
        if (!account) {
          return {
            ...person,
            account_id: null,
            name: manualName,
            unlinked_name: manualName
          };
        }
        return {
          ...person,
          account_id: account.id,
          name: accountName(account),
          unlinked_name: manualName
        };
      })
    }
  };

  target.value = updated;
  errorMessage.value = "";
  if (target === schedule) hasUnsavedChanges.value = true;
  statusMessage.value = "";
}

function saveShift(employeeIndex, date, code) {
  if (!canManage.value || saving.value) return;
  if (scheduleSettingsDirty.value) {
    errorMessage.value = "Simpan pengaturan outlet sebelum mengubah jadwal shift.";
    return;
  }
  const employee = employees.value[employeeIndex];
  if (!employee) {
    errorMessage.value = "Data pegawai tidak valid.";
    return;
  }
  if (!scheduleDateInPeriod(date)) {
    errorMessage.value = "Tanggal tersebut berada di luar rentang jadwal manual.";
    return;
  }
  if (isClosedScheduleDate(date)) {
    const weekday = WEEKDAYS.find(([, day]) =>
      day === new Date(`${date}T00:00:00Z`).getUTCDay()
    )?.[0] || "libur";
    errorMessage.value = `Hari ${weekday} ditetapkan sebagai hari libur outlet dan tidak dapat dijadwalkan.`;
    return;
  }
  const nextCode = String(code || "").trim().toUpperCase();
  if (!shiftOptions.value.some(([value]) => value === nextCode)) {
    errorMessage.value = "Kode shift tidak dikenali.";
    return;
  }
  const target = pendingSchedule.value ? pendingSchedule : schedule;
  const original = target.value;
  const oldCode = employee.shifts?.[date] || "";
  if (nextCode === oldCode) return;

  const updated = {
    ...original,
    schedule: {
      ...original.schedule,
      employees: original.schedule.employees.map((person, index) =>
        index === employeeIndex
          ? { ...person, shifts: { ...(person.shifts || {}), [date]: nextCode } }
          : person
      )
    }
  };
  target.value = updated;
  errorMessage.value = "";
  if (target === schedule) hasUnsavedChanges.value = true;
  statusMessage.value = "";
}

function addCurrentAdminToSchedule() {
  if (props.role !== "admin" || !canManage.value || saving.value) return;
  const target = pendingSchedule.value ? pendingSchedule : schedule;
  const original = target.value;
  if (!original?.schedule?.employees) {
    errorMessage.value = "Unggah jadwal mingguan terlebih dahulu.";
    return;
  }
  const name = props.user.user_metadata?.full_name ||
    props.user.user_metadata?.name || props.user.email || "Admin";
  const existingIndex = original.schedule.employees.findIndex(employee =>
    String(employee.account_id || "") === String(props.user.id) ||
    (
      normalizeDivision(employee.division) === "admin" &&
      scheduleIdentity(employee.name) === scheduleIdentity(name)
    )
  );
  if (existingIndex >= 0) {
    const updatedEmployees = original.schedule.employees.map((employee, index) =>
      index === existingIndex
        ? { ...employee, name, division: "admin", account_id: props.user.id }
        : employee
    );
    target.value = {
      ...original,
      schedule: { ...original.schedule, employees: updatedEmployees }
    };
    if (target === schedule) hasUnsavedChanges.value = true;
    setStatus("Baris akun Admin disesuaikan ke divisi Admin. Simpan perubahan jadwal.", "success");
    return;
  }

  const shifts = Object.fromEntries(dates.value.map(date => [
    date,
    !scheduleDateInPeriod(date, original)
      ? ""
      : isClosedScheduleDate(date) ? "OFF" : ""
  ]));
  target.value = {
    ...original,
    schedule: {
      ...original.schedule,
      employees: [
        ...original.schedule.employees,
        { name, division: "admin", account_id: props.user.id, shifts }
      ]
    }
  };
  if (target === schedule) hasUnsavedChanges.value = true;
  setStatus("Akun Admin ditambahkan ke jadwal. Atur shift lalu simpan perubahan.", "success");
}

async function saveAllChanges() {
  if (!hasUnsavedChanges.value || !schedule.value || !canManage.value || saving.value) return;
  if (scheduleSettingsDirty.value) {
    errorMessage.value = "Simpan pengaturan outlet sebelum menyimpan perubahan jadwal.";
    return;
  }
  const updated = schedule.value;
  saving.value = true;
  errorMessage.value = "";
  try {
    const { data, error } = await supabase
      .from("work_schedules")
      .update({
        schedule: updated.schedule,
        uploaded_by: props.user.id,
        uploaded_by_name: props.user.user_metadata?.full_name ||
          props.user.user_metadata?.name || props.user.email
      })
      .eq("week_start", updated.week_start)
      .select("week_start")
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error("Perubahan jadwal tidak tersimpan. Periksa akses Admin atau muat ulang jadwal.");
    hasUnsavedChanges.value = false;
    setStatus("Semua perubahan jadwal berhasil disimpan.", "success");
  } catch (error) {
    console.error("Gagal menyimpan semua perubahan jadwal:", error);
    errorMessage.value = `Semua perubahan jadwal gagal disimpan: ${scheduleDatabaseError(error)}`;
  } finally {
    saving.value = false;
  }
}

function onSharedDataUpdated(event) {
  if (event.detail?.table === "schedule_shift_swap_requests") {
    void loadSwapRequests(selectedWeekStart.value);
    return;
  }
  if (event.detail?.table === "schedule_leave_requests") {
    void loadLeaveRequests(selectedWeekStart.value);
    return;
  }
  if (event.detail?.table !== "work_schedules" || saving.value || manualScheduleSaving.value) return;
  if (hasUnsavedChanges.value) {
    setStatus("Jadwal diperbarui di perangkat lain. Simpan atau batalkan perubahan lokal sebelum memuat ulang.", "warning");
    return;
  }
  void loadSchedule();
}

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  if (props.swapRequestId) void focusSwapRequest(props.swapRequestId);
  else if (props.leaveRequestId) void focusLeaveRequest(props.leaveRequestId);
  else void loadSchedule();
  void loadAccounts();
});

watch(() => props.swapRequestId, requestId => {
  if (requestId) void focusSwapRequest(requestId);
});

watch(() => props.leaveRequestId, requestId => {
  if (requestId) void focusLeaveRequest(requestId);
});

watch(() => props.scheduleSettings, settings => {
  if (!scheduleSettingsDirty.value) {
    scheduleSettingsDraft.value = normalizeOutletScheduleSettings(settings);
    if (schedule.value && !saving.value) {
      const normalized = normalizeScheduleClosedDays(schedule.value);
      if (normalized.changed) {
        schedule.value = normalized.schedule;
        hasUnsavedChanges.value = true;
        setStatus("Shift pada hari libur outlet ditandai OFF. Simpan perubahan jadwal.", "warning");
      }
    }
  }
}, { deep: true });

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="page-section schedule-page">
    <header class="section-heading schedule-page-heading">
      <div>
        <p class="eyebrow">{{ translate("PENJADWALAN TIM") }}</p>
        <h1>{{ translate("Jadwal Shift") }}</h1>
        <p class="muted">{{ translate("Lihat jadwal shift mingguan.") }}</p>
      </div>
      <div class="schedule-page-toolbar">
        <button
          class="secondary-button"
          type="button"
          :disabled="pending || saving || hasUnsavedChanges || isPendingPreview"
          @click="loadSchedule()"
        >
          {{ translate("Muat ulang") }}
        </button>
        <button
          v-if="canManage && isPendingPreview && displayedSchedule && !pending && dates.length === 7"
          class="primary-button"
          type="button"
          :disabled="saving"
          @click="saveSchedule"
        >
          {{ saving ? translate("Mengirim jadwal...") : translate("Submit Jadwal Excel") }}
        </button>
        <template v-else-if="canManage && hasUnsavedChanges && displayedSchedule && !pending && dates.length === 7">
          <button class="primary-button" type="button" :disabled="saving" @click="saveAllChanges">
            {{ saving ? translate("Menyimpan...") : translate("Simpan Semua Perubahan") }}
          </button>
          <button class="secondary-button" type="button" :disabled="saving || pending" @click="loadSchedule({ discardChanges: true })">
            {{ translate("Batalkan Perubahan") }}
          </button>
        </template>
      </div>
    </header>

    <section
      v-if="shiftTemplateEntries.length"
      class="card schedule-shift-legend"
      :aria-label="translate('Rincian Jam Shift')"
    >
      <span
        v-for="([code, template], index) in shiftTemplateEntries"
        :key="code"
        class="schedule-legend-chip"
        :class="`schedule-legend-chip--${index % 3}`"
      >
        <strong>{{ template.label }}</strong>
        <small>
          {{ code }} ·
          {{ template.sessions.map(session => `${formatShiftTime(session.start)}–${formatShiftTime(session.end)}`).join(", ") }}
        </small>
      </span>
      <span class="schedule-legend-chip schedule-legend-chip--off">
        <strong>OFF</strong>
      </span>
    </section>

    <section v-if="canManage" class="card schedule-settings">
      <header class="schedule-settings-heading">
        <div>
          <h2>{{ translate("Pengaturan jadwal outlet") }}</h2>
          <p class="muted">
            {{ translate("Tentukan kode, nama, jam, varian divisi, dan tahap inventaris untuk shift outlet ini.") }}
          </p>
        </div>
        <div
          v-if="!shiftTemplateEntries.length"
          class="schedule-preset-picker"
        >
          <label>
            {{ translate("Preset contoh") }}
            <select v-model="selectedShiftPreset" :disabled="scheduleSettingsLoading || scheduleSettingsSaving">
              <option value="two">{{ translate("2 shift (A/B)") }}</option>
              <option value="three">{{ translate("3 shift (A/B/C)") }}</option>
            </select>
          </label>
          <button
            class="secondary-button"
            type="button"
            :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
            @click="applySampleShiftPreset"
          >
            {{ translate("Gunakan preset") }}
          </button>
        </div>
      </header>
      <p v-if="scheduleSettingsLoading" class="muted" role="status">
        {{ translate("Memuat pengaturan jadwal outlet...") }}
      </p>
      <fieldset class="schedule-closed-days" :disabled="scheduleSettingsLoading || scheduleSettingsSaving">
        <legend>{{ translate("Hari libur outlet") }}</legend>
        <label
          v-for="[dayName, dayNumber] in WEEKDAYS"
          :key="dayNumber"
          class="schedule-day-chip"
          :class="{ 'schedule-day-chip-selected': scheduleSettingsDraft.closedDays.includes(dayNumber) }"
        >
          <input
            v-model="scheduleSettingsDraft.closedDays"
            type="checkbox"
            :value="dayNumber"
            @change="markScheduleSettingsDirty"
          />
          {{ translate(dayName) }}
        </label>
      </fieldset>
      <fieldset class="schedule-division-colors" :disabled="scheduleSettingsLoading || scheduleSettingsSaving">
        <legend>{{ translate("Warna divisi") }}</legend>
        <p class="muted schedule-settings-hint">
          {{ translate("Warna diterapkan pada baris jadwal dan terlihat oleh semua akun di outlet ini.") }}
        </p>
        <label
          v-for="division in divisionColorEntries"
          :key="division.key"
          class="schedule-division-color"
        >
          <span>{{ division.label }}</span>
          <input
            :value="division.color"
            type="color"
            :aria-label="`${translate('Warna divisi')} ${division.label}`"
            @input="setDivisionColor(division.key, $event.target.value)"
          />
          <code>{{ division.color }}</code>
        </label>
      </fieldset>
      <div class="schedule-template-list">
        <article
          v-for="([code, template]) in shiftTemplateEntries"
          :key="code"
          class="schedule-template-row"
        >
          <div class="schedule-template-heading">
            <span class="schedule-template-code">{{ code }}</span>
            <button
              class="schedule-template-remove"
              type="button"
              :disabled="scheduleSettingsLoading || scheduleSettingsSaving || hasShiftCodeInDisplayedSchedule(code)"
              :aria-label="`${translate('Hapus shift')} ${code}`"
              :title="hasShiftCodeInDisplayedSchedule(code) ? translate('Ganti kode ini pada jadwal yang sedang dibuka sebelum menghapus template.') : undefined"
              @click="removeShiftTemplate(code)"
            >
              {{ translate("Hapus") }}
            </button>
          </div>
          <div class="schedule-template-fields">
            <label>
              {{ translate("Kode shift") }}
              <input
                :value="code"
                type="text"
                maxlength="10"
                autocomplete="off"
                :disabled="scheduleSettingsLoading || scheduleSettingsSaving || hasShiftCodeInDisplayedSchedule(code)"
                :title="hasShiftCodeInDisplayedSchedule(code) ? translate('Kode shift tidak dapat diubah selama masih dipakai jadwal yang sedang dibuka.') : undefined"
                @change="renameShiftTemplate(code, $event.target)"
              />
            </label>
            <label>
              {{ translate("Nama shift") }}
              <input
                v-model="template.label"
                type="text"
                maxlength="40"
                :aria-label="`${translate('Nama shift')} ${code}`"
                :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
                @input="markScheduleSettingsDirty"
              />
            </label>
          </div>
          <div class="schedule-session-editor">
            <div class="schedule-advanced-heading">
              <strong>{{ translate("Sesi kerja") }}</strong>
              <button
                class="secondary-button"
                type="button"
                :disabled="scheduleSettingsLoading || scheduleSettingsSaving || template.sessions.length >= 2"
                @click="addShiftSession(template.sessions)"
              >
                {{ translate("Tambah sesi") }}
              </button>
            </div>
            <div
              v-for="(session, sessionIndex) in template.sessions"
              :key="sessionIndex"
              class="schedule-session-row"
            >
              <strong>{{ translate("Sesi") }} {{ sessionIndex + 1 }}</strong>
              <label>
                {{ translate("Mulai") }}
                <input
                  v-model="session.start"
                  type="time"
                  :aria-label="`${translate('Mulai')} ${code} ${translate('Sesi')} ${sessionIndex + 1}`"
                  :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
                  @input="markScheduleSettingsDirty"
                />
              </label>
              <label>
                {{ translate("Selesai") }}
                <input
                  v-model="session.end"
                  type="time"
                  :aria-label="`${translate('Selesai')} ${code} ${translate('Sesi')} ${sessionIndex + 1}`"
                  :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
                  @input="markScheduleSettingsDirty"
                />
              </label>
              <button
                class="schedule-template-remove"
                type="button"
                :disabled="scheduleSettingsLoading || scheduleSettingsSaving || template.sessions.length <= 1"
                :aria-label="`${translate('Hapus sesi')} ${sessionIndex + 1}`"
                @click="removeShiftSession(template.sessions, sessionIndex)"
              >
                {{ translate("Hapus") }}
              </button>
            </div>
            <p class="muted schedule-settings-hint">
              {{ translate("Shift dapat memiliki satu atau dua sesi kerja.") }}
            </p>
          </div>
          <details class="schedule-template-details">
            <summary>{{ translate("Pengaturan lanjutan") }}</summary>
            <div class="schedule-template-advanced">
              <div class="schedule-variants">
                <div class="schedule-advanced-heading">
                  <strong>{{ translate("Jam berbeda per divisi/kelompok") }}</strong>
                  <button
                    class="secondary-button"
                    type="button"
                    :disabled="scheduleSettingsLoading || scheduleSettingsSaving || template.variants.length >= 10"
                    @click="addShiftVariant(code)"
                  >
                    {{ translate("Tambah varian") }}
                  </button>
                </div>
                <p class="muted schedule-settings-hint">
                  {{ translate("Pilih role akun; buat varian terpisah untuk setiap role dengan jam berbeda.") }}
                </p>
                <div
                  v-for="(variant, variantIndex) in template.variants"
                  :key="variantIndex"
                  class="schedule-variant-row"
                >
                  <label>
                    {{ translate("Role") }}
                    <select
                      v-model="variant.group"
                      :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
                      @change="markScheduleSettingsDirty"
                    >
                      <option value="" disabled>{{ translate("Pilih role") }}</option>
                      <option v-for="role in ACCOUNT_ROLES" :key="role.value" :value="role.value">
                        {{ role.label }}
                      </option>
                    </select>
                  </label>
                  <button
                    class="schedule-template-remove"
                    type="button"
                    :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
                    :aria-label="translate('Hapus varian')"
                    @click="removeShiftVariant(code, variantIndex)"
                  >
                    {{ translate("Hapus") }}
                  </button>
                  <div class="schedule-session-editor schedule-variant-sessions">
                    <div class="schedule-advanced-heading">
                      <strong>{{ translate("Sesi kerja") }}</strong>
                      <button
                        class="secondary-button"
                        type="button"
                        :disabled="scheduleSettingsLoading || scheduleSettingsSaving || variant.sessions.length >= 2"
                        @click="addShiftSession(variant.sessions)"
                      >
                        {{ translate("Tambah sesi") }}
                      </button>
                    </div>
                    <div
                      v-for="(session, sessionIndex) in variant.sessions"
                      :key="sessionIndex"
                      class="schedule-session-row"
                    >
                      <strong>{{ translate("Sesi") }} {{ sessionIndex + 1 }}</strong>
                      <label>
                        {{ translate("Mulai") }}
                        <input
                          v-model="session.start"
                          type="time"
                          :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
                          @input="markScheduleSettingsDirty"
                        />
                      </label>
                      <label>
                        {{ translate("Selesai") }}
                        <input
                          v-model="session.end"
                          type="time"
                          :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
                          @input="markScheduleSettingsDirty"
                        />
                      </label>
                      <button
                        class="schedule-template-remove"
                        type="button"
                        :disabled="scheduleSettingsLoading || scheduleSettingsSaving || variant.sessions.length <= 1"
                        :aria-label="`${translate('Hapus sesi')} ${sessionIndex + 1}`"
                        @click="removeShiftSession(variant.sessions, sessionIndex)"
                      >
                        {{ translate("Hapus") }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <div class="schedule-inventory-mapping">
                <strong>{{ translate("Pemetaan inventaris (opsional)") }}</strong>
                <div
                  v-for="[area, areaLabel] in INVENTORY_AREAS"
                  :key="area"
                  class="schedule-inventory-area"
                >
                  <span>{{ translate(areaLabel) }}</span>
                  <label v-for="stage in INVENTORY_STAGES" :key="stage">
                    <input
                      v-model="template.inventoryStagesByRole[area]"
                      type="checkbox"
                      :value="stage"
                      :disabled="scheduleSettingsLoading || scheduleSettingsSaving"
                      @change="markScheduleSettingsDirty"
                    />
                    {{ translate(stage) }}
                  </label>
                </div>
              </div>
            </div>
          </details>
        </article>
      </div>
      <p v-if="!shiftTemplateEntries.length" class="schedule-settings-empty">
        {{ translate("Belum ada shift. Tambahkan shift baru atau gunakan preset contoh.") }}
      </p>
      <div class="schedule-save-actions">
        <button
          class="secondary-button"
          type="button"
          :disabled="scheduleSettingsLoading || scheduleSettingsSaving || shiftTemplateEntries.length >= 30"
          @click="addShiftTemplate"
        >
          {{ translate("Tambah shift") }}
        </button>
      </div>
      <p v-if="scheduleSettingsDirty" class="muted" role="status">
        {{ translate("Pengaturan jadwal belum disimpan.") }}
      </p>
      <div class="schedule-save-actions">
        <button
          class="primary-button"
          type="button"
          :disabled="!scheduleSettingsDirty || scheduleSettingsBlocked || scheduleSettingsLoading"
          @click="saveScheduleSettings"
        >
          {{ scheduleSettingsSaving ? translate("Menyimpan...") : translate("Simpan pengaturan outlet") }}
        </button>
      </div>
    </section>

    <section v-if="canManage" class="card schedule-upload">
      <strong>{{ translate("Unggah jadwal mingguan") }}</strong>
      <p class="muted">{{ translate("Format .xlsx dengan kolom Nama, Divisi, dan tanggal shift Senin sampai Minggu.") }}</p>
      <p class="muted">{{ translate("File hanya dibaca untuk pratinjau. Submit Jadwal Excel mengunggah jadwal; pemetaan akun dan perubahan shift disimpan terpisah.") }}</p>
      <p v-if="accountsError" class="schedule-account-error" role="alert">{{ translate(accountsError) }}</p>
      <input type="file" accept=".xlsx" :aria-label="translate('Pilih file jadwal Excel')" @change="readFile($event.target.files?.[0])" />
    </section>

    <p v-if="statusMessage" class="notice" :class="{ 'notice-success': statusType === 'success' }">{{ translate(statusMessage) }}</p>
    <p v-if="hasUnsavedChanges" class="notice" role="status">{{ translate("Ada perubahan jadwal yang belum disimpan.") }}</p>
    <p v-if="swapRequestsPending" class="muted" role="status">{{ translate("Memuat permintaan tukar shift...") }}</p>
    <p v-if="leaveRequestsPending" class="muted" role="status">{{ translate("Memuat pengajuan izin...") }}</p>
    <section v-if="pendingLeaveRequests.length" class="card shift-swap-requests">
      <h2>{{ translate("Pengajuan izin menunggu keputusan") }}</h2>
      <article v-for="request in pendingLeaveRequests" :key="request.id" class="shift-swap-request">
        <div class="leave-request-details">
          <strong>{{ request.employee_name }} · {{ dateLabel(request.leave_date) }} ({{ request.shift_code }})</strong>
          <p>{{ request.reason }}</p>
        </div>
        <div class="shift-swap-request-actions">
          <button
            class="primary-button"
            type="button"
            :disabled="leaveActionPending || hasUnsavedChanges || saving || isPendingPreview"
            @click="respondToLeaveRequest(request, true)"
          >
            {{ translate("Terima izin") }}
          </button>
          <button
            class="secondary-button"
            type="button"
            :disabled="leaveActionPending || hasUnsavedChanges || saving || isPendingPreview"
            @click="respondToLeaveRequest(request, false)"
          >
            {{ translate("Tolak") }}
          </button>
        </div>
      </article>
    </section>
    <section v-if="myPendingLeaveRequests.length" class="card shift-swap-requests">
      <h2>{{ translate("Pengajuan izin kamu") }}</h2>
      <p v-for="request in myPendingLeaveRequests" :key="request.id" class="muted">
        {{ dateLabel(request.leave_date) }} · {{ translate("Menunggu persetujuan.") }}
        {{ translate("Alasan:") }} {{ request.reason }}
      </p>
    </section>
    <section v-if="myCompletedLeaveRequests.length" class="card shift-swap-requests">
      <h2>{{ translate("Status izin kamu") }}</h2>
      <p v-for="request in myCompletedLeaveRequests" :key="request.id" class="muted">
        {{ dateLabel(request.leave_date) }} ·
        {{ translate(request.status === "approved" ? "Disetujui · shift ditandai IZIN" : "Ditolak") }}.
      </p>
    </section>
    <section v-if="receivedPendingSwapRequests.length" class="card shift-swap-requests">
      <h2>{{ translate("Permintaan tukar shift untukmu") }}</h2>
      <article v-for="request in receivedPendingSwapRequests" :key="request.id" class="shift-swap-request">
        <div>
          <strong>{{ request.requester_employee_name }}</strong>
          <p class="muted">
            {{ dateLabel(request.shift_date) }} · {{ request.requester_shift_code }} ↔ {{ request.recipient_shift_code }}
          </p>
        </div>
        <div class="shift-swap-request-actions">
          <button
            class="primary-button"
            type="button"
            :disabled="swapActionPending || hasUnsavedChanges || saving || isPendingPreview"
            @click="respondToShiftSwap(request, true)"
          >
            {{ translate("Terima") }}
          </button>
          <button
            class="secondary-button"
            type="button"
            :disabled="swapActionPending || hasUnsavedChanges || saving || isPendingPreview"
            @click="respondToShiftSwap(request, false)"
          >
            {{ translate("Tolak") }}
          </button>
        </div>
      </article>
    </section>
    <section v-if="sentPendingSwapRequests.length" class="card shift-swap-requests">
      <h2>{{ translate("Permintaan yang kamu ajukan") }}</h2>
      <p v-for="request in sentPendingSwapRequests" :key="request.id" class="muted">
        {{ translate("Menunggu konfirmasi") }} {{ request.recipient_employee_name }} · {{ dateLabel(request.shift_date) }}.
      </p>
    </section>
    <section v-if="completedSwapRequests.length" class="card shift-swap-requests">
      <h2>{{ translate("Riwayat tukar shift minggu ini") }}</h2>
      <p v-for="request in completedSwapRequests" :key="request.id" class="muted">
        {{ request.requester_employee_name }} ↔ {{ request.recipient_employee_name }} ·
        {{ dateLabel(request.shift_date) }} ·
        {{ translate(request.status === "accepted" ? "Diterima" : "Ditolak") }}
      </p>
    </section>
    <section class="card schedule-card">
      <header class="schedule-card-heading">
        <div>
          <h2>{{ translate(isPendingPreview ? "Pratinjau Jadwal" : "Jadwal Mingguan") }}</h2>
        </div>
        <label v-if="displayedSchedule && !pending && dates.length === 7 && availableWeeks.length > 1" class="schedule-week-picker">
          {{ translate("Pilih minggu") }}
          <select
            :value="selectedWeekStart"
            :disabled="pending || saving || hasUnsavedChanges || manualScheduleSaving"
            @change="loadSchedule({ weekStart: $event.target.value })"
          >
            <option v-for="week in availableWeeks" :key="week.week_start" :value="week.week_start">
              {{ dateLabel(week.week_start) }} – {{ dateLabel(week.week_end) }}
            </option>
          </select>
        </label>
      </header>
      <div v-if="canManage" class="schedule-manual-create">
        <button
          class="secondary-button"
          type="button"
          :disabled="saving || manualScheduleSaving || pending || hasUnsavedChanges || isPendingPreview || scheduleSettingsDirty"
          @click="manualScheduleOpen = !manualScheduleOpen"
        >
          {{ translate(manualScheduleOpen ? "Tutup formulir" : "Tambah jadwal manual") }}
        </button>
        <form v-if="manualScheduleOpen" class="schedule-manual-form" @submit.prevent="createManualSchedule">
          <div class="schedule-manual-heading">
            <strong>{{ translate("Jadwal manual") }}</strong>
            <p class="muted">
              {{ translate("Pilih rentang tanggal dan akun. Rentang lintas minggu otomatis dibagi per minggu; shift diisi setelah jadwal dibuat.") }}
            </p>
            <p class="muted">
              {{ translate("Akun yang tersedia: Waiter, Kitchen, Barista, dan Admin.") }}
            </p>
            <p class="muted">
              {{ translate("Minggu yang sudah memiliki jadwal tidak akan ditimpa.") }}
            </p>
          </div>
          <div class="schedule-manual-dates">
            <label>
              {{ translate("Dari tanggal") }}
              <input v-model="manualScheduleStart" type="date" required :disabled="manualScheduleSaving" />
            </label>
            <label>
              {{ translate("Sampai tanggal") }}
              <input v-model="manualScheduleEnd" type="date" required :disabled="manualScheduleSaving" />
            </label>
          </div>
          <fieldset class="schedule-manual-accounts" :disabled="manualScheduleSaving || !manualScheduleAccounts.length">
            <legend>{{ translate("Pilih akun pegawai") }}</legend>
            <label v-for="account in manualScheduleAccounts" :key="account.id" class="schedule-manual-account">
              <input v-model="manualSelectedAccountIds" type="checkbox" :value="account.id" />
              <span>{{ accountOptionLabel(account) }}</span>
            </label>
            <p v-if="accountsError" class="schedule-account-error" role="alert">{{ translate(accountsError) }}</p>
            <p v-else-if="!accountsLoaded" class="muted">{{ translate("Memuat daftar akun...") }}</p>
            <p v-else-if="!manualScheduleAccounts.length" class="muted">{{ translate("Tidak ada akun operasional yang dapat dijadwalkan.") }}</p>
          </fieldset>
          <div class="schedule-save-actions">
            <button
              class="primary-button"
              type="submit"
              :disabled="manualScheduleSaving || !manualScheduleAccounts.length || !manualSelectedAccountIds.length || scheduleSettingsLoading || scheduleSettingsDirty"
            >
              {{ manualScheduleSaving ? translate("Membuat jadwal...") : translate("Buat jadwal") }}
            </button>
            <button
              class="secondary-button"
              type="button"
              :disabled="manualScheduleSaving"
              @click="manualScheduleOpen = false"
            >
              {{ translate("Batal") }}
            </button>
          </div>
        </form>
      </div>
      <p v-if="canManage && isPendingPreview" class="muted">
        {{ translate("Periksa isi file terlebih dahulu. Setelah disubmit, kamu dapat memasangkan akun berdasarkan Display Name/email dan mengubah shift.") }}
      </p>
      <p v-if="pending" class="muted">{{ translate("Memuat jadwal tersimpan...") }}</p>
      <p v-else-if="!displayedSchedule" class="muted">{{ translate("Belum ada jadwal tersimpan.") }}</p>
      <p v-if="isTester" class="muted">{{ translate("Testing membaca jadwal bersama dari Admin; perubahan data inventory uji tetap lokal.") }}</p>
      <div v-if="displayedSchedule && !pending && dates.length === 7" class="schedule-table-scroll">
        <p class="muted">{{ dateLabel(displayedSchedule.week_start) }} – {{ dateLabel(displayedSchedule.week_end) }}</p>
        <p v-if="displayedSchedule.schedule?.manual_period" class="muted">
          {{ translate("Rentang jadwal manual:") }}
          {{ dateLabel(displayedSchedule.schedule.manual_period.start_date) }} –
          {{ dateLabel(displayedSchedule.schedule.manual_period.end_date) }}
        </p>
        <p v-if="canManage" id="schedule-shift-key" class="muted schedule-shift-key">
          {{ translate("Ubah shift langsung di sel tanggal. Kode shift:") }}
          {{ shiftOptions.slice(1, -2).map(([, label]) => label).join(", ") }}, OFF, IZIN.
        </p>
        <button
          v-if="props.role === 'admin'"
          class="secondary-button"
          type="button"
          :disabled="saving || scheduleSettingsDirty || scheduleSettingsLoading"
          @click="addCurrentAdminToSchedule"
        >
          {{ translate("Tambahkan akun Admin ke jadwal") }}
        </button>
        <div v-if="canUseShiftActions" class="schedule-action-controls" role="group" :aria-label="translate('Aksi jadwal shift')">
          <button
            class="secondary-button"
            :class="{ 'schedule-action-active': shiftActionMode === 'swap' }"
            type="button"
            :aria-pressed="shiftActionMode === 'swap'"
            @click="toggleShiftAction('swap')"
          >
            {{ translate("Tukar Shift") }}
          </button>
          <button
            class="secondary-button"
            :class="{ 'schedule-action-active': shiftActionMode === 'leave' }"
            type="button"
            :aria-pressed="shiftActionMode === 'leave'"
            @click="toggleShiftAction('leave')"
          >
            {{ translate("Ajukan izin") }}
          </button>
        </div>
        <p v-if="shiftActionMode" class="schedule-action-hint" role="status">
          {{ translate(shiftActionMode === "swap" ? "Mode Tukar Shift aktif." : "Mode Ajukan izin aktif.") }}
          {{ translate("Klik shift kerja kamu untuk memilih tanggal; klik tombol aktif lagi untuk batal.") }}
        </p>
        <div class="schedule-table-frame">
          <table class="schedule-table">
            <thead>
              <tr>
                <th>{{ translate(canManage ? "Nama / Akun" : "Nama") }} <small>{{ translate("Divisi") }}</small></th>
                <th v-for="(date, index) in dates" :key="date">
                  <span>{{ translate(["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"][index]) }}</span>
                  <small>{{ dateLabel(date) }}</small>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(employee, index) in employees"
                :key="`${employee.name}-${index}`"
                :style="divisionRowStyle(employee.division)"
              >
                <td class="schedule-employee-cell">
                  <div v-if="canManage && !isPendingPreview" class="schedule-account-picker">
                    <select
                      class="schedule-account-select"
                      :value="employee.account_id || ''"
                      :aria-label="`${translate('Akun untuk')} ${employee.name}`"
                      :title="selectedAccountDisplayName(employee)"
                      :disabled="saving || !accounts.length"
                      @change="saveEmployeeAccount(index, $event.target.value, $event.target)"
                    >
                      <option value="">{{ translate("Nama manual") }} · {{ employee.unlinked_name || employee.name }}</option>
                      <option
                        v-if="employee.account_id && !accounts.some(account => account.id === employee.account_id)"
                        :value="employee.account_id"
                      >
                        {{ employee.name }} · {{ translate("akun tertaut") }}
                      </option>
                      <option v-for="account in accounts" :key="account.id" :value="account.id">
                        {{ accountOptionLabel(account) }}
                      </option>
                    </select>
                  </div>
                  <span v-else class="schedule-employee-name">{{ employee.name }}</span>
                  <small class="schedule-division-name">{{ employee.division }}</small>
                  <small v-if="canManage && !isPendingPreview && hasAccountRoleMismatch(employee)" class="schedule-account-error">
                    {{ translate("Role akun") }} {{ accounts.find(account => account.id === employee.account_id)?.role }}
                    {{ translate("tidak cocok dengan divisi jadwal") }} {{ employee.division }}.
                  </small>
                </td>
                <td
                  v-for="date in dates"
                  :key="date"
                  :class="[
                    { 'off-shift': employee.shifts?.[date] === 'OFF' },
                    { 'schedule-action-cell-selectable': isShiftActionSelectable(employee, date) },
                    getCellSwapClasses(employee, date),
                    getCellLeaveClasses(employee, date)
                  ]"
                  :data-swap-request-id="getCellSwapRequest(employee, date)?.id || ''"
                  :data-leave-request-id="getCellLeaveRequest(employee, date)?.id || ''"
                  :tabindex="isShiftActionSelectable(employee, date) ? 0 : undefined"
                  :aria-label="isShiftActionSelectable(employee, date) ? `${dateLabel(date)} ${employee.shifts?.[date]}, ${translate('Pilih tanggal')}` : undefined"
                  @click="selectShiftActionCell(employee, date)"
                  @keydown.enter.prevent="selectShiftActionCell(employee, date)"
                  @keydown.space.prevent="selectShiftActionCell(employee, date)"
                >
                  <div class="schedule-shift-cell">
                    <select
                      v-if="canManage && !isPendingPreview"
                      class="schedule-shift-select"
                      :value="employee.shifts?.[date] || ''"
                      :aria-label="`${translate('Shift')} ${employee.name} ${date}`"
                      :aria-describedby="canManage ? 'schedule-shift-key' : undefined"
                      :title="translate(shiftOptions.find(([value]) => value === employee.shifts?.[date])?.[1] || 'Belum ada shift')"
                      :disabled="isClosedScheduleDate(date) || !scheduleDateInPeriod(date) || saving"
                      @change="saveShift(index, date, $event.target.value)"
                    >
                      <option v-for="[value, label] in shiftOptions" :key="value || 'empty'" :value="value">{{ label }}</option>
                    </select>
                    <span v-else>{{ employee.shifts?.[date] || "" }}</span>
                    <span
                      v-if="getCellSwapRequest(employee, date)"
                      class="schedule-cell-status schedule-cell-swap-status"
                      :class="{ 'schedule-cell-swap-status-accepted': getCellSwapRequest(employee, date).status === 'accepted' }"
                      :title="`${translate('Tukar shift:')} ${getCellSwapRequest(employee, date).requester_employee_name} ↔ ${getCellSwapRequest(employee, date).recipient_employee_name} · ${translate(getCellSwapRequest(employee, date).status === 'accepted' ? 'diterima' : 'menunggu')}`"
                    >
                      ↔ {{ getCellSwapPartnerName(employee, date) }}
                    </span>
                    <span
                      v-if="getCellLeaveRequest(employee, date)"
                      class="schedule-cell-status schedule-cell-leave-status"
                      :title="`${translate('Izin')} ${getCellLeaveRequest(employee, date).employee_name} · ${translate(getCellLeaveRequest(employee, date).status === 'approved' ? 'disetujui' : 'menunggu')}`"
                    >
                      {{ translate(getCellLeaveRequest(employee, date).status === "approved" ? "Izin" : "Izin · tunggu") }}
                    </span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
    <section class="card schedule-shift-overview" aria-labelledby="schedule-shift-overview-title">
      <header class="schedule-shift-overview-heading">
        <div>
          <p class="schedule-shift-overview-kicker">{{ translate("PANDUAN SHIFT") }}</p>
          <h2 id="schedule-shift-overview-title">{{ translate("Rincian Jam Shift") }}</h2>
          <p class="muted">{{ translate("Rangkuman jam kerja setiap kode shift di outlet ini.") }}</p>
        </div>
        <span v-if="!scheduleSettingsLoading && shiftTemplateEntries.length" class="schedule-shift-count">
          {{ shiftTemplateEntries.length }} {{ translate("Kode shift") }}
        </span>
      </header>
      <p v-if="scheduleSettingsLoading" class="muted" role="status">
        {{ translate("Memuat rincian shift...") }}
      </p>
      <p v-else-if="!shiftTemplateEntries.length" class="schedule-shift-empty">
        {{ translate("Belum ada rincian shift untuk outlet ini.") }}
      </p>
      <div v-else class="schedule-shift-detail-grid">
        <article
          v-for="([code, template]) in shiftTemplateEntries"
          :key="code"
          class="schedule-shift-detail-card"
        >
          <header class="schedule-shift-detail-heading">
            <span class="schedule-shift-detail-code">{{ code }}</span>
            <div class="schedule-shift-detail-name">
              <h3>{{ template.label }}</h3>
              <span v-if="template.sessions.length > 1" class="schedule-shift-split-badge">
                {{ template.sessions.length }} {{ translate("Sesi") }}
              </span>
            </div>
          </header>
          <div class="schedule-shift-hour-groups">
            <div class="schedule-shift-hour-group">
              <span class="schedule-shift-group-label">
                {{ template.variants.length ? translate("Jadwal umum") : translate("Jam kerja") }}
              </span>
              <div class="schedule-shift-session-list">
                <span
                  v-for="(session, sessionIndex) in template.sessions"
                  :key="sessionIndex"
                  class="schedule-shift-time-chip"
                >
                  <small v-if="template.sessions.length > 1">
                    {{ translate("Sesi") }} {{ sessionIndex + 1 }}
                  </small>
                  <strong>{{ formatShiftTime(session.start) }} – {{ formatShiftTime(session.end) }}</strong>
                </span>
              </div>
            </div>
            <div
              v-for="variant in template.variants"
              :key="variant.group"
              class="schedule-shift-hour-group"
            >
              <span class="schedule-shift-group-label">{{ variant.group }}</span>
              <div class="schedule-shift-session-list">
                <span
                  v-for="(session, sessionIndex) in variant.sessions"
                  :key="sessionIndex"
                  class="schedule-shift-time-chip"
                >
                  <small v-if="variant.sessions.length > 1">
                    {{ translate("Sesi") }} {{ sessionIndex + 1 }}
                  </small>
                  <strong>{{ formatShiftTime(session.start) }} – {{ formatShiftTime(session.end) }}</strong>
                </span>
              </div>
            </div>
          </div>
        </article>
      </div>
    </section>
    <Transition name="swap-dialog">
      <div v-if="requestDialog" class="shift-swap-dialog-overlay">
        <form class="shift-swap-dialog" @submit.prevent="submitShiftSwapRequest">
          <p class="eyebrow">{{ translate("AJUKAN TUKAR SHIFT") }}</p>
          <h2>{{ dateLabel(requestDialog.date) }}</h2>
          <p class="muted">
            {{ translate("Pilih pegawai") }} {{ roleDivision }} {{ translate("yang memiliki shift kerja pada tanggal yang sama.") }}
            {{ translate("Jadwal hanya berubah setelah permintaan diterima.") }}
          </p>
          <label>
            {{ translate("Tukar dengan") }}
            <select v-model="requestRecipientId" required :disabled="swapActionPending">
              <option value="" disabled>{{ translate("Pilih pegawai") }}</option>
              <option v-for="employee in swapCandidates" :key="employee.account_id" :value="employee.account_id">
                {{ employee.name }} · {{ employee.shifts?.[requestDialog.date] }}
              </option>
            </select>
          </label>
          <p v-if="!swapCandidates.length" class="notice warning">
            {{ translate("Tidak ada pegawai lain yang memenuhi syarat untuk tanggal ini.") }}
          </p>
          <div class="shift-swap-request-actions">
            <button class="secondary-button" type="button" :disabled="swapActionPending" @click="closeSwapDialog">
              {{ translate("Batal") }}
            </button>
            <button class="primary-button" type="submit" :disabled="swapActionPending || !swapCandidates.length">
              {{ swapActionPending ? translate("Mengirim...") : translate("Ajukan tukar shift") }}
            </button>
          </div>
        </form>
      </div>
    </Transition>
    <Transition name="leave-dialog">
      <div v-if="leaveDialog" class="shift-swap-dialog-overlay">
        <form class="shift-swap-dialog leave-request-dialog" @submit.prevent="submitLeaveRequest">
          <p class="eyebrow">{{ translate("AJUKAN IZIN") }}</p>
          <h2>{{ dateLabel(leaveDialog.date) }}</h2>
          <p class="muted">
            {{ translate("Shift kamu:") }} {{ currentEmployee?.shifts?.[leaveDialog.date] }}.
            {{ translate("Pengajuan akan dikirim ke Admin untuk disetujui.") }}
          </p>
          <label>
            {{ translate("Alasan izin") }}
            <textarea
              v-model="leaveReason"
              rows="4"
              maxlength="2000"
              :placeholder="translate('Tuliskan alasan izin...')"
              required
              :disabled="leaveActionPending"
            />
          </label>
          <div class="shift-swap-request-actions">
            <button class="secondary-button" type="button" :disabled="leaveActionPending" @click="closeLeaveDialog">
              {{ translate("Batal") }}
            </button>
            <button class="primary-button" type="submit" :disabled="leaveActionPending || !leaveReason.trim()">
              {{ leaveActionPending ? translate("Mengirim...") : "OK" }}
            </button>
          </div>
        </form>
      </div>
    </Transition>
  </section>
</template>

<style scoped>
.page-section.schedule-page { display: flex; flex-direction: column; gap: 18px; padding-bottom: 48px; }
.schedule-page > * { order: 3; }
.schedule-page > .schedule-page-heading { order: 0; margin-bottom: 0; }
.schedule-page > .schedule-shift-legend { order: 1; }
.schedule-page > .schedule-card { order: 2; }
.schedule-page > .schedule-shift-overview { order: 4; }
.schedule-page-heading { display: flex; align-items: flex-end; justify-content: space-between; flex-wrap: wrap; gap: 14px; }
.schedule-page-toolbar { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.schedule-shift-legend { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 14px; }
.schedule-legend-chip { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 5px 8px; min-height: 34px; padding: 6px 11px; border: 1px solid #d5e9df; border-radius: 999px; background: #eaf5ef; color: #315f50; font-size: 12px; }
.schedule-legend-chip strong { font-weight: 750; }
.schedule-legend-chip small { color: inherit; opacity: .84; font-size: 11px; }
.schedule-legend-chip--1 { border-color: #f0dfb8; background: #fff5df; color: #805d20; }
.schedule-legend-chip--2 { border-color: #34443e; background: #34443e; color: #fff; }
.schedule-legend-chip--off { border-color: #e1e6e3; background: #f3f5f4; color: #65756f; }
.schedule-card { display: grid; gap: 12px; padding: 0; overflow: hidden; }
.schedule-card-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding: 16px 18px; border-bottom: 1px solid #e1e9e9; background: #fff; }
.schedule-card-heading h2 { margin: 0; }
.schedule-card-heading .schedule-week-picker { margin: 0; }
.schedule-card > .schedule-manual-create,
.schedule-card > .muted,
.schedule-card > .schedule-table-scroll { margin-right: 18px; margin-left: 18px; }
.schedule-card > .schedule-manual-create { margin-top: 0; }
.schedule-card > .schedule-table-scroll { margin-bottom: 18px; }
.schedule-card > .schedule-manual-create + .muted { margin-top: 0; }
.schedule-card > .schedule-manual-create + .schedule-manual-form { margin-right: 18px; margin-left: 18px; }
.schedule-table-scroll { margin-top: 0; }
.schedule-table-frame { border-color: #e3ded3; border-radius: 12px; }
.schedule-table { min-width: 910px; }
.schedule-table th:first-child, .schedule-table td:first-child { width: 220px; }
.schedule-table th:nth-child(n + 2), .schedule-table td:nth-child(n + 2) { width: 98px; }
.schedule-table th { background: #f5f2eb; color: #635e55; text-align: center; }
.schedule-table th:first-child { text-align: left; }
.schedule-table th span, .schedule-table th small { display: block; }
.schedule-table th small { margin-top: 3px; color: #807a70; font-size: 10px; font-weight: 600; letter-spacing: 0; text-transform: none; }
.schedule-table tbody tr:hover td { filter: brightness(.985); }
.schedule-table .schedule-employee-cell { padding: 10px 12px; }
.schedule-employee-cell .schedule-account-picker { width: 100%; }
.schedule-employee-cell .schedule-account-picker select { min-height: 34px; }
.schedule-employee-name { color: #293d45; font-weight: 650; }
.schedule-division-name { display: block; margin-top: 3px; color: #77766f; font-size: 11px; }
.schedule-account-error { display: block; margin-top: 4px; font-size: 11px; }
.schedule-table .schedule-shift-select { min-height: 38px; }
.schedule-upload { display: grid; justify-items: start; gap: 10px; margin-bottom: 14px; }
.schedule-upload p { margin: 0; }
.schedule-shift-overview { display: grid; gap: 16px; margin: 16px 0; padding: clamp(16px, 2.4vw, 24px); background: radial-gradient(circle at 100% 0, rgb(209 238 223 / 55%), transparent 34%), linear-gradient(145deg, #f8fcfa, #fff); }
.schedule-shift-overview-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.schedule-shift-overview-heading > div { display: grid; gap: 5px; }
.schedule-shift-overview h2, .schedule-shift-overview p { margin: 0; }
.schedule-shift-overview h2 { color: #234a3e; font-size: clamp(1.1rem, 2vw, 1.35rem); }
.schedule-shift-overview-kicker { color: #258067; font-size: 0.7rem; font-weight: 800; letter-spacing: 0.11em; }
.schedule-shift-overview-heading .muted { font-size: 0.84rem; }
.schedule-shift-count { padding: 7px 11px; border: 1px solid #d5e9df; border-radius: 999px; background: #eaf5ef; color: #315f50; font-size: 0.78rem; font-weight: 750; }
.schedule-shift-detail-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr)); gap: 12px; }
.schedule-shift-detail-card { display: grid; align-content: start; gap: 13px; min-width: 0; padding: 14px; border: 1px solid #dfebe5; border-radius: 15px; background: rgb(255 255 255 / 92%); box-shadow: 0 5px 16px rgb(27 68 52 / 5%); }
.schedule-shift-detail-heading { display: flex; align-items: center; gap: 11px; }
.schedule-shift-detail-code { display: grid; flex: 0 0 44px; width: 44px; height: 44px; place-items: center; border-radius: 13px; background: linear-gradient(145deg, #367d68, #245848); color: #fff; font-size: 0.9rem; font-weight: 850; letter-spacing: 0.04em; box-shadow: 0 4px 10px rgb(36 88 72 / 20%); }
.schedule-shift-detail-name { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; min-width: 0; }
.schedule-shift-detail-name h3 { margin: 0; color: #263d35; font-size: 1rem; }
.schedule-shift-split-badge { padding: 3px 7px; border-radius: 999px; background: #fff4dc; color: #8a641c; font-size: 0.68rem; font-weight: 750; }
.schedule-shift-hour-groups { display: grid; gap: 9px; }
.schedule-shift-hour-group { display: grid; gap: 6px; padding-top: 9px; border-top: 1px solid #edf2ef; }
.schedule-shift-group-label { color: #677871; font-size: 0.72rem; font-weight: 750; }
.schedule-shift-session-list { display: flex; flex-wrap: wrap; gap: 7px; }
.schedule-shift-time-chip { display: grid; gap: 2px; padding: 7px 9px; border: 1px solid #dfede5; border-radius: 10px; background: #f2f8f4; color: #2f5949; }
.schedule-shift-time-chip small { color: #71847b; font-size: 0.63rem; font-weight: 650; }
.schedule-shift-time-chip strong { font-size: 0.82rem; font-variant-numeric: tabular-nums; white-space: nowrap; }
.schedule-shift-empty { padding: 14px; border: 1px dashed #cbd9d4; border-radius: 10px; color: #65756f; text-align: center; }
.schedule-settings { display: grid; gap: 16px; margin-bottom: 14px; padding: clamp(16px, 2.4vw, 24px); }
.schedule-settings h2, .schedule-settings p { margin: 0; }
.schedule-settings-heading { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.schedule-settings-heading > div { display: grid; gap: 5px; }
.schedule-preset-picker { display: flex; align-items: end; flex-wrap: wrap; gap: 8px; }
.schedule-preset-picker label { display: grid; gap: 5px; color: #52635f; font-size: 0.8rem; font-weight: 600; }
.schedule-preset-picker select { min-width: 150px; }
.schedule-closed-days { display: flex; flex-wrap: wrap; gap: 8px; margin: 0; padding: 12px; border: 1px solid #dfe8e5; border-radius: 12px; }
.schedule-closed-days legend { padding: 0 6px; font-weight: 650; }
.schedule-closed-days .schedule-day-chip { display: inline-flex; align-items: center; gap: 7px; padding: 8px 11px; border: 1px solid #dce5e2; border-radius: 999px; background: #fff; cursor: pointer; transition: background 140ms ease, border-color 140ms ease; }
.schedule-division-colors { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin: 0; padding: 12px; border: 1px solid #dfe8e5; border-radius: 12px; }
.schedule-division-colors legend { padding: 0 6px; font-weight: 650; }
.schedule-division-colors > .schedule-settings-hint { flex-basis: 100%; }
.schedule-division-color { display: inline-flex; align-items: center; gap: 7px; color: #52635f; font-size: 0.82rem; font-weight: 600; }
.schedule-division-color input[type="color"] { box-sizing: border-box; width: 42px; min-height: 34px; padding: 3px; cursor: pointer; }
.schedule-division-color code { color: #65756f; font-size: 0.72rem; }
.schedule-day-chip-selected { border-color: #9dc8b9 !important; background: #edf6f2 !important; color: #264f43; }
.schedule-template-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 350px), 1fr)); gap: 12px; }
.schedule-template-row { display: grid; align-content: start; gap: 14px; min-width: 0; padding: 16px; border: 1px solid #e1e9e9; border-radius: 14px; background: linear-gradient(160deg, #fff, #fbfdfc); box-shadow: 0 2px 8px rgb(22 46 39 / 4%); }
.schedule-template-heading { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.schedule-template-code { display: inline-grid; min-width: 36px; min-height: 32px; place-items: center; padding: 0 10px; border-radius: 9px; background: #e8f2ee; color: #31574e; font-weight: 750; letter-spacing: 0.04em; }
.schedule-template-fields { display: grid; grid-template-columns: minmax(0, 0.7fr) minmax(0, 1.3fr); gap: 10px; }
.schedule-template-row label { display: grid; align-content: start; gap: 6px; min-width: 0; color: #52635f; font-size: 0.8rem; font-weight: 600; }
.schedule-template-row input { box-sizing: border-box; width: 100%; min-width: 0; min-height: 42px; }
.schedule-template-details { border-top: 1px solid #e7eeeb; padding-top: 11px; }
.schedule-template-details summary { color: #31574e; font-size: 0.88rem; font-weight: 650; cursor: pointer; }
.schedule-template-advanced { display: grid; gap: 16px; padding-top: 14px; }
.schedule-variants, .schedule-inventory-mapping, .schedule-session-editor { display: grid; gap: 10px; }
.schedule-settings-hint { font-size: 0.82rem; }
.schedule-advanced-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.schedule-advanced-heading strong, .schedule-inventory-mapping > strong { color: #334842; font-size: 0.86rem; }
.schedule-variant-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; padding: 10px; border: 1px solid #e6eeea; border-radius: 10px; background: #fff; }
.schedule-variant-row input, .schedule-variant-row select, .schedule-session-row input { box-sizing: border-box; width: 100%; min-width: 0; min-height: 38px; }
.schedule-variant-sessions { grid-column: 1 / -1; width: 100%; }
.schedule-session-row { display: grid; grid-template-columns: auto repeat(2, minmax(0, 1fr)) auto; align-items: end; gap: 8px; padding: 10px; border: 1px solid #e6eeea; border-radius: 10px; background: #fff; }
.schedule-session-row > strong { align-self: center; color: #52635f; font-size: 0.82rem; }
.schedule-template-remove { padding: 7px 10px; border: 1px solid #eadbd7; border-radius: 8px; background: #fff; color: #9a5142; cursor: pointer; }
.schedule-template-remove:disabled { opacity: 0.45; cursor: not-allowed; }
.schedule-inventory-area { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; padding: 9px 10px; border: 1px solid #e6eeea; border-radius: 10px; background: #fff; }
.schedule-inventory-area > span { min-width: 76px; color: #52635f; font-size: 0.82rem; font-weight: 650; }
.schedule-inventory-area label { display: inline-flex; align-items: center; gap: 5px; font-size: 0.82rem; font-weight: 500; }
.schedule-settings-empty { padding: 14px; border: 1px dashed #cbd9d4; border-radius: 10px; color: #65756f; text-align: center; }
.schedule-settings .schedule-save-actions { margin-top: 0; }
.schedule-account-error { margin: 0; color: #a33; }
.schedule-upload input { max-width: 100%; }
.schedule-card h2 { margin: 0; }
.schedule-manual-create { display: grid; justify-items: start; gap: 12px; margin-top: 12px; }
.schedule-manual-form { display: grid; width: min(100%, 760px); gap: 14px; padding: 16px; border: 1px solid #dfe8e5; border-radius: 12px; background: #fbfdfc; }
.schedule-manual-heading { display: grid; gap: 5px; }
.schedule-manual-heading p { margin: 0; }
.schedule-manual-dates { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.schedule-manual-dates label { display: grid; gap: 6px; color: #52635f; font-size: 0.82rem; font-weight: 600; }
.schedule-manual-dates input { min-height: 40px; }
.schedule-manual-accounts { display: grid; box-sizing: border-box; width: 100%; min-inline-size: 0; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); align-content: start; gap: 8px; max-height: 230px; overflow: auto; margin: 0; padding: 12px; border: 1px solid #dfe8e5; border-radius: 10px; }
.schedule-manual-accounts legend { padding: 0 6px; font-weight: 650; }
.schedule-manual-accounts > .schedule-account-error, .schedule-manual-accounts > .muted { grid-column: 1 / -1; }
.schedule-manual-account { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 10px; border: 1px solid #e6eeea; border-radius: 8px; background: #fff; cursor: pointer; }
.schedule-manual-account input[type="checkbox"] { flex: 0 0 18px; width: 18px; height: 18px; min-height: 18px; margin: 0; padding: 0; border-radius: 4px; accent-color: #087e72; }
.schedule-manual-account span { min-width: 0; overflow-wrap: anywhere; font-size: 0.82rem; line-height: 1.4; }
.page-section.schedule-page,
.schedule-page > .schedule-card,
.schedule-card > .schedule-table-scroll,
.schedule-table-frame {
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
}
.schedule-card { grid-template-columns: minmax(0, 1fr); }
.schedule-table-frame { width: 100%; overflow-x: auto; }
.schedule-week-picker { display: inline-grid; gap: 5px; margin-bottom: 10px; color: #52635f; font-size: 0.82rem; font-weight: 600; }
.schedule-week-picker select { min-width: min(100%, 320px); }
.schedule-table-scroll { margin-top: 12px; }
.schedule-shift-key { margin: -4px 0 10px; font-size: 12px; }
.schedule-table-frame { overflow: auto; border: 1px solid #e1e9e9; border-radius: 10px; }
.schedule-table { min-width: 910px; table-layout: fixed; }
.schedule-table th, .schedule-table td { min-width: 0; }
.schedule-table tbody td { background-color: var(--schedule-division-color-soft); }
.schedule-table th:first-child, .schedule-table td:first-child { width: 220px; }
.schedule-table th:nth-child(n + 2), .schedule-table td:nth-child(n + 2) { width: 98px; }
.schedule-table th:first-child, .schedule-table td:first-child { position: sticky; left: 0; z-index: 1; background: #fff; }
.schedule-table th:first-child { background: #f5f2eb; z-index: 2; }
.schedule-table select { width: 100%; min-width: 0; padding: 8px 6px; font-size: 12px; }
.schedule-table .schedule-account-select { min-width: 0; }
.schedule-account-picker { position: relative; min-width: 0; }
.schedule-account-picker .schedule-account-select {
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  color: #293d45;
  text-overflow: ellipsis;
}
.schedule-account-picker .schedule-account-select option { color: #293d45; }
.schedule-employee-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.schedule-table .schedule-shift-select {
  appearance: none;
  padding: 8px 0;
  border-color: transparent;
  border-radius: 0;
  background: transparent;
  color: inherit;
  font-weight: 500;
  text-align: center;
  cursor: pointer;
}
.schedule-table .schedule-shift-select:hover { border-color: #cbe8db; border-radius: 6px; }
.schedule-table .schedule-shift-select:focus-visible { outline: 2px solid #6c9b8c; outline-offset: -2px; }
.schedule-save-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.schedule-action-controls { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
.schedule-action-active { border-color: #31574e; background: #e2f0eb; color: #31574e; box-shadow: 0 0 0 2px rgb(49 87 78 / 18%); }
.schedule-action-hint { margin: 0 0 10px; color: #31574e; font-size: 0.92rem; }
.off-shift { background: #fff3ed; color: #994c30; }
.schedule-shift-cell { display: grid; justify-items: center; gap: 5px; }
.schedule-cell-status { max-width: 100%; padding: 1px 4px; border-radius: 4px; font-size: 10px; line-height: 1.3; }
.schedule-cell-swap-status { background: rgb(255 255 255 / 62%); color: #6b5514; }
.schedule-cell-swap-status-accepted { border: 1px solid #d5b941; background: #fff0a8; color: #473b16; font-weight: 700; }
.schedule-cell-leave-status { background: #f2eafb; color: #684790; }
.schedule-action-cell-selectable { cursor: pointer; background: #f2f8f6; box-shadow: inset 0 0 0 2px #6c9b8c; }
.schedule-action-cell-selectable:hover { background: #e2f0eb; }
.schedule-action-cell-selectable:focus-visible { outline: 3px solid #31574e; outline-offset: -3px; }
.swap-request-pending { animation: shift-swap-pending-pulse 1.8s ease-in-out infinite; }
.swap-request-accepted { background: #fff0a8 !important; color: #473b16; animation: shift-swap-accepted 720ms ease-out; }
.schedule-table td.swap-request-accepted { background: #fff0a8 !important; color: #473b16; }
.swap-request-focused { box-shadow: inset 0 0 0 3px #31574e; }
.leave-request-pending { animation: leave-request-pulse 1.8s ease-in-out infinite; }
.leave-request-approved { background: #f3edfa; color: #684790; }
.leave-request-focused { box-shadow: inset 0 0 0 3px #77569a; }
.shift-swap-requests { display: grid; gap: 10px; margin-bottom: 14px; }
.shift-swap-requests h2,
.shift-swap-requests p { margin: 0; }
.shift-swap-request { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; padding-top: 10px; border-top: 1px solid #e3e9e7; }
.leave-request-details { display: grid; gap: 5px; max-width: 700px; }
.leave-request-details p { white-space: pre-wrap; overflow-wrap: anywhere; }
.shift-swap-request-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.shift-swap-dialog-overlay { position: fixed; z-index: 3100; inset: 0; display: grid; place-items: center; padding: 18px; background: rgb(12 20 24 / 65%); }
@media (max-width: 760px) {
  .schedule-card-heading {
    align-items: stretch;
    flex-direction: column;
  }
  .schedule-card-heading > * { min-width: 0; }
  .schedule-card-heading .schedule-week-picker {
    width: 100%;
    min-width: 0;
  }
  .schedule-card-heading .schedule-week-picker select {
    width: 100%;
    min-width: 0;
    max-width: 100%;
  }
  .schedule-template-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .schedule-variant-row { grid-template-columns: minmax(0, 1fr) auto; }
  .schedule-variant-row .schedule-template-remove { justify-self: start; }
  .schedule-session-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .schedule-session-row > strong { grid-column: 1 / -1; }
  .schedule-session-row .schedule-template-remove { justify-self: start; }
  .schedule-manual-dates { grid-template-columns: 1fr; }
}
@media (max-width: 430px) {
  .schedule-template-fields { grid-template-columns: 1fr; }
  .schedule-variant-row { grid-template-columns: 1fr auto; }
  .schedule-session-row { grid-template-columns: 1fr; }
  .schedule-session-row > strong { grid-column: auto; }
}
.shift-swap-dialog { display: grid; width: min(100%, 440px); gap: 14px; padding: 24px; border: 1px solid #e3e9e7; border-radius: 16px; background: #fff; box-shadow: 0 20px 60px rgb(0 0 0 / 30%); }
.swap-dialog-enter-active,
.swap-dialog-leave-active { transition: opacity 200ms ease; }
.swap-dialog-enter-active .shift-swap-dialog,
.swap-dialog-leave-active .shift-swap-dialog { transition: transform 240ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.swap-dialog-enter-from,
.swap-dialog-leave-to { opacity: 0; }
.swap-dialog-enter-from .shift-swap-dialog,
.swap-dialog-leave-to .shift-swap-dialog { transform: translateY(12px) scale(0.97); }
.leave-dialog-enter-active,
.leave-dialog-leave-active { transition: opacity 200ms ease; }
.leave-dialog-enter-active .shift-swap-dialog,
.leave-dialog-leave-active .shift-swap-dialog { transition: transform 240ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.leave-dialog-enter-from,
.leave-dialog-leave-to { opacity: 0; }
.leave-dialog-enter-from .shift-swap-dialog,
.leave-dialog-leave-to .shift-swap-dialog { transform: translateY(12px) scale(0.97); }
.shift-swap-dialog h2,
.shift-swap-dialog p { margin: 0; }
.shift-swap-dialog label { display: grid; gap: 6px; font-weight: 600; }
.shift-swap-dialog select { width: 100%; padding: 10px; border: 1px solid #cbd6d2; border-radius: 8px; font: inherit; }
.shift-swap-dialog textarea { width: 100%; min-height: 110px; padding: 10px; border: 1px solid #cbd6d2; border-radius: 8px; font: inherit; resize: vertical; }
.shift-swap-dialog .notice { margin: 0; }
@media (max-width: 600px) {
  .schedule-table { min-width: 730px; }
  .schedule-table th:first-child, .schedule-table td:first-child { width: 170px; }
  .schedule-table th:nth-child(n + 2), .schedule-table td:nth-child(n + 2) { width: 80px; }
}
@keyframes shift-swap-pending-pulse {
  0%, 100% { box-shadow: inset 0 0 0 1px rgb(213 154 39 / 38%); }
  50% { box-shadow: inset 0 0 0 3px rgb(213 154 39 / 90%); }
}
@keyframes shift-swap-accepted {
  0% { box-shadow: inset 0 0 0 4px #83aa36; background-color: #e6ffc4; }
  100% { box-shadow: inset 0 0 0 0 transparent; background-color: #fff0a8; }
}
@keyframes leave-request-pulse {
  0%, 100% { box-shadow: inset 0 0 0 1px rgb(119 86 154 / 34%); }
  50% { box-shadow: inset 0 0 0 3px rgb(119 86 154 / 88%); }
}
@media (prefers-reduced-motion: reduce) {
  .swap-request-pending,
  .swap-request-accepted,
  .leave-request-pending,
  .swap-dialog-enter-active,
  .swap-dialog-leave-active,
  .swap-dialog-enter-active .shift-swap-dialog,
  .swap-dialog-leave-active .shift-swap-dialog,
  .leave-dialog-enter-active,
  .leave-dialog-leave-active,
  .leave-dialog-enter-active .shift-swap-dialog,
  .leave-dialog-leave-active .shift-swap-dialog {
    animation: none;
    transition: none;
  }
}
.notice-success { background: #eff6f4; color: #31574e; }
.schedule-page { gap: 16px; }
.schedule-page-heading h1 { color: #0f172a; font-size: 28px; font-weight: 750; letter-spacing: -0.04em; }
.schedule-page-heading .muted { color: #64748b; font-size: 13px; }
.schedule-page-toolbar { gap: 8px; }
.schedule-page > .card {
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 8px 22px rgb(15 23 42 / 4%);
}
.schedule-shift-legend { gap: 8px; padding: 14px 16px; }
.schedule-legend-chip {
  min-height: 36px;
  border-color: #e2e8f0;
  border-radius: 10px;
  background: #f8fafc;
  color: #334155;
}
.schedule-legend-chip--1 { border-color: #fde68a; background: #fffbeb; color: #92400e; }
.schedule-legend-chip--2 { border-color: #cbd5e1; background: #f1f5f9; color: #0f172a; }
.schedule-legend-chip--off { border-color: #e2e8f0; background: #f8fafc; color: #64748b; }
.schedule-settings,
.schedule-upload,
.shift-swap-requests,
.schedule-shift-overview { border-color: #e2e8f0; border-radius: 16px; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.schedule-settings h2,
.schedule-card h2,
.shift-swap-requests h2 { color: #0f172a; font-size: 17px; font-weight: 750; }
.schedule-settings-heading .muted,
.schedule-upload .muted { color: #64748b; font-size: 12px; line-height: 1.55; }
.schedule-closed-days,
.schedule-division-colors { border-color: #e2e8f0; border-radius: 12px; background: #f8fafc; }
.schedule-closed-days .schedule-day-chip { border-color: #e2e8f0; background: #fff; }
.schedule-day-chip-selected { border-color: #a7f3d0 !important; background: #ecfdf5 !important; color: #047857; }
.schedule-template-row { border-color: #e2e8f0; border-radius: 14px; background: #fff; box-shadow: 0 4px 14px rgb(15 23 42 / 3%); }
.schedule-template-code { background: #ecfdf5; color: #047857; }
.schedule-template-details { border-color: #e2e8f0; }
.schedule-template-details summary { color: #0f766e; }
.schedule-variant-row,
.schedule-session-row,
.schedule-inventory-area,
.schedule-manual-account { border-color: #e2e8f0; border-radius: 10px; }
.schedule-card { border-radius: 16px; }
.schedule-card-heading { border-color: #e2e8f0; background: #f8fafc; }
.schedule-week-picker { color: #475569; }
.schedule-week-picker select,
.schedule-preset-picker select,
.schedule-template-row input,
.schedule-template-row select,
.schedule-manual-form input,
.schedule-manual-accounts { border-color: #dbe4ea; border-radius: 10px; }
.schedule-table-frame { border-color: #e2e8f0; border-radius: 14px; }
.schedule-table { border-collapse: separate; border-spacing: 0; }
.schedule-table th { background: #f8fafc; color: #475569; }
.schedule-table th:first-child { background: #f8fafc; }
.schedule-table td,
.schedule-table th { border-color: #e2e8f0; }
.schedule-account-picker .schedule-account-select { border-color: #dbe4ea; border-radius: 8px; background: #fff; }
.schedule-action-active { border-color: #059669; background: #ecfdf5; color: #047857; box-shadow: 0 0 0 2px rgb(5 150 105 / 14%); }
.schedule-action-cell-selectable { background: #f0fdf4; box-shadow: inset 0 0 0 2px #34d399; }
.schedule-action-cell-selectable:hover { background: #dcfce7; }
.schedule-action-cell-selectable:focus-visible { outline-color: #059669; }
.schedule-shift-detail-card { border-color: #e2e8f0; border-radius: 14px; background: #fff; box-shadow: 0 5px 16px rgb(15 23 42 / 4%); }
.schedule-shift-detail-code { background: linear-gradient(145deg, #10b981, #047857); }
.schedule-shift-time-chip { border-color: #d1fae5; background: #f0fdf4; color: #166534; }
.schedule-shift-group-label { color: #64748b; }
.shift-swap-request { border-color: #e2e8f0; }
.shift-swap-dialog { border-color: #e2e8f0; border-radius: 18px; box-shadow: 0 24px 70px rgb(15 23 42 / 24%); }
.shift-swap-dialog select,
.shift-swap-dialog textarea { border-color: #dbe4ea; border-radius: 10px; }
@media (max-width: 720px) {
  .schedule-page-heading { align-items: stretch; }
  .schedule-page-toolbar { justify-content: flex-start; }
  .schedule-page-toolbar > button { flex: 1 1 150px; }
  .schedule-shift-legend { padding: 12px; }
}
</style>
