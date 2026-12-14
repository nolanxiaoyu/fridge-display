import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, lanAddresses } from "../serve.mjs";
import { batchStatus, matchesFood, parseGroceries, useOne } from "../lib/inventory.mjs";

const today = "2026-12-14";
const batch = { name: "Eggs", quantity: "12", storage: "fridge", state: "raw", storedOn: today };

test("Windows launcher passes Wi-Fi and browser flags with or without local settings", {
  skip: process.platform !== "win32", timeout: 15000,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "Fridge Display "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await copyFile(new URL("../Start Fridge Display.cmd", import.meta.url), join(dir, "launch.cmd"));
  const dist = join(dir, "node_modules", "qrcode-generator", "dist");
  await mkdir(dist, { recursive: true });
  await writeFile(join(dist, "qrcode.mjs"), "");
  // Capture the command line without starting a LAN service or opening a browser.
  await writeFile(join(dir, "serve.mjs"), 'console.log(process.argv.slice(2).join(" "), process.env.FRIDGE_TEST_SETTING || "default");');
  for (const expected of ["default", "configured"]) {
    if (expected === "configured") await writeFile(join(dir, ".env"), "FRIDGE_TEST_SETTING=configured");
    const { stdout } = await promisify(execFile)("cmd.exe", ["/d", "/c", "launch.cmd"], { cwd: dir, windowsHide: true, timeout: 6000 });
    assert.match(stdout, new RegExp("--lan --open " + expected));
    assert.doesNotMatch(stdout, /not found/);
  }
});

