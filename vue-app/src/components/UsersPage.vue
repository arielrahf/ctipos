<script setup>
import { computed, onMounted, ref } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { ACCOUNT_ROLES, getAccountRoleOptions } from "../domain/accountRoles.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";

const props = defineProps({
  user: { type: Object, required: true }
});
const emit = defineEmits(["logout"]);
const canManageAccounts = computed(() =>
  ["admin", "superadmin"].includes(String(props.user.app_metadata?.role || "").toLowerCase())
);
const canManageSuperadmin = computed(() =>
  String(props.user.app_metadata?.role || "").toLowerCase() === "superadmin"
);
const accountRoleOptions = computed(() => getAccountRoleOptions({
  isSuperadmin: canManageSuperadmin.value,
  currentRole: accountForm.value.role
}));
const testingRoleManagedBySuperadmin = computed(() =>
  !canManageSuperadmin.value && accountForm.value.role === "tester"
);
const users = ref([]);
const pending = ref(false);
const savingUserId = ref("");
const errorMessage = ref("");
watchForToast(errorMessage);
const statusMessage = ref("");
const accountDialogOpen = ref(false);
const accountDialogMode = ref("create");
const accountForm = ref(createEmptyAccountForm());
const editingAccount = ref(null);

function createEmptyAccountForm() {
  return {
    userId: "",
    email: "",
    phone: "",
    displayName: "",
    role: "waiter",
    status: "active",
    password: ""
  };
}

async function errorMessageFromFunction(error) {
  const response = error?.context;
  if (response && typeof response.clone === "function") {
    const body = await response.clone().text();
    if (body) {
      try {
        const parsed = JSON.parse(body);
        if (typeof parsed.error === "string") return parsed.error;
      } catch {
        return body;
      }
    }
  }
  return error?.message || "Permintaan gagal.";
}

async function loadUsers() {
  pending.value = true;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: { action: "list_users" }
    });
    if (error) throw new Error(await errorMessageFromFunction(error));
    if (!Array.isArray(data?.users)) {
      throw new Error(data?.error || "Respons daftar akun tidak valid.");
    }
    users.value = canManageSuperadmin.value
      ? data.users
      : data.users.filter(account => String(account.role || "").toLowerCase() !== "superadmin");
    if (!users.value.length) statusMessage.value = "Belum ada akun.";
  } catch (error) {
    console.error("Gagal memuat akun:", error);
    errorMessage.value = `Daftar akun gagal dimuat: ${error.message}`;
  } finally {
    pending.value = false;
  }
}

function openCreateAccount() {
  accountDialogMode.value = "create";
  editingAccount.value = null;
  accountForm.value = createEmptyAccountForm();
  errorMessage.value = "";
  statusMessage.value = "";
  accountDialogOpen.value = true;
}

function openEditAccount(account) {
  accountDialogMode.value = "edit";
  editingAccount.value = account;
  accountForm.value = {
    userId: account.id,
    email: account.email || "",
    phone: account.phone || "",
    displayName: account.display_name || "",
    role: account.role,
    status: account.status || "active",
    password: ""
  };
  errorMessage.value = "";
  statusMessage.value = "";
  accountDialogOpen.value = true;
}

function closeAccountDialog() {
  if (savingUserId.value) return;
  accountDialogOpen.value = false;
  accountForm.value.password = "";
  errorMessage.value = "";
}

