<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { isScheduleEmployeeRow } from "../domain/scheduleExcel.js";
import { findScheduleEmployee, scheduleIdentity } from "../domain/scheduleIdentity.js";
import { getScheduleSwapForCell, isSwappableShiftCode } from "../domain/scheduleSwap.js";
import { watchForToast } from "../domain/toast.js";
import { SHIFT_HOURS_DESCRIPTION } from "../../../supabase/functions/_shared/shiftSchedule.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  isTester: { type: Boolean, required: true },
  swapRequestId: { type: String, default: "" },
  leaveRequestId: { type: String, default: "" }
});
const emit = defineEmits(["swap-request-focused", "leave-request-focused"]);

const SHIFT_OPTIONS = [
  ["", "—"],
  ["M", "M - Morning"],
  ["E", "E - Evening"],
  ["MD", "MD - Middle"],
  ["MS", "MS - Morning Split"],
  ["OFF", "OFF"],
  ["IZIN", "IZIN - Izin"]
];
const schedule = ref(null);
const pendingSchedule = ref(null);
const accounts = ref([]);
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
watchForToast(errorMessage);

const canManage = computed(() => ["admin", "superadmin"].includes(props.role));
const displayedSchedule = computed(() => pendingSchedule.value || schedule.value);
const employees = computed(() => displayedSchedule.value?.schedule?.employees || []);
const dates = computed(() => scheduleDates(displayedSchedule.value?.week_start));
const isPendingPreview = computed(() => Boolean(pendingSchedule.value));
const canUseShiftActions = computed(() =>
  !canManage.value && !pending.value && !isPendingPreview.value && Boolean(currentEmployee.value)
);
const roleDivision = computed(() => ({
  waiter: "server",
  barista: "barista",
  kitchen: "kitchen"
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

function hasPendingSwapFor(userId, date) {
  const accountId = String(userId || "");
  return swapRequests.value.some(request =>
    request.status === "pending" &&
    request.shift_date === date &&
    (request.requester_id === accountId || request.recipient_id === accountId)
  );
}

function hasAvailableSwapCandidate(date) {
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
      setStatus("Pilih sel shift kerja kamu; shift OFF atau sel kosong tidak dapat dipilih.");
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

function dateLabel(date) {
  return new Intl.DateTimeFormat(language.value === "en" ? "en-US" : "id-ID", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC"
  }).format(new Date(`${date}T00:00:00Z`));
}

function setStatus(message, type = "warning") {
  statusMessage.value = message;
  statusType.value = type;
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
    schedule.value = data;
    selectedWeekStart.value = data?.week_start || targetWeekStart;
    hasUnsavedChanges.value = false;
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
    setStatus("Pengajuan izin berhasil dikirim dan menunggu persetujuan Admin.", "success");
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
    errorMessage.value = `Permintaan tukar shift gagal diajukan: ${error.message || "Kesalahan tidak diketahui."}`;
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
      }));
  } catch (error) {
    console.error("Gagal memuat akun untuk pemetaan jadwal:", error);
    accountsError.value = `Daftar akun tidak dapat dimuat: ${error.message || "Kesalahan tidak diketahui."}`;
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
  if (hasUnsavedChanges.value) {
    errorMessage.value = "Simpan atau batalkan perubahan jadwal sebelum mengunggah file baru.";
    return;
  }
  pendingSchedule.value = null;
  if (!canManage.value) {
    errorMessage.value = "Hanya Admin yang dapat mengunggah jadwal.";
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

    const allowed = new Set(["", "M", "E", "MD", "MS", "OFF", "IZIN"]);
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
          if (!allowed.has(code)) throw new Error(`Kode shift "${code}" untuk ${name} tidak dikenali.`);
          if (new Date(`${weekDates[index]}T00:00:00Z`).getUTCDay() === 0) {
            if (code && code !== "OFF") throw new Error(`Hari Minggu harus OFF (${name}).`);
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
  const employee = employees.value[employeeIndex];
  if (!employee) {
    errorMessage.value = "Data pegawai tidak valid.";
    return;
  }
  if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) {
    errorMessage.value = "Hari Minggu tetap OFF dan tidak dapat diubah.";
    return;
  }
  const nextCode = String(code || "").toUpperCase();
  if (!SHIFT_OPTIONS.some(([value]) => value === nextCode)) {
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

async function saveAllChanges() {
  if (!hasUnsavedChanges.value || !schedule.value || !canManage.value || saving.value) return;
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
  if (event.detail?.table !== "work_schedules" || saving.value) return;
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

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="page-section">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("PENJADWALAN TIM") }}</p>
        <h1>{{ translate("Jadwal Shift") }}</h1>
        <p class="muted">{{ translate("Lihat jadwal shift mingguan.") }}</p>
        <p class="muted shift-hours-description">{{ SHIFT_HOURS_DESCRIPTION }}</p>
      </div>
      <button
        class="secondary-button"
        type="button"
        :disabled="pending || saving || hasUnsavedChanges || isPendingPreview"
        @click="loadSchedule()"
      >
        {{ translate("Muat ulang") }}
      </button>
    </div>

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
        {{ dateLabel(request.leave_date) }} · {{ translate("Menunggu persetujuan Admin.") }}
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
      <h2>{{ translate(isPendingPreview ? "Pratinjau Jadwal" : "Jadwal Mingguan") }}</h2>
      <p v-if="canManage && isPendingPreview" class="muted">
        {{ translate("Periksa isi file terlebih dahulu. Setelah disubmit, kamu dapat memasangkan akun berdasarkan Display Name/email dan mengubah shift.") }}
      </p>
      <p v-if="pending" class="muted">{{ translate("Memuat jadwal tersimpan...") }}</p>
      <p v-else-if="!displayedSchedule" class="muted">{{ translate("Belum ada jadwal tersimpan.") }}</p>
      <p v-if="isTester" class="muted">{{ translate("Testing membaca jadwal bersama dari Admin; perubahan data inventory uji tetap lokal.") }}</p>
      <div v-if="displayedSchedule && !pending && dates.length === 7" class="schedule-table-scroll">
        <p class="muted">{{ dateLabel(displayedSchedule.week_start) }} – {{ dateLabel(displayedSchedule.week_end) }}</p>
        <p v-if="canManage" id="schedule-shift-key" class="muted schedule-shift-key">
          {{ translate("Ubah shift langsung di sel tanggal. Kode: M (Morning), E (Evening), MD (Middle), MS (Morning Split), OFF, IZIN.") }}
        </p>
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
              <tr><th rowspan="2">{{ translate(canManage ? "Nama / Akun" : "Nama") }}</th><th rowspan="2">{{ translate("Divisi") }}</th><th v-for="(date, index) in dates" :key="`day-${date}`">{{ translate(["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"][index]) }}</th></tr>
              <tr><th v-for="date in dates" :key="date">{{ dateLabel(date) }}</th></tr>
            </thead>
            <tbody>
              <tr v-for="(employee, index) in employees" :key="`${employee.name}-${index}`">
                <td>
                  <div v-if="canManage && !isPendingPreview" class="schedule-account-picker">
                    <span class="schedule-account-display">{{ selectedAccountDisplayName(employee) }}</span>
                    <select
                      class="schedule-account-select"
                      :value="employee.account_id || ''"
                      :aria-label="`${translate('Akun untuk')} ${employee.name}`"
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
                </td>
                <td>{{ employee.division }}</td>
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
                      :title="translate(SHIFT_OPTIONS.find(([value]) => value === employee.shifts?.[date])?.[1] || 'Belum ada shift')"
                      :disabled="new Date(`${date}T00:00:00Z`).getUTCDay() === 0 || saving"
                      @change="saveShift(index, date, $event.target.value)"
                    >
                      <option v-for="[value, label] in SHIFT_OPTIONS" :key="`${value}-${label}`" :value="value">{{ value || "—" }}</option>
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
        <div v-if="canManage && isPendingPreview" class="schedule-save-actions">
          <button class="primary-button" type="button" :disabled="saving" @click="saveSchedule">
            {{ saving ? translate("Mengirim jadwal...") : translate("Submit Jadwal Excel") }}
          </button>
        </div>
        <div v-if="canManage && hasUnsavedChanges" class="schedule-save-actions">
          <button class="primary-button" type="button" :disabled="saving" @click="saveAllChanges">
            {{ saving ? translate("Menyimpan...") : translate("Simpan Semua Perubahan") }}
          </button>
          <button class="secondary-button" type="button" :disabled="saving || pending" @click="loadSchedule({ discardChanges: true })">
            {{ translate("Batalkan Perubahan") }}
          </button>
        </div>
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
.schedule-upload { display: grid; justify-items: start; gap: 10px; margin-bottom: 14px; }
.schedule-upload p { margin: 0; }
.schedule-account-error { margin: 0; color: #a33; }
.schedule-upload input { max-width: 100%; }
.schedule-card h2 { margin: 0; }
.schedule-table-scroll { margin-top: 12px; }
.schedule-shift-key { margin: -4px 0 10px; font-size: 12px; }
.schedule-table-frame { overflow: auto; border: 1px solid #e1e9e9; border-radius: 10px; }
.schedule-table { min-width: 965px; table-layout: fixed; }
.schedule-table th, .schedule-table td { min-width: 0; }
.schedule-table th:first-child, .schedule-table td:first-child { width: 230px; }
.schedule-table th:nth-child(2), .schedule-table td:nth-child(2) { width: 78px; }
.schedule-table th:nth-child(n + 3), .schedule-table td:nth-child(n + 3) { width: 94px; }
.schedule-table th:first-child, .schedule-table td:first-child { position: sticky; left: 0; z-index: 1; background: #fff; }
.schedule-table th:first-child { background: #f7faf9; z-index: 2; }
.schedule-table select { width: 100%; min-width: 0; padding: 8px 6px; font-size: 12px; }
.schedule-table .schedule-account-select { min-width: 0; }
.schedule-account-picker { position: relative; min-width: 0; }
.schedule-account-display {
  position: absolute;
  z-index: 1;
  top: 50%;
  right: 24px;
  left: 8px;
  overflow: hidden;
  color: #293d45;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
  transform: translateY(-50%);
}
.schedule-account-picker .schedule-account-select { color: transparent; }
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
  .schedule-table th:first-child, .schedule-table td:first-child { width: 136px; }
  .schedule-table th:nth-child(2), .schedule-table td:nth-child(2) { width: 62px; }
  .schedule-table th:nth-child(n + 3), .schedule-table td:nth-child(n + 3) { width: 76px; }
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
</style>
