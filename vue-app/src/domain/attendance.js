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

export function isAttendanceActive(record) {
  const completion = getAttendanceCompletion(record);
  return completion.clockIn && !completion.clockOut;
}