async function saveAccount() {
  const form = accountForm.value;
  const email = form.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errorMessage.value = "Masukkan alamat email yang valid.";
    return;
  }
  if (!ACCOUNT_ROLES.some(role => role.value === form.role)) {
    errorMessage.value = "Role yang dipilih tidak dikenali.";
    return;
  }
  if (accountDialogMode.value === "edit" && !["active", "inactive"].includes(form.status)) {
    errorMessage.value = "Status akun tidak dikenali.";
    return;
  }
  if ((accountDialogMode.value === "create" || form.password) && form.password.length < 6) {
    errorMessage.value = "Password minimal 6 karakter.";
    return;
  }

  const target = editingAccount.value;
  const roleChanged = Boolean(target && target.role !== form.role);
  const accountStatusChanged = Boolean(target && target.status !== form.status);
  if (roleChanged) {
    const confirmed = await requestConfirmation(`${translate("Ubah role")} ${email} ${translate("menjadi")} ${form.role}?`, {
      confirmLabel: translate("Ubah role")
    });
    if (!confirmed) return;
  }
  if (accountStatusChanged) {
    const confirmed = await requestConfirmation(
      `${translate(form.status === "inactive" ? "Nonaktifkan akun" : "Aktifkan akun")} ${email}?`,
      {
        confirmLabel: translate(form.status === "inactive" ? "Nonaktifkan" : "Aktifkan"),
        tone: form.status === "inactive" ? "danger" : "default"
      }
    );
    if (!confirmed) return;
  }

  const isCreating = accountDialogMode.value === "create";
  savingUserId.value = form.userId || "new-account";
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: {
        action: isCreating ? "create_user" : "update_user",
        ...(isCreating ? {} : { userId: form.userId }),
        email,
        phone: form.phone.trim(),
        displayName: form.displayName.trim(),
        role: form.role,
        ...(!isCreating ? { status: form.status } : {}),
        password: form.password
      }
    });
    if (error) throw new Error(await errorMessageFromFunction(error));
    if (!data?.success) throw new Error(data?.error || translate("Gagal menyimpan akun."));

    if (isCreating) {
      users.value = [data.user, ...users.value];
      statusMessage.value = `${translate("Akun berhasil dibuat:")} ${email}`;
    } else {
      users.value = users.value.map(user =>
        user.id === form.userId
          ? {
            ...user,
            email,
            phone: form.phone.trim(),
            display_name: form.displayName.trim(),
            role: form.role,
            status: form.status
          }
          : user
      );
      statusMessage.value = `${translate("Perubahan akun berhasil disimpan:")} ${email}`;
    }

    accountDialogOpen.value = false;
    accountForm.value.password = "";

    if (target?.id === props.user.id && roleChanged) {
      statusMessage.value = translate("Role akun diperbarui. Sesi akan diakhiri agar akses baru diterapkan.");
      const { error: logoutError } = await supabase.auth.signOut();
      if (logoutError) throw logoutError;
      emit("logout");
    }
  } catch (error) {
    console.error("Gagal menyimpan akun:", error);
    errorMessage.value = `${translate("Akun gagal disimpan:")} ${error.message}`;
  } finally {
    savingUserId.value = "";
  }
}

async function toggleAccountStatus(account) {
  const nextStatus = account.status === "active" ? "inactive" : "active";
  const confirmationMessage = nextStatus === "inactive"
    ? `${translate("Nonaktifkan akun")} ${account.email}? ${translate("Akun tidak dapat login selama nonaktif. Data inventory tetap tersimpan.")}`
    : `${translate("Aktifkan akun")} ${account.email}?`;
  const confirmed = await requestConfirmation(confirmationMessage, {
    confirmLabel: translate(nextStatus === "inactive" ? "Nonaktifkan" : "Aktifkan"),
    tone: nextStatus === "inactive" ? "danger" : "default"
  });
  if (!confirmed) return;

  savingUserId.value = account.id;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: { action: "set_user_status", userId: account.id, status: nextStatus }
    });
    if (error) throw new Error(await errorMessageFromFunction(error));
    if (!data?.success) throw new Error(data?.error || translate("Gagal mengubah status akun."));
    users.value = users.value.map(user =>
      user.id === account.id ? { ...user, status: nextStatus } : user
    );
    statusMessage.value = `${translate(nextStatus === "active" ? "Akun diaktifkan:" : "Akun dinonaktifkan:")} ${account.email}`;
  } catch (error) {
    console.error("Gagal mengubah status akun:", error);
    errorMessage.value = `${translate("Status akun gagal diubah:")} ${error.message}`;
  } finally {
    savingUserId.value = "";
  }
}

