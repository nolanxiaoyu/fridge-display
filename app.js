import { batchStatus, matchesFood, parseGroceries, useOne } from "./lib/inventory.mjs";
import { findFood } from "./lib/foods.mjs";
import { receiptList, speechList } from "./lib/capture.mjs";

const onPhone = location.origin === "https://appassets.androidplatform.net";
const phone = onPhone ? await import("./lib/local.mjs") : null;

const byId = (id) => document.getElementById(id);
const form = byId("food-form");
const fields = form.elements;
const editor = byId("editor");
const details = byId("details");
const pairDialog = byId("pair-dialog");
const legacyKey = "fridge-display.inventory.v1";
const viewParam = new URLSearchParams(location.search).get("view");
const storageKey = viewParam === "display" ? "fridge-screen-key" : "fridge-phone-key";
const dateFormat = new Intl.DateTimeFormat("en", {
  timeZone: "UTC", year: "numeric", month: "short", day: "numeric",
});
const labelNames = { "use-by": "Use by", "best-before": "Best before", expiration: "Expiration", label: "Label date" };
const conditionNames = { unknown: "Unspecified", raw: "Raw / fresh", cooked: "Cooked", sealed: "Sealed package", opened: "Opened package" };
const nutrientNames = ["kcal", "protein", "carbs", "fat"];
const formatDate = (date) => dateFormat.format(new Date(`${date}T00:00:00Z`));
const days = (count) => `${count} ${count === 1 ? "day" : "days"}`;
const titleCase = (text) => text[0].toUpperCase() + text.slice(1);

function readStorage(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeStorage(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // The current page can still connect when storage is disabled.
  }
}

const incomingKey = new URLSearchParams(location.hash.slice(1)).get("key");
if (incomingKey) {
  writeStorage(storageKey, incomingKey);
  history.replaceState(null, "", location.pathname + location.search);
}
let key = onPhone ? "local" : incomingKey || readStorage(storageKey);
let inventory = null;
let filter = "all";
let due = "all";
let pairRole = "phone";
let inventoryTag = null;
let editing = null;
let selected = null;
let pendingId = null;
let pairing = null;
let catalogSequence = 0;
let refreshSequence = 0;
let renderedSequence = 0;
let pollRunning = false;
let offline = false;

function notice(message = "") {
  byId("notice").hidden = !message;
  byId("notice").textContent = message;
}

async function api(path, options = {}) {
  if (onPhone) return phone.localApi(path, options, viewParam === "display");
  const headers = { Authorization: `Bearer ${key || ""}` };
  if (options.body) headers["Content-Type"] = "application/json";
  if (path === "inventory" && inventoryTag) headers["If-None-Match"] = inventoryTag;
  const response = await fetch(`api/${path}`, { ...options, headers, signal: AbortSignal.timeout(8000) });
  if (response.status === 304) return { unchanged: true };
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return path === "inventory" ? { data, tag: response.headers.get("etag") } : data;
}

function showConnect() {
  inventory = null;
  inventoryTag = null;
  byId("screen-actions").hidden = byId("sync").hidden = byId("toast").hidden = true;
  byId("connect").hidden = false;
  byId("dashboard").hidden = true;
  byId("header-actions").hidden = true;
  for (const dialog of [editor, details, pairDialog, bulk]) if (dialog.open) dialog.close();
}

