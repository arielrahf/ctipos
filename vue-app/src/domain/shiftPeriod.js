const jakartaHourFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  hourCycle: "h23"
});

export function getShiftPeriod(startedAt) {
  if (!startedAt) return "";

  const date = startedAt instanceof Date ? startedAt : new Date(startedAt);
  if (Number.isNaN(date.getTime())) return "";

  const hourPart = jakartaHourFormatter
    .formatToParts(date)
    .find(part => part.type === "hour");
  const hour = Number(hourPart?.value);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return "";

  if (hour < 5) return "Malam";
  if (hour < 11) return "Pagi";
  if (hour < 15) return "Siang";
  if (hour < 19) return "Sore";
  return "Malam";
}
