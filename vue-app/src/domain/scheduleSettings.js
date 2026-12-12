import {
  DEFAULT_OUTLET_SCHEDULE_SETTINGS,
  EMPTY_OUTLET_SCHEDULE_SETTINGS,
  describeShiftHours,
  getInventoryStagesForShift,
  isValidShiftCode,
  isOutletClosedDate,
  normalizeOutletScheduleSettings,
  validateOutletScheduleSettings
} from "../../../supabase/functions/_shared/shiftSchedule.js";

export async function loadOutletScheduleSettings(client, outletId) {
  if (!client || !outletId) {
    return normalizeOutletScheduleSettings(DEFAULT_OUTLET_SCHEDULE_SETTINGS);
  }

  const { data, error } = await client
    .from("outlets")
    .select("settings")
    .eq("id", outletId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Outlet aktif tidak ditemukan.");
  return normalizeOutletScheduleSettings(data.settings?.workSchedule);
}

export {
  DEFAULT_OUTLET_SCHEDULE_SETTINGS,
  EMPTY_OUTLET_SCHEDULE_SETTINGS,
  describeShiftHours,
  getInventoryStagesForShift,
  isValidShiftCode,
  isOutletClosedDate,
  normalizeOutletScheduleSettings,
  validateOutletScheduleSettings
};
