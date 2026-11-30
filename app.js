"use strict";

const storageKey = "fridge-display.inventory.v1";
const dayMs = 86_400_000;
const localDate = new Intl.DateTimeFormat("en", {
  year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
});
const byId = (id) => document.getElementById(id);
const form = byId("food-form");
const fields = form.elements;
const itemsList = byId("items");
const itemTemplate = byId("item-template");
const filter = byId("filter");
const displayMode = new URLSearchParams(location.search).get("view") === "display";

let editingId = null;
let batches = loadBatches();

function today() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function dayIndex(date) {
  return Date.parse(`${date}T00:00:00Z`) / dayMs;
}

function isDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const millis = dayIndex(date) * dayMs;
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === date;
}

function daysText(days) {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function validBatch(batch) {
  return batch && typeof batch.id === "string" &&
    typeof batch.name === "string" && batch.name.trim() &&
    typeof batch.quantity === "string" && batch.quantity.trim() &&
    ["fridge", "freezer"].includes(batch.storage) &&
    isDate(batch.storedOn) && (!batch.packageDate || isDate(batch.packageDate));
}

function loadBatches() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (!Array.isArray(data) || !data.every(validBatch)) throw new Error("Invalid inventory");
    return data;
  } catch {
    showStatus("Saved inventory could not be read. Check your browser storage settings.");
    return [];
  }
}

function saveBatches(next) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    showStatus("The change could not be saved. Check your browser storage settings.");
    return false;
  }
  batches = next;
  render();
  return true;
}

function showStatus(message) {
  const status = byId("status");
  status.hidden = !message;
  status.textContent = message;
}

function packageStatus(remaining) {
  if (remaining === null) return { label: "No label date", tone: "" };
  if (remaining < 0) return { label: `${daysText(-remaining)} past date`, tone: "past" };
  if (remaining === 0) return { label: "Label date today", tone: "soon" };
  return { label: `${daysText(remaining)} to label date`, tone: remaining <= 3 ? "soon" : "" };
}

function render() {
  const currentDay = dayIndex(today());
  const withDates = batches.map((batch) => ({
    ...batch,
    remaining: batch.packageDate ? dayIndex(batch.packageDate) - currentDay : null,
  }));

  byId("batch-count").textContent = withDates.length;
  byId("soon-count").textContent = withDates.filter(({ remaining }) =>
    remaining !== null && remaining >= 0 && remaining <= 3).length;
  byId("past-count").textContent = withDates.filter(({ remaining }) => remaining < 0).length;

  const visible = withDates
    .filter((batch) => filter.value === "all" || batch.storage === filter.value)
    .sort((a, b) => (a.remaining ?? Infinity) - (b.remaining ?? Infinity) ||
      b.storedOn.localeCompare(a.storedOn));

  byId("empty").hidden = visible.length > 0;
  byId("empty-title").textContent = batches.length ? "No batches in this view" : "Your inventory is empty";
  byId("empty-help").textContent = batches.length ? "Choose another storage filter." :
    displayMode ? "Add a food batch in inventory view." : "Add a food batch to start tracking it.";
  byId("demo").hidden = batches.length > 0;

  itemsList.replaceChildren(...visible.map((batch) => renderBatch(batch, currentDay)));
}

function renderBatch(batch, currentDay) {
  const item = itemTemplate.content.firstElementChild.cloneNode(true);
  item.dataset.id = batch.id;
  item.querySelector(".item-name").textContent = batch.name;
  const storage = batch.storage === "fridge" ? "Fridge" : "Freezer";
  item.querySelector(".item-meta").textContent =
    [batch.quantity, storage, batch.sample ? "Sample" : ""].filter(Boolean).join(" · ");

  const elapsed = currentDay - dayIndex(batch.storedOn);
  const stored = elapsed < 0 ? "Stored date is in the future" : `Stored for ${daysText(elapsed)}`;
  const dateText = batch.packageDate ? ` · Label: ${localDate.format(dayIndex(batch.packageDate) * dayMs)}` : "";
  item.querySelector(".item-dates").textContent = stored + dateText;

  const badge = item.querySelector(".date-badge");
  const status = packageStatus(batch.remaining);
  badge.textContent = status.label;
  badge.dataset.tone = status.tone;
  return item;
}

