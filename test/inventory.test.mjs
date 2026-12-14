import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "../serve.mjs";
import { configuredProviders } from "../lib/ai.mjs";
import { householdDay, openStore, validateEntry } from "../lib/store.mjs";

const date = "2026-12-12";
const ids = [1, 2, 3, 4].map((last) => `32f32b11-549c-4c13-8ec2-6a62cfa279a${last}`);
const fresh = { name: "Eggs", quantity: "12", storage: "fridge", state: "raw", storedOn: date, packageDate: "" };

test("calendar dates respect the household time zone and reject invalid dates", () => {
  const instant = new Date("2026-12-11T17:00:00Z");
  assert.equal(householdDay("Asia/Shanghai", instant), date);
  assert.equal(householdDay("America/New_York", instant), "2026-12-11");
  assert.throws(() => validateEntry({ ...fresh, storedOn: "2026-02-30" }, date), /valid dates/);
});

test("a second Wi-Fi launch reuses its own inventory and rejects a different database", { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fridge-launch-"));
  const database = join(dir, "shared.sqlite");
  const serve = fileURLToPath(new URL("../serve.mjs", import.meta.url));
  function launch(port, file) {
    const child = spawn(process.execPath, [serve, "--lan"], {
      env: { ...process.env, PORT: String(port), FRIDGE_DB: file },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    });
    const finished = once(child, "close");
    const log = { stdout: "", stderr: "" };
    child.stdout.on("data", (chunk) => { log.stdout += chunk; });
    child.stderr.on("data", (chunk) => { log.stderr += chunk; });
    return { child, finished, log };
  }

  const server = launch(0, database);
  t.after(async () => {
    server.child.kill();
    await server.finished;
    await rm(dir, { recursive: true, force: true });
  });

  const port = await new Promise((resolve, reject) => {
    server.child.stdout.on("data", () => {
      const match = server.log.stdout.match(/Manage: +http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) resolve(Number(match[1]));
    });
    server.finished.then(() => reject(new Error("First server exited before listening.")), reject);
  });

  const duplicate = launch(port, database);
  assert.equal((await duplicate.finished)[0], 0);
  assert.match(duplicate.log.stdout, /Fridge Display is already running/);
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);

  const different = launch(port, join(dir, "different.sqlite"));
  assert.equal((await different.finished)[0], 1);
  assert.match(different.log.stderr, /Port \d+ is already in use/);
  assert.doesNotMatch(different.log.stdout, /#key=/);
});