async function household(t) {
  let now = new Date(today + "T03:00:00Z");
  const { server, keys } = createApp({ database: ":memory:", providers: {}, timeZone: "Asia/Shanghai", now: () => now });
  t.after(() => new Promise(done => server.close(done)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  function client(role) {
    return (path, method = "GET", data, tag) => fetch("http://127.0.0.1:" + server.address().port + "/api/" + path, {
      method, body: JSON.stringify(data),
      headers: { Authorization: "Bearer " + keys[role], "Content-Type": "application/json", ...(tag ? { "If-None-Match": tag } : {}) },
    });
  }
  return { phone: client("admin"), screen: client("display"), setTime(value) { now = new Date(value); } };
}

test("Wi-Fi pairing prioritizes private physical interfaces over virtual networks", () => {
  const ip = address => ({ address, family: "IPv4", internal: false });
  const found = lanAddresses({
    "vEthernet (WSL)": [ip("172.20.0.1")], Loopback: [{ ...ip("127.0.0.1"), internal: true }],
    Ethernet: [ip("192.168.1.5")], "Wi-Fi": [ip("10.0.0.1"), ip("10.0.0.1")],
    "Wi-Fi 2": [ip("169.254.0.1")],
  });
  assert.deepEqual(found, ["10.0.0.1", "192.168.1.5", "172.20.0.1", "169.254.0.1"]);
});

test("paste English and Chinese quantities, keep unknown amounts blank, and match aliases", () => {
  const entries = parseGroceries("12个鸡蛋，5 apples\n500g猪里脊、牛排 1.5 kg;1 bag Frozen wontons\nTomatoes");
  assert.deepEqual(entries.map(({ name, quantity }) => [name, quantity]), [
    ["鸡蛋", "12个"], ["apples", "5"], ["猪里脊", "500g"], ["牛排", "1.5 kg"],
    ["Frozen wontons", "1 bag"], ["Tomatoes", ""],
  ]);
  assert.equal(entries[4].storage, "freezer");
  assert.equal(entries[4].state, "sealed");
  assert.equal(parseGroceries("12个")[0].name, "");
  assert.ok(matchesFood("鸡蛋", "egg"));
  assert.ok(matchesFood("Apples", "苹果"));
  assert.equal(matchesFood("Eggs", "Pork"), false);
});

test("decrement only whole countable units", () => {
  assert.equal(useOne("12个"), "11个");
  assert.equal(useOne("2 boxes"), "1 box");
  assert.equal(useOne("2"), "1");
  for (const q of ["1", "0", "1.5 kg", "2 L", "500 g", "3 packs of 4", "a few"]) assert.equal(useOne(q), null);
});

test("label date takes priority and reference reminders never count as past label", () => {
  const item = { ...batch, profile: { guidance: { reminderDays: 1 } }, storedOn: "2026-12-10" };
  assert.ok(batchStatus(item, today).soon);
  assert.ok(!batchStatus(item, today).past);
  const label = packageDate => batchStatus({ ...item, packageDate }, today);
  assert.ok(label("2026-12-13").past);
  assert.ok(label(today).soon);
  assert.ok(label("2026-12-17").soon);
  assert.equal(label("2026-12-18").soon, false);
});

test("bulk save is atomic and retryable, including after a conflict", async t => {
  const { phone, screen } = await household(t);
  const list = [batch, { ...batch, name: "苹果" }].map(item => ({ ...item, id: randomUUID() }));
  const save = items => phone("groceries", "POST", items);
  assert.equal((await screen("groceries", "POST", list)).status, 403);
  assert.equal((await save([list[0], list[0]])).status, 400);
  assert.equal((await save([list[0], { ...list[1], quantity: "" }])).status, 400);
  assert.equal((await save(Array(31).fill(batch))).status, 400);
  assert.equal((await (await screen("inventory")).json()).batches.length, 0);
  assert.equal((await save(list)).status, 201);
  assert.deepEqual(await (await save(list)).json(), { added: 0 });
  assert.equal((await save([{ ...batch, id: randomUUID() }, { ...list[1], quantity: "100" }])).status, 409);
  assert.equal((await (await screen("inventory")).json()).batches.length, 2);
});

test("unchanged reads skip the payload, tags vary by role, household day and writes", async t => {
  const { phone, screen, setTime } = await household(t);
  const get = (client, tag) => client("inventory", "GET", undefined, tag);
  const tag = (await get(phone)).headers.get("etag");
  assert.ok(tag);
  assert.equal((await get(phone, tag)).status, 304);
  assert.equal((await get(screen, tag)).status, 200);
  await phone("demo", "POST");
  const updated = await get(phone, tag);
  assert.equal(updated.status, 200);
  setTime("2026-12-14T16:01:00Z");
  assert.equal((await (await get(phone, updated.headers.get("etag"))).json()).today, "2026-12-15");
});

test("quick use preserves purchase quantity, stale changes fail and undo works only once", async t => {
  const { phone, screen } = await household(t);
  const id = randomUUID();
  const path = "batches/" + id;
  const quantity = { quantity: "11", revision: 1 };
  await phone("batches", "POST", { ...batch, id });
  assert.equal((await screen(path + "/quantity", "PATCH", quantity)).status, 403);
  assert.equal((await phone(path + "/quantity", "PATCH", quantity)).status, 200);
  assert.equal((await phone(path + "/quantity", "PATCH", quantity)).status, 409);
  assert.equal((await phone(path + "?revision=1", "DELETE")).status, 409);
  const before = await (await phone("inventory")).json();
  assert.equal(before.recents[0].quantity, "12");
  assert.equal(before.batches[0].quantity, "11");
  const undo = await (await phone(path + "?revision=2", "DELETE")).json();
  assert.equal((await screen("restore", "POST", undo)).status, 403);
  assert.equal((await phone("restore", "POST", undo)).status, 200);
  assert.equal((await phone("restore", "POST", undo)).status, 410);
  const restored = (await (await screen("inventory")).json()).batches[0];
  assert.equal(restored.id, id);
  assert.equal(restored.revision, 3);
  assert.equal(restored.quantity, "11");
});

test("clear sample data leaves real purchases untouched", async t => {
  const { phone, screen } = await household(t);
  const id = randomUUID();
  await phone("demo", "POST");
  await phone("batches", "POST", { ...batch, id });
  assert.equal((await screen("demo", "DELETE")).status, 403);
  assert.equal((await phone("demo", "DELETE")).status, 200);
  assert.deepEqual((await (await screen("inventory")).json()).batches.map(item => item.id), [id]);
});
