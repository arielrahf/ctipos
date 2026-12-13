const catalogRolesByArea = new Set(["waiter", "kitchen", "barista"]);

export function getInventoryCatalogManagedAreas(role, areas) {
  const normalizedRole = String(role || "").toLowerCase();
  const availableAreas = Array.isArray(areas) ? areas : [];
  if (normalizedRole === "admin" || normalizedRole === "superadmin") {
    return [...availableAreas];
  }
  if (catalogRolesByArea.has(normalizedRole) && availableAreas.includes(normalizedRole)) {
    return [normalizedRole];
  }
  return [];
}
