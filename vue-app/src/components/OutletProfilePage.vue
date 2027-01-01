<script setup>
import { computed, ref, watch } from "vue";
import { language, translate } from "../domain/language.js";
import { supportedOutletCurrencies } from "../domain/currency.js";

const defaultLogoUrl = "/assets/defaultlogo.png";

const props = defineProps({
  outlets: { type: Array, default: () => [] },
  activeOutletId: { type: String, default: "" },
  outletName: { type: String, default: "" },
  logoUrl: { type: String, default: "" },
  loading: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  imageUploadSavingOutletId: { type: String, default: "" },
  inventoryModeSavingOutletId: { type: String, default: "" },
  error: { type: String, default: "" }
});
const emit = defineEmits(["save", "toggle-image-uploads", "set-inventory-mode"]);

const selectedOutletId = ref(props.activeOutletId);
const selectedOutlet = computed(() =>
  props.outlets.find(outlet => outlet.id === selectedOutletId.value) || {
    id: props.activeOutletId,
    name: props.outletName,
    logoUrl: props.logoUrl,
    activeUntil: null,
    activeUntilTime: "00:00",
    currencyCode: "IDR",
    inventoryMode: "Daily",
    pendingInventoryMode: null,
    inventoryModeEffectiveDate: null
  }
);
const name = ref("");
const activeUntil = ref("");
const activeUntilTime = ref("00:00");
const inventoryModeSelection = ref("Daily");
const currencyCode = ref("IDR");
const selectedLogoData = ref("");
const removeLogo = ref(false);
const fileError = ref("");
const logoPreview = computed(() =>
  selectedLogoData.value || (removeLogo.value ? defaultLogoUrl : selectedOutlet.value.logoUrl || defaultLogoUrl)
);
const isDefaultLogoPreview = computed(() =>
  !selectedLogoData.value && (removeLogo.value || !selectedOutlet.value.logoUrl)
);

function getOutletAccessLabel(activeUntil, activeUntilTime) {
  if (!activeUntil) return "Masa aktif tanpa batas";
  const date = new Date(`${activeUntil}T00:00:00+07:00`);
  const time = (activeUntilTime || "00:00").slice(0, 5);
  const dateLabel = date.toLocaleDateString(language.value === "en" ? "en-US" : "id-ID", { timeZone: "Asia/Jakarta" });
  return language.value === "en"
    ? `Inactive from ${dateLabel} at ${time} WIB`
    : `Nonaktif mulai ${dateLabel} pukul ${time} WIB`;
}

watch(
  selectedOutlet,
  outlet => {
    name.value = outlet.name || "";
    activeUntil.value = outlet.activeUntil || "";
    activeUntilTime.value = (outlet.activeUntilTime || "00:00").slice(0, 5);
    inventoryModeSelection.value = outlet.pendingInventoryMode || outlet.inventoryMode || "Daily";
    currencyCode.value = outlet.currencyCode || "IDR";
    selectedLogoData.value = "";
    removeLogo.value = false;
    fileError.value = "";
  },
  { immediate: true }
);

function chooseLogo(event) {
  const file = event.target.files?.[0];
  fileError.value = "";
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    fileError.value = "Gunakan file PNG, JPG, atau WebP.";
    event.target.value = "";
    return;
  }
  if (file.size > 1024 * 1024) {
    fileError.value = "Ukuran logo maksimal 1 MB.";
    event.target.value = "";
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result !== "string") {
      fileError.value = "File logo gagal dibaca.";
      return;
    }
    selectedLogoData.value = reader.result;
    removeLogo.value = false;
  };
  reader.onerror = () => {
    fileError.value = "File logo gagal dibaca.";
  };
  reader.readAsDataURL(file);
}

function clearLogo() {
  selectedLogoData.value = "";
  removeLogo.value = true;
  fileError.value = "";
}

function saveProfile() {
  emit("save", {
    outletId: selectedOutletId.value,
    name: name.value.trim(),
    activeUntil: activeUntil.value || null,
    activeUntilTime: activeUntil.value ? activeUntilTime.value || "00:00" : null,
    currencyCode: currencyCode.value,
    logoDataUrl: selectedLogoData.value || null,
    removeLogo: removeLogo.value
  });
}

