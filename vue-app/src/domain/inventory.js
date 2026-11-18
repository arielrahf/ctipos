export const INVENTORY_SHIFTS = ["Opening", "Closing", "Middle"];

const SHIFT_WINDOWS = {
  Opening: { start: 540, end: 1050, label: "09.00–17.30" },
  Closing: { start: 1051, end: 1439, label: "17.31–01.00 hari berikutnya" },
  Middle: { start: 750, end: 1350, label: "12.30–22.30" }
};

const SHIFTS_BY_CODE = {
  M: ["Opening"],
  E: ["Closing"],
  MD: ["Middle"],
  OFF: INVENTORY_SHIFTS
};

export function todayJakarta(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(now);
  const part = type => parts.find(item => item.type === type).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function jakartaMinuteOfDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(now);
  return Number(parts.find(part => part.type === "hour")?.value) * 60 +
    Number(parts.find(part => part.type === "minute")?.value);
}

export function previousISODate(date) {
  const previous = new Date(`${date}T00:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

export function isSundayDate(date) {
  return Boolean(date) && new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
}

export function getInventoryShiftAccess({
  role,
  date,
  minute,
  scheduledShift,
  previousDate,
  previousShift,
  closingSubmitted
}) {
  const allShifts = [...INVENTORY_SHIFTS];
  if (role === "tester") return { shifts: allShifts, message: "" };

  if (role === "admin") {
    const shifts = closingSubmitted
      ? allShifts.filter(shift => shift !== "Middle")
      : allShifts;
    return {
      shifts,
      message: closingSubmitted ? "Middle tidak dapat diubah setelah Closing disubmit." : ""
    };
  }

  if (isSundayDate(date)) {
    return {
      shifts: [],
      message: "Hari Minggu OFF. Inventory hanya dapat dilihat, tidak dapat diisi."
    };
  }

  if (role === "kitchen") {
    const shifts = minute >= SHIFT_WINDOWS.Middle.start && minute <= SHIFT_WINDOWS.Middle.end
      ? ["Opening", "Closing"]
      : [];
    return {
      shifts,
      message: "Kitchen dapat mengisi Opening atau Closing pukul 12.30–22.30."
    };
  }

  if (!["waiter", "barista"].includes(role)) {
    return { shifts: [], message: "Role akun ini tidak memiliki akses inventory." };
  }

  const graceDate = previousISODate(date);
  const scheduledForGraceDate =
    scheduledShift === "E" &&
    date === previousISODate(todayJakarta());
  const closingGrace =
    (scheduledForGraceDate ||
      (scheduledShift == null && previousDate === graceDate && previousShift === "E")) &&
    minute <= 60 &&
    !isSundayDate(date) &&
    !isSundayDate(graceDate);
  const code = closingGrace ? "E" : scheduledShift;
  if (code === "MS") {
    return { shifts: [], message: "Aturan inventory untuk Morning Split (MS) belum ditentukan." };
  }
  if (!code) {
    return { shifts: [], message: "Jadwal shift hari ini belum tersedia." };
  }

  const eligible = [...(SHIFTS_BY_CODE[code] || [])];
  if (closingSubmitted) {
    const middleIndex = eligible.indexOf("Middle");
    if (middleIndex >= 0) eligible.splice(middleIndex, 1);
  }
  const shifts = eligible.filter(shift =>
    (minute >= SHIFT_WINDOWS[shift].start && minute <= SHIFT_WINDOWS[shift].end) ||
    (shift === "Closing" && closingGrace)
  );
  return {
    shifts,
    message: shifts.length
      ? ""
      : eligible.length
        ? `Waktu pengisian shift ini ${eligible.map(shift => SHIFT_WINDOWS[shift].label).join(", ")} WIB.`
        : closingSubmitted
          ? "Middle tidak dapat diubah setelah Closing disubmit."
          : "Kode shift belum memiliki aturan inventory."
  };
}

export function inventoryColumns(area, shift) {
  let columns;
  if (area === "kitchen") {
    columns = [
      ["name", "Nama Barang"],
      ["opening", "Stock Awal"],
      ["in", "In"],
      ["out", "Out"],
      ["spoiled", "Spoiled"],
      ["note", "Keterangan"],
      ["ending", "Stock Akhir"],
      ["order", "Order"]
    ];
  } else if (area === "barista") {
    columns = [
      ["name", "Nama Barang"],
      ["opening", "Stock Awal"],
      ["in", "In"],
      ["out", "Out"],
      ["ending", "Stock Akhir"],
      ["spoiled", "Spoiled"],
      ["note", "Keterangan"]
    ];
  } else {
    columns = [
      ["name", "Nama Barang"],
      ["opening", "Stock Awal"],
      ["in", "In"],
      ["out", "Out"],
      ["spoiled", "Spoiled"],
      ["ending", "Stock Akhir"],
      ["note", "Keterangan"]
    ];
  }

  return columns.filter(([key]) =>
    !(shift === "Middle" && ["opening", "ending", "spoiled", "note"].includes(key)) &&
    !(area === "barista" && shift !== "Closing" && ["spoiled", "note"].includes(key))
  ).map(([key, label]) => ({ key, label }));
}

export function createInventoryItems(catalog, existingItems = [], previousItems = []) {
  const existingByName = new Map(existingItems.map(item => [item.name, item]));
  const previousByName = new Map(previousItems.map(item => [item.name, item]));
  return catalog.map(({ name }) => {
    const existing = existingByName.get(name);
    if (existing) return { ...existing };
    const previous = previousByName.get(name);
    return {
      name,
      opening: name.toLowerCase().includes("token") ? "" : (previous?.ending ?? ""),
      in: 0,
      out: 0,
      spoiled: 0,
      ending: "",
      note: "",
      order: ""
    };
  });
}

export function calcStockEnding(item) {
  return Math.max(
    0,
    (Number(item.opening) || 0) +
    (Number(item.in) || 0) -
    (Number(item.out) || 0) -
    (Number(item.spoiled) || 0)
  );
}

export function baristaClosingVariance(item) {
  if (item.ending === "" || item.ending === null || item.ending === undefined) return "";
  const ending = Number(item.ending);
  if (!Number.isFinite(ending)) return "";
  return ending - (
    (Number(item.opening) || 0) +
    (Number(item.in) || 0) -
    (Number(item.out) || 0)
  );
}

export function updateTokenMovementFromManualStock(item) {
  if (item.ending === "" || item.ending == null) {
    item.in = "";
    item.out = "";
    return item;
  }
  const movement = Number(item.ending) - (Number(item.opening) || 0);
  item.in = Math.max(0, movement);
  item.out = Math.max(0, -movement);
  return item;
}

export function applyInventoryEdit(item, field, value, { area, shift, isToken }) {
  item[field] = ["note", "order"].includes(field)
    ? value
    : value === "" ? "" : Number(value);

  if (field === "ending" && shift === "Closing") {
    if (area === "barista") {
      if (isToken) updateTokenMovementFromManualStock(item);
      item.spoiled = baristaClosingVariance(item);
    } else if (isToken) {
      updateTokenMovementFromManualStock(item);
    } else if (value !== "") {
      const movement = Number(value) - (Number(item.opening) || 0) +
        (Number(item.spoiled) || 0);
      item.in = Math.max(0, movement);
      item.out = Math.max(0, -movement);
    }
  } else if (area === "barista" && shift === "Closing" && ["in", "out"].includes(field)) {
    item.spoiled = baristaClosingVariance(item);
  }
  return item;
}

export function formatSignedVariance(value) {
  if (value === "" || value === null || value === undefined) return "";
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount === 0) return "";
  return amount > 0 ? `+${amount}` : String(amount);
}
