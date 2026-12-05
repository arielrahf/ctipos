import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createInventoryRecipeUsageSet,
  isInventoryRecipeUsed
} from "../src/domain/inventoryRecipeUsage.js";

test("recipe usage matches inventory item names regardless of case and surrounding spaces", () => {
  const usedItems = createInventoryRecipeUsageSet([
    { item_name: " Fresh Milk " },
    { item_name: "Gula Sachet" }
  ]);

  assert.equal(isInventoryRecipeUsed("fresh milk", usedItems), true);
  assert.equal(isInventoryRecipeUsed("  GULA SACHET ", usedItems), true);
  assert.equal(isInventoryRecipeUsed("Susu Oat", usedItems), false);
});

test("recipe usage rejects malformed Supabase results", () => {
  assert.throws(() => createInventoryRecipeUsageSet(null), /tidak valid/);
  assert.throws(() => createInventoryRecipeUsageSet([{ item_name: "" }]), /tidak valid/);
});