function saveInventoryMode() {
  emit("set-inventory-mode", {
    outletId: selectedOutletId.value,
    inventoryMode: inventoryModeSelection.value
  });
}
</script>

<template>
  <section class="page-section outlet-profile-page">
    <div class="section-heading">
      <div>
        <p class="eyebrow">{{ translate("PENGELOLAAN OUTLET") }}</p>
        <h1>{{ translate("Kelola Outlet") }}</h1>
        <p class="muted">{{ translate("Pilih outlet untuk mengatur profil dan inventarisnya.") }}</p>
      </div>
      <strong class="outlet-profile-current">{{ selectedOutlet.name }}</strong>
    </div>

    <p v-if="props.loading" class="muted" role="status">{{ translate("Memuat profil outlet...") }}</p>
    <template v-else>
      <p v-if="props.error" class="notice warning" role="alert">{{ translate(props.error) }}</p>
      <div class="outlet-profile-list" :aria-label="translate('Daftar outlet')">
        <button
          v-for="outlet in props.outlets"
          :key="outlet.id"
          class="outlet-profile-option"
          :class="{ active: selectedOutletId === outlet.id }"
          type="button"
          @click="selectedOutletId = outlet.id"
        >
          <img
            :src="outlet.logoUrl || defaultLogoUrl"
            :alt="`${translate('Logo outlet')}: ${outlet.name}`"
            :class="{ 'outlet-profile-default-logo': !outlet.logoUrl }"
          />
          <span>
            <strong>{{ outlet.name }}</strong>
            <small>{{ getOutletAccessLabel(outlet.activeUntil, outlet.activeUntilTime) }}</small>
          </span>
        </button>
      </div>
      <form class="outlet-profile-layout" @submit.prevent="saveProfile">
        <section class="card outlet-profile-form">
          <h2>{{ translate("Identitas Website") }} · {{ selectedOutlet.name }}</h2>
          <div class="outlet-image-upload-setting">
            <div>
              <strong>{{ translate("Unggah gambar resep") }}</strong>
              <small>{{ translate("Atur akses unggah gambar resep untuk outlet yang dipilih.") }}</small>
            </div>
            <div class="outlet-image-upload-control">
              <span>{{ translate(selectedOutlet.recipeImageUploadsEnabled === false ? "Nonaktif" : "Aktif") }}</span>
              <button
                class="outlet-image-upload-toggle"
                :class="{ enabled: selectedOutlet.recipeImageUploadsEnabled !== false }"
                type="button"
                role="switch"
                :aria-checked="selectedOutlet.recipeImageUploadsEnabled !== false"
                :disabled="props.saving || !selectedOutlet.id || Boolean(props.imageUploadSavingOutletId)"
                @click="emit('toggle-image-uploads', {
                  outletId: selectedOutlet.id,
                  enabled: selectedOutlet.recipeImageUploadsEnabled === false
                })"
              >
                {{ props.imageUploadSavingOutletId === selectedOutlet.id
                  ? translate("Menyimpan...")
                  : translate(selectedOutlet.recipeImageUploadsEnabled === false ? "Aktifkan" : "Nonaktifkan") }}
              </button>
            </div>
          </div>
          <div class="outlet-inventory-mode-setting">
            <div class="outlet-inventory-mode-heading">
              <strong>{{ translate("Periode inventory") }}</strong>
              <small>{{ translate("Mode baru mulai berlaku pada awal bulan berikutnya.") }}</small>
            </div>
            <div class="outlet-inventory-mode-controls">
              <label>
                {{ translate("Mode aktif") }}
                <strong>{{ translate(selectedOutlet.inventoryMode || "Daily") }}</strong>
              </label>
              <label>
                {{ translate("Pilih mode berikutnya") }}
                <select
                  v-model="inventoryModeSelection"
                  :disabled="props.saving || Boolean(props.inventoryModeSavingOutletId) || !selectedOutlet.id"
                >
                  <option value="Daily">{{ translate("Daily") }}</option>
                  <option value="Monthly">{{ translate("Monthly") }}</option>
                </select>
              </label>
              <button
                class="secondary-button"
                type="button"
                :disabled="props.saving || Boolean(props.inventoryModeSavingOutletId) || !selectedOutlet.id"
                @click="saveInventoryMode"
              >
                {{ props.inventoryModeSavingOutletId === selectedOutlet.id
                  ? translate("Menyimpan...")
                  : translate("Simpan mode inventory") }}
              </button>
            </div>
            <p v-if="selectedOutlet.pendingInventoryMode" class="muted">
              {{ translate("Mode terjadwal:") }}
              {{ translate(selectedOutlet.pendingInventoryMode) }}
              · {{ translate("Mulai") }} {{ selectedOutlet.inventoryModeEffectiveDate }}
            </p>
          </div>
          <label>
            {{ translate("Nama outlet") }}
            <input v-model="name" type="text" maxlength="100" required :disabled="props.saving" />
          </label>
          <label>
            {{ translate("Mata uang") }}
            <select v-model="currencyCode" :disabled="props.saving">
              <option
                v-for="currency in supportedOutletCurrencies"
                :key="currency.code"
                :value="currency.code"
              >
                {{ currency.code }} · {{ translate(currency.name) }}
              </option>
            </select>
            <small>{{ translate("Digunakan untuk format harga pada resep dan kasir outlet ini.") }}</small>
          </label>
          <label>
            {{ translate("Tanggal mulai nonaktif") }}
            <input v-model="activeUntil" type="date" :disabled="props.saving" />
            <small>
              {{ translate("Kosongkan tanggal jika masa aktif tanpa batas.") }}
            </small>
          </label>
          <label>
            {{ translate("Jam mulai nonaktif (WIB)") }}
            <input v-model="activeUntilTime" type="time" step="60" :disabled="props.saving || !activeUntil" />
            <small>{{ translate("Outlet diblokir pada waktu ini sesuai zona WIB.") }}</small>
          </label>
          <label>
            {{ translate("Logo website") }}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              :disabled="props.saving"
              @change="chooseLogo"
            />
            <small>{{ translate("Logo untuk header aplikasi dan kartu pilih outlet. PNG, JPG, atau WebP, maksimal 1 MB.") }}</small>
          </label>
          <div class="outlet-profile-logo-preview">
            <img
              :src="logoPreview"
              :alt="name || translate('Logo outlet')"
              :class="{ 'outlet-profile-default-logo': isDefaultLogoPreview }"
            />
            <button type="button" class="secondary-button" :disabled="props.saving" @click="clearLogo">
              {{ translate("Gunakan logo default") }}
            </button>
          </div>
          <p v-if="fileError" class="notice warning" role="alert">{{ translate(fileError) }}</p>
          <div class="outlet-profile-actions">
            <button class="primary-button" type="submit" :disabled="props.saving || !name.trim()">
              {{ props.saving ? translate("Menyimpan...") : translate("Simpan profil outlet") }}
            </button>
          </div>
        </section>

        <section class="card outlet-profile-preview">
          <h2>{{ translate("Preview Website") }}</h2>
          <div class="outlet-profile-header-preview">
            <img
              :src="logoPreview"
              :alt="name || translate('Logo outlet')"
              :class="{ 'outlet-profile-default-logo': isDefaultLogoPreview }"
            />
            <strong>{{ name || props.outletName }}</strong>
          </div>
          <p class="muted">{{ translate("Logo struk dan informasi cetakan diatur terpisah pada menu Pengaturan Struk.") }}</p>
        </section>
      </form>
    </template>
  </section>
