<script setup>
import { computed, onMounted, ref } from "vue";
import { supabase } from "../supabase";
import { language, translate } from "../domain/language.js";
import { requestConfirmation } from "../domain/confirmation.js";
import { watchForToast } from "../domain/toast.js";

const props = defineProps({
  user: { type: Object, required: true }
});
const emit = defineEmits(["logout"]);
const canManageSuperadmin = computed(() =>
  String(props.user.app_metadata?.role || "").toLowerCase() === "superadmin"
);
const roles = [
  { value: "waiter", label: "Waiter" },
  { value: "kitchen", label: "Kitchen" },
  { value: "barista", label: "Barista" },
  { value: "tester", label: "Testing" },
  { value: "Kasir", label: "Kasir" },
  { value: "admin", label: "Admin" },
  { value: "superadmin", label: "Superadmin" }
];
const users = ref([]);
const selectedRoles = ref({});
const pending = ref(false);
const savingUserId = ref("");
const errorMessage = ref("");
watchForToast(errorMessage);
const statusMessage = ref("");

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
    users.value = data.users;
    selectedRoles.value = Object.fromEntries(data.users.map(user => [user.id, user.role]));
    if (!data.users.length) statusMessage.value = "Belum ada akun.";
  } catch (error) {
    console.error("Gagal memuat akun:", error);
    errorMessage.value = `Daftar akun gagal dimuat: ${error.message}`;
  } finally {
    pending.value = false;
  }
}

async function saveRole(account) {
  const nextRole = selectedRoles.value[account.id];
  if (!roles.some(role => role.value === nextRole)) {
    errorMessage.value = "Role yang dipilih tidak dikenali.";
    return;
  }
  if (nextRole === account.role) return;
  const confirmed = await requestConfirmation(`${translate("Ubah role")} ${account.email} ${translate("menjadi")} ${nextRole}?`, {
    confirmLabel: translate("Ubah role")
  });
  if (!confirmed) return;

  savingUserId.value = account.id;
  errorMessage.value = "";
  statusMessage.value = "";
  try {
    const { data, error } = await supabase.functions.invoke("manage-users", {
      body: { action: "set_role", userId: account.id, role: nextRole }
    });
    if (error) throw new Error(await errorMessageFromFunction(error));
    if (!data?.success) throw new Error(data?.error || "Gagal mengubah role.");

    if (account.id === props.user.id) {
      statusMessage.value = "Role akun diperbarui. Sesi akan diakhiri agar akses baru diterapkan.";
      const { error: logoutError } = await supabase.auth.signOut();
      if (logoutError) throw logoutError;
      emit("logout");
      return;
    }

    statusMessage.value = `Role ${account.email} diperbarui. Pengguna tersebut perlu login ulang.`;
    users.value = users.value.map(user =>
      user.id === account.id ? { ...user, role: nextRole } : user
    );
    selectedRoles.value = { ...selectedRoles.value, [account.id]: nextRole };
  } catch (error) {
    console.error("Gagal mengubah role akun:", error);
    errorMessage.value = `Role gagal disimpan: ${error.message}`;
    selectedRoles.value[account.id] = account.role;
  } finally {
    savingUserId.value = "";
  }
}

onMounted(loadUsers);
</script>

<template>
  <section class="page-section">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("AKSES TIM") }}</p>
        <h1>{{ translate("Kelola akun") }}</h1>
        <p class="muted">{{ translate("Ubah role akun yang sudah terdaftar.") }}</p>
      </div>
      <button class="secondary-button" type="button" :disabled="pending" @click="loadUsers">
        {{ translate("Muat ulang") }}
      </button>
    </div>

    <p v-if="statusMessage" class="notice">{{ statusMessage }}</p>
    <section class="card">
      <p v-if="pending" class="muted">{{ translate("Memuat daftar akun...") }}</p>
      <div v-else-if="users.length" class="table-scroll">
        <table class="users-table">
          <thead>
            <tr><th>Email</th><th>Display Name</th><th>{{ translate("Dibuat") }}</th><th>Role</th><th>{{ translate("Aksi") }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="account in users" :key="account.id">
              <td>{{ account.email }}</td>
              <td>{{ account.display_name || translate("Belum diatur") }}</td>
              <td>{{ account.created_at ? new Date(account.created_at).toLocaleDateString(language === "en" ? "en-US" : "id-ID") : "—" }}</td>
              <td>
                <select
                  v-model="selectedRoles[account.id]"
                  :aria-label="`${translate('Role')} ${account.email}`"
                  :disabled="savingUserId === account.id || (account.role === 'superadmin' && !canManageSuperadmin)"
                >
                  <option
                    v-for="role in roles.filter(item =>
                      item.value !== 'superadmin' || canManageSuperadmin || account.role === 'superadmin'
                    )"
                    :key="role.value"
                    :value="role.value"
                    :disabled="role.value === 'superadmin' && !canManageSuperadmin"
                  >
                    {{ role.label }}
                  </option>
                </select>
              </td>
              <td>
                <button
                  class="secondary-button"
                  type="button"
                  :disabled="savingUserId === account.id || (account.role === 'superadmin' && !canManageSuperadmin) || selectedRoles[account.id] === account.role"
                  @click="saveRole(account)"
                >
                  {{ savingUserId === account.id ? translate("Menyimpan...") : translate("Simpan") }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="!errorMessage" class="muted">{{ translate("Belum ada akun.") }}</p>
    </section>
  </section>
</template>

<style scoped>
.users-table { min-width: 720px; }
.users-table select { min-width: 130px; }
</style>
