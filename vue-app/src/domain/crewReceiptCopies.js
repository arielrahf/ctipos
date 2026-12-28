export const MAX_CREW_RECEIPT_COPIES = 5;
export const CREW_RECEIPT_MENU_GROUPS = Object.freeze(["Minuman", "Makanan"]);

export function createDefaultCrewReceiptCopyGroups(menuGroups = CREW_RECEIPT_MENU_GROUPS) {
  const defaults = [...new Set(
    (Array.isArray(menuGroups) ? menuGroups : CREW_RECEIPT_MENU_GROUPS)
      .filter(group => typeof group === "string" && group.trim())
  )];
  return Array.from(
    { length: MAX_CREW_RECEIPT_COPIES },
    () => [...defaults]
  );
}

export function normalizeCrewReceiptCopyGroups(value, menuGroups = CREW_RECEIPT_MENU_GROUPS) {
  const allowedGroups = Array.isArray(menuGroups) ? new Set(menuGroups) : null;
  const defaults = createDefaultCrewReceiptCopyGroups(
    Array.isArray(menuGroups) ? menuGroups : CREW_RECEIPT_MENU_GROUPS
  );
  return defaults.map((fallback, index) => {
    const saved = Array.isArray(value) ? value[index] : null;
    if (!Array.isArray(saved)) return fallback;
    const groups = [...new Set(saved.filter(group =>
      typeof group === "string" &&
      (!allowedGroups || allowedGroups.has(group))
    ))];
    return groups.length ? groups : fallback;
  });
}

export function isValidCrewReceiptCopyGroups(value, menuGroups = CREW_RECEIPT_MENU_GROUPS) {
  const allowedGroups = Array.isArray(menuGroups) ? new Set(menuGroups) : null;
  return Array.isArray(value) &&
    value.length === MAX_CREW_RECEIPT_COPIES &&
    value.every(groups =>
      Array.isArray(groups) &&
      groups.length > 0 &&
      groups.every(group =>
        typeof group === "string" &&
        (!allowedGroups || allowedGroups.has(group))
      )
    );
}