function render() {
  const { batches, today, role, recents = [] } = inventory;
  const isDisplay = role === "display";
  document.body.classList.toggle("display", isDisplay);
  byId("title").textContent = isDisplay ? "Fridge overview" : "Your fridge";
  byId("today").textContent = new Intl.DateTimeFormat("en", {
    weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
  }).format(new Date(today));
  byId("connect").hidden = true;
  byId("dashboard").hidden = false;
  byId("header-actions").hidden = isDisplay;
  byId("screen-actions").hidden = !isDisplay;
  byId("manage-link").hidden = !onPhone && !readStorage("fridge-phone-key");
  byId("pair-button").hidden = byId("disconnect").hidden = onPhone;
  byId("fullscreen").hidden = !document.fullscreenEnabled;
  byId("import-button").hidden = isDisplay || !readStorage(legacyKey);
  byId("clear-demo").hidden = !batches.some(batch => batch.sample);
  const sorted = batches.map(batch => ({ batch, status: batchStatus(batch, today) }));
  byId("count").textContent = batches.length;
  byId("soon").textContent = sorted.filter(({ status }) => status.soon).length;
  byId("past").textContent = sorted.filter(({ status }) => status.past).length;

  const search = byId("search").value;
  const sort = byId("sort").value;
  const visible = sorted.filter(({ batch, status }) => (filter === "all" || batch.storage === filter)
    && (due === "all" || status[due]) && (!search || matchesFood(batch.name, search)));
  visible.sort((a, b) => {
    const age = b.status.elapsed - a.status.elapsed;
    if (sort === "name") return a.batch.name.localeCompare(b.batch.name);
    if (sort === "old") return age;
    if (sort === "new") return -age;
    return a.status.remaining - b.status.remaining || age;
  });
  for (const button of document.querySelectorAll("[data-due]")) button.setAttribute("aria-pressed", button.dataset.due === due);
  byId("toolbar").hidden = !batches.length && !search;
  byId("empty").hidden = visible.length > 0;
  byId("empty-title").textContent = batches.length ? "No matching food" : isDisplay ? "Your fridge is empty" : "What’s in your fridge?";
  byId("empty-help").textContent = batches.length ? "Try a different name, date or storage location." :
    isDisplay ? "New foods appear here when a household member adds them." : "Start with a common food or add your whole shopping list.";
  byId("demo-button").hidden = onPhone || batches.length > 0;
  byId("starters").hidden = isDisplay || batches.length > 0;
  byId("reset-button").hidden = !batches.length;
  const list = byId("batch-list");
  const focus = list.contains(document.activeElement) ? document.activeElement : null;
  const id = focus?.closest(".batch")?.dataset.id;
  list.replaceChildren(...visible.map(({ batch, status }) => renderCard(batch, status)));
  if (id) list.querySelector(`[data-id="${id}"] button.${focus.className}`)?.focus({ preventScroll: true });
  byId("frequent").hidden = isDisplay || !recents.length;
  byId("frequent-items").replaceChildren(...recents.map(item => chip(item.name, () => openEditor(item, false))));
  if (details.open && selected) renderDetails();
}

function renderCard(batch, status) {
  const row = byId("batch-template").content.firstElementChild.cloneNode(true);
  row.dataset.id = batch.id;
  const set = (selector, value) => { row.querySelector(selector).textContent = value; };
  set(".food-icon", batch.profile.icon);
  row.dataset.tone = status.past ? "past" : status.soon ? "soon" : "later";
  const one = row.querySelector(".use-one");
  const next = useOne(batch.quantity);
  one.hidden = !next;
  one.onclick = () => consume(batch, next);
  row.querySelector(".finish").onclick = () => consume(batch);
  set(".batch-name", batch.name);
  set(".batch-quantity", [batch.quantity, titleCase(batch.storage), batch.sample ? "Sample" : ""].filter(Boolean).join(" · "));
  set(".batch-age", status.elapsed === 0 ? "Stored today" : `Stored ${days(status.elapsed)}`);
  set(".badge", status.text);
  row.querySelector(".badge").dataset.tone = status.past ? "past" : status.soon ? "soon" : "";
  const nutrition = batch.profile.nutrition;
  const nutritionLine = row.querySelector(".batch-nutrition");
  nutritionLine.hidden = !nutrition;
  if (nutrition) nutritionLine.textContent = `${nutrition.kcal} kcal · ${nutrition.protein} g protein / 100 g${nutrition.kind === "ai" ? " · AI estimate" : ""}`;
  row.querySelector("button").addEventListener("click", () => {
    selected = batch.id;
    renderDetails();
    details.showModal();
  });
  return row;
}

function paragraph(parent, text, className) {
  const element = document.createElement("p");
  if (className) element.className = className;
  element.textContent = text;
  parent.append(element);
}