test("phone and display share an inventory with different permissions", async (t) => {
  let aiCalls = 0;
  const providers = {
    deepseek: { label: "DeepSeek", async lookup() {
      aiCalls += 1;
      return { nutrition: { kcal: 50, protein: 1, carbs: 8, fat: 0, kind: "ai" } };
    } },
  };
  const { server, keys } = createApp({ database: ":memory:", timeZone: "Asia/Shanghai", now: () => new Date(`${date}T11:00:00Z`), providers });
  t.after(() => new Promise((done) => server.close(done)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (role, path, method = "GET", payload) => fetch(`${origin}/api/${path}`, {
    method, headers: { Authorization: `Bearer ${keys[role]}`, "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  assert.equal((await request("other", "inventory")).status, 401);
  assert.deepEqual(await (await request("admin", "session")).json(), { role: "admin" });
  assert.deepEqual(await (await request("display", "session")).json(), { role: "display" });
  assert.equal((await request("other", "session")).status, 401);
  assert.equal((await request("display", "pair")).status, 403);
  assert.equal((await request("display", "batches", "POST", { ...fresh, id: ids[0] })).status, 403);
  assert.equal((await request("admin", "batches", "POST", { ...fresh, id: ids[0] })).status, 201);
  assert.equal((await request("admin", "batches", "POST", { ...fresh, id: ids[0] })).status, 200);
  const screen = await (await request("display", "inventory")).json();
  assert.equal(screen.batches.length, 1);
  assert.equal(screen.batches[0].profile.nutrition.kcal, 143);
  assert.equal(screen.batches[0].profile.guidance.reminderDays, 21);
  assert.equal((await request("admin", `batches/${ids[0]}`, "PATCH", { ...fresh, quantity: "6", revision: 1 })).status, 200);
  assert.equal((await request("admin", `batches/${ids[0]}`, "PATCH", { ...fresh, revision: 1 })).status, 409);
  assert.equal((await request("admin", `batches/${ids[0]}`, "DELETE")).status, 200);
  const phone = await (await request("admin", "inventory")).json();
  assert.equal(phone.batches.length, 0);
  assert.equal(phone.recents[0].quantity, "6");
  assert.equal((await request("admin", "import", "POST", [{ ...fresh, id: "abcdef12-34567890-f01234ab-6789cdef" }])).status, 200);
  assert.equal((await request("admin", "import", "POST", [{ ...fresh, id: "abcdef12-34567890-f01234ab-6789cdef" }])).status, 200);
  assert.equal((await (await request("display", "inventory")).json()).batches.length, 1);
  const unfamiliar = { ...fresh, name: "Pumpkin", provider: "deepseek" };
  assert.equal((await request("admin", "batches", "POST", { ...unfamiliar, id: ids[1] })).status, 201);
  assert.equal((await request("admin", "batches", "POST", { ...unfamiliar, id: ids[2] })).status, 201);
  const packaged = { ...fresh, name: "Wanchai Ferry wontons", storage: "freezer", state: "sealed",
    labelNutrition: { kcal: 140, protein: 8, carbs: 24, fat: 2 }, provider: "deepseek" };
  assert.equal((await request("admin", "batches", "POST", { ...packaged, id: ids[3] })).status, 201);
  const after = await (await request("display", "inventory")).json();
  assert.equal(aiCalls, 1);
  assert.equal(after.batches.find(({ id }) => id === ids[2]).profile.nutrition.kind, "ai");
  assert.equal(after.batches.find(({ id }) => id === ids[3]).profile.nutrition.kind, "label");
});

test("Doubao points to Ark and keeps unavailable data empty", async () => {
  const providers = configuredProviders({ ARK_API_KEY: "fake-key", ARK_MODEL: "ep-demo" }, async (url, options) => {
    assert.equal(url, "https://ark.cn-beijing.volces.com/api/v3/chat/completions");
    assert.equal(JSON.parse(options.body).model, "ep-demo");
    return Response.json({ choices: [{ message: { content: ' ```json\n{"guidance":null,"nutrition":null}\n``` ' } }] });
  });
  assert.deepEqual(await providers.doubao.lookup({ ...fresh, name: "Custom food" }), { guidance: null, nutrition: null });
});

test("AI adapter validation and cache survive a database restart", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fridge-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "test.sqlite");
  const request = async (url, options) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    const { messages, model } = JSON.parse(options.body);
    assert.equal(model, "deepseek-flash");
    assert.deepEqual(JSON.parse(messages[1].content), { food: "Pumpkin", storage: "fridge", condition: "raw" });
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      guidance: { duration: "A few days", temperature: "Up to 4 °C" },
      nutrition: { kcal: 26, protein: 1, carbs: 6.5, fat: 0.1 },
    }) } }] });
  };
  const entry = { ...fresh, name: "Pumpkin", quantity: "1 slice" };
  const profile = await configuredProviders({ DEEPSEEK_API_KEY: "fake-key" }, request).deepseek.lookup(entry);
  assert.equal(profile.guidance.kind, "ai");
  assert.equal(profile.guidance.reminderDays, undefined);
  let db = openStore(file);
  const key = db.keys.display;
  db.cache(entry, profile);
  db.add(entry);
  db.close();
  db = openStore(file);
  try {
    assert.equal(db.keys.display, key);
    assert.equal(db.hasCache({ ...entry, name: "pumpkin" }), true);
    assert.equal(db.hasCache({ ...entry, storage: "freezer" }), false);
    assert.equal(db.inventory()[0].profile.nutrition.kcal, 26);
  } finally { db.close(); }
});
