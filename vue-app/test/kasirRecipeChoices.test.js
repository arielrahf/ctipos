import assert from "node:assert/strict";
import test from "node:test";
import {
  areRecipeChoiceSelectionsValid,
  areRecipeModifierSelectionsValid,
  serializeRecipeSelections
} from "../src/domain/kasirRecipeChoices.js";

test("recipe choice selections distinguish bundled components with shared choice IDs", () => {
  const groups = [
    {
      id: "recipe-a|size",
      source_id: "size",
      recipe_id: "recipe-a",
      options: [{ id: "large" }]
    },
    {
      id: "recipe-b|size",
      source_id: "size",
      recipe_id: "recipe-b",
      options: [{ id: "small" }]
    }
  ];

  assert.equal(areRecipeChoiceSelectionsValid(groups, [
    { choiceId: "size", recipeId: "recipe-a", optionId: "large" },
    { choiceId: "size", recipeId: "recipe-b", optionId: "small" }
  ]), true);
  assert.equal(areRecipeChoiceSelectionsValid(groups, [
    { choiceId: "size", recipeId: "recipe-a", optionId: "small" },
    { choiceId: "size", recipeId: "recipe-b", optionId: "small" }
  ]), false);
});

test("recipe modifier validation scopes targets to bundled components", () => {
  const modifiers = [
    {
      id: "recipe-a|less-sugar",
      recipe_id: "recipe-a",
      area: "barista",
      ingredient_name: "Gula"
    },
    {
      id: "recipe-b|less-sugar",
      recipe_id: "recipe-b",
      area: "barista",
      ingredient_name: "Gula"
    }
  ];

  assert.equal(areRecipeModifierSelectionsValid(modifiers, [
    { id: "less-sugar", selectionId: "recipe-a|less-sugar", recipeId: "recipe-a" },
    { id: "less-sugar", selectionId: "recipe-b|less-sugar", recipeId: "recipe-b" }
  ]), true);
  assert.equal(areRecipeModifierSelectionsValid(modifiers, [
    { id: "less-sugar", selectionId: "recipe-a|less-sugar", recipeId: "recipe-a" },
    { id: "less-sugar", selectionId: "recipe-a|less-sugar", recipeId: "recipe-a" }
  ]), false);
});

test("checkout serializes the component recipe ID with each selection", () => {
  assert.deepEqual(serializeRecipeSelections(
    [{ choiceId: "milk", optionId: "oat", recipeId: "recipe-a" }],
    [{ id: "less-sugar", recipeId: "recipe-b" }]
  ), [
    { choice_id: "milk", option_id: "oat", recipe_id: "recipe-a" },
    { modifier_id: "less-sugar", recipe_id: "recipe-b" }
  ]);
});
