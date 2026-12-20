import { createClient } from "npm:@supabase/supabase-js@2";
import {
  EMPTY_OUTLET_SCHEDULE_SETTINGS,
  normalizeOutletScheduleSettings,
  validateOutletScheduleSettings,
} from "../_shared/shiftSchedule.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const outletBrandingBucket = "cti-outlet-branding";
const paymentMethodQrBucket = "cti-payment-methods";
const outletBrandingMaxLogoBytes = 1024 * 1024;
const allowedOutletLogoTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const receiptLayoutSections: Record<string, string[]> = {
  customer: [
    "branding", "orderNumber", "date", "time", "customer", "orderType",
    "items", "totals", "footer", "feedback", "status", "message",
  ],
  crew: [
    "branding", "orderNumber", "date", "time", "customer", "orderType",
    "items", "notice", "message",
  ],
  shift: [
    "branding", "shiftInfo", "cashManagement", "transactionSummary", "items",
    "promotions", "charges", "payments", "total", "footer", "message",
  ],
  refund: ["branding", "orderInfo", "items", "total", "footer", "message"],
};
const defaultReceiptSectionOrders: Record<string, string[]> = {
  customer: [
    "branding", "orderNumber", "date", "time", "customer", "orderType",
    "items", "totals", "footer", "feedback", "status", "message",
  ],
  crew: [
    "branding", "orderNumber", "date", "time", "customer", "orderType",
    "items", "notice", "message",
  ],
  shift: [
    "branding", "shiftInfo", "cashManagement", "transactionSummary", "items",
    "promotions", "charges", "payments", "total", "footer", "message",
  ],
  refund: ["branding", "orderInfo", "items", "total", "footer", "message"],
};

const jsonResponse = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recipeImageUploadsAreEnabled(settings: Record<string, unknown>): boolean {
  return !Object.hasOwn(settings, "recipeImageUploadsEnabled") ||
    settings.recipeImageUploadsEnabled === true;
}

function validateReceiptLayouts(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const layouts: Record<string, unknown> = {};
  const legacyOrderInfoSections = ["orderNumber", "date", "time", "customer", "orderType"];

  for (const [type, sections] of Object.entries(receiptLayoutSections)) {
    const rawLayout = value[type] === undefined ? {} : value[type];
    if (!isRecord(rawLayout)) return null;

    const rawSectionOrder = rawLayout.sectionOrder === undefined
      ? [...defaultReceiptSectionOrders[type]]
      : rawLayout.sectionOrder;
    const sectionOrder = Array.isArray(rawSectionOrder) && ["customer", "crew"].includes(type)
      ? rawSectionOrder.flatMap(section => section === "orderInfo" ? legacyOrderInfoSections : [section])
      : rawSectionOrder;
    if (
      !Array.isArray(sectionOrder) ||
      sectionOrder.some(section => typeof section !== "string" || !sections.includes(section)) ||
      new Set(sectionOrder).size !== sectionOrder.length
    ) return null;
    const completeOrder = [...sectionOrder];
    for (const section of defaultReceiptSectionOrders[type]) {
      if (!completeOrder.includes(section)) completeOrder.push(section);
    }

    const rawHiddenSections = rawLayout.hiddenSections === undefined
      ? []
      : rawLayout.hiddenSections;
    const hiddenSections = Array.isArray(rawHiddenSections) && ["customer", "crew"].includes(type)
      ? rawHiddenSections.flatMap(section => section === "orderInfo" ? legacyOrderInfoSections : [section])
      : rawHiddenSections;
    if (
      !Array.isArray(hiddenSections) ||
      hiddenSections.some(section => typeof section !== "string" || !sections.includes(section)) ||
      new Set(hiddenSections).size !== hiddenSections.length
    ) return null;

    const customText = rawLayout.customText === undefined ? "" : rawLayout.customText;
    const logoEnabled = rawLayout.logoEnabled === undefined ? true : rawLayout.logoEnabled;
    if (
      typeof customText !== "string" ||
      customText.length > 240 ||
      typeof logoEnabled !== "boolean"
    ) return null;
    layouts[type] = {
      sectionOrder: completeOrder,
      hiddenSections,
      customText: customText.trim(),
      logoEnabled,
    };
  }
  return layouts;
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isValidCashQuickAmounts(value: unknown): value is number[] {
  return Array.isArray(value) &&
    value.every((amount: unknown) =>
      typeof amount === "number" &&
      Number.isSafeInteger(amount) &&
      amount > 0 &&
      amount <= 999999999999
    ) &&
    new Set(value).size === value.length;
}

function isDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toISOString().slice(0, 10) === value;
}

type InventoryMode = "Daily" | "Monthly";

function parseInventoryMode(value: unknown): InventoryMode | null {
  return value === "Daily" || value === "Monthly" ? value : null;
}

function getJakartaDateParts(date = new Date()): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

function getJakartaToday(date = new Date()): string {
  const parts = getJakartaDateParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function getNextMonthStartInJakarta(date = new Date()): string {
  const { year, month } = getJakartaDateParts(date);
  return new Date(Date.UTC(Number(year), Number(month), 1)).toISOString().slice(0, 10);
}

function getInventoryModeState(settings: Record<string, unknown>, date = new Date()) {
  const targetMode = parseInventoryMode(settings.inventoryMode) || "Daily";
  const storedEffectiveDate = isDateOnly(settings.inventoryModeEffectiveDate)
    ? settings.inventoryModeEffectiveDate
    : null;
  const hasPendingChange = storedEffectiveDate !== null && storedEffectiveDate > getJakartaToday(date);
  return {
    inventoryMode: hasPendingChange
      ? parseInventoryMode(settings.inventoryModePrevious) || "Daily"
      : targetMode,
    pendingInventoryMode: hasPendingChange ? targetMode : null,
    inventoryModeEffectiveDate: hasPendingChange ? storedEffectiveDate : null,
  };
}

const supportedOutletCurrencyCodes = new Set(["IDR", "USD", "SGD", "MYR", "EUR", "JPY"]);

function getOutletCurrencyCode(settings: Record<string, unknown>): string {
  return typeof settings.currencyCode === "string" &&
    supportedOutletCurrencyCodes.has(settings.currencyCode)
    ? settings.currencyCode
    : "IDR";
}

function getJakartaDateTime(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function isTimeOnly(value: unknown): value is string {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
  return true;
}

function isOutletExpired(activeUntil: string | null, activeUntilTime: string | null): boolean {
  if (!activeUntil) return false;
  const expiryTime = (activeUntilTime || "00:00").slice(0, 5);
  return `${activeUntil}T${expiryTime}` <= getJakartaDateTime();
}

function decodeOutletLogo(dataUrl: unknown): { bytes: Uint8Array; contentType: string } | null {
  if (typeof dataUrl !== "string" || dataUrl.length > outletBrandingMaxLogoBytes * 2) {
    return null;
  }
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match || !allowedOutletLogoTypes.has(match[1])) return null;

  try {
    const binary = atob(match[2]);
    if (!binary.length || binary.length > outletBrandingMaxLogoBytes) return null;
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    const isPng = match[1] === "image/png" &&
      bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
    const isJpeg = match[1] === "image/jpeg" &&
      bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isWebp = match[1] === "image/webp" &&
      bytes.length >= 12 &&
      String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.slice(8, 12)) === "WEBP";
    if (!isPng && !isJpeg && !isWebp) return null;
    return { bytes, contentType: match[1] };
  } catch {
    return null;
  }
}

