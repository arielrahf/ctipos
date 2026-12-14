const MINUTES_PER_DAY = 24 * 60;
const RESERVED_SHIFT_CODES = new Set(["OFF", "IZIN"]);
const INVENTORY_STAGES = ["Opening", "Middle", "Closing"];
const INVENTORY_AREAS = ["waiter", "barista", "kitchen"];
const SCHEDULE_NAME_ALIASES = new Map([
  ["risky", "riki"],
  ["candra", "chandra"],
  ["rizky b", "rizki"],
  ["hazriel", "ariel"]
]);

export const EMPTY_OUTLET_SCHEDULE_SETTINGS = {
  version: 2,
  closedDays: [],
  shiftTemplates: {},
  divisionColors: {}
};

export function scheduleIdentity(value) {
  const normalized = String(value || "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
  return SCHEDULE_NAME_ALIASES.get(normalized) || normalized;
}

function jakartaDateStart(date) {
  return new Date(`${date}T00:00:00+07:00`).getTime();
}

export function getShiftWindow(date, shiftCode, role, scheduleSettings, division = "") {
  const range = getShiftMinuteRange(shiftCode, role, scheduleSettings, division);
  if (!range) return null;

  const dayStart = jakartaDateStart(date);
  const sessions = range.sessions.map(session => ({
    startAt: dayStart + session.startMinute * 60_000,
    endAt: dayStart + session.endMinute * 60_000
  }));
  const firstSession = sessions[0];
  const lastSession = sessions[sessions.length - 1];
  return {
    startAt: firstSession.startAt,
    endAt: lastSession.endAt,
    startLabel: formatMinute(range.startMinute % MINUTES_PER_DAY),
    endLabel: formatMinute(range.endMinute % MINUTES_PER_DAY),
    sessions
  };
}

export function getShiftLabel(shiftCode, scheduleSettings) {
  const code = String(shiftCode || "").trim().toUpperCase();
  return normalizeOutletScheduleSettings(scheduleSettings).shiftTemplates[code]?.label || code;
}

export function getShiftMinuteRange(shiftCode, role, scheduleSettings, division = "") {
  const code = String(shiftCode || "").trim().toUpperCase();
  const settings = normalizeOutletScheduleSettings(scheduleSettings);
  const template = settings.shiftTemplates[code];
  if (!template) return null;
  const normalizedRole = String(role || "").trim().toLowerCase();
  const normalizedDivision = normalizeGroup(division);
  const variant = template.variants.find(item => {
    const normalizedGroup = normalizeGroup(item.group);
    const groups = normalizedGroup.split(/\s*[\/,|]\s*/);
    return normalizedGroup === normalizedDivision ||
      groups.includes(normalizedRole) ||
      groups.includes(normalizedDivision);
  });
  const rawSessions = variant?.sessions || template.sessions || [{
    start: variant?.start || template.start,
    end: variant?.end || template.end
  }];
  const sessions = getSessionMinuteRanges(rawSessions);
  if (!sessions) return null;
  return {
    startMinute: sessions[0].startMinute,
    endMinute: sessions[sessions.length - 1].endMinute,
    sessions
  };
}

function formatMinute(minute) {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}.${String(minute % 60).padStart(2, "0")}`;
}

export function isShiftActiveAt(timestamp, shiftWindow) {
  const now = Number(timestamp);
  if (!Number.isFinite(now) || !shiftWindow) return false;
  const sessions = Array.isArray(shiftWindow.sessions) && shiftWindow.sessions.length
    ? shiftWindow.sessions
    : [{ startAt: shiftWindow.startAt, endAt: shiftWindow.endAt }];
  return sessions.some(session => now >= session.startAt && now < session.endAt);
}

export function getInventoryReminderWindow(date, role, shiftCode, scheduleSettings, division = "") {
  const normalizedRole = String(role || "").trim().toLowerCase();
  const code = String(shiftCode || "").trim().toUpperCase();
  if (
    isOutletClosedDate(date, scheduleSettings) ||
    !INVENTORY_AREAS.includes(normalizedRole) ||
    !getInventoryStagesForShift(normalizedRole, shiftCode, scheduleSettings).length
  ) {
    return null;
  }

  const shift = getShiftWindow(date, code, normalizedRole, scheduleSettings, division);
  return shift ? {
    firstAvailableAt: shift.startAt,
    deadlineAt: shift.endAt,
    inventoryStages: getInventoryStagesForShift(normalizedRole, shiftCode, scheduleSettings)
  } : null;
}

export function normalizeOutletScheduleSettings(value) {
  const defaults = cloneSettings(EMPTY_OUTLET_SCHEDULE_SETTINGS);
  if (!isRecord(value)) value = defaults;

  const closedDays = Array.isArray(value.closedDays) &&
      value.closedDays.every(day => Number.isInteger(day) && day >= 0 && day <= 6)
    ? [...new Set(value.closedDays)]
    : defaults.closedDays;
  const rawTemplates = isRecord(value.shiftTemplates) ? value.shiftTemplates : {};
  const shiftTemplates = {};
  const divisionColors = normalizeDivisionColors(value.divisionColors);

  for (const [rawCode, rawValue] of Object.entries(rawTemplates)) {
    const code = normalizeShiftCode(rawCode);
    if (!isValidShiftCode(code) || !isRecord(rawValue)) continue;
    const raw = rawValue;
    const sessions = raw.sessions === undefined
      ? validTime(raw.start) && validTime(raw.end)
        ? [{ start: raw.start, end: raw.end }]
        : null
      : normalizeTimeSessions(raw.sessions);
    if (!sessions) continue;
    const template = {
      label: validLabel(raw.label) ? raw.label.trim() : code,
      start: sessions[0].start,
      end: sessions[sessions.length - 1].end,
      sessions,
      variants: normalizeVariants(raw.variants, raw.roleTimes),
      inventoryStagesByRole: {}
    };
    for (const role of INVENTORY_AREAS) {
      const rawStages = raw.inventoryStagesByRole?.[role];
      template.inventoryStagesByRole[role] = Array.isArray(rawStages)
        ? [...new Set(rawStages.filter(stage => INVENTORY_STAGES.includes(stage)))]
        : [];
    }
    shiftTemplates[code] = template;
  }

  return { version: 2, closedDays, shiftTemplates, divisionColors };
}

export function validateOutletScheduleSettings(value) {
  if (!isRecord(value) || value.version !== 2 || !Array.isArray(value.closedDays) ||
    !isRecord(value.shiftTemplates) || !isRecord(value.divisionColors ?? {})) {
    return null;
  }
  if (
    value.closedDays.some(day => !Number.isInteger(day) || day < 0 || day > 6) ||
    new Set(value.closedDays).size !== value.closedDays.length
  ) return null;

  const shiftTemplates = {};
  const entries = Object.entries(value.shiftTemplates);
  if (entries.length > 30) return null;
  for (const [rawCode, template] of entries) {
    const code = normalizeShiftCode(rawCode);
    if (
      !isValidShiftCode(code) ||
      code !== rawCode ||
      !isRecord(template) ||
      !validLabel(template.label) ||
      !validateTimeSessions(template.sessions === undefined
        ? [{ start: template.start, end: template.end }]
        : template.sessions) ||
      !Array.isArray(template.variants) ||
      template.variants.length > 10 ||
      !isRecord(template.inventoryStagesByRole)
    ) return null;
    const sessions = validateTimeSessions(template.sessions === undefined
      ? [{ start: template.start, end: template.end }]
      : template.sessions);
    const normalized = {
      label: template.label.trim(),
      start: sessions[0].start,
      end: sessions[sessions.length - 1].end,
      sessions,
      variants: [],
      inventoryStagesByRole: {}
    };
    const variantGroups = new Set();
    for (const variant of template.variants) {
      const group = typeof variant?.group === "string" ? variant.group.trim() : "";
      const normalizedGroup = normalizeGroup(group);
      const variantSessions = isRecord(variant)
        ? validateTimeSessions(variant.sessions === undefined
          ? [{ start: variant.start, end: variant.end }]
          : variant.sessions)
        : null;
      if (
        !validLabel(group) ||
        variantGroups.has(normalizedGroup) ||
        !variantSessions
      ) return null;
      variantGroups.add(normalizedGroup);
      normalized.variants.push({
        group,
        start: variantSessions[0].start,
        end: variantSessions[variantSessions.length - 1].end,
        sessions: variantSessions
      });
    }
    for (const role of INVENTORY_AREAS) {
      const stages = template.inventoryStagesByRole[role];
      if (
        !Array.isArray(stages) ||
        stages.some(stage => !INVENTORY_STAGES.includes(stage)) ||
        new Set(stages).size !== stages.length
      ) return null;
      normalized.inventoryStagesByRole[role] = [...stages];
    }
    shiftTemplates[code] = normalized;
  }
  const divisionColors = validateDivisionColors(value.divisionColors ?? {});
  if (!divisionColors) return null;
  return {
    version: 2,
    closedDays: [...value.closedDays],
    shiftTemplates,
    divisionColors
  };
}

export function isOutletClosedDate(date, scheduleSettings) {
  if (!date) return false;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return normalizeOutletScheduleSettings(scheduleSettings).closedDays.includes(weekday);
}

export function describeShiftHours(scheduleSettings) {
  const settings = normalizeOutletScheduleSettings(scheduleSettings);
  const parts = Object.entries(settings.shiftTemplates).map(([code, template]) => {
    const describeSessions = sessions => sessions.map(session =>
      `${formatTimeForDescription(session.start)}–${formatTimeForDescription(session.end)}`
    ).join(" / ");
    const hours = describeSessions(template.sessions);
    const variants = template.variants.map(variant =>
      `${variant.group} ${describeSessions(variant.sessions)}`
    );
    return `${code} (${template.label}) ${hours}${variants.length ? ` [${variants.join("; ")}]` : ""}`;
  });
  return parts.length ? `Jam WIB: ${parts.join(" · ")}` : "Belum ada template shift.";
}

export function getInventoryStagesForShift(role, shiftCode, scheduleSettings) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  const code = String(shiftCode || "").trim().toUpperCase();
  const template = normalizeOutletScheduleSettings(scheduleSettings).shiftTemplates[code];
  return template?.inventoryStagesByRole?.[normalizedRole] || [];
}

export function isInventoryComplete(role, shiftCode, date, sessions, movements, scheduleSettings) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  const stages = getInventoryStagesForShift(normalizedRole, shiftCode, scheduleSettings);
  if (!stages.length) return true;
  const submittedShifts = new Set((sessions || [])
    .filter(session =>
      session.operational_date === date &&
      session.area === normalizedRole &&
      session.is_submitted !== false
    )
    .map(session => session.shift));

  if (!INVENTORY_AREAS.includes(normalizedRole)) return true;
  return stages.every(stage => {
    if (stage === "Middle") {
      return (movements || []).some(movement =>
        movement.operational_date === date && movement.area === normalizedRole
      );
    }
    return submittedShifts.has(stage);
  });
}

export function getReminderBucket(now, startsAt, intervalMs = 90 * 60_000) {
  const elapsed = Number(now) - Number(startsAt);
  if (!Number.isFinite(elapsed) || elapsed < 0 || !Number.isFinite(intervalMs) || intervalMs <= 0) {
    return -1;
  }
  return Math.floor(elapsed / intervalMs);
}

export function isSundayDate(date) {
  return new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}

function cloneSettings(settings) {
  return JSON.parse(JSON.stringify(settings));
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validLabel(value) {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= 40;
}

export function isValidShiftCode(value) {
  const code = normalizeShiftCode(value);
  return /^[A-Z0-9][A-Z0-9_-]{0,9}$/.test(code) && !RESERVED_SHIFT_CODES.has(code);
}

function normalizeShiftCode(value) {
  return String(value || "").trim().toUpperCase();
}

function normalizeGroup(value) {
  return String(value || "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
}

function normalizeDivisionColors(value) {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([division, color]) =>
        validDivisionColorKey(division) && isValidDivisionColor(color)
      )
      .map(([division, color]) => [normalizeGroup(division), color.toUpperCase()])
  );
}

function validateDivisionColors(value) {
  const entries = Object.entries(value);
  if (entries.length > 50) return null;
  const colors = {};
  for (const [division, color] of entries) {
    const normalizedDivision = normalizeGroup(division);
    if (
      !validDivisionColorKey(division) ||
      division !== normalizedDivision ||
      !isValidDivisionColor(color)
    ) return null;
    colors[division] = color.toUpperCase();
  }
  return colors;
}

function validDivisionColorKey(value) {
  return typeof value === "string" && value.trim().length > 0 &&
    value.trim().length <= 40 && value === value.trim();
}

export function isValidDivisionColor(value) {
  return typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value);
}

export function haveSameDivisionColors(requested, saved) {
  if (!isRecord(requested) || !isRecord(saved)) return false;
  return Object.entries(requested).every(([division, color]) => saved[division] === color);
}

function normalizeVariants(value, legacyRoleTimes) {
  if (Array.isArray(value)) {
    return value.filter(isRecord)
      .filter(variant => validLabel(variant.group))
      .map(variant => {
        const sessions = variant.sessions === undefined
          ? validTime(variant.start) && validTime(variant.end)
            ? [{ start: variant.start, end: variant.end }]
            : null
          : normalizeTimeSessions(variant.sessions);
        return sessions ? {
          group: variant.group.trim(),
          start: sessions[0].start,
          end: sessions[sessions.length - 1].end,
          sessions
        } : null;
      })
      .filter(Boolean);
  }
  if (isRecord(legacyRoleTimes)) {
    return Object.entries(legacyRoleTimes)
      .filter(([, times]) =>
        isRecord(times) && validTime(times.start) && validTime(times.end)
      )
      .map(([group, times]) => ({
        group,
        start: times.start,
        end: times.end,
        sessions: [{ start: times.start, end: times.end }]
      }));
  }
  return [];
}

function normalizeTimeSessions(value) {
  if (!Array.isArray(value)) return null;
  return validateTimeSessions(value);
}

function validateTimeSessions(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 2) return null;
  const sessions = value.map(session => {
    if (!isRecord(session) || !validTime(session.start) ||
      !validTime(session.end) || session.start === session.end) {
      return null;
    }
    return { start: session.start, end: session.end };
  });
  if (sessions.some(session => !session) || !getSessionMinuteRanges(sessions)) return null;
  return sessions;
}

function getSessionMinuteRanges(sessions) {
  if (!Array.isArray(sessions) || !sessions.length || sessions.length > 2) return null;
  const ranges = [];
  for (const session of sessions) {
    const wallStart = parseTime(session.start);
    const wallEnd = parseTime(session.end);
    if (wallStart === null || wallEnd === null || wallStart === wallEnd) return null;
    let startMinute = wallStart;
    if (ranges.length) {
      const previous = ranges[ranges.length - 1];
      startMinute += Math.floor(previous.startMinute / MINUTES_PER_DAY) * MINUTES_PER_DAY;
      if (startMinute <= previous.startMinute) startMinute += MINUTES_PER_DAY;
      if (startMinute < previous.endMinute) return null;
    }
    let endMinute = wallEnd + (startMinute - wallStart);
    if (endMinute <= startMinute) endMinute += MINUTES_PER_DAY;
    ranges.push({ startMinute, endMinute });
  }
  return ranges;
}

function validTime(value) {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function parseTime(value) {
  if (!validTime(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatTimeForDescription(value) {
  return value.replace(":", ".");
}