async function deleteAccount() {
  const account = editingAccount.value;
  if (!account || account.id === props.user.id) return;
  const confirmed = await requestConfirmation(
    `${translate("Yakin hapus akun ini secara permanen?")} ${account.email}. ${translate("Penghapusan permanen tidak bisa dibatalkan. Inventory harian tetap tersimpan, tetapi absensi, pengajuan shift, dan catatan shift Kasir akun ini dapat ikut terhapus.")}`,
    {
      confirmLabel: translate("Hapus permanen"),
      tone: "danger"
    }
  );
  if (!confirmed) return;

  savingUserId.value = account.id;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: { action: "delete_user", userId: account.id }
    });
    if (error) throw new Error(await errorMessageFromFunction(error));
    if (!data?.success) throw new Error(data?.error || translate("Gagal menghapus akun secara permanen."));
    users.value = users.value.filter(user => user.id !== account.id);
    accountDialogOpen.value = false;
    accountForm.value.password = "";
    editingAccount.value = null;
    statusMessage.value = `${translate("Akun dihapus permanen:")} ${account.email}`;
  } catch (error) {
    console.error("Gagal menghapus akun secara permanen:", error);
    errorMessage.value = `${translate("Akun gagal dihapus:")} ${error.message}`;
  } finally {
    savingUserId.value = "";
  }
}

onMounted(loadUsers);
</script>

