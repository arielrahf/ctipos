function normalizeScheduleName(value) {
  return String(value || "").trim().toLocaleLowerCase("id-ID").replace(/\s+/g, " ");
}

function normalizeScheduleDivision(value) {
  const division = normalizeScheduleName(value);
  return division === "waiter" ? "server" : division;
}

export function scheduleIdentity(value) {
  const normalized = normalizeScheduleName(value);
  return new Map([
    ["risky", "riki"],
    ["candra", "chandra"],
    ["rizky b", "rizki"],
    ["hazriel", "ariel"]
  ]).get(normalized) || normalized;
}

export function findScheduleEmployee(employees, { userId, name, division = "" }) {
  if (!Array.isArray(employees)) return null;
  const accountId = String(userId || "");
  const expectedDivision = normalizeScheduleDivision(division);

  return employees.find(employee => {
    const linkedAccountId = String(employee.account_id || "");
    const matchesIdentity = linkedAccountId
      ? linkedAccountId === accountId
      : scheduleIdentity(employee.name) === scheduleIdentity(name);
    return matchesIdentity &&
      (!expectedDivision || normalizeScheduleDivision(employee.division) === expectedDivision);
  }) || null;
}
