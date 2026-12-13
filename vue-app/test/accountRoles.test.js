import assert from "node:assert/strict";
import { test } from "node:test";
import { getAccountRoleOptions } from "../src/domain/accountRoles.js";

test("Admin role options hide Testing and Superadmin", () => {
  const roles = getAccountRoleOptions({ isSuperadmin: false });

  assert.equal(roles.some(role => role.value === "tester"), false);
  assert.equal(roles.some(role => role.value === "superadmin"), false);
});

test("Superadmin role options include Testing and Superadmin", () => {
  const roles = getAccountRoleOptions({ isSuperadmin: true });

  assert.equal(roles.some(role => role.value === "tester"), true);
  assert.equal(roles.some(role => role.value === "superadmin"), true);
});