function section(parent, heading) {
  const content = document.createElement("section");
  const title = document.createElement("h3");
  title.textContent = heading;
  content.append(title);
  parent.append(content);
  return content;
}

function attribution(parent, item) {
  if (item.kind === "ai") {
    paragraph(parent, `Unverified AI estimate from ${item.provider}.`, "muted");
  } else if (item.source) {
    const link = document.createElement("a");
    link.href = item.source;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = "Reference source";
    parent.append(link);
  }
}

function renderDetails() {
  const batch = inventory.batches.find(({ id }) => id === selected);
  if (!batch) {
    details.close();
    return;
  }
  byId("details-title").textContent = batch.name;
  const content = byId("details-body");
  content.replaceChildren();
  paragraph(content, `${batch.quantity} · ${titleCase(batch.storage)} · ${conditionNames[batch.state]}`, "muted");
  const dates = section(content, "Batch dates");
  paragraph(dates, `Stored on ${formatDate(batch.storedOn)} · ${days(batchStatus(batch, inventory.today).elapsed)} in storage`);
  paragraph(dates, batch.packageDate ? `${labelNames[batch.labelType]} · ${formatDate(batch.packageDate)}` : "No package date recorded.");
  if (batch.sample) paragraph(dates, "Sample batch with fictional dates.", "muted");

  const storage = section(content, "Storage guidance");
  const { guidance, nutrition } = batch.profile;
  if (guidance) {
    paragraph(storage, guidance.duration);
    paragraph(storage, guidance.temperature);
    if (guidance.note) paragraph(storage, guidance.note, "muted");
    attribution(storage, guidance);
  } else {
    paragraph(storage, "No guidance available for this condition.");
  }
  const nutritionSection = section(content, "Nutrition per 100 g");
  if (nutrition) {
    const grid = document.createElement("div");
    grid.className = "nutrients";
    for (const [label, value] of [["Energy", `${nutrition.kcal} kcal`], ["Protein", `${nutrition.protein} g`],
      ["Carbs", `${nutrition.carbs} g`], ["Fat", `${nutrition.fat} g`]]) {
      const metric = document.createElement("div");
      paragraph(metric, label, "muted");
      paragraph(metric, value);
      grid.append(metric);
    }
    nutritionSection.append(grid);
    attribution(nutritionSection, nutrition);
    if (nutrition.kind === "label") paragraph(nutritionSection, "Entered from the package label.", "muted");
  } else {
    paragraph(nutritionSection, "Nutrition data unavailable. Check the label for packaged foods.");
  }
  if (batch.lookup) paragraph(content, batch.lookup, "muted");
}

async function refresh() {
  if (!key) return showConnect();
  const sequence = ++refreshSequence;
  try {
    const { data, tag, unchanged } = await api("inventory");
    if (sequence < renderedSequence) return;
    renderedSequence = sequence;
    byId("sync").hidden = false;
    const status = onPhone ? "On phone" : "Synced";
    if (byId("sync").textContent !== status) byId("sync").textContent = status;
    byId("sync").classList.remove("offline");
    if (!unchanged) {
      inventoryTag = tag;
      inventory = data;
      render();
      tick();
    }
    if (offline) notice();
    offline = false;
  } catch (error) {
    if (sequence < renderedSequence) return;
    renderedSequence = sequence;
    if (onPhone) {
      notice("Could not read phone storage. Check available space and reopen the app.");
    } else if (error.status === 401) {
      key = null;
      writeStorage(storageKey, null);
      showConnect();
      notice(error.message);
    } else {
      if (!inventory) showConnect();
      byId("sync").textContent = "Offline";
      byId("sync").classList.add("offline");
      offline = true;
      notice("Could not reach the fridge server. Retrying automatically.");
    }
  }
}

