import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CREW_RECEIPT_MENU_GROUPS,
  MAX_CREW_RECEIPT_COPIES,
  createDefaultCrewReceiptCopyGroups,
  isValidCrewReceiptCopyGroups,
  normalizeCrewReceiptCopyGroups
} from "../src/domain/crewReceiptCopies.js";

test("crew receipt copies default to both menu groups", () => {
  const defaults = createDefaultCrewReceiptCopyGroups();

  assert.equal(defaults.length, MAX_CREW_RECEIPT_COPIES);
  assert.deepEqual(defaults[0], CREW_RECEIPT_MENU_GROUPS);
  assert.equal(isValidCrewReceiptCopyGroups(defaults), true);
});

test("crew receipt copy groups preserve per-copy selections and normalize invalid values", () => {
  const normalized = normalizeCrewReceiptCopyGroups([
    ["Makanan"],
    ["Minuman", "Makanan", "Minuman"],
    ["unknown"]
  ]);

  assert.deepEqual(normalized[0], ["Makanan"]);
  assert.deepEqual(normalized[1], ["Minuman", "Makanan"]);
  assert.deepEqual(normalized[2], CREW_RECEIPT_MENU_GROUPS);
  assert.equal(isValidCrewReceiptCopyGroups([["Makanan"]]), false);
  assert.equal(isValidCrewReceiptCopyGroups(normalized), true);
});

test("crew receipt copy groups use dynamically configured menu groups", () => {
  const menuGroups = ["Minuman", "Makanan", "Dessert"];
  const defaults = createDefaultCrewReceiptCopyGroups(menuGroups);
  const normalized = normalizeCrewReceiptCopyGroups(
    [["Dessert", "Minuman", "Removed"]],
    menuGroups
  );

  assert.deepEqual(defaults[0], menuGroups);
  assert.deepEqual(normalized[0], ["Dessert", "Minuman"]);
  assert.equal(isValidCrewReceiptCopyGroups(defaults, menuGroups), true);
  assert.equal(isValidCrewReceiptCopyGroups(defaults, CREW_RECEIPT_MENU_GROUPS), false);
});