<template>
  <section class="page-section users-page">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("AKSES TIM") }}</p>
        <h1>{{ translate("Kelola Akun") }}</h1>
        <p class="muted">{{ translate("Tambah akun baru atau edit detail akun yang sudah terdaftar.") }}</p>
      </div>
      <div class="users-heading-actions">
        <button class="secondary-button" type="button" :disabled="pending || Boolean(savingUserId)" @click="loadUsers">
          {{ translate("Muat ulang") }}
        </button>
        <button class="primary-button" type="button" :disabled="pending || Boolean(savingUserId)" @click="openCreateAccount">
          {{ translate("Tambah akun") }}
        </button>
      </div>
    </div>

    <p v-if="statusMessage" class="notice">{{ translate(statusMessage) }}</p>
    <p v-if="errorMessage && !accountDialogOpen" class="notice notice-error" role="alert">{{ translate(errorMessage) }}</p>
    <section class="card">
      <p v-if="pending" class="muted">{{ translate("Memuat daftar akun...") }}</p>
      <div v-else-if="users.length" class="table-scroll">
        <table class="users-table">
          <thead>
            <tr><th>Email</th><th>Display Name</th><th>{{ translate("Dibuat") }}</th><th>{{ translate("Status") }}</th><th>{{ translate("Aksi") }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="account in users" :key="account.id">
              <td>{{ account.email }}</td>
              <td>{{ account.display_name || translate("Belum diatur") }}</td>
              <td>{{ account.created_at ? new Date(account.created_at).toLocaleDateString(language === "en" ? "en-US" : "id-ID") : "—" }}</td>
              <td>
                <button
                  class="users-status-badge"
                  :class="account.status === 'inactive' ? 'is-inactive' : 'is-active'"
                  type="button"
                  :disabled="Boolean(savingUserId) || account.id === props.user.id"
                  :aria-label="`${translate('Ubah status akun')} ${account.email}`"
                  @click="toggleAccountStatus(account)"
                >
                  {{ translate(account.status === "inactive" ? "Nonaktif" : "Aktif") }}
                </button>
              </td>
              <td>
                <button
                  class="secondary-button"
                  type="button"
                  :disabled="Boolean(savingUserId)"
                  @click="openEditAccount(account)"
                >
                  {{ translate("Edit") }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="!errorMessage" class="muted">{{ translate("Belum ada akun.") }}</p>
    </section>

    <Teleport to="body">
      <Transition name="users-popup">
        <div v-if="accountDialogOpen" class="users-dialog-backdrop" @click.self="closeAccountDialog">
          <section class="users-dialog" role="dialog" aria-modal="true" aria-labelledby="users-dialog-title">
            <header class="users-dialog-heading">
              <div>
                <p class="eyebrow">{{ translate("AKSES TIM") }}</p>
                <h2 id="users-dialog-title">
                  {{ translate(accountDialogMode === "create" ? "Tambah akun" : "Edit akun") }}
                </h2>
              </div>
              <button
                class="users-dialog-close"
                type="button"
                :aria-label="translate('Tutup')"
                :disabled="Boolean(savingUserId)"
                @click="closeAccountDialog"
              >×</button>
            </header>
            <p v-if="errorMessage" class="notice notice-error" role="alert">{{ translate(errorMessage) }}</p>
            <form class="users-account-form" @submit.prevent="saveAccount">
              <label>
                <span>{{ translate("Email") }}</span>
                <input
                  v-model="accountForm.email"
                  type="email"
                  autocomplete="email"
                  maxlength="254"
                  required
                  :disabled="Boolean(savingUserId)"
                />
              </label>
              <label>
                <span>{{ translate("Nomor telepon") }}</span>
                <input
                  v-model="accountForm.phone"
                  type="tel"
                  autocomplete="tel"
                  maxlength="40"
                  :disabled="Boolean(savingUserId)"
                />
              </label>
              <label>
                <span>{{ translate("Display Name") }}</span>
                <input
                  v-model="accountForm.displayName"
                  type="text"
                  autocomplete="name"
                  maxlength="100"
                  :disabled="Boolean(savingUserId)"
                />
              </label>
              <label>
                <span>{{ translate("Role") }}</span>
                <select
                  v-if="!testingRoleManagedBySuperadmin"
                  v-model="accountForm.role"
                  :disabled="Boolean(savingUserId) || !canManageAccounts"
                >
                  <option
                    v-for="role in accountRoleOptions"
                    :key="role.value"
                    :value="role.value"
                  >
                    {{ role.label }}
                  </option>
                </select>
                <small v-else class="muted">{{ translate("Perubahan role ini tidak tersedia untuk akun saat ini.") }}</small>
              </label>
              <label v-if="accountDialogMode === 'edit'">
                <span>{{ translate("Status") }}</span>
                <select
                  v-model="accountForm.status"
                  :disabled="Boolean(savingUserId) || editingAccount?.id === props.user.id"
                >
                  <option value="active">{{ translate("Aktif") }}</option>
                  <option value="inactive">{{ translate("Nonaktif") }}</option>
                </select>
                <small class="muted">
                  {{ translate("Akun nonaktif tidak bisa login sampai diaktifkan kembali.") }}
                </small>
              </label>
              <label>
                <span>{{ translate(accountDialogMode === "create" ? "Password" : "Password baru (opsional)") }}</span>
                <input
                  v-model="accountForm.password"
                  type="password"
                  autocomplete="new-password"
                  minlength="6"
                  :required="accountDialogMode === 'create'"
                  :placeholder="translate(accountDialogMode === 'create' ? 'Minimal 6 karakter' : 'Kosongkan jika tidak diubah')"
                  :disabled="Boolean(savingUserId)"
                />
                <small v-if="accountDialogMode === 'edit'" class="muted">
                  {{ translate("Password saat ini tidak dapat dilihat. Isi hanya jika ingin menggantinya.") }}
                </small>
              </label>
              <footer class="users-dialog-actions">
                <button
                  v-if="accountDialogMode === 'edit'"
                  class="users-delete-account"
                  type="button"
                  :disabled="Boolean(savingUserId) || editingAccount?.id === props.user.id"
                  @click="deleteAccount"
                >
                  {{ translate("Hapus permanen") }}
                </button>
                <button class="secondary-button" type="button" :disabled="Boolean(savingUserId)" @click="closeAccountDialog">
                  {{ translate("Batal") }}
                </button>
                <button class="primary-button" type="submit" :disabled="Boolean(savingUserId)">
                  {{ savingUserId
                    ? translate("Menyimpan...")
                    : translate(accountDialogMode === "create" ? "Buat akun" : "Simpan") }}
                </button>
              </footer>
            </form>
          </section>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<style scoped>
.users-page > .section-heading { align-items: flex-end; }
.users-page > .section-heading h1 { color: #0f172a; font-size: clamp(24px, 3vw, 30px); letter-spacing: -.045em; }
.users-page > .section-heading .eyebrow { color: #047857; font-size: 11px; letter-spacing: .13em; }
.users-page > .card { overflow: hidden; padding: 0; border: 1px solid #e2e8f0; border-radius: 16px; background: #fff; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.users-page .users-table th { padding: 12px; background: #f8fafc; color: #64748b; font-size: 10px; font-weight: 750; letter-spacing: .06em; text-transform: uppercase; }
.users-page .users-table td { padding: 12px; border-color: #f1f5f9; }
.users-table { min-width: 720px; }
.users-status-badge { min-width: 86px; padding: 6px 12px; border: 1px solid transparent; border-radius: 999px; cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; }
.users-status-badge.is-active { border-color: #b7e4c7; background: #e7f7ec; color: #176b38; }
.users-status-badge.is-inactive { border-color: #f3b8b8; background: #fdeaea; color: #a52c2c; }
.users-status-badge:disabled { cursor: default; opacity: .8; }
.users-heading-actions { display: flex; flex-wrap: wrap; gap: 8px; }
.users-dialog-backdrop { position: fixed; z-index: 1000; inset: 0; display: grid; place-items: center; padding: 18px; background: rgba(15, 23, 42, .48); }
.users-dialog { width: min(100%, 520px); max-height: min(90vh, 760px); overflow-y: auto; padding: 22px; border: 1px solid var(--border-color, #dce5e2); border-radius: 16px; background: var(--surface, #fff); box-shadow: 0 20px 60px rgba(0, 0, 0, .22); }
.users-dialog-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.users-dialog-heading h2 { margin: 0; }
.users-dialog-heading .eyebrow { margin: 0 0 5px; }
.users-dialog-close { width: 36px; height: 36px; border: 1px solid var(--border-color, #dce5e2); border-radius: 9px; background: var(--surface, #fff); color: inherit; cursor: pointer; font-size: 22px; line-height: 1; }
.users-account-form { display: grid; gap: 14px; }
.users-account-form label { display: grid; gap: 6px; font-weight: 600; }
.users-account-form input, .users-account-form select { box-sizing: border-box; width: 100%; min-height: 42px; padding: 9px 11px; border: 1px solid var(--border-color, #dce5e2); border-radius: 9px; background: var(--surface, #fff); color: inherit; font: inherit; }
.users-account-form label small { font-weight: 400; }
.users-dialog-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding-top: 4px; }
.users-delete-account { margin-right: auto; padding: 9px 12px; border: 1px solid #e6b7b7; border-radius: 9px; background: #fff2f2; color: #a52c2c; cursor: pointer; font: inherit; font-weight: 700; }
.users-delete-account:disabled { cursor: not-allowed; opacity: .55; }
.users-popup-enter-active, .users-popup-leave-active { transition: opacity .18s ease; }
.users-popup-enter-active .users-dialog, .users-popup-leave-active .users-dialog { transition: opacity .2s ease, transform .24s cubic-bezier(.2, .8, .2, 1); }
.users-popup-enter-from, .users-popup-leave-to { opacity: 0; }
.users-popup-enter-from .users-dialog, .users-popup-leave-to .users-dialog { opacity: 0; transform: translateY(12px) scale(.97); }
@media (max-width: 560px) {
  .users-dialog { padding: 18px; }
  .users-heading-actions { width: 100%; }
}
@media (prefers-reduced-motion: reduce) {
  .users-popup-enter-active, .users-popup-leave-active,
  .users-popup-enter-active .users-dialog, .users-popup-leave-active .users-dialog {
    transition-duration: .01ms;
  }
}
</style>