function chip(label, action) {
  const button = document.createElement("button");
  button.className = "chip";
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function showFormError(message = "") {
  byId("form-error").hidden = !message;
  byId("form-error").textContent = message;
}

function openEditor(batch, edit, starter = false) {
  if (details.open) details.close();
  form.reset();
  showFormError();
  byId("suggestions").hidden = true;
  editing = edit ? batch : null;
  pendingId = edit ? null : newId();
  byId("form-title").textContent = edit ? "Edit batch" : batch && !starter ? "Add again" : "Add food";
  fields.storedOn.max = inventory.today;
  fields.storedOn.value = edit ? batch.storedOn : inventory.today;
  fields.name.value = batch?.name || "";
  fields.quantity.value = batch?.quantity || "";
  fields.storage.value = batch?.storage || "fridge";
  fields.state.value = batch?.state || "unknown";
  fields.packageDate.value = edit ? batch.packageDate : "";
  fields.labelType.value = edit ? batch.labelType : "label";
  byId("label-nutrition").open = Boolean(batch?.labelNutrition);
  for (const nutrient of nutrientNames) fields[nutrient].value = batch?.labelNutrition?.[nutrient] ?? "";
  fields.provider.replaceChildren(new Option("Skip AI lookup", ""), ...inventory.providers.map(({ id, label }) => new Option(label, id)));
  const saved = readStorage("fridge-provider");
  fields.provider.value = saved !== null && [...fields.provider.options].some(({ value }) => value === saved)
    ? saved : (inventory.providers[0]?.id || "");
  byId("provider-field").hidden = inventory.providers.length === 0;
  editor.showModal();
  if (batch && !edit) { fields.quantity.focus(); fields.quantity.select(); }
  else fields.name.focus();
}

let suggestionDelay;
fields.name.addEventListener("input", () => {
  clearTimeout(suggestionDelay);
  const current = ++catalogSequence;
  const search = fields.name.value.trim();
  const target = byId("suggestions");
  target.hidden = true;
  if (!search) return;
  suggestionDelay = setTimeout(async () => {
    try {
      const matches = await api(`catalog?q=${encodeURIComponent(search)}`);
      if (current !== catalogSequence || !editor.open) return;
      target.replaceChildren(...matches.slice(0, 5).map((match) => chip(`${match.icon} ${match.name}`, () => {
        fields.name.value = match.name;
        if (match.defaultState) fields.state.value = match.defaultState;
        if (match.defaultStorage) fields.storage.value = match.defaultStorage;
        target.hidden = true;
        fields.quantity.focus();
      })));
      target.hidden = target.childElementCount === 0;
    } catch { if (current === catalogSequence) target.hidden = true; }
  }, 160);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const save = byId("save-button");
  showFormError();
  const payload = Object.fromEntries(new FormData(form));
  const labelValues = nutrientNames.map((name) => fields[name].value);
  if (labelValues.some(Boolean) && !labelValues.every(Boolean)) {
    byId("label-nutrition").open = true;
    return showFormError("Enter all four nutrition values, or leave them blank.");
  }
  payload.labelNutrition = labelValues.every(Boolean)
    ? Object.fromEntries(nutrientNames.map((name, index) => [name, Number(labelValues[index])])) : null;
  for (const name of nutrientNames) delete payload[name];
  save.disabled = true;
  try {
    writeStorage("fridge-provider", payload.provider);
    const route = editing ? `batches/${editing.id}` : "batches";
    await api(route, { method: editing ? "PATCH" : "POST",
      body: JSON.stringify({ ...payload, id: pendingId, revision: editing?.revision }),
    });
    resetFilters();
    editor.close();
    toast(editing ? "Batch updated." : "Batch added.");
    await refresh();
  } catch (error) {
    showFormError(error.message);
    if (error.status === 409) await refresh();
  } finally {
    save.disabled = false;
  }
});

function selectFilter(value) {
  filter = value;
  for (const button of document.querySelectorAll("[data-filter]")) {
    button.setAttribute("aria-pressed", button.dataset.filter === filter);
  }
  if (inventory) render();
}

async function updatePairLinks() {
  const origin = byId("pair-origin").value;
  const link = byId("pair-link");
  link.value = pairRole === "phone" ? `${origin}/#key=${pairing.admin}` : `${origin}/?view=display#key=${pairing.display}`;
  for (const button of document.querySelectorAll("[data-role]")) button.setAttribute("aria-pressed", button.dataset.role === pairRole);
  const codes = byId("pair-codes");
  codes.hidden = true;
  const status = byId("pair-status");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
  status.textContent = loopback ? "Choose a Wi-Fi address. If none is listed, run npm run start:lan on your computer." : "";
  byId("pair-row").hidden = loopback;
  if (loopback) return;
  try {
    const { default: qrcode } = await import("./qrcode.mjs");
    if (byId("pair-origin").value !== origin) return;
    const qr = qrcode(0, "M");
    qr.addData(link.value);
    qr.make();
    drawQr(byId("pair-qr"), qr);
    codes.hidden = false;
  } catch {
    if (byId("pair-origin").value === origin) {
      status.textContent = "QR code unavailable. Copy the link below instead.";
    }
  }
}

function drawQr(canvas, qr) {
  const modules = qr.getModuleCount();
  const quiet = 4;
  const scale = 6;
  canvas.width = canvas.height = (modules + quiet * 2) * scale;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  for (let row = 0; row < modules; row += 1) {
    for (let col = 0; col < modules; col += 1) {
      if (qr.isDark(row, col)) context.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
    }
  }
}

function connect(link) {
  if (!["http:", "https:"].includes(link.protocol) ||
      !/^[A-Za-z0-9_-]{43}$/.test(new URLSearchParams(link.hash.slice(1)).get("key") || "")) {
    throw new Error("Enter a valid household link.");
  }
  if (link.origin === location.origin && link.search === location.search) {
    writeStorage(storageKey, new URLSearchParams(link.hash.slice(1)).get("key"));
    location.reload();
  } else location.assign(`${link.origin}/${link.search}${link.hash}`);
}

byId("connect-form").addEventListener("submit", (event) => {
  event.preventDefault();
  try { connect(new URL(event.currentTarget.elements.link.value)); }
  catch { notice("Enter a valid household link."); }
});
byId("add-button").addEventListener("click", () => openEditor());
byId("demo-button").addEventListener("click", async () => {
  try { await api("demo", { method: "POST" }); await refresh(); }
  catch (error) { notice(error.message); }
});
byId("import-button").addEventListener("click", async () => {
  try {
    const entries = JSON.parse(readStorage(legacyKey) || "[]");
    await api("import", { method: "POST", body: JSON.stringify(entries) });
    writeStorage(legacyKey, null);
    notice("Prototype records imported.");
    await refresh();
  } catch (error) { notice(error.message); }
});
byId("disconnect").addEventListener("click", () => {
  key = null;
  writeStorage(storageKey, null);
  refreshSequence += 1;
  renderedSequence = refreshSequence;
  showConnect();
  notice("This device is disconnected.");
});
document.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => selectFilter(button.dataset.filter)));
document.querySelectorAll("[data-close]").forEach((button) => button.addEventListener("click", () => button.closest("dialog").close()));
editor.addEventListener("close", () => { catalogSequence += 1; });

