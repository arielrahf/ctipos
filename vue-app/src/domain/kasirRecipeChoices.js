function recipeChoiceKey(choice) {
  const choiceId = choice.source_id || choice.id;
  return choice.recipe_id
    ? `${choice.recipe_id}|${choiceId}`
    : String(choiceId);
}

export function recipeModifierSelectionKey(modifier) {
  const targetKey = modifier.area === "racikan"
    ? `racikan|${modifier.component_recipe_id}`
    : modifier.area === "text"
      ? `text|${modifier.id}`
      : `${modifier.area}|${String(modifier.ingredient_name || "").toLocaleLowerCase("id-ID")}`;
  return modifier.recipe_id ? `${modifier.recipe_id}|${targetKey}` : targetKey;
}

export function areRecipeChoiceSelectionsValid(groups, selections) {
  if (groups.length !== selections.length) return false;
  return groups.every(group => {
    const selection = selections.find(item =>
      recipeChoiceKey(group) === recipeChoiceKey({
        id: item.choiceId,
        recipe_id: item.recipeId
      })
    );
    return selection && group.options.some(option =>
      String(option.id) === String(selection.optionId)
    );
  });
}

export function areRecipeModifierSelectionsValid(modifiers, selections) {
  const selectedTargets = new Set();
  for (const selection of selections) {
    const selectedId = selection.selectionId || selection.id;
    const modifier = modifiers.find(item =>
      String(item.id) === String(selectedId) &&
      String(item.recipe_id || "") === String(selection.recipeId || "")
    );
    if (!modifier) return false;
    const targetKey = recipeModifierSelectionKey(modifier);
    if (selectedTargets.has(targetKey)) return false;
    selectedTargets.add(targetKey);
  }
  return true;
}

export function serializeRecipeSelections(choices, modifiers) {
  return [
    ...choices.map(choice => ({
      choice_id: choice.choiceId,
      option_id: choice.optionId,
      ...(choice.recipeId ? { recipe_id: choice.recipeId } : {})
    })),
    ...modifiers.map(modifier => ({
      modifier_id: modifier.id,
      ...(modifier.recipeId ? { recipe_id: modifier.recipeId } : {})
    }))
  ];
}
