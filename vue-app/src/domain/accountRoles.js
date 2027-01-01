export const ACCOUNT_ROLES = [
  { value: "waiter", label: "Waiter" },
  { value: "kitchen", label: "Kitchen" },
  { value: "barista", label: "Barista" },
  { value: "tester", label: "Testing" },
  { value: "Kasir", label: "Kasir" },
  { value: "admin", label: "Admin" },
  { value: "superadmin", label: "Superadmin" }
];

export function getAccountRoleOptions({ isSuperadmin, currentRole }) {
  const normalizedRole = String(currentRole || "").toLowerCase();
  return ACCOUNT_ROLES.filter(({ value }) => {
    if (value === "superadmin") return isSuperadmin || normalizedRole === "superadmin";
    if (value === "tester") return isSuperadmin;
    return true;
  });
}
