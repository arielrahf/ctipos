import test from "node:test";
import assert from "node:assert/strict";
import { parseRecipeEditorDraft } from "../src/domain/recipeEditorDraft.js";

test("recipe editor draft restores creation and ingredient fields", () => {
  const parsed = parseRecipeEditorDraft(JSON.stringify({
    editingRecipeId: "",
    isCreatingRecipe: true,
    recipeDraft: {
      name: "Monalisa",
      category: "Minuman",
      menu_group: "Minuman",
      ingredients: [{ type: "inventory", name: "MONALISA", amount: "20", unit: "g" }]
    },
    subcategoryDraft: "Kopi"
  }), []);

  assert.equal(parsed.isCreatingRecipe, true);
  assert.equal(parsed.recipeDraft.name, "Monalisa");
  assert.equal(parsed.recipeDraft.ingredients[0].name, "MONALISA");
  assert.equal(parsed.subcategoryDraft, "Kopi");
});

test("recipe editor draft preserves a manually created menu group", () => {
  const parsed = parseRecipeEditorDraft(JSON.stringify({
    editingRecipeId: "",
    isCreatingRecipe: true,
    recipeDraft: {
      name: "Paket Kopi Roti",
      menu_group: "Bundling",
      ingredients: []
    }
  }), []);

  assert.equal(parsed.recipeDraft.menu_group, "Bundling");
});

test("recipe editor draft rejects edits for recipes that no longer exist", () => {
  assert.throws(
    () => parseRecipeEditorDraft(JSON.stringify({
      editingRecipeId: "deleted-recipe",
      isCreatingRecipe: false,
      recipeDraft: { ingredients: [] }
    }), []),
    /Resep yang sedang diedit pada draft tidak lagi tersedia/
  );
});
