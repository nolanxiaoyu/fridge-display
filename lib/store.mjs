import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { baseProfile, normalizeName, profileKey } from "./foods.mjs";

const dayMs = 86_400_000;
export const dayIndex = (date) => Date.parse(`${date}T00:00:00Z`) / dayMs;
export const dateAt = (day) => new Date(day * dayMs).toISOString().slice(0, 10);
const randomKey = () => randomBytes(32).toString("base64url");

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function householdDay(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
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

function sameKey(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS batches (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS profiles (key TEXT PRIMARY KEY, payload TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS recent_foods (key TEXT PRIMARY KEY, payload TEXT NOT NULL, touched_at INTEGER NOT NULL);
  `);
  const setSetting = db.prepare("INSERT OR IGNORE INTO settings VALUES (?, ?)");
  const getSetting = db.prepare("SELECT value FROM settings WHERE key = ?");
  setSetting.run("admin", randomKey());
  setSetting.run("display", randomKey());
  const keys = { admin: getSetting.get("admin").value, display: getSetting.get("display").value };
  const list = db.prepare("SELECT payload FROM batches ORDER BY rowid DESC");
  const one = db.prepare("SELECT payload FROM batches WHERE id = ?");
  const insert = db.prepare("INSERT OR IGNORE INTO batches VALUES (?, ?)");
  const update = db.prepare("UPDATE batches SET payload = ? WHERE id = ?");
  const remove = db.prepare("DELETE FROM batches WHERE id = ?");
  const read = db.prepare("SELECT payload FROM profiles WHERE key = ?");
  const write = db.prepare("INSERT INTO profiles VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload");
  const remember = db.prepare("INSERT INTO recent_foods VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload=excluded.payload, touched_at=excluded.touched_at");
  const favorites = db.prepare("SELECT payload FROM recent_foods ORDER BY touched_at DESC LIMIT 6");
  const version = db.prepare("SELECT total_changes() AS own, data_version AS other FROM pragma_data_version");

  const decode = (row) => row ? JSON.parse(row.payload) : null;
  const profile = (entry) => {
    const base = baseProfile(entry);
    const cached = decode(read.get(profileKey(entry)));
    return {
      ...base, guidance: base.guidance || cached?.guidance || null,
      nutrition: entry.labelNutrition ? { ...entry.labelNutrition, kind: "label" } : base.nutrition || cached?.nutrition || null,
    };
  };

  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function rememberFood(entry) {
    if (entry.sample) return;
    const { name, quantity, storage, state, labelNutrition } = entry;
    remember.run(profileKey(entry), JSON.stringify({ name, quantity, storage, state, labelNutrition }), Date.now());
  }

  function insertMany(entries, strict = false) {
    return transaction(() => {
      const created = [];
      for (const entry of entries) {
        if (insert.run(entry.id, JSON.stringify(entry)).changes) {
          rememberFood(entry);
          created.push(entry);
        } else if (strict && JSON.stringify(decode(one.get(entry.id))) !== JSON.stringify(entry)) {
          throw new InputError("A batch has changed. Check your inventory before retrying.", 409);
        }
      }
      return created;
    });
  }

  return {
    keys,
    version() {
      const { own, other } = version.get();
      return own + "-" + other;
    },
    addMany: entries => insertMany(entries, true),
    role(key) {
      if (sameKey(key, keys.admin)) return "admin";
      if (sameKey(key, keys.display)) return "display";
      return null;
    },
    inventory: () => list.all().map((row) => {
      const entry = decode(row);
      return { ...entry, profile: profile(entry) };
    }),
    get: (id) => decode(one.get(id)),
    recents: () => favorites.all().map(decode),
    add(entry, id = randomUUID()) {
      const batch = { ...entry, id, revision: 1 };
      return transaction(() => {
        if (!insert.run(batch.id, JSON.stringify(batch)).changes) return false;
        rememberFood(batch);
        return true;
      });
    },
    edit(id, entry, revision, rememberPurchase = true) {
      transaction(() => {
        const current = decode(one.get(id));
        if (!current) throw new InputError("This batch was removed.", 404);
        if (current.revision !== revision) throw new InputError("This batch changed on another device. Reopen it and try again.", 409);
        const next = { ...current, ...entry, revision: revision + 1 };
        update.run(JSON.stringify(next), id);
        if (rememberPurchase) rememberFood(next);
      });
    },
    remove(id, revision) {
      return transaction(() => {
        const current = decode(one.get(id));
        if (!current) throw new InputError("This batch was already removed.", 404);
        if (revision != null && String(current.revision) !== revision) throw new InputError("This batch changed on another device.", 409);
        remove.run(id);
        return current;
      });
    },
    restore(batch) {
      if (!insert.run(batch.id, JSON.stringify({ ...batch, revision: batch.revision + 1 })).changes) {
        throw new InputError("This batch already exists.", 409);
      }
    },
    clearSamples() {
      db.exec("DELETE FROM batches WHERE json_extract(payload, '$.sample') = 1");
    },
    profile,
    hasCache: (entry) => Boolean(read.get(profileKey(entry))),
    cache(entry, payload) {
      write.run(profileKey(entry), JSON.stringify(payload));
    },
    demo(today) {
      const days = dayIndex(today);
      insertMany([
        { name: "Eggs", quantity: "12", storage: "fridge", state: "raw", storedOn: dateAt(days - 28), packageDate: dateAt(days + 2) },
        { name: "Apples", quantity: "5", storage: "fridge", state: "raw", storedOn: dateAt(days - 4), packageDate: "" },
        { name: "Wanchai Ferry wontons", quantity: "1 bag", storage: "freezer", state: "sealed", storedOn: dateAt(days - 7), packageDate: dateAt(days + 24) },
      ].map((item, index) => ({ ...item, id: `sample-${index}`, labelType: "label", sample: true, revision: 1 })));
    },
    import(entries) {
      insertMany(entries);
    },
    close: () => db.close(),
  };
}