function resetForm() {
  editingId = null;
  form.reset();
  fields.storedOn.max = today();
  fields.storedOn.value = today();
  byId("form-title").textContent = "Add a food batch";
  byId("save").textContent = "Add batch";
  byId("cancel").hidden = true;
}

function editBatch(batch) {
  editingId = batch.id;
  for (const field of ["name", "quantity", "storage", "storedOn", "packageDate"]) {
    fields[field].value = batch[field] || "";
  }
  byId("form-title").textContent = "Edit food batch";
  byId("save").textContent = "Save changes";
  byId("cancel").hidden = false;
  fields.name.focus();
}

function newId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16)).join("-");
}

function addSamples() {
  const currentDay = dayIndex(today());
  const date = (offset) => new Date((currentDay + offset) * dayMs).toISOString().slice(0, 10);
  const samples = [
    { name: "Eggs", quantity: "12", storage: "fridge", storedOn: date(-28), packageDate: date(2) },
    { name: "Apples", quantity: "5", storage: "fridge", storedOn: date(-4), packageDate: "" },
    { name: "Pork wontons", quantity: "1 bag", storage: "freezer", storedOn: date(-7), packageDate: date(24) },
  ].map((batch) => ({ ...batch, id: newId(), sample: true }));
  filter.value = "all";
  if (saveBatches([...batches, ...samples])) {
    showStatus("Added three sample batches with fictional dates.");
    byId("inventory-title").focus();
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (displayMode) return;
  const previous = batches.find((batch) => batch.id === editingId);
  if (editingId && !previous) {
    resetForm();
    showStatus("That batch was removed. You can add a new batch instead.");
    return;
  }

  const batch = {
    id: editingId || newId(),
    name: fields.name.value.trim(),
    quantity: fields.quantity.value.trim(),
    storage: fields.storage.value,
    storedOn: fields.storedOn.value,
    packageDate: fields.packageDate.value,
    sample: previous?.sample || false,
  };
  if (!validBatch(batch) || batch.storedOn > today()) {
    showStatus("Enter a food name, quantity, and valid stored date.");
    return;
  }

  const next = editingId ? batches.map((item) => item.id === editingId ? batch : item) : [...batches, batch];
  if (filter.value !== "all" && filter.value !== batch.storage) filter.value = "all";
  if (saveBatches(next)) {
    showStatus(editingId ? `Updated ${batch.name}.` : `Added ${batch.name}.`);
    resetForm();
    fields.name.focus();
  }
});

itemsList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-action]");
  if (displayMode || !button) return;
  const id = button.closest(".item").dataset.id;
  const batch = batches.find((item) => item.id === id);
  if (button.dataset.action === "edit") {
    editBatch(batch);
  } else if (confirm(`Remove ${batch.name} from your inventory?`) &&
    saveBatches(batches.filter((item) => item.id !== id))) {
    if (editingId === id) resetForm();
    showStatus(`Removed ${batch.name}.`);
    byId("inventory-title").focus();
  }
});

filter.addEventListener("change", render);
byId("demo").addEventListener("click", addSamples);
byId("cancel").addEventListener("click", () => {
  resetForm();
  fields.name.focus();
});
window.addEventListener("storage", (event) => {
  if (event.key !== storageKey && event.key !== null) return;
  batches = loadBatches();
  render();
});

if (displayMode) {
  document.body.classList.add("display");
  byId("view-link").textContent = "Back to inventory";
  byId("view-link").href = location.pathname;
  byId("title").textContent = "Fridge overview";
}

resetForm();
render();
let lastDay = today();
setInterval(() => {
  const currentDay = today();
  if (currentDay === lastDay) return;
  lastDay = currentDay;
  fields.storedOn.max = currentDay;
  render();
}, 30_000);