byId("pair-button").addEventListener("click", async () => {
  try {
    pairing = await api("pair");
    pairRole = "phone";
    const currentIsLocal = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
    const options = currentIsLocal && pairing.origins.length ? pairing.origins : [...new Set([location.origin, ...pairing.origins])];
    const select = byId("pair-origin");
    select.replaceChildren(...options.map((origin) => new Option(origin)));
    updatePairLinks();
    pairDialog.showModal();
  } catch (error) { notice(error.message); }
});
for (const button of document.querySelectorAll("[data-role]")) {
  button.onclick = () => { pairRole = button.dataset.role; updatePairLinks(); };
}
byId("pair-origin").addEventListener("change", updatePairLinks);
document.querySelectorAll("[data-copy]").forEach((button) => button.addEventListener("click", async () => {
  const field = byId(button.dataset.copy);
  try {
    await navigator.clipboard.writeText(field.value);
    byId("pair-status").textContent = "Link copied.";
  } catch {
    field.select();
    byId("pair-status").textContent = document.execCommand("copy") ? "Link copied." : "Copy the selected link.";
  }
}));
byId("display-link").addEventListener("click", async (event) => {
  event.preventDefault();
  if (onPhone) return location.assign("?view=display");
  try {
    const links = await api("pair");
    location.assign(`?view=display#key=${links.display}`);
  } catch (error) { notice(error.message); }
});

