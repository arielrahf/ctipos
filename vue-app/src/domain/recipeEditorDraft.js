export function parseRecipeEditorDraft(saved, recipes) {
  let draft;
  try {
    draft = JSON.parse(saved);
  } catch (error) {
    throw new Error(`Draft resep tersimpan rusak: ${error.message}`);
  }
  if (
    !draft ||
    typeof draft !== "object" ||
    typeof draft.isCreatingRecipe !== "boolean" ||
    typeof draft.editingRecipeId !== "string" ||
    !draft.recipeDraft ||
    typeof draft.recipeDraft !== "object" ||
    !Array.isArray(draft.recipeDraft.ingredients)
  ) {
    throw new Error("Format draft resep tersimpan tidak valid.");
  }
  if (!draft.isCreatingRecipe &&
      !recipes.some(recipe => recipe.id === draft.editingRecipeId)) {
    throw new Error("Resep yang sedang diedit pada draft tidak lagi tersedia.");
  }

  return {
    editingRecipeId: draft.editingRecipeId,
    isCreatingRecipe: draft.isCreatingRecipe,
    recipeDraft: {
      name: String(draft.recipeDraft.name || ""),
      category: String(draft.recipeDraft.category || ""),
      menu_group: ["Makanan", "Minuman"].includes(draft.recipeDraft.menu_group)
        ? draft.recipeDraft.menu_group
        : "Minuman",
      is_prep_recipe: draft.recipeDraft.is_prep_recipe === true,
      yield_quantity: String(draft.recipeDraft.yield_quantity || "1"),
      yield_unit: String(draft.recipeDraft.yield_unit || "porsi"),
      ingredients: draft.recipeDraft.ingredients
    },
    isAddingSubcategory: draft.isAddingSubcategory === true,
    subcategoryDraft: String(draft.subcategoryDraft || "")
  };
}
