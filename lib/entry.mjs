import { normalizeName } from "./foods.mjs";

const dayMs = 86_400_000;
export const dayIndex = (date) => Date.parse(`${date}T00:00:00Z`) / dayMs;
export const dateAt = (day) => new Date(day * dayMs).toISOString().slice(0, 10);

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(dayIndex(value)) && dateAt(dayIndex(value)) === value;
}

export function validateEntry(data, today) {
  const name = typeof data?.name === "string" ? data.name.trim() : "";
  const quantity = typeof data?.quantity === "string" ? data.quantity.trim() : "";
  const { storage, storedOn, state = "unknown" } = data || {};
  const packageDate = data?.packageDate ?? "";
  const labelType = data?.labelType ?? "label";
  if (!normalizeName(name) || name.length > 100 || !quantity || quantity.length > 40) {
    throw new InputError("Enter a food name and quantity.");
  }
  if (!["fridge", "freezer"].includes(storage) || !["unknown", "raw", "cooked", "sealed", "opened"].includes(state)) {
    throw new InputError("Choose a valid storage location and food condition.");
  }
  if (!validDate(storedOn) || storedOn > today || (packageDate !== "" && !validDate(packageDate))) {
    throw new InputError("Enter valid dates. The stored date must be today or earlier.");
  }
  if (!["label", "use-by", "best-before", "expiration"].includes(labelType)) throw new InputError("Choose a valid label type.");
  let labelNutrition = null;
  if (data.labelNutrition != null) {
    const fields = [["kcal", 1000], ["protein", 100], ["carbs", 100], ["fat", 100]];
    if (!fields.every(([key, max]) =>
      Number.isFinite(data.labelNutrition?.[key]) && data.labelNutrition[key] >= 0 && data.labelNutrition[key] <= max)) {
      throw new InputError("Enter all four nutrition values per 100 g, or leave them blank.");
    }
    labelNutrition = Object.fromEntries(fields.map(([key]) => [key, data.labelNutrition[key]]));
  }
  return { name, quantity, storage, state, storedOn, packageDate, labelType, labelNutrition };
}
