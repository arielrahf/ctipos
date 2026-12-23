export const MAX_CREW_RECEIPT_COPIES = 5;
export const CREW_RECEIPT_MENU_GROUPS = Object.freeze(["Minuman", "Makanan"]);

export function createDefaultCrewReceiptCopyGroups() {
  return Array.from(
    { length: MAX_CREW_RECEIPT_COPIES },
    () => [...CREW_RECEIPT_MENU_GROUPS]
  );
}

export function normalizeCrewReceiptCopyGroups(value) {
  const defaults = createDefaultCrewReceiptCopyGroups();
  return defaults.map((fallback, index) => {
    const saved = Array.isArray(value) ? value[index] : null;
    if (!Array.isArray(saved)) return fallback;
    const groups = [...new Set(saved.filter(group =>
      CREW_RECEIPT_MENU_GROUPS.includes(group)
    ))];
    return groups.length ? groups : fallback;
  });
}

export function isValidCrewReceiptCopyGroups(value) {
  return Array.isArray(value) &&
    value.length === MAX_CREW_RECEIPT_COPIES &&
    value.every(groups =>
      Array.isArray(groups) &&
      groups.length > 0 &&
      groups.every(group => CREW_RECEIPT_MENU_GROUPS.includes(group))
    );
}
