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
const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;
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
let key = incomingKey || readStorage(storageKey);
let inventory = null;
let filter = "all";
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
  const headers = { Authorization: `Bearer ${key || ""}` };
  if (options.body) headers["Content-Type"] = "application/json";
  const response = await fetch(`api/${path}`, { ...options, headers, signal: AbortSignal.timeout(8000) });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}

function showConnect() {
  inventory = null;
  byId("connect").hidden = false;
  byId("dashboard").hidden = true;
  byId("header-actions").hidden = true;
  for (const dialog of [editor, details, pairDialog]) if (dialog.open) dialog.close();
}

function batchStatus(batch) {
  const elapsed = Math.max(0, dayNumber(inventory.today) - dayNumber(batch.storedOn));
  if (batch.packageDate) {
    const remaining = dayNumber(batch.packageDate) - dayNumber(inventory.today);
    const text = remaining < 0 ? `${days(-remaining)} past label date`
      : remaining === 0 ? "Label date today" : `${days(remaining)} to label date`;
    return { elapsed, remaining, text, past: remaining < 0, soon: remaining >= 0 && remaining <= 3 };
  }
  const reminder = batch.profile.guidance?.reminderDays;
  if (!batch.sample && Number.isInteger(reminder)) {
    const remaining = reminder - elapsed;
    const text = remaining <= 0 ? "Review storage today" : `Review in ${days(remaining)}`;
    return { elapsed, remaining, text, soon: remaining <= 3 };
  }
  return { elapsed, remaining: Infinity, text: "No label date" };
}

function render() {
  const { batches, today, role, recents = [] } = inventory;
  const isDisplay = role === "display";
  document.body.classList.toggle("display", isDisplay);
  byId("title").textContent = isDisplay ? "Fridge overview" : "Your fridge";
  byId("today").textContent = formatDate(today);
  byId("connect").hidden = true;
  byId("dashboard").hidden = false;
  byId("header-actions").hidden = isDisplay;
  byId("import-button").hidden = isDisplay || !readStorage(legacyKey);

  const sorted = batches.map((batch) => ({ batch, status: batchStatus(batch) }))
    .sort((a, b) => a.status.remaining - b.status.remaining || a.batch.storedOn.localeCompare(b.batch.storedOn));
  byId("count").textContent = batches.length;
  byId("soon").textContent = sorted.filter(({ status }) => status.soon).length;
  byId("past").textContent = sorted.filter(({ status }) => status.past).length;

  const visible = sorted.filter(({ batch }) => filter === "all" || batch.storage === filter);
  byId("empty").hidden = visible.length > 0;
  byId("empty-title").textContent = batches.length ? "No items here" : "Your fridge is empty";
  byId("empty-help").textContent = batches.length ? "Choose another storage location." :
    isDisplay ? "New foods appear here when a household member adds them." : "Add a grocery batch or explore the sample inventory.";
  byId("demo-button").hidden = batches.length > 0;
  const list = byId("batch-list");
  const focused = list.contains(document.activeElement) ? document.activeElement.closest(".batch")?.dataset.id : null;
  list.replaceChildren(...visible.map(({ batch, status }) => renderCard(batch, status)));
  if (focused) list.querySelector(`[data-id="${focused}"] button`)?.focus({ preventScroll: true });
  const frequent = recents.length ? recents : batches.filter((batch) => batch.sample).slice(0, 3);
  byId("frequent").hidden = isDisplay || !frequent.length;
  byId("frequent-items").replaceChildren(...frequent.map((item) => chip(item.name, () => openEditor(item, false))));
  if (details.open && selected) renderDetails();
}

function renderCard(batch, status) {
  const row = byId("batch-template").content.firstElementChild.cloneNode(true);
  row.dataset.id = batch.id;
  const set = (selector, value) => { row.querySelector(selector).textContent = value; };
  set(".food-icon", batch.profile.icon);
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
  paragraph(dates, `Stored on ${formatDate(batch.storedOn)} · ${days(batchStatus(batch).elapsed)} in storage`);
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
    const data = await api("inventory");
    if (sequence < renderedSequence) return;
    renderedSequence = sequence;
    if (JSON.stringify(data) !== JSON.stringify(inventory)) {
      inventory = data;
      render();
    }
    if (offline) notice("Reconnected to your fridge.");
    offline = false;
  } catch (error) {
    if (sequence < renderedSequence) return;
    if (error.status === 401) {
      key = null;
      writeStorage(storageKey, null);
      showConnect();
      notice(error.message);
    } else {
      if (!inventory) showConnect();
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

function openEditor(batch, edit) {
  if (details.open) details.close();
  form.reset();
  showFormError();
  byId("suggestions").hidden = true;
  editing = edit ? batch : null;
  pendingId = edit ? null : newId();
  byId("form-title").textContent = edit ? "Edit batch" : batch ? "Add again" : "Add food";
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
  fields.name.focus();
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
    filter = "all";
    selectFilter(filter);
    editor.close();
    notice(editing ? "Batch updated." : "Batch added.");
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
  byId("phone-link").value = `${origin}/#key=${pairing.admin}`;
  byId("screen-link").value = `${origin}/?view=display#key=${pairing.display}`;
  const codes = byId("pair-codes");
  codes.hidden = true;
  const status = byId("pair-status");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);
  status.textContent = loopback ? "Choose a Wi-Fi address. If none is listed, run npm run start:lan on your computer." : "";
  if (loopback) return;
  try {
    const { default: qrcode } = await import("./qrcode.mjs");
    if (byId("pair-origin").value !== origin) return;
    for (const role of ["phone", "screen"]) {
      const qr = qrcode(0, "M");
      qr.addData(byId(`${role}-link`).value);
      qr.make();
      drawQr(byId(`${role}-qr`), qr);
    }
    codes.hidden = false;
  } catch {
    if (byId("pair-origin").value === origin) {
      status.textContent = "QR codes are unavailable. You can still copy the links below.";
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
  location.assign(`${link.origin}/${link.search}${link.hash}`);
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
    const options = [...new Set([location.origin, ...pairing.origins])];
    const currentIsLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
    const select = byId("pair-origin");
    select.replaceChildren(...options.map((origin) => new Option(origin)));
    select.value = currentIsLocal ? pairing.origins[0] || location.origin : location.origin;
    updatePairLinks();
    pairDialog.showModal();
  } catch (error) { notice(error.message); }
});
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
  try {
    const links = await api("pair");
    location.assign(`?view=display#key=${links.display}`);
  } catch (error) { notice(error.message); }
});

const selectedBatch = () => inventory.batches.find(({ id }) => id === selected);
byId("edit-button").addEventListener("click", () => openEditor(selectedBatch(), true));
byId("repeat-button").addEventListener("click", () => openEditor(selectedBatch(), false));
byId("remove-button").addEventListener("click", async () => {
  const batch = selectedBatch();
  if (!batch || !confirm(`Remove ${batch.name}?`)) return;
  try {
    await api(`batches/${batch.id}`, { method: "DELETE" });
    details.close();
    notice("Batch removed.");
    await refresh();
  } catch (error) { notice(error.message); }
});

await refresh();
setInterval(async () => {
  if (pollRunning || !key) return;
  pollRunning = true;
  try { await refresh(); }
  finally { pollRunning = false; }
}, 2500);