const selectedBatch = () => inventory.batches.find(({ id }) => id === selected);
byId("edit-button").addEventListener("click", () => openEditor(selectedBatch(), true));
byId("repeat-button").addEventListener("click", () => openEditor(selectedBatch(), false));
function resetFilters() {
  due = "all";
  byId("search").value = "";
  selectFilter("all");
}

let toastTimer;
function toast(message, action) {
  const box = byId("toast");
  clearTimeout(toastTimer);
  box.querySelector("span").textContent = message;
  box.hidden = false;
  const undo = byId("undo");
  undo.hidden = !action;
  undo.onclick = async () => {
    box.hidden = true;
    try { await action(); await refresh(); }
    catch (error) { toast(error.message); await refresh(); }
  };
  toastTimer = setTimeout(() => { box.hidden = true; }, action ? 12000 : 4000);
}

const changing = new Set();
async function consume(batch, remaining) {
  if (!batch || changing.has(batch.id)) return;
  changing.add(batch.id);
  const path = "batches/" + batch.id;
  const setQuantity = (quantity, revision) => api(path + "/quantity", {
    method: "PATCH", body: JSON.stringify({ quantity, revision }),
  });
  try {
    if (remaining) {
      const { revision } = await setQuantity(remaining, batch.revision);
      toast(`${batch.name} · ${remaining} left`, () => setQuantity(batch.quantity, revision));
    } else {
      const { token } = await api(path + "?revision=" + batch.revision, { method: "DELETE" });
      if (details.open && selected === batch.id) details.close();
      toast(batch.name + " removed", () => api("restore", { method: "POST", body: JSON.stringify({ token }) }));
    }
  } catch (error) {
    if (details.open) details.close();
    toast(error.message);
  } finally {
    await refresh();
    changing.delete(batch.id);
  }
}

byId("remove-button").addEventListener("click", () => consume(selectedBatch()));
byId("clear-demo").addEventListener("click", async () => {
  if (!confirm("Remove all sample batches? Your own foods will stay.")) return;
  try { await api("demo", { method: "DELETE" }); resetFilters(); await refresh(); }
  catch (error) { toast(error.message); }
});

for (const name of ["Eggs", "Apples", "Salmon", "Beef steak", "Frozen wontons"]) {
  const food = findFood(name);
  byId("starters").append(chip(food.icon + " " + name, () => openEditor({
    name, storage: food.defaultStorage, state: food.defaultState,
  }, false, true)));
}
byId("reset-button").onclick = resetFilters;
byId("search").oninput = () => render();
byId("sort").onchange = () => render();
for (const button of document.querySelectorAll("[data-due]")) {
  button.onclick = () => {
    due = due === button.dataset.due ? "all" : button.dataset.due;
    render();
  };
}
byId("fullscreen").onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { toast("Full screen is unavailable on this device."); }
};
function tick() {
  if (inventory?.role === "display") byId("clock").textContent = " · " + new Date().toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" });
}
setInterval(tick, 15000);
let startTouch;
byId("dashboard").addEventListener("touchstart", event => {
  startTouch = inventory?.role === "display" && event.touches.length === 1 && !event.target.closest("input, select")
    ? event.touches[0] : null;
}, { passive: true });
byId("dashboard").addEventListener("touchend", event => {
  if (!startTouch || event.touches.length) return;
  const dx = event.changedTouches[0].clientX - startTouch.clientX;
  const dy = event.changedTouches[0].clientY - startTouch.clientY;
  startTouch = null;
  if (Math.abs(dx) < 65 || Math.abs(dx) < Math.abs(dy) * 2) return;
  const modes = ["all", "fridge", "freezer"];
  selectFilter(modes[(modes.indexOf(filter) - Math.sign(dx) + modes.length) % modes.length]);
});