</template>

<style scoped>
.outlet-profile-page { display: grid; gap: 16px; }
.outlet-profile-page > .section-heading { align-items: flex-end; }
.outlet-profile-page > .section-heading h1 { color: #0f172a; font-size: clamp(24px, 3vw, 30px); letter-spacing: -.045em; }
.outlet-profile-page > .section-heading .eyebrow { color: #047857; font-size: 11px; letter-spacing: .13em; }
.outlet-profile-page .card { border-color: #e2e8f0; border-radius: 16px; background: #fff; box-shadow: 0 8px 22px rgb(15 23 42 / 4%); }
.outlet-profile-current { align-self: center; color: #075b4c; }
.outlet-profile-layout { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(280px, 0.9fr); gap: 16px; align-items: start; }
.outlet-profile-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
.outlet-profile-option { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 10px; border: 1px solid #e2e8f0; border-radius: 12px; background: #fff; color: #0f172a; text-align: left; cursor: pointer; }
.outlet-profile-option.active { border-color: #059669; background: #ecfdf5; box-shadow: 0 0 0 1px #059669; }
.outlet-profile-option img { width: 48px; height: 40px; flex: 0 0 auto; object-fit: contain; }
.outlet-profile-default-logo { object-fit: cover !important; object-position: center; }
.outlet-profile-option span { display: grid; min-width: 0; gap: 3px; }
.outlet-profile-option strong { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.outlet-profile-option small { color: #6b7b82; font-size: 11px; }
.outlet-image-upload-setting { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px; border: 1px solid #d7e3e1; border-radius: 10px; background: #f7fbf9; }
.outlet-image-upload-setting > div:first-child { display: grid; gap: 4px; }
.outlet-image-upload-setting strong { color: #23332d; font-size: 13px; }
.outlet-inventory-mode-setting { display: grid; gap: 10px; padding: 12px; border: 1px solid #d7e3e1; border-radius: 10px; background: #f7fbf9; }
.outlet-inventory-mode-heading, .outlet-inventory-mode-controls { display: grid; gap: 8px; }
.outlet-inventory-mode-heading small, .outlet-inventory-mode-setting p { margin: 0; color: #6b7b82; font-size: 12px; }
.outlet-inventory-mode-controls { grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); align-items: end; }
.outlet-inventory-mode-controls label { display: grid; gap: 5px; color: #53636b; font-size: 12px; }
.outlet-inventory-mode-controls label strong { color: #23332d; font-size: 14px; }
.outlet-image-upload-setting small { color: #6b7b82; font-size: 12px; font-weight: 400; }
.outlet-image-upload-control { display: flex; align-items: center; gap: 10px; }
.outlet-image-upload-control > span { color: #52615e; font-size: 12px; font-weight: 700; }
.outlet-profile-form, .outlet-profile-preview { display: grid; gap: 14px; }
.outlet-profile-form h2, .outlet-profile-preview h2 { margin: 0; font-size: 16px; }
.outlet-image-upload-toggle { min-width: 90px; min-height: 38px; padding: 7px 12px; border: 1px solid #b9c9c6; border-radius: 999px; background: #edf1f0; color: #52615e; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
.outlet-image-upload-toggle.enabled { border-color: #16866f; background: #e6f5ef; color: #075b4c; }
.outlet-image-upload-toggle:disabled { cursor: not-allowed; opacity: .6; }
.outlet-profile-form > label { display: grid; gap: 6px; color: #42545b; font-size: 13px; font-weight: 650; }
.outlet-profile-form input:not([type="file"]) { width: 100%; min-height: 40px; padding: 9px 11px; border: 1px solid #d7e3e1; border-radius: 9px; color: #172a33; }
.outlet-profile-form select { width: 100%; min-height: 40px; padding: 9px 11px; border: 1px solid #d7e3e1; border-radius: 9px; background: #fff; color: #172a33; }
.outlet-profile-form input[type="file"] { width: 100%; padding: 8px; border: 1px dashed #b6cbc5; border-radius: 9px; background: #f7fbf9; }
.outlet-profile-form small { color: #6b7b82; font-size: 12px; font-weight: 400; }
.outlet-profile-logo-preview { display: flex; align-items: center; gap: 12px; }
.outlet-profile-logo-preview img { width: 92px; height: 72px; padding: 6px; border: 1px solid #e1e9e9; border-radius: 10px; object-fit: contain; }
.outlet-profile-actions { display: flex; justify-content: flex-end; padding-top: 4px; }
.outlet-profile-preview { position: sticky; top: 16px; }
.outlet-profile-header-preview { display: flex; align-items: center; gap: 14px; min-height: 78px; padding: 14px; border: 1px solid #e1e9e9; border-radius: 12px; background: #f7fbf9; }
.outlet-profile-header-preview img { width: 72px; height: 48px; object-fit: contain; }
@media (max-width: 760px) {
  .outlet-profile-layout { grid-template-columns: minmax(0, 1fr); }
  .outlet-profile-preview { position: static; }
}
</style>
