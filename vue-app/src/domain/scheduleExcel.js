function cellValue(value) {
  if (!value || typeof value !== "object") return value;
  if ("result" in value) return value.result;
  if ("text" in value) return value.text;
  if (Array.isArray(value.richText)) {
    return value.richText.map(part => part.text || "").join("");
  }
  return value;
}

function normalizedText(value) {
  return String(cellValue(value) ?? "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
}

export function isScheduleEmployeeRow(row, columns, allowedCodes) {
  if (columns.number >= 0) {
    const number = cellValue(row[columns.number]);
    if (String(number ?? "").trim() !== "" && Number.isFinite(Number(number))) {
      return true;
    }
  }

  const name = normalizedText(row[columns.name]);
  const division = normalizedText(row[columns.division]);
  if (!name || !division) return false;

  const shifts = columns.days.map(column =>
    String(cellValue(row[column]) ?? "").trim().toUpperCase()
  );
  if (shifts.some(code => code && allowedCodes.has(code))) return true;
  return false;
}
