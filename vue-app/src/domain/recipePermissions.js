export function canEditSharedRecipe(role, recipe) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  if (normalizedRole === "admin") return true;
  if (!recipe) return false;
  return normalizedRole === recipe.recipe_area &&
    (normalizedRole === "barista" || normalizedRole === "kitchen");
}

export function canCreateSharedPrepRecipe(role) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  return normalizedRole === "barista" || normalizedRole === "kitchen";
}

export function canManageSharedMenuAvailability(role, recipeArea) {
  const normalizedRole = String(role || "").trim().toLowerCase();
  if (normalizedRole === "admin") {
    return recipeArea === "barista" || recipeArea === "kitchen";
  }
  return (normalizedRole === "barista" || normalizedRole === "kitchen") &&
    normalizedRole === recipeArea;
}