const validRoles = ["admin", "superadmin", "waiter", "kitchen", "barista", "tester", "Kasir"];

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isAccountActive(user: {
  app_metadata?: Record<string, unknown>;
  banned_until?: string;
}): boolean {
  return user.app_metadata?.account_status !== "inactive" &&
    !(user.banned_until && Date.parse(user.banned_until) > Date.now());
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error("Required Supabase environment variables are missing.");
    return jsonResponse({ error: "Backend belum dikonfigurasi dengan lengkap." }, 500);
  }

  const authorization = request.headers.get("Authorization") || "";
  const accessToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) {
    return jsonResponse({ error: "Sesi login diperlukan." }, 401);
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
  if (authError || !authData.user) {
    return jsonResponse({ error: "Sesi login tidak valid atau sudah kedaluwarsa." }, 401);
  }

  let payload: Record<string, unknown>;
  try {
    const body: unknown = await request.json();
    if (!isRecord(body)) {
      return jsonResponse({ error: "Format request tidak valid." }, 400);
    }
    payload = body;
  } catch {
    return jsonResponse({ error: "Body request harus berupa JSON yang valid." }, 400);
  }

  const caller = authData.user;
  const callerRole = String(caller.app_metadata?.role || "").toLowerCase();
  const callerIsSuperadmin = callerRole === "superadmin";
  const callerIsAdmin = callerRole === "admin" || callerIsSuperadmin;
  const callerOutletId = callerIsSuperadmin
    ? caller.app_metadata?.current_outlet_id
    : caller.app_metadata?.outlet_id;

  if (payload.action === "get_outlet_access_status") {
    if (callerIsSuperadmin || !isUuid(callerOutletId)) {
      return jsonResponse({ activeUntil: null, expired: false, outletName: "" });
    }
    const { data: outlet, error } = await adminClient
      .from("outlets")
      .select("name, active_until, active_until_time")
      .eq("id", callerOutletId)
      .maybeSingle();
    if (error) {
      console.error("Failed to check outlet access status:", error.message);
      return jsonResponse({ error: "Gagal memeriksa masa aktif outlet." }, 500);
    }
    if (!outlet) {
      return jsonResponse({ error: "Outlet akun ini tidak ditemukan." }, 404);
    }
    const activeUntil = outlet.active_until;
    const activeUntilTime = outlet.active_until_time || "00:00";
    return jsonResponse({
      activeUntil,
      activeUntilTime: activeUntilTime.slice(0, 5),
      expired: isOutletExpired(activeUntil, activeUntilTime),
      outletName: outlet.name,
    });
  }

  if (!callerIsSuperadmin && isUuid(callerOutletId)) {
    const { data: outlet, error } = await adminClient
      .from("outlets")
      .select("active_until, active_until_time")
      .eq("id", callerOutletId)
      .maybeSingle();
    if (error) {
      console.error("Failed to verify outlet access:", error.message);
      return jsonResponse({ error: "Gagal memeriksa akses outlet." }, 500);
    }
    if (!outlet) {
      return jsonResponse({ error: "Outlet akun ini tidak ditemukan." }, 403);
    }
    if (isOutletExpired(outlet.active_until, outlet.active_until_time)) {
      return jsonResponse({
        error: "Masa aktif outlet sudah berakhir. Hubungi Superadmin untuk memperpanjang.",
        code: "OUTLET_EXPIRED",
        activeUntil: outlet.active_until,
        activeUntilTime: outlet.active_until_time,
      }, 403);
    }
  }

  if (payload.action === "set_inventory_mode") {
    if (!callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat mengubah mode pencatatan stok." }, 403);
    }
    if (!isUuid(payload.outletId) || !parseInventoryMode(payload.inventoryMode)) {
      return jsonResponse({ error: "Outlet atau mode pencatatan stok tidak valid." }, 400);
    }

    const { data: outlet, error: outletError } = await adminClient
      .from("outlets")
      .select("id, settings")
      .eq("id", payload.outletId)
      .maybeSingle();
    if (outletError) {
      console.error("Failed to load outlet inventory mode:", outletError.message);
      return jsonResponse({ error: "Gagal memuat pengaturan pencatatan stok outlet." }, 500);
    }
    if (!outlet) return jsonResponse({ error: "Outlet tidak ditemukan." }, 404);

    const settings = isRecord(outlet.settings) ? outlet.settings : {};
    const now = new Date();
    const currentState = getInventoryModeState(settings, now);
    const selectedMode = payload.inventoryMode as InventoryMode;
    const updatedSettings = { ...settings, inventoryMode: selectedMode };

    if (selectedMode === currentState.inventoryMode) {
      updatedSettings.inventoryModeEffectiveDate = null;
      delete updatedSettings.inventoryModePrevious;
    } else {
      updatedSettings.inventoryModePrevious = currentState.inventoryMode;
      updatedSettings.inventoryModeEffectiveDate =
        selectedMode === currentState.pendingInventoryMode
          ? currentState.inventoryModeEffectiveDate
          : getNextMonthStartInJakarta(now);
    }

    const { error: updateError } = await adminClient
      .from("outlets")
      .update({ settings: updatedSettings })
      .eq("id", outlet.id);
    if (updateError) {
      console.error("Failed to save outlet inventory mode:", updateError.message);
      return jsonResponse({ error: "Gagal menyimpan mode pencatatan stok outlet." }, 500);
    }

    return jsonResponse({
      success: true,
      ...getInventoryModeState(updatedSettings, now),
    });
  }

  if (payload.action === "get_outlet_profile" || payload.action === "save_outlet_profile") {
    const profileOutletId = callerIsSuperadmin && payload.outletId !== undefined
      ? payload.outletId
      : callerOutletId;
    if (callerIsSuperadmin && payload.outletId !== undefined && !isUuid(payload.outletId)) {
      return jsonResponse({ error: "Outlet yang dipilih tidak valid." }, 400);
    }
    if (!isUuid(profileOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum mengelola profilnya." }, 409);
    }
    if (payload.action === "save_outlet_profile" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat mengubah profil outlet." }, 403);
    }

    const { data: outlet, error: outletError } = await adminClient
      .from("outlets")
      .select("id, name, settings, active_until, active_until_time")
      .eq("id", profileOutletId)
      .maybeSingle();
    if (outletError) {
      console.error("Failed to load outlet profile:", outletError.message);
      return jsonResponse({ error: "Gagal memuat profil outlet." }, 500);
    }
    if (!outlet) return jsonResponse({ error: "Outlet aktif tidak ditemukan." }, 404);

    const settings = isRecord(outlet.settings) ? outlet.settings : {};
    const savedWebsiteBranding = isRecord(settings.websiteBranding)
      ? settings.websiteBranding
      : {};
    if (payload.action === "get_outlet_profile") {
      const logoPath = typeof savedWebsiteBranding.logoPath === "string"
        ? savedWebsiteBranding.logoPath
        : "";
      const logoUrl = logoPath
        ? adminClient.storage.from(outletBrandingBucket).getPublicUrl(logoPath).data.publicUrl
        : "";
      return jsonResponse({
        outlet: {
          id: outlet.id,
          name: outlet.name,
          logoUrl,
          activeUntil: outlet.active_until,
          activeUntilTime: outlet.active_until_time?.slice(0, 5) || "00:00",
          currencyCode: getOutletCurrencyCode(settings),
          recipeImageUploadsEnabled: recipeImageUploadsAreEnabled(settings),
          ...getInventoryModeState(settings),
        },
      });
    }

    const name = typeof payload.name === "string" ? payload.name.trim() : "";
    if (!name || name.length > 100) {
      return jsonResponse({ error: "Nama outlet harus berisi 1 sampai 100 karakter." }, 400);
    }
    let activeUntil = outlet.active_until;
    let activeUntilTime = outlet.active_until_time || "00:00:00";
    if (Object.hasOwn(payload, "activeUntil")) {
      if (payload.activeUntil === null || payload.activeUntil === "") {
        activeUntil = null;
        activeUntilTime = "00:00:00";
      } else if (isDateOnly(payload.activeUntil)) {
        activeUntil = payload.activeUntil;
        if (activeUntil !== outlet.active_until && !Object.hasOwn(payload, "activeUntilTime")) {
          activeUntilTime = "00:00:00";
        }
      } else {
        return jsonResponse({ error: "Tanggal mulai nonaktif outlet tidak valid." }, 400);
      }
    }
    if (Object.hasOwn(payload, "activeUntilTime")) {
      if (payload.activeUntilTime === null || payload.activeUntilTime === "") {
        activeUntilTime = "00:00:00";
      } else if (isTimeOnly(payload.activeUntilTime)) {
        activeUntilTime = `${payload.activeUntilTime}:00`;
      } else {
        return jsonResponse({ error: "Jam mulai nonaktif outlet tidak valid." }, 400);
      }
    }
    if (
      Object.hasOwn(payload, "currencyCode") &&
      (typeof payload.currencyCode !== "string" ||
        !supportedOutletCurrencyCodes.has(payload.currencyCode))
    ) {
      return jsonResponse({ error: "Mata uang outlet tidak valid." }, 400);
    }
    const currencyCode = Object.hasOwn(payload, "currencyCode")
      ? payload.currencyCode
      : getOutletCurrencyCode(settings);
    if (
      Object.hasOwn(payload, "recipeImageUploadsEnabled") &&
      typeof payload.recipeImageUploadsEnabled !== "boolean"
    ) {
      return jsonResponse({ error: "Status unggah gambar resep tidak valid." }, 400);
    }

    const previousLogoPath = typeof savedWebsiteBranding.logoPath === "string"
      ? savedWebsiteBranding.logoPath
      : "";
    let logoPath = previousLogoPath;
    let uploadedLogoPath = "";
    if (payload.removeLogo === true) {
      logoPath = "";
    } else if (payload.logoDataUrl !== null && payload.logoDataUrl !== undefined) {
      const image = decodeOutletLogo(payload.logoDataUrl);
      if (!image) {
        return jsonResponse({ error: "File logo harus PNG, JPG, atau WebP yang valid dan maksimal 1 MB." }, 400);
      }

      const { data: bucket, error: bucketError } = await adminClient.storage
        .getBucket(outletBrandingBucket);
      if (bucketError && bucketError.statusCode !== "404") {
        console.error("Failed to check outlet website logo bucket:", bucketError.message);
        return jsonResponse({ error: "Tidak dapat menyiapkan penyimpanan logo." }, 500);
      }
      if (bucketError || !bucket) {
        const { error: createBucketError } = await adminClient.storage.createBucket(
          outletBrandingBucket,
          {
            public: true,
            fileSizeLimit: outletBrandingMaxLogoBytes,
            allowedMimeTypes: [...allowedOutletLogoTypes],
          },
        );
        if (createBucketError) {
          console.error("Failed to create outlet website logo bucket:", createBucketError.message);
          return jsonResponse({ error: "Gagal menyiapkan penyimpanan logo outlet." }, 500);
        }
      } else if (!bucket.public) {
        console.error("Outlet logo bucket exists but is not public.");
        return jsonResponse({ error: "Bucket logo outlet harus dikonfigurasi untuk akses publik." }, 500);
      }

      uploadedLogoPath = `${outlet.id}/website-${crypto.randomUUID()}`;
      const { error: uploadError } = await adminClient.storage
        .from(outletBrandingBucket)
        .upload(uploadedLogoPath, image.bytes, {
          contentType: image.contentType,
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) {
        console.error("Failed to upload outlet website logo:", uploadError.message);
        return jsonResponse({ error: "Gagal mengunggah logo website outlet." }, 500);
      }
      logoPath = uploadedLogoPath;
    }

    const outletUpdates: Record<string, unknown> = {
      name,
      settings: {
        ...settings,
        currencyCode,
        websiteBranding: logoPath ? { logoPath } : {},
        ...(Object.hasOwn(payload, "recipeImageUploadsEnabled")
          ? { recipeImageUploadsEnabled: payload.recipeImageUploadsEnabled }
          : {}),
      },
    };
    if (Object.hasOwn(payload, "activeUntil")) {
      outletUpdates.active_until = activeUntil;
    }
    if (Object.hasOwn(payload, "activeUntil") || Object.hasOwn(payload, "activeUntilTime")) {
      outletUpdates.active_until_time = activeUntilTime;
    }
    const { data: updatedOutlet, error: updateError } = await adminClient
      .from("outlets")
      .update(outletUpdates)
      .eq("id", outlet.id)
      .select("active_until, active_until_time")
      .maybeSingle();
    if (updateError || !updatedOutlet) {
      console.error("Failed to save outlet profile:", updateError?.message || "No updated outlet returned.");
      if (uploadedLogoPath) {
        const { error: cleanupError } = await adminClient.storage
          .from(outletBrandingBucket)
          .remove([uploadedLogoPath]);
        if (cleanupError) {
          console.error("Failed to clean up rejected outlet website logo:", cleanupError.message);
        }
      }
      if (updateError?.code === "23505") {
        return jsonResponse({ error: "Nama outlet tersebut sudah digunakan." }, 409);
      }
      return jsonResponse({ error: "Gagal menyimpan profil outlet." }, 500);
    }

    if (previousLogoPath.startsWith(`${outlet.id}/`) && previousLogoPath !== logoPath) {
      const { error: removeError } = await adminClient.storage
        .from(outletBrandingBucket)
        .remove([previousLogoPath]);
      if (removeError) {
        console.error("Failed to remove replaced outlet website logo:", removeError.message);
      }
    }

    const logoUrl = logoPath
      ? adminClient.storage.from(outletBrandingBucket).getPublicUrl(logoPath).data.publicUrl
      : "";
    return jsonResponse({
      success: true,
      outlet: {
        id: outlet.id,
        name,
        logoUrl,
        activeUntil: updatedOutlet.active_until,
        activeUntilTime: (updatedOutlet.active_until_time || "00:00:00").slice(0, 5),
        currencyCode,
        recipeImageUploadsEnabled: Object.hasOwn(payload, "recipeImageUploadsEnabled")
          ? payload.recipeImageUploadsEnabled
          : recipeImageUploadsAreEnabled(settings),
        ...getInventoryModeState(settings),
      },
    });
  }

  if (payload.action === "set_outlet_recipe_image_uploads") {
    if (!callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat mengubah akses unggah gambar resep." }, 403);
    }
    if (!isUuid(payload.outletId) || typeof payload.enabled !== "boolean") {
      return jsonResponse({ error: "Outlet atau status unggah gambar resep tidak valid." }, 400);
    }

    const { data: outlet, error: outletError } = await adminClient
      .from("outlets")
      .select("id, settings")
      .eq("id", payload.outletId)
      .maybeSingle();
    if (outletError) {
      console.error("Failed to load outlet image upload setting:", outletError.message);
      return jsonResponse({ error: "Gagal memuat pengaturan unggah gambar outlet." }, 500);
    }
    if (!outlet) return jsonResponse({ error: "Outlet tidak ditemukan." }, 404);

    const settings = isRecord(outlet.settings) ? outlet.settings : {};
    const { data: updatedOutlet, error: updateError } = await adminClient
      .from("outlets")
      .update({
        settings: { ...settings, recipeImageUploadsEnabled: payload.enabled },
      })
      .eq("id", outlet.id)
      .select("id")
      .maybeSingle();
    if (updateError || !updatedOutlet) {
      console.error("Failed to save outlet image upload setting:", updateError?.message || "No outlet updated.");
      return jsonResponse({ error: "Gagal menyimpan pengaturan unggah gambar outlet." }, 500);
    }

    return jsonResponse({
      success: true,
      outletId: outlet.id,
      recipeImageUploadsEnabled: payload.enabled,
    });
  }

  if (payload.action === "get_outlet_branding" || payload.action === "save_outlet_branding") {
    if (!isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum mengatur branding." }, 409);
    }
    if (payload.action === "save_outlet_branding" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat mengubah branding outlet." }, 403);
    }

    const { data: outlet, error: outletError } = await adminClient
      .from("outlets")
      .select("id, name, settings")
      .eq("id", callerOutletId)
      .maybeSingle();
    if (outletError) {
      console.error("Failed to load outlet branding:", outletError.message);
      return jsonResponse({ error: "Gagal memuat branding outlet." }, 500);
    }
    if (!outlet) return jsonResponse({ error: "Outlet aktif tidak ditemukan." }, 404);

    const settings = isRecord(outlet.settings) ? outlet.settings : {};
    const savedBranding = isRecord(settings.branding) ? settings.branding : {};
    if (payload.action === "get_outlet_branding") {
      const logoPath = typeof savedBranding.logoPath === "string" ? savedBranding.logoPath : "";
      const qrPath = typeof savedBranding.qrPath === "string" ? savedBranding.qrPath : "";
      const qrTargetUrl = typeof savedBranding.qrTargetUrl === "string"
        ? savedBranding.qrTargetUrl
        : "";
      const savedQrMode = savedBranding.qrMode;
      const qrMode = savedQrMode === "default"
        ? "none"
        : typeof savedQrMode === "string" &&
            ["none", "image", "url"].includes(savedQrMode)
          ? savedQrMode
          : qrTargetUrl ? "url" : qrPath ? "image" : "none";
      const logoUrl = logoPath
        ? adminClient.storage.from(outletBrandingBucket).getPublicUrl(logoPath).data.publicUrl
        : "";
      const qrImageUrl = qrPath
        ? adminClient.storage.from(outletBrandingBucket).getPublicUrl(qrPath).data.publicUrl
        : "";
      const savedReceiptLayouts = isRecord(savedBranding.receiptLayouts)
        ? savedBranding.receiptLayouts
        : {};
      const receiptLayouts = Object.fromEntries(
        Object.keys(receiptLayoutSections).map(type => {
          const savedLayout = isRecord(savedReceiptLayouts[type])
            ? { ...savedReceiptLayouts[type] }
            : {};
          const receiptLogoPath = typeof savedLayout.logoPath === "string"
            ? savedLayout.logoPath
            : "";
          delete savedLayout.logoPath;
          if (receiptLogoPath) {
            savedLayout.logoUrl = adminClient.storage
              .from(outletBrandingBucket)
              .getPublicUrl(receiptLogoPath).data.publicUrl;
          }
          return [type, savedLayout];
        })
      );
      const branding = { ...savedBranding };
      delete branding.logoPath;
      delete branding.qrPath;
      return jsonResponse({
        outletName: outlet.name,
        recipeImageUploadsEnabled: recipeImageUploadsAreEnabled(settings),
        branding: { ...branding, logoUrl, receiptLayouts, qrMode, qrTargetUrl, qrImageUrl },
      });
    }

    if (!isRecord(payload.branding)) {
      return jsonResponse({ error: "Pengaturan branding tidak valid." }, 400);
    }
    const input = payload.branding;
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const brandingFields = ["tagline", "address", "phone", "wifi", "instagram", "footer"];
    if (!name || name.length > 100 || brandingFields.some(key =>
      typeof input[key] !== "string" || input[key].trim().length > (
        key === "address" ? 200 : key === "footer" || key === "tagline" ? 160 : 100
      )
    )) {
      return jsonResponse({ error: "Nama atau detail branding melebihi batas yang diizinkan." }, 400);
    }
    const readBrandingField = (key: string) => {
      const value = input[key];
      return typeof value === "string" ? value.trim() : "";
    };
    const receiptLayouts = validateReceiptLayouts(
      input.receiptLayouts === undefined ? savedBranding.receiptLayouts ?? {} : input.receiptLayouts
    );
    if (!receiptLayouts) {
      return jsonResponse({ error: "Pengaturan layout struk tidak valid." }, 400);
    }
    const receiptTypes = Object.keys(receiptLayoutSections);
    const rawReceiptLogoDataUrls = input.receiptLogoDataUrls === undefined
      ? {}
      : input.receiptLogoDataUrls;
    if (!isRecord(rawReceiptLogoDataUrls)) {
      return jsonResponse({ error: "Data logo struk tidak valid." }, 400);
    }
    const receiptLogoDataUrls: Record<string, string> = {};
    for (const [type, value] of Object.entries(rawReceiptLogoDataUrls)) {
      if (!receiptTypes.includes(type) || typeof value !== "string" || !value.length) {
        return jsonResponse({ error: "Data logo struk tidak valid." }, 400);
      }
      receiptLogoDataUrls[type] = value;
    }
    const rawRemoveReceiptLogos = input.removeReceiptLogos === undefined
      ? []
      : input.removeReceiptLogos;
    if (!Array.isArray(rawRemoveReceiptLogos)) {
      return jsonResponse({ error: "Pilihan logo struk tidak valid." }, 400);
    }
    const removeReceiptLogoTypes = new Set<string>();
    for (const type of rawRemoveReceiptLogos) {
      if (typeof type !== "string" || !receiptTypes.includes(type)) {
        return jsonResponse({ error: "Pilihan logo struk tidak valid." }, 400);
      }
      removeReceiptLogoTypes.add(type);
    }

    const previousQrPath = typeof savedBranding.qrPath === "string"
      ? savedBranding.qrPath
      : "";
    const previousQrTargetUrl = typeof savedBranding.qrTargetUrl === "string"
      ? savedBranding.qrTargetUrl
      : "";
    const requestedQrMode: unknown = input.qrMode === undefined
      ? (savedBranding.qrMode || (previousQrTargetUrl ? "url" : previousQrPath ? "image" : "none"))
      : input.qrMode;
    const qrMode: unknown = requestedQrMode === "default" ? "none" : requestedQrMode;
    if (typeof qrMode !== "string" || !["none", "image", "url"].includes(qrMode)) {
      return jsonResponse({ error: "Sumber QR tidak valid." }, 400);
    }
    const qrTargetUrl = input.qrTargetUrl === undefined
      ? previousQrTargetUrl
      : typeof input.qrTargetUrl === "string" ? input.qrTargetUrl.trim() : "";
    if (qrMode === "url") {
      let parsedQrUrl: URL;
      try {
        parsedQrUrl = new URL(qrTargetUrl);
      } catch {
        return jsonResponse({ error: "URL QR harus berupa tautan HTTP atau HTTPS yang valid." }, 400);
      }
      if (
        qrTargetUrl.length > 2048 ||
        !["http:", "https:"].includes(parsedQrUrl.protocol) ||
        !parsedQrUrl.hostname ||
        parsedQrUrl.username ||
        parsedQrUrl.password
      ) {
        return jsonResponse({ error: "URL QR harus berupa tautan HTTP atau HTTPS yang valid." }, 400);
      }
    }
    let qrImage: { bytes: Uint8Array; contentType: string } | null = null;
    if (input.qrDataUrl !== null && input.qrDataUrl !== undefined) {
      if (qrMode !== "image") {
        return jsonResponse({ error: "Gambar QR hanya dapat disimpan untuk sumber gambar." }, 400);
      }
      qrImage = decodeOutletLogo(input.qrDataUrl);
      if (!qrImage) {
        return jsonResponse({ error: "Gambar QR harus PNG, JPG, atau WebP yang valid dan maksimal 1 MB." }, 400);
      }
    }
    if (qrMode === "image" && !qrImage && !previousQrPath) {
      return jsonResponse({ error: "Upload gambar QR sebelum menyimpan pengaturan." }, 400);
    }

    const previousLogoPath = typeof savedBranding.logoPath === "string"
      ? savedBranding.logoPath
      : "";
    const savedReceiptLayouts = isRecord(savedBranding.receiptLayouts)
      ? savedBranding.receiptLayouts
      : {};
    const previousReceiptLogoPaths: Record<string, string> = {};
    for (const type of receiptTypes) {
      const savedLayout = isRecord(savedReceiptLayouts[type])
        ? savedReceiptLayouts[type]
        : {};
      previousReceiptLogoPaths[type] = typeof savedLayout.logoPath === "string"
        ? savedLayout.logoPath
        : "";
    }
    let logoPath = previousLogoPath;
    let uploadedLogoPath = "";
    const uploadedReceiptLogoPaths: string[] = [];
    let uploadedQrPath = "";
    const cleanupUploadedFiles = async () => {
      const paths = [uploadedLogoPath, ...uploadedReceiptLogoPaths, uploadedQrPath].filter(Boolean);
      if (!paths.length) return;
      const { error: cleanupError } = await adminClient.storage
        .from(outletBrandingBucket)
        .remove(paths);
      if (cleanupError) {
        console.error("Failed to clean up rejected outlet branding files:", cleanupError.message);
      }
    };
    if (input.removeLogo === true) {
      logoPath = "";
    } else if (input.logoDataUrl !== null && input.logoDataUrl !== undefined) {
      const image = decodeOutletLogo(input.logoDataUrl);
      if (!image) {
        return jsonResponse({ error: "File logo harus PNG, JPG, atau WebP yang valid dan maksimal 1 MB." }, 400);
      }

      const { data: bucket, error: bucketError } = await adminClient.storage
        .getBucket(outletBrandingBucket);
      if (bucketError && bucketError.statusCode !== "404") {
        console.error("Failed to check outlet branding bucket:", bucketError.message);
        return jsonResponse({ error: "Tidak dapat menyiapkan penyimpanan logo." }, 500);
      }
      if (bucketError || !bucket) {
        const { error: createBucketError } = await adminClient.storage.createBucket(
          outletBrandingBucket,
          {
            public: true,
            fileSizeLimit: outletBrandingMaxLogoBytes,
            allowedMimeTypes: [...allowedOutletLogoTypes],
          },
        );
        if (createBucketError) {
          console.error("Failed to create outlet branding bucket:", createBucketError.message);
          return jsonResponse({ error: "Gagal menyiapkan penyimpanan logo outlet." }, 500);
        }
      } else if (!bucket.public) {
        console.error("Outlet branding bucket exists but is not public.");
        return jsonResponse({ error: "Bucket logo outlet harus dikonfigurasi untuk akses publik." }, 500);
      }

      uploadedLogoPath = `${outlet.id}/${crypto.randomUUID()}`;
      const { error: uploadError } = await adminClient.storage
        .from(outletBrandingBucket)
        .upload(uploadedLogoPath, image.bytes, {
          contentType: image.contentType,
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) {
        console.error("Failed to upload outlet logo:", uploadError.message);
        return jsonResponse({ error: "Gagal mengunggah logo outlet." }, 500);
      }
      logoPath = uploadedLogoPath;
    }

    for (const type of receiptTypes) {
      const currentLayout = receiptLayouts[type];
      if (!isRecord(currentLayout)) {
        await cleanupUploadedFiles();
        return jsonResponse({ error: "Pengaturan layout struk tidak valid." }, 400);
      }
      let receiptLogoPath = previousReceiptLogoPaths[type];
      if (removeReceiptLogoTypes.has(type)) receiptLogoPath = "";
      const receiptLogoDataUrl = receiptLogoDataUrls[type];
      if (receiptLogoDataUrl) {
        const image = decodeOutletLogo(receiptLogoDataUrl);
        if (!image) {
          await cleanupUploadedFiles();
          return jsonResponse({ error: "File logo harus PNG, JPG, atau WebP yang valid dan maksimal 1 MB." }, 400);
        }

        const { data: bucket, error: bucketError } = await adminClient.storage
          .getBucket(outletBrandingBucket);
        if (bucketError && bucketError.statusCode !== "404") {
          console.error("Failed to check outlet branding bucket:", bucketError.message);
          await cleanupUploadedFiles();
          return jsonResponse({ error: "Tidak dapat menyiapkan penyimpanan logo." }, 500);
        }
        if (bucketError || !bucket) {
          const { error: createBucketError } = await adminClient.storage.createBucket(
            outletBrandingBucket,
            {
              public: true,
              fileSizeLimit: outletBrandingMaxLogoBytes,
              allowedMimeTypes: [...allowedOutletLogoTypes],
            },
          );
          if (createBucketError) {
            console.error("Failed to create outlet branding bucket:", createBucketError.message);
            await cleanupUploadedFiles();
            return jsonResponse({ error: "Gagal menyiapkan penyimpanan logo outlet." }, 500);
          }
        } else if (!bucket.public) {
          console.error("Outlet branding bucket exists but is not public.");
          await cleanupUploadedFiles();
          return jsonResponse({ error: "Bucket logo outlet harus dikonfigurasi untuk akses publik." }, 500);
        }

        const newReceiptLogoPath = `${outlet.id}/${crypto.randomUUID()}`;
        const { error: uploadError } = await adminClient.storage
          .from(outletBrandingBucket)
          .upload(newReceiptLogoPath, image.bytes, {
            contentType: image.contentType,
            cacheControl: "3600",
            upsert: false,
          });
        if (uploadError) {
          console.error("Failed to upload outlet receipt logo:", uploadError.message);
          await cleanupUploadedFiles();
          return jsonResponse({ error: "Gagal mengunggah logo struk outlet." }, 500);
        }
        uploadedReceiptLogoPaths.push(newReceiptLogoPath);
        receiptLogoPath = newReceiptLogoPath;
      }

      const nextLayout = {
        ...currentLayout,
        logoEnabled: removeReceiptLogoTypes.has(type)
          ? false
          : receiptLogoDataUrl ? true : currentLayout.logoEnabled,
      };
      if (receiptLogoPath) {
        nextLayout.logoPath = receiptLogoPath;
      } else {
        delete nextLayout.logoPath;
      }
      receiptLayouts[type] = nextLayout;
    }

    let qrPath = qrMode === "image" ? previousQrPath : "";
    if (qrImage) {
      const { data: bucket, error: bucketError } = await adminClient.storage
        .getBucket(outletBrandingBucket);
      if (bucketError && bucketError.statusCode !== "404") {
        console.error("Failed to check outlet branding bucket for QR:", bucketError.message);
        await cleanupUploadedFiles();
        return jsonResponse({ error: "Tidak dapat menyiapkan penyimpanan QR." }, 500);
      }
      if (bucketError || !bucket) {
        const { error: createBucketError } = await adminClient.storage.createBucket(
          outletBrandingBucket,
          {
            public: true,
            fileSizeLimit: outletBrandingMaxLogoBytes,
            allowedMimeTypes: [...allowedOutletLogoTypes],
          },
        );
        if (createBucketError) {
          console.error("Failed to create outlet branding bucket for QR:", createBucketError.message);
          await cleanupUploadedFiles();
          return jsonResponse({ error: "Gagal menyiapkan penyimpanan QR outlet." }, 500);
        }
      } else if (!bucket.public) {
        console.error("Outlet branding bucket exists but is not public.");
        await cleanupUploadedFiles();
        return jsonResponse({ error: "Bucket QR outlet harus dikonfigurasi untuk akses publik." }, 500);
      }

      const newQrPath = `${outlet.id}/${crypto.randomUUID()}`;
      const { error: uploadError } = await adminClient.storage
        .from(outletBrandingBucket)
        .upload(newQrPath, qrImage.bytes, {
          contentType: qrImage.contentType,
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) {
        console.error("Failed to upload outlet QR image:", uploadError.message);
        await cleanupUploadedFiles();
        return jsonResponse({ error: "Gagal mengunggah gambar QR outlet." }, 500);
      }
      uploadedQrPath = newQrPath;
      qrPath = newQrPath;
    }

    const nextBranding = {
      name,
      tagline: readBrandingField("tagline"),
      address: readBrandingField("address"),
      phone: readBrandingField("phone"),
      wifi: readBrandingField("wifi"),
      instagram: readBrandingField("instagram"),
      footer: readBrandingField("footer"),
      receiptLayouts,
      qrMode,
      qrTargetUrl: qrMode === "url" ? qrTargetUrl : "",
      ...(logoPath ? { logoPath } : {}),
      ...(qrPath ? { qrPath } : {}),
    };
    const { error: updateError } = await adminClient
      .from("outlets")
      .update({ settings: { ...settings, branding: nextBranding } })
      .eq("id", outlet.id);
    if (updateError) {
      console.error("Failed to save outlet branding:", updateError.message);
      await cleanupUploadedFiles();
      return jsonResponse({ error: "Gagal menyimpan branding outlet." }, 500);
    }

    const oldLogoPathIsOwned = previousLogoPath.startsWith(`${outlet.id}/`);
    if (oldLogoPathIsOwned && previousLogoPath !== logoPath) {
      const { error: removeError } = await adminClient.storage
        .from(outletBrandingBucket)
        .remove([previousLogoPath]);
      if (removeError) {
        console.error("Failed to remove replaced outlet logo:", removeError.message);
      }
    }
    for (const type of receiptTypes) {
      const previousReceiptLogoPath = previousReceiptLogoPaths[type];
      const nextLayout = isRecord(receiptLayouts[type]) ? receiptLayouts[type] : {};
      const nextReceiptLogoPath = typeof nextLayout.logoPath === "string"
        ? nextLayout.logoPath
        : "";
      if (
        previousReceiptLogoPath.startsWith(`${outlet.id}/`) &&
        previousReceiptLogoPath !== nextReceiptLogoPath
      ) {
        const { error: removeError } = await adminClient.storage
          .from(outletBrandingBucket)
          .remove([previousReceiptLogoPath]);
        if (removeError) {
          console.error(`Failed to remove replaced ${type} receipt logo:`, removeError.message);
        }
      }
    }
    const oldQrPathIsOwned = previousQrPath.startsWith(`${outlet.id}/`);
    if (oldQrPathIsOwned && previousQrPath !== qrPath) {
      const { error: removeError } = await adminClient.storage
        .from(outletBrandingBucket)
        .remove([previousQrPath]);
      if (removeError) {
        console.error("Failed to remove replaced outlet QR image:", removeError.message);
      }
    }

    const logoUrl = logoPath
      ? adminClient.storage.from(outletBrandingBucket).getPublicUrl(logoPath).data.publicUrl
      : "";
    const qrImageUrl = qrPath
      ? adminClient.storage.from(outletBrandingBucket).getPublicUrl(qrPath).data.publicUrl
      : "";
    const branding = { ...nextBranding };
    delete branding.logoPath;
    delete branding.qrPath;
    const responseReceiptLayouts = Object.fromEntries(
      receiptTypes.map(type => {
        const layout = isRecord(receiptLayouts[type]) ? { ...receiptLayouts[type] } : {};
        const receiptLogoPath = typeof layout.logoPath === "string"
          ? layout.logoPath
          : "";
        delete layout.logoPath;
        if (receiptLogoPath) {
          layout.logoUrl = adminClient.storage
            .from(outletBrandingBucket)
            .getPublicUrl(receiptLogoPath).data.publicUrl;
        }
        return [type, layout];
      })
    );
    return jsonResponse({
      success: true,
      outletName: outlet.name,
      branding: { ...branding, receiptLayouts: responseReceiptLayouts, logoUrl, qrImageUrl },
    });
  }

  if (
    payload.action === "get_work_schedule_settings" ||
    payload.action === "save_work_schedule_settings"
  ) {
    if (!callerIsAdmin || !isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet aktif dengan akun Admin atau Superadmin." }, 403);
    }

    const { data: outlet, error: outletError } = await adminClient
      .from("outlets")
      .select("id, settings")
      .eq("id", callerOutletId)
      .maybeSingle();
    if (outletError) {
      console.error("Failed to load work schedule settings:", outletError.message);
      return jsonResponse({ error: "Gagal memuat pengaturan jadwal outlet." }, 500);
    }
    if (!outlet) return jsonResponse({ error: "Outlet aktif tidak ditemukan." }, 404);

    const settings = isRecord(outlet.settings) ? outlet.settings : {};
    if (payload.action === "get_work_schedule_settings") {
      return jsonResponse({
        scheduleSettings: normalizeOutletScheduleSettings(settings.workSchedule),
      });
    }

    const scheduleSettings = validateOutletScheduleSettings(payload.scheduleSettings);
    if (!scheduleSettings) {
      return jsonResponse({ error: "Format pengaturan jadwal outlet tidak valid." }, 400);
    }

    const currentCodes = Object.keys(
      normalizeOutletScheduleSettings(settings.workSchedule).shiftTemplates
    );
    const nextCodes = new Set(Object.keys(scheduleSettings.shiftTemplates));
    const removedCodes = currentCodes.filter(code => !nextCodes.has(code));
    if (removedCodes.length) {
      const dateParts = new Intl.DateTimeFormat("en", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const part = (type: string) => dateParts.find(item => item.type === type)?.value || "";
      const jakartaToday = `${part("year")}-${part("month")}-${part("day")}`;
      const { data: activeSchedules, error: schedulesError } = await adminClient
        .from("work_schedules")
        .select("week_end, schedule")
        .eq("outlet_id", outlet.id)
        .gte("week_end", jakartaToday);
      if (schedulesError) {
        console.error("Failed to check active schedules before removing shift codes:", schedulesError.message);
        return jsonResponse({ error: "Gagal memeriksa jadwal aktif sebelum menghapus kode shift." }, 500);
      }
      const removedCodeSet = new Set(removedCodes);
      const codeInUse = (activeSchedules || []).some(row => {
        const employees = Array.isArray(row.schedule?.employees)
          ? row.schedule.employees
          : [];
        return employees.some((employee: any) =>
          Object.values(employee.shifts || {}).some(value =>
            removedCodeSet.has(String(value || "").trim().toUpperCase())
          )
        );
      });
      if (codeInUse) {
        return jsonResponse({
          error: "Kode shift masih dipakai jadwal aktif. Ganti shift pada semua jadwal hari ini/masa depan terlebih dahulu.",
        }, 409);
      }
    }

    const { error: updateError } = await adminClient
      .from("outlets")
      .update({ settings: { ...settings, workSchedule: scheduleSettings } })
      .eq("id", outlet.id);
    if (updateError) {
      console.error("Failed to save work schedule settings:", updateError.message);
      return jsonResponse({ error: "Gagal menyimpan pengaturan jadwal outlet." }, 500);
    }
    return jsonResponse({ success: true, scheduleSettings });
  }

  if (payload.action === "list_outlets") {
    if (!callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat melihat daftar outlet." }, 403);
    }

    const { data, error } = await adminClient
      .from("outlets")
      .select("id, name, settings, active_until, active_until_time")
      .order("name", { ascending: true });
    if (error) {
      console.error("Failed to list outlets:", error.message);
      return jsonResponse({ error: "Gagal memuat daftar outlet." }, 500);
    }
    const outlets = (data ?? []).map(outlet => {
      const settings = isRecord(outlet.settings) ? outlet.settings : {};
      const branding = isRecord(settings.websiteBranding) ? settings.websiteBranding : {};
      const logoPath = typeof branding.logoPath === "string" ? branding.logoPath : "";
      return {
        id: outlet.id,
        name: outlet.name,
        activeUntil: outlet.active_until,
        activeUntilTime: outlet.active_until_time?.slice(0, 5) || "00:00",
        currencyCode: getOutletCurrencyCode(settings),
        recipeImageUploadsEnabled: recipeImageUploadsAreEnabled(settings),
        ...getInventoryModeState(settings),
        logoUrl: logoPath
          ? adminClient.storage.from(outletBrandingBucket).getPublicUrl(logoPath).data.publicUrl
          : "",
      };
    });
    return jsonResponse({ outlets });
  }

  if (payload.action === "delete_outlet") {
    if (!callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat menghapus outlet." }, 403);
    }
    if (!isUuid(payload.outletId)) {
      return jsonResponse({ error: "Outlet yang akan dihapus tidak valid." }, 400);
    }

    const outletId = payload.outletId;
    const { data: outlet, error: outletError } = await adminClient
      .from("outlets")
      .select("id, name")
      .eq("id", outletId)
      .maybeSingle();
    if (outletError) {
      console.error("Failed to load outlet for deletion:", outletError.message);
      return jsonResponse({ error: "Gagal memuat outlet yang akan dihapus." }, 500);
    }
    if (!outlet) return jsonResponse({ error: "Outlet tidak ditemukan." }, 404);

    const usersToDelete: Array<{
      id: string;
      appMetadata: Record<string, unknown>;
    }> = [];
    const superadminsToUnselect: Array<{
      id: string;
      appMetadata: Record<string, unknown>;
    }> = [];
    const perPage = 1000;
    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to find users assigned to deleted outlet:", error.message);
        return jsonResponse({ error: "Gagal memeriksa akun yang terhubung ke outlet." }, 500);
      }
      for (const candidate of data.users) {
        const appMetadata = isRecord(candidate.app_metadata) ? candidate.app_metadata : {};
        const role = String(appMetadata.role || "").toLowerCase();
        if (role !== "superadmin" && appMetadata.outlet_id === outletId) {
          usersToDelete.push({ id: candidate.id, appMetadata });
        } else if (role === "superadmin" && appMetadata.current_outlet_id === outletId) {
          superadminsToUnselect.push({ id: candidate.id, appMetadata });
        }
      }
      if (data.users.length < perPage) break;
    }

    const { error: deleteError } = await adminClient.rpc("delete_outlet_cascade", {
      p_outlet_id: outletId,
    });
    if (deleteError) {
      console.error("Failed to delete outlet and its operational data:", deleteError.message);
      return jsonResponse({ error: "Outlet atau data operasionalnya gagal dihapus." }, 500);
    }

    const warnings: string[] = [];
    for (const candidate of usersToDelete) {
      const { error } = await adminClient.auth.admin.deleteUser(candidate.id);
      if (error) {
        console.error(`Failed to delete user ${candidate.id} assigned to deleted outlet:`, error.message);
        const appMetadata = { ...candidate.appMetadata };
        delete appMetadata.outlet_id;
        delete appMetadata.current_outlet_id;
        const { error: unassignError } = await adminClient.auth.admin.updateUserById(candidate.id, {
          app_metadata: appMetadata,
        });
        if (unassignError) {
          console.error(`Failed to unassign user ${candidate.id} after deletion failed:`, unassignError.message);
          warnings.push("Sebagian akun pengguna gagal dihapus dan masih perlu ditangani.");
        } else {
          warnings.push("Sebagian akun pengguna gagal dihapus, tetapi sudah dilepas dari outlet.");
        }
      }
    }

    for (const candidate of superadminsToUnselect) {
      const appMetadata = { ...candidate.appMetadata };
      delete appMetadata.current_outlet_id;
      const { error } = await adminClient.auth.admin.updateUserById(candidate.id, {
        app_metadata: appMetadata,
      });
      if (error) {
        console.error(`Failed to clear active outlet for superadmin ${candidate.id}:`, error.message);
        warnings.push("Akun Superadmin masih perlu mengosongkan outlet aktifnya.");
      }
    }

    for (const bucketName of [outletBrandingBucket, paymentMethodQrBucket]) {
      const { data: bucket, error: bucketError } = await adminClient.storage.getBucket(bucketName);
      if (bucketError?.statusCode === "404") continue;
      if (bucketError || !bucket) {
        console.error(`Failed to check deleted outlet storage bucket ${bucketName}:`, bucketError?.message || "Bucket not found.");
        warnings.push("Sebagian file logo, branding, atau gambar QR outlet mungkin masih tersimpan.");
        continue;
      }

      const folderPaths = [outletId];
      const storagePaths: string[] = [];
      let storageListFailed = false;
      while (folderPaths.length) {
        const folderPath = folderPaths.pop();
        if (!folderPath) continue;
        for (let offset = 0; ; offset += 1000) {
          const { data: files, error } = await adminClient.storage
            .from(bucketName)
            .list(folderPath, { limit: 1000, offset });
          if (error) {
            console.error(`Failed to list deleted outlet files in ${bucketName}:`, error.message);
            warnings.push("Sebagian file logo, branding, atau gambar QR outlet mungkin masih tersimpan.");
            storageListFailed = true;
            break;
          }
          for (const file of files ?? []) {
            const path = `${folderPath}/${file.name}`;
            if (file.id) storagePaths.push(path);
            else folderPaths.push(path);
          }
          if (!files || files.length < 1000) break;
        }
        if (storageListFailed) break;
      }

      for (let offset = 0; offset < storagePaths.length; offset += 100) {
        const { error } = await adminClient.storage
          .from(bucketName)
          .remove(storagePaths.slice(offset, offset + 100));
        if (error) {
          console.error(`Failed to remove deleted outlet files from ${bucketName}:`, error.message);
          warnings.push("Sebagian file logo, branding, atau gambar QR outlet mungkin masih tersimpan.");
          break;
        }
      }
    }

    return jsonResponse({
      success: true,
      outletName: outlet.name,
      warnings: [...new Set(warnings)],
    });
  }

  if (payload.action === "create_outlet") {
    if (!callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat menambah outlet." }, 403);
    }
    const name = typeof payload.name === "string" ? payload.name.trim() : "";
    if (name.length < 1 || name.length > 100) {
      return jsonResponse({ error: "Nama outlet harus berisi 1 sampai 100 karakter." }, 400);
    }

    const { data, error } = await adminClient
      .from("outlets")
      .insert({
        name,
        created_by: caller.id,
        settings: { workSchedule: EMPTY_OUTLET_SCHEDULE_SETTINGS },
      })
      .select("id, name, active_until, active_until_time")
      .single();
    if (error || !data) {
      if (error?.code === "23505") {
        return jsonResponse({ error: "Nama outlet tersebut sudah digunakan." }, 409);
      }
      console.error("Failed to create outlet:", error?.message || "No outlet returned.");
      return jsonResponse({ error: "Gagal membuat outlet baru." }, 500);
    }
    return jsonResponse({
      success: true,
      outlet: {
        id: data.id,
        name: data.name,
        activeUntil: data.active_until,
        activeUntilTime: data.active_until_time?.slice(0, 5) || "00:00",
      },
    }, 201);
  }

  if (payload.action === "select_outlet") {
    if (!callerIsSuperadmin || !isUuid(payload.outletId)) {
      return jsonResponse({ error: "Outlet yang dipilih tidak valid atau akses ditolak." }, 403);
    }
    const { data: outlet, error: outletError } = await adminClient
      .from("outlets")
      .select("id")
      .eq("id", payload.outletId)
      .maybeSingle();
    if (outletError) {
      console.error("Failed to verify outlet selection:", outletError.message);
      return jsonResponse({ error: "Gagal memverifikasi outlet." }, 500);
    }
    if (!outlet) return jsonResponse({ error: "Outlet tidak ditemukan." }, 404);

    const { error } = await adminClient.auth.admin.updateUserById(caller.id, {
      app_metadata: {
        ...caller.app_metadata,
        current_outlet_id: outlet.id,
      },
    });
    if (error) {
      console.error("Failed to set active outlet:", error.message);
      return jsonResponse({ error: "Gagal mengaktifkan outlet." }, 500);
    }
    return jsonResponse({ success: true, outletId: outlet.id });
  }

  if (payload.action === "clear_current_outlet") {
    if (!callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat mengubah outlet aktif." }, 403);
    }
    const appMetadata = { ...caller.app_metadata };
    delete appMetadata.current_outlet_id;
    const { error } = await adminClient.auth.admin.updateUserById(caller.id, {
      app_metadata: appMetadata,
    });
    if (error) {
      console.error("Failed to clear active outlet:", error.message);
      return jsonResponse({ error: "Gagal mengosongkan outlet aktif." }, 500);
    }
    return jsonResponse({ success: true });
  }

  async function countOtherActiveSuperadmins(excludedUserId: string): Promise<{
    count: number;
    error?: string;
  }> {
    let count = 0;
    const perPage = 1000;
    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to verify active superadmin count:", error.message);
        return { count, error: "Tidak dapat memeriksa akun Superadmin aktif." };
      }
      count += data.users.filter((user) =>
        user.id !== excludedUserId &&
        String(user.app_metadata?.role || "").toLowerCase() === "superadmin" &&
        isAccountActive(user)
      ).length;
      if (data.users.length < perPage) break;
    }
    return { count };
  }

  if (payload.action === "bootstrap_status") {
    const bootstrapUserId = Deno.env.get("BOOTSTRAP_ADMIN_USER_ID");
    if (!bootstrapUserId || caller.id !== bootstrapUserId || callerIsAdmin) {
      return jsonResponse({ available: false });
    }

    const perPage = 1000;
    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to check bootstrap status:", error.message);
        return jsonResponse({ error: "Tidak dapat memeriksa status aktivasi admin." }, 500);
      }

      const existingAdmin = data.users.some((user) =>
        ["admin", "superadmin"].includes(String(user.app_metadata?.role || "").toLowerCase())
      );
      if (existingAdmin) {
        return jsonResponse({ available: false });
      }
      if (data.users.length < perPage) break;
    }

    return jsonResponse({ available: true });
  }

  if (payload.action === "bootstrap") {
    const bootstrapUserId = Deno.env.get("BOOTSTRAP_ADMIN_USER_ID");
    if (!bootstrapUserId) {
      return jsonResponse({ error: "Bootstrap admin belum dikonfigurasi." }, 403);
    }
    if (caller.id !== bootstrapUserId) {
      return jsonResponse({ error: "Akun ini tidak diizinkan menjadi admin pertama." }, 403);
    }

    const perPage = 1000;
    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to check existing admins:", error.message);
        return jsonResponse({ error: "Tidak dapat memeriksa akun admin yang sudah ada." }, 500);
      }

      const existingAdmin = data.users.some((user) =>
        ["admin", "superadmin"].includes(String(user.app_metadata?.role || "").toLowerCase())
      );
      if (existingAdmin) {
        return jsonResponse({ error: "Admin sudah tersedia; bootstrap pertama ditutup." }, 409);
      }
      if (data.users.length < perPage) break;
    }

    const { data: defaultOutlet, error: defaultOutletError } = await adminClient
      .from("outlets")
      .select("id")
      .eq("name", "KoPinisi Coffee & Eatery")
      .maybeSingle();
    if (defaultOutletError || !defaultOutlet) {
      console.error("Failed to locate the default outlet:", defaultOutletError?.message || "No outlet found.");
      return jsonResponse({ error: "Outlet utama belum tersedia." }, 500);
    }

    const { error } = await adminClient.auth.admin.updateUserById(caller.id, {
      app_metadata: {
        ...caller.app_metadata,
        role: "admin",
        outlet_id: defaultOutlet.id,
      },
    });
    if (error) {
      console.error("Failed to bootstrap admin:", error.message);
      return jsonResponse({ error: "Gagal mengaktifkan role admin." }, 500);
    }

    return jsonResponse({ success: true, role: "admin" });
  }

  if (!callerIsAdmin) {
    return jsonResponse({ error: "Aksi ini hanya tersedia untuk Admin atau Superadmin." }, 403);
  }

  if (
    payload.action === "save_payment_method_config" ||
    payload.action === "delete_payment_method"
  ) {
    if (!isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum mengelola metode pembayaran." }, 409);
    }
    const paymentMethodId = Number(payload.paymentMethodId);
    if (!Number.isSafeInteger(paymentMethodId) || paymentMethodId <= 0) {
      return jsonResponse({ error: "Metode pembayaran yang dipilih tidak valid." }, 400);
    }

    const { data: method, error: methodError } = await adminClient
      .from("payment_methods")
      .select("id, qr_image_path, icon_key, cash_quick_amounts")
      .eq("id", paymentMethodId)
      .eq("outlet_id", callerOutletId)
      .maybeSingle();
    if (methodError) {
      console.error("Failed to load payment method configuration:", methodError.message);
      return jsonResponse({ error: "Gagal memuat metode pembayaran." }, 500);
    }
    if (!method) return jsonResponse({ error: "Metode pembayaran tidak ditemukan." }, 404);

    if (payload.action === "delete_payment_method") {
      const { error: deleteError } = await adminClient
        .from("payment_methods")
        .delete()
        .eq("id", paymentMethodId)
        .eq("outlet_id", callerOutletId);
      if (deleteError) {
        console.error("Failed to delete payment method:", deleteError.message);
        return jsonResponse({ error: "Metode pembayaran gagal dihapus." }, 500);
      }

      const warnings: string[] = [];
      if (typeof method.qr_image_path === "string" && method.qr_image_path) {
        const { error: removeError } = await adminClient.storage
          .from(paymentMethodQrBucket)
          .remove([method.qr_image_path]);
        if (removeError) {
          console.error("Failed to remove payment method QR image:", removeError.message);
          warnings.push("Gambar QR metode pembayaran mungkin masih tersimpan.");
        }
      }
      return jsonResponse({ success: true, warnings });
    }

    const title = typeof payload.title === "string" ? payload.title.trim() : "";
    const paymentType = payload.paymentType;
    if (!title || title.length > 80) {
      return jsonResponse({ error: "Judul metode pembayaran wajib diisi dan maksimal 80 karakter." }, 400);
    }
    if (!["cash", "manual", "qr_static"].includes(String(paymentType))) {
      return jsonResponse({ error: "Jenis pembayaran tidak valid." }, 400);
    }
    const iconKey = typeof payload.iconKey === "string"
      ? payload.iconKey
      : typeof method.icon_key === "string"
        ? method.icon_key
        : "other";
    if (!["cash", "qris", "transfer", "ewallet", "edc", "other"].includes(iconKey)) {
      return jsonResponse({ error: "Ikon metode pembayaran tidak valid." }, 400);
    }
    if (typeof payload.isActive !== "boolean") {
      return jsonResponse({ error: "Status metode pembayaran tidak valid." }, 400);
    }
    if (typeof payload.includeInCashClosing !== "boolean") {
      return jsonResponse({ error: "Pengaturan kas akhir metode pembayaran tidak valid." }, 400);
    }
    let cashQuickAmounts: number[] | null = null;
    if (paymentType === "cash") {
      if (!isValidCashQuickAmounts(payload.cashQuickAmounts)) {
        return jsonResponse({
          error: "Nominal cepat harus berupa daftar bilangan bulat positif, maksimal 12 digit, tanpa duplikat.",
        }, 400);
      }
      cashQuickAmounts = payload.cashQuickAmounts;
    }
    const removeQrImage = payload.removeQrImage === true;
    const qrImage = payload.qrDataUrl === null || payload.qrDataUrl === undefined
      ? null
      : decodeOutletLogo(payload.qrDataUrl);
    if (payload.qrDataUrl !== null && payload.qrDataUrl !== undefined && !qrImage) {
      return jsonResponse({
        error: "Gambar QR harus PNG, JPG, atau WebP yang valid dan maksimal 1 MB.",
      }, 400);
    }
    const previousQrPath = typeof method.qr_image_path === "string"
      ? method.qr_image_path
      : "";
    if (qrImage && paymentType !== "qr_static") {
      return jsonResponse({ error: "Gambar QR hanya dapat digunakan pada metode QR statis." }, 400);
    }
    if (paymentType === "qr_static" && (removeQrImage || (!qrImage && !previousQrPath))) {
      return jsonResponse({ error: "Upload gambar QR sebelum mengaktifkan metode QR statis." }, 400);
    }

    let uploadedQrPath = "";
    let qrImagePath = removeQrImage ? "" : previousQrPath;
    if (qrImage) {
      const { data: bucket, error: bucketError } = await adminClient.storage
        .getBucket(paymentMethodQrBucket);
      if (bucketError && bucketError.statusCode !== "404") {
        console.error("Failed to check payment method QR bucket:", bucketError.message);
        return jsonResponse({ error: "Tidak dapat menyiapkan penyimpanan QR." }, 500);
      }
      if (bucketError || !bucket) {
        const { error: createBucketError } = await adminClient.storage.createBucket(
          paymentMethodQrBucket,
          {
            public: true,
            fileSizeLimit: outletBrandingMaxLogoBytes,
            allowedMimeTypes: [...allowedOutletLogoTypes],
          },
        );
        if (createBucketError) {
          console.error("Failed to create payment method QR bucket:", createBucketError.message);
          return jsonResponse({ error: "Gagal menyiapkan penyimpanan gambar QR." }, 500);
        }
      } else if (!bucket.public) {
        console.error("Payment method QR bucket exists but is not public.");
        return jsonResponse({ error: "Penyimpanan gambar QR harus dapat diakses oleh Kasir." }, 500);
      }

      uploadedQrPath = `${callerOutletId}/${paymentMethodId}-${crypto.randomUUID()}`;
      const { error: uploadError } = await adminClient.storage
        .from(paymentMethodQrBucket)
        .upload(uploadedQrPath, qrImage.bytes, {
          contentType: qrImage.contentType,
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) {
        console.error("Failed to upload payment method QR image:", uploadError.message);
        return jsonResponse({ error: "Gagal mengunggah gambar QR." }, 500);
      }
      qrImagePath = uploadedQrPath;
    }

    const callerClient = createClient(supabaseUrl, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });
    const { data: updatedMethod, error: updateError } = await callerClient
      .from("payment_methods")
      .update({
        title,
        is_active: payload.isActive,
        payment_type: paymentType,
        include_in_cash_closing: payload.includeInCashClosing,
        ...(cashQuickAmounts !== null
          ? { cash_quick_amounts: cashQuickAmounts }
          : {}),
        icon_key: iconKey,
        qr_image_path: qrImagePath || null,
      })
      .eq("id", paymentMethodId)
      .eq("outlet_id", callerOutletId)
      .select("id, title, is_active, sort_order, payment_type, include_in_cash_closing, cash_quick_amounts, icon_key, qr_image_path")
      .single();
    if (updateError) {
      if (uploadedQrPath) {
        const { error: cleanupError } = await adminClient.storage
          .from(paymentMethodQrBucket)
          .remove([uploadedQrPath]);
        if (cleanupError) {
          console.error("Failed to clean up rejected payment method QR image:", cleanupError.message);
        }
      }
      console.error("Failed to update payment method configuration:", updateError.message);
      const isDuplicate = updateError.code === "23505";
      const missingOutletContext = updateError.message.includes(
        "Pilih outlet sebelum mengakses data outlet.",
      );
      return jsonResponse({
        error: isDuplicate
          ? "Judul metode pembayaran tersebut sudah digunakan."
          : missingOutletContext
          ? "Outlet aktif belum terbaca. Pilih outlet kembali, lalu coba simpan lagi."
          : "Pengaturan metode pembayaran gagal disimpan.",
      }, isDuplicate || missingOutletContext ? 409 : 500);
    }

    const warnings: string[] = [];
    if (previousQrPath && previousQrPath !== qrImagePath) {
      const { error: removeError } = await adminClient.storage
        .from(paymentMethodQrBucket)
        .remove([previousQrPath]);
      if (removeError) {
        console.error("Failed to remove replaced payment method QR image:", removeError.message);
        warnings.push("Gambar QR sebelumnya mungkin masih tersimpan.");
      }
    }
    const qrImageUrl = qrImagePath
      ? adminClient.storage.from(paymentMethodQrBucket).getPublicUrl(qrImagePath).data.publicUrl
      : "";
    return jsonResponse({
      success: true,
      method: { ...updatedMethod, qr_image_url: qrImageUrl },
      warnings,
    });
  }

  if (payload.action === "list_users") {
    if (!isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum mengelola akun." }, 409);
    }
    const users: Array<Record<string, unknown>> = [];
    const perPage = 1000;

    for (let page = 1; ; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
      if (error) {
        console.error("Failed to list users:", error.message);
        return jsonResponse({ error: "Gagal memuat daftar akun." }, 500);
      }

      const visibleUsers = data.users.filter((user) => {
        const accountRole = String(user.app_metadata?.role || "").toLowerCase();
        return accountRole === "superadmin"
          ? callerIsSuperadmin
          : user.app_metadata?.outlet_id === callerOutletId;
      });
      users.push(...visibleUsers.map((user) => {
        const fullName = user.user_metadata?.full_name;
        const name = user.user_metadata?.name;
        const metadataName = typeof fullName === "string" && fullName.trim()
          ? fullName.trim()
          : typeof name === "string"
            ? name.trim()
            : "";
        const metadataPhone = user.user_metadata?.phone;
        return {
          id: user.id,
          email: user.email ?? "",
          phone: typeof metadataPhone === "string" && metadataPhone.trim()
            ? metadataPhone.trim()
            : user.phone || "",
          display_name: metadataName,
          role: validRoles.includes(user.app_metadata?.role)
            ? user.app_metadata.role
            : "waiter",
          outlet_id: user.app_metadata?.outlet_id ?? null,
          status: isAccountActive(user) ? "active" : "inactive",
          created_at: user.created_at,
        };
      }));

      if (data.users.length < perPage) break;
    }

    return jsonResponse({ users });
  }

  if (payload.action === "create_user") {
    if (!isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum membuat akun." }, 409);
    }
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const password = typeof payload.password === "string" ? payload.password : "";
    const phone = typeof payload.phone === "string" ? payload.phone.trim() : "";
    const displayName = typeof payload.displayName === "string" ? payload.displayName.trim() : "";
    const role = payload.role;

    if (!isValidEmail(email) || password.length < 6 || phone.length > 40 ||
      displayName.length > 100 || typeof role !== "string" || !validRoles.includes(role)) {
      return jsonResponse({ error: "Email, role, atau detail akun tidak valid. Password minimal 6 karakter." }, 400);
    }
    if (role.toLowerCase() === "superadmin" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Admin tidak dapat membuat akun Superadmin." }, 403);
    }
    if (role.toLowerCase() === "tester" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat memberikan role Testing." }, 403);
    }
    const { data, error } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: {
        role,
        account_status: "active",
        ...(role.toLowerCase() === "superadmin" ? {} : { outlet_id: callerOutletId }),
      },
      user_metadata: { full_name: displayName, phone },
    });
    if (error || !data.user) {
      console.error("Failed to create managed user:", error?.message || "User creation returned no user.");
      return jsonResponse({ error: "Gagal membuat akun. Pastikan email belum digunakan dan data akun valid." }, 400);
    }

    return jsonResponse({
      success: true,
      user: {
        id: data.user.id,
        email: data.user.email ?? email,
        phone,
        display_name: displayName,
        role,
        outlet_id: role.toLowerCase() === "superadmin" ? null : callerOutletId,
        status: "active",
        created_at: data.user.created_at,
      },
    }, 201);
  }

  if (payload.action === "update_user") {
    if (!isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum mengelola akun." }, 409);
    }
    const userId = payload.userId;
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const password = typeof payload.password === "string" ? payload.password : "";
    const phone = typeof payload.phone === "string" ? payload.phone.trim() : "";
    const displayName = typeof payload.displayName === "string" ? payload.displayName.trim() : "";
    const role = payload.role;
    const status = payload.status;

    if (!isUuid(userId) || !isValidEmail(email) || (password.length > 0 && password.length < 6) ||
      phone.length > 40 || displayName.length > 100 || typeof role !== "string" || !validRoles.includes(role) ||
      (status !== undefined && status !== "active" && status !== "inactive")) {
      return jsonResponse({ error: "Email, role, atau detail akun tidak valid. Password baru minimal 6 karakter." }, 400);
    }

    const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
    if (targetError || !targetData.user) {
      return jsonResponse({ error: "Akun tidak ditemukan." }, 404);
    }

    const targetRole = String(targetData.user.app_metadata?.role || "").toLowerCase();
    if (
      !callerIsSuperadmin &&
      role.toLowerCase() === "tester" &&
      targetRole !== "tester"
    ) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat memberikan role Testing." }, 403);
    }
    if (!callerIsSuperadmin && (targetRole === "superadmin" || role.toLowerCase() === "superadmin")) {
      return jsonResponse({ error: "Admin tidak dapat melihat atau mengubah akun Superadmin." }, 403);
    }
    if (
      targetRole !== "superadmin" &&
      targetData.user.app_metadata?.outlet_id !== callerOutletId
    ) {
      return jsonResponse({ error: "Akun hanya dapat dikelola dari outletnya sendiri." }, 403);
    }
    const targetWasPrivileged = targetRole === "admin" || targetRole === "superadmin";
    if (userId === caller.id && status === "inactive") {
      return jsonResponse({ error: "Akun Superadmin yang sedang digunakan tidak dapat dinonaktifkan." }, 409);
    }
    if (status === "inactive" && targetRole === "superadmin") {
      const activeSuperadmins = await countOtherActiveSuperadmins(userId);
      if (activeSuperadmins.error) {
        return jsonResponse({ error: activeSuperadmins.error }, 500);
      }
      if (activeSuperadmins.count === 0) {
        return jsonResponse({ error: "Superadmin aktif terakhir tidak dapat dinonaktifkan." }, 409);
      }
    }
    if (targetWasPrivileged && !["admin", "superadmin"].includes(role.toLowerCase())) {
      const perPage = 1000;
      let privilegedCount = 0;
      for (let page = 1; ; page += 1) {
        const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
        if (error) {
          console.error("Failed to verify privileged user count:", error.message);
          return jsonResponse({ error: "Tidak dapat memeriksa jumlah akun istimewa." }, 500);
        }
        privilegedCount += data.users.filter((user) =>
          ["admin", "superadmin"].includes(String(user.app_metadata?.role || "").toLowerCase())
        ).length;
        if (data.users.length < perPage) break;
      }
      if (privilegedCount <= 1) {
        return jsonResponse({ error: "Akun Admin/Superadmin terakhir tidak dapat diturunkan rolenya." }, 409);
      }
    }

    const existingMetadata = isRecord(targetData.user.user_metadata) ? targetData.user.user_metadata : {};
    const existingAppMetadata = isRecord(targetData.user.app_metadata) ? targetData.user.app_metadata : {};
    const nextAppMetadata = { ...existingAppMetadata, role };
    if (role.toLowerCase() === "superadmin") {
      delete nextAppMetadata.outlet_id;
      if (targetRole !== "superadmin") delete nextAppMetadata.current_outlet_id;
    } else {
      nextAppMetadata.outlet_id = targetRole === "superadmin"
        ? callerOutletId
        : targetData.user.app_metadata?.outlet_id;
    }
    const { error } = await adminClient.auth.admin.updateUserById(userId, {
      email,
      email_confirm: true,
      ...(password ? { password } : {}),
      ...(status === undefined ? {} : {
        ban_duration: status === "inactive" ? "876000h" : "none",
      }),
      app_metadata: {
        ...nextAppMetadata,
        ...(status === undefined ? {} : { account_status: status }),
      },
      user_metadata: { ...existingMetadata, full_name: displayName, phone },
    });
    if (error) {
      console.error("Failed to update managed user:", error.message);
      return jsonResponse({ error: "Gagal menyimpan perubahan akun. Periksa email dan data yang dimasukkan." }, 400);
    }

    return jsonResponse({ success: true, userId, role, ...(status === undefined ? {} : { status }) });
  }

  if (payload.action === "set_user_status") {
    if (!isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum mengelola akun." }, 409);
    }
    const userId = payload.userId;
    const status = payload.status;
    if (!isUuid(userId) || (status !== "active" && status !== "inactive")) {
      return jsonResponse({ error: "ID akun atau status tidak valid." }, 400);
    }
    if (userId === caller.id && status === "inactive") {
      return jsonResponse({ error: "Akun Superadmin yang sedang digunakan tidak dapat dinonaktifkan." }, 409);
    }

    const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
    if (targetError || !targetData.user) {
      return jsonResponse({ error: "Akun tidak ditemukan." }, 404);
    }

    const targetRole = String(targetData.user.app_metadata?.role || "").toLowerCase();
    if (
      targetRole !== "superadmin" &&
      targetData.user.app_metadata?.outlet_id !== callerOutletId
    ) {
      return jsonResponse({ error: "Akun hanya dapat dikelola dari outletnya sendiri." }, 403);
    }
    if (!callerIsSuperadmin && targetRole === "superadmin") {
      return jsonResponse({ error: "Admin tidak dapat mengubah status akun Superadmin." }, 403);
    }
    if (status === "inactive" && targetRole === "superadmin") {
      const activeSuperadmins = await countOtherActiveSuperadmins(userId);
      if (activeSuperadmins.error) {
        return jsonResponse({ error: activeSuperadmins.error }, 500);
      }
      if (activeSuperadmins.count === 0) {
        return jsonResponse({ error: "Superadmin aktif terakhir tidak dapat dinonaktifkan." }, 409);
      }
    }

    const existingAppMetadata = isRecord(targetData.user.app_metadata) ? targetData.user.app_metadata : {};
    const { error } = await adminClient.auth.admin.updateUserById(userId, {
      ban_duration: status === "inactive" ? "876000h" : "none",
      app_metadata: { ...existingAppMetadata, account_status: status },
    });
    if (error) {
      console.error("Failed to update account status:", error.message);
      return jsonResponse({ error: "Gagal mengubah status akun." }, 500);
    }

    return jsonResponse({ success: true, userId, status });
  }

  if (payload.action === "delete_user") {
    if (!isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum mengelola akun." }, 409);
    }
    const userId = payload.userId;
    if (!isUuid(userId)) {
      return jsonResponse({ error: "ID akun tidak valid." }, 400);
    }
    if (userId === caller.id) {
      return jsonResponse({ error: "Akun Superadmin yang sedang digunakan tidak dapat dihapus." }, 409);
    }

    const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
    if (targetError || !targetData.user) {
      return jsonResponse({ error: "Akun tidak ditemukan." }, 404);
    }

    const targetRole = String(targetData.user.app_metadata?.role || "").toLowerCase();
    if (
      targetRole !== "superadmin" &&
      targetData.user.app_metadata?.outlet_id !== callerOutletId
    ) {
      return jsonResponse({ error: "Akun hanya dapat dikelola dari outletnya sendiri." }, 403);
    }
    if (!callerIsSuperadmin && targetRole === "superadmin") {
      return jsonResponse({ error: "Admin tidak dapat menghapus akun Superadmin." }, 403);
    }
    if (targetRole === "superadmin") {
      const activeSuperadmins = await countOtherActiveSuperadmins(userId);
      if (activeSuperadmins.error) {
        return jsonResponse({ error: activeSuperadmins.error }, 500);
      }
      if (activeSuperadmins.count === 0) {
        return jsonResponse({ error: "Superadmin aktif terakhir tidak dapat dihapus." }, 409);
      }
    }

    const { error } = await adminClient.auth.admin.deleteUser(userId, false);
    if (error) {
      console.error("Failed to permanently delete managed user:", error.message);
      return jsonResponse({ error: "Gagal menghapus akun secara permanen." }, 500);
    }

    return jsonResponse({ success: true, userId });
  }

  if (payload.action === "set_role") {
    if (!isUuid(callerOutletId)) {
      return jsonResponse({ error: "Pilih outlet sebelum mengelola akun." }, 409);
    }
    const userId = payload.userId;
    const role = payload.role;

    if (
      !isUuid(userId) ||
      typeof role !== "string" ||
      !validRoles.includes(role)
    ) {
      return jsonResponse({ error: "ID akun atau role tidak valid." }, 400);
    }
    if (role === "superadmin" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat memberikan role Superadmin." }, 403);
    }

    const { data: targetData, error: targetError } = await adminClient.auth.admin.getUserById(userId);
    if (targetError || !targetData.user) {
      return jsonResponse({ error: "Akun tidak ditemukan." }, 404);
    }

    const targetRole = String(targetData.user.app_metadata?.role || "").toLowerCase();
    if (!callerIsSuperadmin && role.toLowerCase() === "tester" && targetRole !== "tester") {
      return jsonResponse({ error: "Hanya Superadmin yang dapat memberikan role Testing." }, 403);
    }
    if (
      targetRole !== "superadmin" &&
      targetData.user.app_metadata?.outlet_id !== callerOutletId
    ) {
      return jsonResponse({ error: "Akun hanya dapat dikelola dari outletnya sendiri." }, 403);
    }
    const targetWasPrivileged = targetRole === "admin" || targetRole === "superadmin";
    if (targetRole === "superadmin" && !callerIsSuperadmin) {
      return jsonResponse({ error: "Hanya Superadmin yang dapat mengubah role akun Superadmin." }, 403);
    }
    if (targetWasPrivileged && !["admin", "superadmin"].includes(role)) {
      let privilegedCount = 0;
      const perPage = 1000;

      for (let page = 1; ; page += 1) {
        const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage });
        if (error) {
          console.error("Failed to verify privileged user count:", error.message);
          return jsonResponse({ error: "Tidak dapat memeriksa jumlah akun istimewa." }, 500);
        }

        privilegedCount += data.users.filter((user) =>
          ["admin", "superadmin"].includes(String(user.app_metadata?.role || "").toLowerCase())
        ).length;
        if (data.users.length < perPage) break;
      }

      if (privilegedCount <= 1) {
        return jsonResponse({ error: "Akun Admin/Superadmin terakhir tidak dapat diturunkan rolenya." }, 409);
      }
    }

    const nextAppMetadata = { ...targetData.user.app_metadata, role };
    if (role.toLowerCase() === "superadmin") {
      delete nextAppMetadata.outlet_id;
      if (targetRole !== "superadmin") delete nextAppMetadata.current_outlet_id;
    } else {
      nextAppMetadata.outlet_id = targetRole === "superadmin"
        ? callerOutletId
        : targetData.user.app_metadata?.outlet_id;
    }

    const { error } = await adminClient.auth.admin.updateUserById(userId, {
      app_metadata: nextAppMetadata,
    });
    if (error) {
      console.error("Failed to update user role:", error.message);
      return jsonResponse({ error: "Gagal mengubah role akun." }, 500);
    }

    return jsonResponse({ success: true, userId, role });
  }

  return jsonResponse({ error: "Aksi tidak dikenali." }, 400);
});
