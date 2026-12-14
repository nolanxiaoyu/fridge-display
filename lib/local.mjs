import { baseProfile, profileKey, searchFoods } from "./foods.mjs";
import { validateEntry, InputError } from "./entry.mjs";

export function phoneDay(now = new Date()) {
  const pad = value => String(value).padStart(2, "0");
  return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("-");
}

// A single read/write transaction keeps a shopping trip and its recents together.
let database;
function openDatabase() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open("fridge-phone", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("inventory");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = null; reject(request.error); };
  });
  return database;
}

async function transaction(write, work) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("inventory", write ? "readwrite" : "readonly");
    const store = tx.objectStore("inventory");
    const request = store.get("current");
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(new Error("Could not save on this phone. Check available storage."));
    request.onsuccess = () => {
      try {
        const state = request.result || { batches: [], recents: [] };
        result = work(state);
        if (write) store.put(state, "current");
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
  });
}

function remember(state, entry) {
  const { name, quantity, storage, state: condition, labelNutrition } = entry;
  const recent = { name, quantity, storage, state: condition, labelNutrition };
  state.recents = [recent, ...state.recents.filter(item => profileKey(item) !== profileKey(entry))].slice(0, 6);
}

function add(state, items, today, copying = false) {
  let added = 0;
  for (const item of items) {
    if (item.sample && copying) continue;
    if (!/^[a-z0-9-]{1,50}$/i.test(item.id)) throw new InputError("Invalid item ID.");
    if (state.batches.some(batch => batch.id === item.id)) continue;
    const entry = validateEntry(item, today);
    state.batches.unshift({ ...entry, id: item.id, revision: 1 });
    remember(state, entry);
    added++;
  }
  return { added };
}

function enrich(batch) {
  const profile = baseProfile(batch);
  if (batch.labelNutrition) profile.nutrition = { ...batch.labelNutrition, kind: "label" };
  return { ...batch, profile };
}

export function change(state, url, method, body, today, now) {
  if (url.pathname === "/groceries" && method === "POST") {
    if (!Array.isArray(body) || !body.length || body.length > 30) throw new InputError("Add 1–30 foods.");
    return add(state, body, today);
  }
  if (url.pathname === "/copy" && method === "POST") {
    if (!Array.isArray(body)) throw new InputError("Invalid inventory.");
    return add(state, body, today, true);
  }
  if (url.pathname === "/batches" && method === "POST") return add(state, [body], today);
  if (url.pathname === "/restore" && method === "POST") {
    const last = state.undo;
    if (!last || last.token !== body.token || now >= last.expires) throw new InputError("Undo has expired.");
    if (state.batches.some(item => item.id === last.batch.id)) throw new InputError("Item already present.");
    state.batches.unshift({ ...last.batch, revision: last.batch.revision + 1 });
    delete state.undo;
    return {};
  }
  const match = /^\/batches\/([a-z0-9-]+)(\/quantity)?$/i.exec(url.pathname);
  const index = state.batches.findIndex(item => item.id === match?.[1]);
  if (index < 0) throw new InputError("This item is unavailable.", 404);
  const batch = state.batches[index];
  const revision = method === "DELETE" ? Number(url.searchParams.get("revision")) : body.revision;
  if (batch.revision !== revision) throw new InputError("Item changed. Reopen it and try again.", 409);
  if (method === "DELETE") {
    state.batches.splice(index, 1);
    const token = batch.id + "-" + now;
    state.undo = { token, batch, expires: now + 30000 };
    return { token };
  }
  if (method !== "PATCH") throw new InputError("Unsupported action.");
  const entry = validateEntry(match[2] ? { ...batch, quantity: body.quantity } : body, today);
  state.batches[index] = { ...entry, id: batch.id, revision: revision + 1 };
  if (!match[2]) remember(state, entry);
  return { revision: revision + 1 };
}

export async function localApi(path, options, display) {
  const url = new URL(path, "https://appassets.androidplatform.net/");
  const today = phoneDay();
  if (path === "inventory") return transaction(false, state => ({
    data: { today, role: display ? "display" : "admin", batches: state.batches.map(enrich),
      recents: state.recents, providers: [] },
  }));
  if (display) throw new InputError("View only.", 403);
  if (url.pathname === "/catalog") return searchFoods(url.searchParams.get("q") || "");
  return transaction(true, state => change(state, url, options.method,
    options.body ? JSON.parse(options.body) : null, today, Date.now()));
}
