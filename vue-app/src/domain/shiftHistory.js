function localDateInput(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isValidDateInput(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day;
}

function shiftDate(value, days) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return localDateInput(date);
}

function getHistoryDateRange(filter, selectedDate, now) {
  const today = localDateInput(now);
  if (filter === "today") return { start: today, end: today };
  if (filter === "yesterday") {
    const yesterday = shiftDate(today, -1);
    return { start: yesterday, end: yesterday };
  }
  if (filter === "last7days") return { start: shiftDate(today, -6), end: today };
  if (filter === "date" && isValidDateInput(selectedDate)) {
    return { start: selectedDate, end: selectedDate };
  }
  return null;
}

export function filterCompletedShiftSessions(
  shifts,
  filter,
  selectedDate,
  now = new Date()
) {
  const range = getHistoryDateRange(filter, selectedDate, now);
  if (!range) return [];

  return shifts.filter(shift => {
    if (shift.status !== "closed") return false;
    const endedDate = localDateInput(shift.endedAt);
    return endedDate >= range.start && endedDate <= range.end;
  });
}

export function filterOrdersForShift(orders, shift, fallbackEmployeeId = "") {
  if (!shift) return [];

  const startTime = Date.parse(shift.startedAt);
  const endTime = Date.parse(shift.endedAt || new Date().toISOString());
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return [];

  const employeeId = String(shift.employeeId || fallbackEmployeeId).toLowerCase();
  return orders.filter(order => {
    if (String(order.kasir_shift_id || "") === String(shift.id)) return true;
    const orderTime = Date.parse(order.created_at);
    return Number.isFinite(orderTime) &&
      orderTime >= startTime &&
      orderTime <= endTime &&
      (!employeeId || String(order.created_by || "").toLowerCase() === employeeId);
  });
}

export function getShiftForOrder(order, shifts, fallbackEmployeeId = "") {
  if (!order || !Array.isArray(shifts)) return null;

  const linkedShift = shifts.find(shift =>
    String(shift.id) === String(order.kasir_shift_id || "")
  );
  if (linkedShift) return linkedShift;

  const orderTime = Date.parse(order.created_at);
  if (!Number.isFinite(orderTime)) return null;

  return shifts.find(shift => {
    const startTime = Date.parse(shift.startedAt);
    const endTime = Date.parse(shift.endedAt || new Date().toISOString());
    const employeeId = String(shift.employeeId || fallbackEmployeeId).toLowerCase();
    return Number.isFinite(startTime) &&
      Number.isFinite(endTime) &&
      orderTime >= startTime &&
      orderTime <= endTime &&
      (!employeeId || String(order.created_by || "").toLowerCase() === employeeId);
  }) || null;
}

export function getNextShiftSelection(selectedShiftId, clickedShiftId, activeShiftId = "") {
  if (selectedShiftId !== clickedShiftId) return clickedShiftId;
  return activeShiftId || "";
}

export function getShiftEndReportForRemoteUpdate(remoteShiftId, matchingShift, previousShift) {
  if (matchingShift?.id === remoteShiftId && matchingShift.endShiftReport) {
    return matchingShift.endShiftReport;
  }
  if (previousShift?.id === remoteShiftId && previousShift.endShiftReport) {
    return previousShift.endShiftReport;
  }
  return null;
}

export function reconcileCashierShiftHistory(remoteShifts, localShifts, fallbackEmployeeId = "") {
  const localShiftsById = new Map(localShifts.map(shift => [shift.id, shift]));
  return remoteShifts.map(remoteShift => {
    const localShift = localShiftsById.get(remoteShift.id);
    const endShiftReport = getShiftEndReportForRemoteUpdate(
      remoteShift.id,
      localShift,
      localShift
    );
    return {
      id: remoteShift.id,
      employeeName: String(remoteShift.employee_name || "Kasir"),
      employeeId: String(remoteShift.cashier_id || fallbackEmployeeId),
      startedAt: remoteShift.started_at || localShift?.startedAt || "",
      endedAt: remoteShift.ended_at || "",
      openingCash: Number(remoteShift.opening_cash) || 0,
      closingCash: remoteShift.closing_cash === null || remoteShift.closing_cash === undefined
        ? null
        : Number(remoteShift.closing_cash),
      orderSequence: Number.isSafeInteger(Number(remoteShift.order_sequence))
        ? Number(remoteShift.order_sequence)
        : 0,
      orderNumbers: localShift?.orderNumbers || {},
      status: remoteShift.ended_at ? "closed" : "open",
      ...(endShiftReport ? { endShiftReport } : {})
    };
  });
}
