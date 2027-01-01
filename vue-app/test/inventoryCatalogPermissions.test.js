import assert from "node:assert/strict";
import { test } from "node:test";
import { getInventoryCatalogManagedAreas } from "../src/domain/inventoryCatalogPermissions.js";

const areas = ["waiter", "kitchen", "barista"];

test("Waiter, Kitchen, and Barista can manage only their own catalog area", () => {
  for (const role of areas) {
    assert.deepEqual(getInventoryCatalogManagedAreas(role, areas), [role]);
  }
});

test("Admin and Superadmin can manage every area while other roles are read-only", () => {
  assert.deepEqual(getInventoryCatalogManagedAreas("admin", areas), areas);
  assert.deepEqual(getInventoryCatalogManagedAreas("superadmin", areas), areas);
  assert.deepEqual(getInventoryCatalogManagedAreas("tester", areas), []);
});