const bulk = byId("bulk");
const listInput = byId("grocery-list");
const review = byId("review-rows");
const bulkSave = byId("review-button");
function listStep(reviewing) {
  byId("paste-step").hidden = reviewing;
  byId("review-step").hidden = !reviewing;
  byId("bulk-error").hidden = true;
  byId("back-list").textContent = reviewing ? "Back" : "Cancel";
  bulkSave.textContent = reviewing ? "Save list" : "Review list";
  listInput.disabled = reviewing;
  bulk.scrollTop = 0;
}
function openList(text = "", kind = "list") {
  listInput.value = text;
  byId("bulk-title").textContent = kind === "receipt" ? "Check receipt" : kind === "voice" ? "Check voice entry" : "Add a grocery list";
  byId("draft-help").textContent = kind === "list" ? "Review up to 30 foods before saving. No AI requests."
    : "Check the names and quantities. Remove any prices or extra lines. Nothing is saved yet.";
  byId("bulk-date").value = byId("bulk-date").max = inventory.today;
  review.replaceChildren();
  listStep(false);
  bulk.showModal();
  if (!text) listInput.focus();
}
byId("bulk-button").onclick = () => openList();
byId("back-list").onclick = () => {
  if (!listInput.disabled) return bulk.close();
  review.replaceChildren();
  listStep(false);
  listInput.focus();
};
function reviewRow(item) {
  const row = document.createElement("fieldset");
  row.dataset.id = newId();
  const columns = [["name", "Food"], ["quantity", "Quantity"], ["storage", "Storage"], ["state", "Condition"],
    ["packageDate", "Package date (optional)"]];
  for (const [name, title] of columns) {
    const label = document.createElement("label");
    label.textContent = title;
    const field = fields[name].cloneNode(true);
    field.value = item[name] ?? "";
    label.append(field);
    row.append(label);
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "icon-button";
  remove.setAttribute("aria-label", "Remove row");
  remove.textContent = "×";
  remove.onclick = () => {
    row.remove();
    if (!review.children.length) listStep(false);
  };
  row.append(remove);
  return row;
}
byId("bulk-form").onsubmit = async event => {
  event.preventDefault();
  const errorBox = byId("bulk-error");
  errorBox.hidden = true;
  try {
    if (!listInput.disabled) {
      const items = parseGroceries(listInput.value);
      if (!items.length || items.length > 30) throw new Error("Enter 1–30 foods.");
      review.replaceChildren(...items.map(reviewRow));
      listStep(true);
      return;
    }
    const entries = [...review.children].map(row => ({
      ...Object.fromEntries([...row.querySelectorAll("input, select")].map(field => [field.name, field.value])),
      id: row.dataset.id, storedOn: byId("bulk-date").value,
    }));
    bulkSave.disabled = true;
    await api("groceries", { method: "POST", body: JSON.stringify(entries) });
    bulk.close();
    resetFilters();
    toast(entries.length + (entries.length === 1 ? " batch saved" : " batches saved"));
    await refresh();
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally { bulkSave.disabled = false; }
};

await refresh();
// Only a user action in Android initiates capture. There is no WebView-to-native bridge.
window.fridgeCapture = (kind, text) => {
  if (inventory?.role !== "admin" || document.querySelector("dialog[open]")) return false;
  if (kind === "copy" && onPhone) {
    api("copy", { method: "POST", body: text }).then(async result => {
      resetFilters();
      await refresh();
      toast(result.added + " new batches copied to this phone");
    }).catch(error => toast(error.message));
    return true;
  }
  const voice = kind === "voice" || kind === "mandarin";
  const draft = voice ? speechList(text, kind === "mandarin") : receiptList(text);
  openList(draft, voice ? "voice" : "receipt");
  if (voice) byId("draft-help").textContent = "Check the suggested units. Original transcript — " + text;
  if (!draft) byId("draft-help").textContent = "No items found. Try a closer photo or type the items.";
  return true;
};
window.dispatchEvent(new Event("fridge-ready"));
async function poll() {
  if (pollRunning || !key || document.hidden) return;
  if (onPhone && inventory?.today === phone.phoneDay()) return;
  pollRunning = true;
  try { await refresh(); }
  finally { pollRunning = false; }
}
setInterval(poll, 2500);
document.addEventListener("visibilitychange", poll);
window.addEventListener("online", poll);
