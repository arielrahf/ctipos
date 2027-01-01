export function getJakartaDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function formatAttendanceTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

export function getAttendanceDisplayName(record, accountsById) {
  const savedName = String(record?.employee_name || "").trim();
  if (savedName && savedName.toLocaleLowerCase("id-ID") !== "pengguna") {
    return savedName;
  }

  const account = accountsById?.get(String(record?.user_id || ""));
  const displayName = String(account?.display_name || "").trim();
  if (displayName) return displayName;

  const emailName = String(account?.email || "").trim().split("@")[0];
  return emailName || savedName || "Pengguna";
}

export function getAttendanceCompletion(record) {
  return {
    clockIn: Boolean(record?.clock_in_at),
    clockOut: Boolean(record?.clock_out_at)
  };
}

export function getNextAttendanceSession(sessions, records, now = Date.now()) {
  if (!Array.isArray(sessions) || !sessions.length) return null;
  const completedNumbers = new Set((records || [])
    .map(record => Number(record.session_number))
    .filter(Number.isInteger));
  const canUseSession = session => {
    const number = Number(session.number);
    if (!Number.isInteger(number) || completedNumbers.has(number)) return false;
    if ([...completedNumbers].some(completedNumber => completedNumber > number)) return false;
    const endAt = session.end_at ? Date.parse(session.end_at) : Number.NaN;
    return !Number.isFinite(endAt) || endAt > now;
  };
  const availableSession = sessions
    .filter(canUseSession)
    .sort((left, right) => Number(left.number) - Number(right.number))[0];
  if (availableSession) return availableSession;

  const endTimes = sessions
    .map(session => Date.parse(session.end_at))
    .filter(Number.isFinite);
  if (!endTimes.length || now < Math.max(...endTimes)) return null;
  return sessions
    .filter(canUseSessionWithoutTime)
    .sort((left, right) => Number(left.number) - Number(right.number))[0] || null;

  function canUseSessionWithoutTime(session) {
    const number = Number(session.number);
    return Number.isInteger(number) &&
      !completedNumbers.has(number) &&
      ![...completedNumbers].some(completedNumber => completedNumber > number);
  }
}

export function isAttendanceActive(record) {
  const completion = getAttendanceCompletion(record);
  return completion.clockIn && !completion.clockOut;
}
