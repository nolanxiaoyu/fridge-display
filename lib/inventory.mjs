import { findFood, normalizeName } from "./foods.mjs";

const number = "(?:\\d+(?:\\.\\d+)?)";
const unit = "(?:kg|mg|g|lbs?|oz|ml|l|pcs?|pieces?|bags?|packs?|boxes|box|bottles?|cans?|cartons?|dozen|千克|公斤|克|毫升|升|斤|个|颗|只|片|袋|包|盒|瓶|罐|枚|块|条|根|份)";
const prefix = new RegExp("^(" + number + "(?:\\s*" + unit + "(?![a-z]))?)\\s*(.+)$", "i");
const suffix = new RegExp("^(.+?)\\s*(" + number + "(?:\\s*" + unit + ")?)$", "i");
const quantityOnly = new RegExp("^" + number + "(?:\\s*" + unit + ")?$", "i");

// Keep the original food name and leave ambiguous quantities for review.
export function parseGroceries(text) {
  return text.normalize("NFKC").split(/[\n,、;]+/).map(line => line.trim()).filter(Boolean).map(line => {
    if (quantityOnly.test(line)) return { name: "", quantity: line, storage: "fridge", state: "unknown" };
    const before = line.match(prefix);
    const after = line.match(suffix);
    const name = (before?.[2] ?? after?.[1] ?? line).trim();
    const quantity = (before?.[1] ?? after?.[2] ?? "").trim();
    const food = findFood(name);
    return { name, quantity, storage: food?.defaultStorage || "fridge", state: food?.defaultState || "unknown" };
  });
}

export function useOne(quantity) {
  const parts = /^(\d+)(\s*(?:pcs?|pieces?|bags?|packs?|boxes|box|bottles?|cans?|cartons?|个|颗|只|片|袋|包|盒|瓶|罐|枚|块|条|根|份)?)$/i.exec(quantity);
  if (!parts || !Number.isSafeInteger(+parts[1]) || +parts[1] < 2) return null;
  const rest = Number(parts[1]) - 1;
  const unit = rest === 1 ? parts[2].replace(/boxes$/i, "box").replace(/s$/i, "") : parts[2];
  return rest + unit;
}

export function matchesFood(name, search) {
  const key = normalizeName(search);
  const food = findFood(name);
  return [name, ...(food ? [food.name, ...food.aliases] : [])].some(alias => normalizeName(alias).includes(key));
}

const day = value => Date.parse(value + "T00:00:00Z") / 86400000;
const days = count => count + (count === 1 ? " day" : " days");
export function batchStatus(batch, today) {
  const elapsed = Math.max(0, day(today) - day(batch.storedOn));
  if (batch.packageDate) {
    const remaining = day(batch.packageDate) - day(today);
    const text = remaining < 0 ? days(-remaining) + " past label date"
      : remaining === 0 ? "Label date today" : days(remaining) + " to label date";
    return { elapsed, remaining, text, past: remaining < 0, soon: remaining >= 0 && remaining <= 3 };
  }
  const reminder = batch.profile.guidance?.reminderDays;
  if (!batch.sample && Number.isInteger(reminder)) {
    const remaining = reminder - elapsed;
    const text = remaining <= 0 ? "Review today" : "Review in " + days(remaining);
    return { elapsed, remaining, text, soon: remaining <= 3 };
  }
  return { elapsed, remaining: Infinity, text: "No label date" };
}
