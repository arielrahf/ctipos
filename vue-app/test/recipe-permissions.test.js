import test from "node:test";
import assert from "node:assert/strict";
import {
  canCreateSharedPrepRecipe,
  canEditSharedRecipe,
  canManageSharedMenuAvailability
} from "../src/domain/recipePermissions.js";

test("Admin can edit recipes in either area", () => {
  assert.equal(canEditSharedRecipe("admin", { recipe_area: "barista" }), true);
  assert.equal(canEditSharedRecipe("admin", { recipe_area: "kitchen" }), true);
  assert.equal(canEditSharedRecipe("superadmin", { recipe_area: "barista" }), true);
  assert.equal(canEditSharedRecipe("superadmin", { recipe_area: "kitchen" }), true);
});

test("Barista and Kitchen can edit recipes only in their own area", () => {
  assert.equal(canEditSharedRecipe("barista", { recipe_area: "barista" }), true);
  assert.equal(canEditSharedRecipe("barista", { recipe_area: "kitchen" }), false);
  assert.equal(canEditSharedRecipe("kitchen", { recipe_area: "kitchen" }), true);
  assert.equal(canEditSharedRecipe("kitchen", { recipe_area: "barista" }), false);
});

test("Only Barista and Kitchen can create shared prep recipes", () => {
  assert.equal(canCreateSharedPrepRecipe("barista"), true);
  assert.equal(canCreateSharedPrepRecipe("kitchen"), true);
  assert.equal(canCreateSharedPrepRecipe("admin"), false);
  assert.equal(canCreateSharedPrepRecipe("tester"), false);
});

test("Menu availability controls are limited to each role's area", () => {
  assert.equal(canManageSharedMenuAvailability("barista", "barista"), true);
  assert.equal(canManageSharedMenuAvailability("barista", "kitchen"), false);
  assert.equal(canManageSharedMenuAvailability("kitchen", "kitchen"), true);
  assert.equal(canManageSharedMenuAvailability("kitchen", "barista"), false);
  assert.equal(canManageSharedMenuAvailability("admin", "barista"), true);
  assert.equal(canManageSharedMenuAvailability("admin", "kitchen"), true);
  assert.equal(canManageSharedMenuAvailability("superadmin", "barista"), true);
  assert.equal(canManageSharedMenuAvailability("superadmin", "kitchen"), true);
});
