const coldChart = "https://www.foodsafety.gov/food-safety-charts/cold-food-storage-charts";
const fdc = "https://fdc.nal.usda.gov/food-search/?query=";
const food = (name, aliases, icon, nutrition, guidance = {}, options = {}) => ({
  name, aliases, icon,
  nutrition: nutrition && Object.fromEntries(["kcal", "protein", "carbs", "fat"].map((key, i) => [key, nutrition[i]])),
  nutritionSource: nutrition ? fdc + encodeURIComponent(options.nutritionName || name) : null,
  guidance, ...options,
});

// Typical USDA SR Legacy nutrition values per 100 g of the edible portion.
const catalog = [
  food("Eggs", ["egg", "鸡蛋", "雞蛋"], "🥚", [143, 12.6, 0.7, 9.5], {
    "fridge:raw": ["3–5 weeks", "At or below 4 °C / 40 °F", "For raw, refrigerated shell eggs.", 21],
    "freezer:raw": ["Avoid freezing in the shell", "See source", "Raw eggs can be frozen out of the shell."],
  }, { nutritionName: "Egg, whole, raw, fresh", defaultState: "raw" }),
  food("Apples", ["apple", "苹果", "蘋果"], "🍎", [52, 0.3, 13.8, 0.2], {}, { nutritionName: "Apples, raw, with skin", defaultState: "raw" }),
  food("Bananas", ["banana", "香蕉"], "🍌", [89, 1.1, 22.8, 0.3], {}, { nutritionName: "Bananas, raw", defaultState: "raw" }),
  food("Cantaloupe", ["melon", "哈密瓜"], "🍈", [34, 0.8, 8.2, 0.2], {}, { nutritionName: "Melons, cantaloupe, raw", defaultState: "raw" }),
  food("Salmon", ["raw salmon", "三文鱼", "鮭魚"], "🐟", [208, 20.4, 0, 13.4], {
    "fridge:raw": ["1–3 days", "At or below 4 °C / 40 °F", "For fresh fatty fish with continuous refrigeration.", 1],
    "freezer:raw": ["2–3 months", "At or below −18 °C / 0 °F", "Freezer duration refers to quality."],
  }, { nutritionName: "Fish, salmon, Atlantic, farmed, raw", defaultState: "raw" }),
  food("Beef steak", ["steak", "牛排"], "🥩", null, {
    "fridge:raw": ["3–5 days", "At or below 4 °C / 40 °F", "For raw fresh steaks.", 3],
    "freezer:raw": ["4–12 months", "At or below −18 °C / 0 °F", "Freezer duration refers to quality."],
  }, { defaultState: "raw" }),
  food("Pork tenderloin", ["pork loin", "猪里脊", "豬里脊"], "🍖", null, {
    "fridge:raw": ["3–5 days", "At or below 4 °C / 40 °F", "Reference for fresh, whole cuts of pork.", 3],
    "freezer:raw": ["4–12 months", "At or below −18 °C / 0 °F", "Reference for fresh cuts. Duration refers to quality."],
  }, { defaultState: "raw" }),
  food("Lamb rolls", ["lamb roll", "羊肉卷"], "🥩", null),
  food("Wanchai Ferry wontons", ["湾仔码头小馄饨", "湾仔码头馄饨", "灣仔碼頭小餛飩"], "🥟", null, {}, { defaultStorage: "freezer", defaultState: "sealed", packaged: true }),
  food("Frozen wontons", ["pork wontons", "小馄饨", "馄饨"], "🥟", null, {}, { defaultStorage: "freezer", defaultState: "sealed", packaged: true }),
];

export function normalizeName(name) {
  return name.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu, "");
}

export function findFood(name) {
  const key = normalizeName(name);
  return catalog.find((item) => [item.name, ...item.aliases].some((alias) => normalizeName(alias) === key));
}

export function searchFoods(query) {
  const key = normalizeName(query);
  return catalog.filter((item) => [item.name, ...item.aliases].some((alias) => normalizeName(alias).includes(key)))
    .map(({ name, icon, defaultState, defaultStorage }) => ({ name, icon, defaultState, defaultStorage }));
}

export function baseProfile(entry) {
  const item = findFood(entry.name);
  const guidance = item?.guidance[`${entry.storage}:${entry.state}`];
  const packaged = item?.packaged && ["sealed", "opened"].includes(entry.state);
  return {
    icon: item?.icon || "🧺",
    guidance: guidance ? {
      duration: guidance[0], temperature: guidance[1], note: guidance[2],
      reminderDays: guidance[3] ?? null, source: coldChart, kind: "reference",
    } : packaged ? {
      duration: "See package label", temperature: "Follow the package instructions",
      note: "Use the instructions for this product and package state.", kind: "label",
    } : null,
    nutrition: item?.nutrition && entry.state === "raw" ? {
      ...item.nutrition, source: item.nutritionSource, kind: "reference",
    } : null,
  };
}

export function profileKey(entry) {
  return JSON.stringify([normalizeName(findFood(entry.name)?.name || entry.name), entry.storage, entry.state]);
}
