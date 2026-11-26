const MINUTES_PER_DAY = 24 * 60;
const SCHEDULE_NAME_ALIASES = new Map([
  ["risky", "riki"],
  ["candra", "chandra"],
  ["rizky b", "rizki"],
  ["hazriel", "ariel"]
]);

export const SHIFT_HOURS_DESCRIPTION =
  "Jam WIB: M 09.30–17.30 · MD 13.00–21.00 (Server dan Barista 14.00–22.00) · E 16.00–00.00 (hari berikutnya) · MS 09.30–13.30 & 20.00–00.00 (hari berikutnya)";

export function scheduleIdentity(value) {
  const normalized = String(value || "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
  return SCHEDULE_NAME_ALIASES.get(normalized) || normalized;
}

function jakartaDateStart(date) {
  return new Date(`${date}T00:00:00+07:00`).getTime();
}

export function getShiftWindow(date, shiftCode, role) {
  const range = getShiftMinuteRange(shiftCode, role);
  if (!range) return null;

  const { startMinute, endMinute } = range;
  const dayStart = jakartaDateStart(date);
  return {
    startAt: dayStart + startMinute * 60_000,
    endAt: dayStart + endMinute * 60_000,
    startLabel: formatMinute(startMinute),
    endLabel: endMinute === MINUTES_PER_DAY ? "00.00" : formatMinute(endMinute)
  };
}

export function getShiftMinuteRange(shiftCode, role) {
  const code = String(shiftCode || "").trim().toUpperCase();
  const normalizedRole = String(role || "").trim().toLowerCase();
  let startMinute;
  let endMinute;

  if (code === "M") {
    startMinute = 9 * 60 + 30;
    endMinute = 17 * 60 + 30;
  } else if (code === "MD") {
    const extendedMiddleShift = normalizedRole === "waiter" || normalizedRole === "barista";
    startMinute = extendedMiddleShift ? 14 * 60 : 13 * 60;
    endMinute = extendedMiddleShift ? 22 * 60 : 21 * 60;
  } else if (code === "E") {
    startMinute = 16 * 60;
    endMinute = MINUTES_PER_DAY;
  } else if (code === "MS") {
    startMinute = 9 * 60 + 30;
    endMinute = MINUTES_PER_DAY;
  } else {
    return null;
  }

  return { startMinute, endMinute };
}

function formatMinute(minute) {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}.${String(minute % 60).padStart(2, "0")}`;
}

export function getInventoryReminderWindow(date, role, shiftCode) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  const code = String(shiftCode || "").trim().toUpperCase();
  if (isSundayDate(date) || !["waiter", "barista", "kitchen"].includes(normalizedRole)) {
    return null;
  }
  if (!["M", "MD", "E"].includes(code)) return null;

  const shift = getShiftWindow(date, code, normalizedRole);
  return shift ? { firstAvailableAt: shift.startAt, deadlineAt: shift.endAt } : null;
}

export function isInventoryComplete(role, shiftCode, date, sessions, movements) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  const code = String(shiftCode || "").trim().toUpperCase();
  const submittedShifts = new Set((sessions || [])
    .filter(session =>
      session.operational_date === date &&
      session.area === normalizedRole &&
      session.is_submitted !== false
    )
    .map(session => session.shift));

  if (normalizedRole === "kitchen") {
    return submittedShifts.has("Opening") && submittedShifts.has("Closing");
  }

  if (!["waiter", "barista"].includes(normalizedRole)) return true;
  if (code === "M") return submittedShifts.has("Opening");
  if (code === "E") return submittedShifts.has("Closing");
  if (code === "MD") {
    return (movements || []).some(movement =>
      movement.operational_date === date && movement.area === normalizedRole
    );
  }
  return true;
}

export function getReminderBucket(now, startsAt, intervalMs = 30 * 60_000) {
  const elapsed = Number(now) - Number(startsAt);
  if (!Number.isFinite(elapsed) || elapsed < 0 || !Number.isFinite(intervalMs) || intervalMs <= 0) {
    return -1;
  }
  return Math.floor(elapsed / intervalMs);
}

export function isSundayDate(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}
