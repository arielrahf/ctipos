<script setup>
import { computed, onMounted, onUnmounted, ref } from "vue";
import { supabase } from "../supabase";
import { isScheduleEmployeeRow } from "../domain/scheduleExcel.js";
import { watchForToast } from "../domain/toast.js";

const props = defineProps({
  user: { type: Object, required: true },
  role: { type: String, required: true },
  isTester: { type: Boolean, required: true }
});

const SHIFT_OPTIONS = [
  ["", "—"],
  ["M", "M - Morning"],
  ["E", "E - Evening"],
  ["MD", "MD - Middle"],
  ["MS", "MS - Morning Split"],
  ["OFF", "OFF"]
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
watchForToast(errorMessage);

const canManage = computed(() => props.role === "admin");
const displayedSchedule = computed(() => pendingSchedule.value || schedule.value);
const employees = computed(() => displayedSchedule.value?.schedule?.employees || []);
const dates = computed(() => scheduleDates(displayedSchedule.value?.week_start));
const isPendingPreview = computed(() => Boolean(pendingSchedule.value));

function normalizeName(value) {
  return String(unwrapCell(value) ?? "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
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
  return new Intl.DateTimeFormat("id-ID", {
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

async function loadSchedule({ discardChanges = false } = {}) {
  if (hasUnsavedChanges.value && !discardChanges) {
    setStatus("Ada perubahan belum disimpan. Simpan atau batalkan sebelum memuat ulang.", "warning");
    return;
  }
  pending.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { data, error } = await supabase
      .from("work_schedules")
      .select("week_start, week_end, schedule, source_file_name")
      .order("week_start", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    schedule.value = data;
    hasUnsavedChanges.value = false;
  } catch (error) {
    console.error("Gagal memuat jadwal:", error);
    errorMessage.value = `Jadwal tidak dapat dimuat: ${scheduleDatabaseError(error)}`;
  } finally {
    pending.value = false;
  }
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

    const allowed = new Set(["", "M", "E", "MD", "MS", "OFF"]);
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
      }, { onConflict: "week_start" });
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
  if (event.detail?.table !== "work_schedules" || saving.value) return;
  if (hasUnsavedChanges.value) {
    setStatus("Jadwal diperbarui di perangkat lain. Simpan atau batalkan perubahan lokal sebelum memuat ulang.", "warning");
    return;
  }
  void loadSchedule();
}

onMounted(() => {
  window.addEventListener("kopinisihub:data-updated", onSharedDataUpdated);
  void Promise.all([loadSchedule(), loadAccounts()]);
});

onUnmounted(() => {
  window.removeEventListener("kopinisihub:data-updated", onSharedDataUpdated);
});
</script>

<template>
  <section class="page-section">
    <div class="section-heading">
      <div>
        <p class="eyebrow">PENJADWALAN TIM</p>
        <h1>Jadwal Shift</h1>
        <p class="muted">Lihat jadwal shift mingguan.</p>
      </div>
      <button
        class="secondary-button"
        type="button"
        :disabled="pending || saving || hasUnsavedChanges || isPendingPreview"
        @click="loadSchedule()"
      >
        Muat ulang
      </button>
    </div>

    <section v-if="canManage" class="card schedule-upload">
      <strong>Unggah jadwal mingguan</strong>
      <p class="muted">Format .xlsx dengan kolom Nama, Divisi, dan tanggal shift Senin sampai Minggu.</p>
      <p class="muted">File hanya dibaca untuk pratinjau. Submit Jadwal Excel mengunggah jadwal; pemetaan akun dan perubahan shift disimpan terpisah.</p>
      <p v-if="accountsError" class="schedule-account-error" role="alert">{{ accountsError }}</p>
      <input type="file" accept=".xlsx" aria-label="Pilih file jadwal Excel" @change="readFile($event.target.files?.[0])" />
    </section>

    <p v-if="statusMessage" class="notice" :class="{ 'notice-success': statusType === 'success' }">{{ statusMessage }}</p>
    <p v-if="hasUnsavedChanges" class="notice" role="status">Ada perubahan jadwal yang belum disimpan.</p>
    <section class="card schedule-card">
      <h2>{{ isPendingPreview ? "Pratinjau Jadwal" : "Jadwal Mingguan" }}</h2>
      <p v-if="canManage && isPendingPreview" class="muted">
        Periksa isi file terlebih dahulu. Setelah disubmit, kamu dapat memasangkan akun berdasarkan Display Name/email dan mengubah shift.
      </p>
      <p v-if="pending" class="muted">Memuat jadwal tersimpan...</p>
      <p v-else-if="!displayedSchedule" class="muted">Belum ada jadwal tersimpan.</p>
      <p v-if="isTester" class="muted">Testing membaca jadwal bersama dari Admin; perubahan data inventory uji tetap lokal.</p>
      <div v-if="displayedSchedule && !pending && dates.length === 7" class="schedule-table-scroll">
        <p class="muted">{{ dateLabel(displayedSchedule.week_start) }} – {{ dateLabel(displayedSchedule.week_end) }}</p>
        <table class="schedule-table">
          <thead>
            <tr><th rowspan="2">{{ canManage ? "Nama / Akun" : "Nama" }}</th><th rowspan="2">Divisi</th><th v-for="(date, index) in dates" :key="`day-${date}`">{{ ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"][index] }}</th></tr>
            <tr><th v-for="date in dates" :key="date">{{ dateLabel(date) }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="(employee, index) in employees" :key="`${employee.name}-${index}`">
              <td>
                <select
                  v-if="canManage && !isPendingPreview"
                  class="schedule-account-select"
                  :value="employee.account_id || ''"
                  :aria-label="`Akun untuk ${employee.name}`"
                  :disabled="saving || !accounts.length"
                  @change="saveEmployeeAccount(index, $event.target.value, $event.target)"
                >
                  <option value="">Nama manual · {{ employee.unlinked_name || employee.name }}</option>
                  <option
                    v-if="employee.account_id && !accounts.some(account => account.id === employee.account_id)"
                    :value="employee.account_id"
                  >
                    {{ employee.name }} · akun tertaut
                  </option>
                  <option v-for="account in accounts" :key="account.id" :value="account.id">
                    {{ accountOptionLabel(account) }}
                  </option>
                </select>
                <span v-else>{{ employee.name }}</span>
              </td>
              <td>{{ employee.division }}</td>
              <td v-for="date in dates" :key="date" :class="{ 'off-shift': employee.shifts?.[date] === 'OFF' }">
                <select
                  v-if="canManage && !isPendingPreview"
                  :value="employee.shifts?.[date] || ''"
                  :aria-label="`Shift ${employee.name} ${date}`"
                  :disabled="new Date(`${date}T00:00:00Z`).getUTCDay() === 0 || saving"
                  @change="saveShift(index, date, $event.target.value)"
                >
                  <option v-for="[value, label] in SHIFT_OPTIONS" :key="`${value}-${label}`" :value="value">{{ label }}</option>
                </select>
                <span v-else>{{ employee.shifts?.[date] || "" }}</span>
              </td>
            </tr>
          </tbody>
        </table>
        <div v-if="canManage && isPendingPreview" class="schedule-save-actions">
          <button class="primary-button" type="button" :disabled="saving" @click="saveSchedule">
            {{ saving ? "Mengirim jadwal..." : "Submit Jadwal Excel" }}
          </button>
        </div>
        <div v-if="canManage && hasUnsavedChanges" class="schedule-save-actions">
          <button class="primary-button" type="button" :disabled="saving" @click="saveAllChanges">
            {{ saving ? "Menyimpan..." : "Simpan Semua Perubahan" }}
          </button>
          <button class="secondary-button" type="button" :disabled="saving || pending" @click="loadSchedule({ discardChanges: true })">
            Batalkan Perubahan
          </button>
        </div>
      </div>
    </section>
  </section>
</template>

<style scoped>
.schedule-upload { display: grid; justify-items: start; gap: 10px; margin-bottom: 14px; }
.schedule-upload p { margin: 0; }
.schedule-account-error { margin: 0; color: #a33; }
.schedule-upload input { max-width: 100%; }
.schedule-card h2 { margin: 0; }
.schedule-table-scroll { overflow: auto; margin-top: 12px; }
.schedule-table { min-width: 1120px; }
.schedule-table th, .schedule-table td { min-width: 105px; }
.schedule-table th:first-child, .schedule-table td:first-child { position: sticky; left: 0; z-index: 1; background: #fff; }
.schedule-table th:first-child { background: #f7faf9; z-index: 2; }
.schedule-table select { min-width: 130px; }
.schedule-table .schedule-account-select { min-width: 250px; }
.schedule-save-actions { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
.off-shift { background: #fff3ed; color: #994c30; }
.notice-success { background: #eff6f4; color: #31574e; }
</style>
