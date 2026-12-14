import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { configuredProviders } from "./lib/ai.mjs";
import { baseProfile, profileKey, searchFoods } from "./lib/foods.mjs";
import { householdDay, InputError, openStore, validateEntry } from "./lib/store.mjs";

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/qrcode.mjs", ["node_modules/qrcode-generator/dist/qrcode.mjs", "text/javascript; charset=utf-8"]],
]);
const idPattern = /^[0-9a-f-]{36}$/i;
const deviceOrigin = (address, port) => `http://${address.includes(":") ? `[${address}]` : address}:${port}`;
const instanceProof = (key, nonce, address) => createHmac("sha256", key)
  .update(`fridge-display-instance:\n${nonce}\n${address}`).digest("hex");

async function body(request) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new InputError("Send JSON data.", 415);
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 256 * 1024) {
      request.resume();
      throw new InputError("Request is too large.", 413);
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new InputError("Invalid JSON.");
  }
}

function send(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

export function createApp({
  database,
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  providers = configuredProviders(),
  networkOrigins = () => [],
  now = () => new Date(),
} = {}) {
  const store = openStore(database);
  householdDay(timeZone, now());
  const active = new Map();
  const errors = new Map();
  const providerChoices = Object.entries(providers).map(([id, { label }]) => ({ id, label }));

  function enrich(entry, provider) {
    if (!providers[provider] || ["sealed", "opened"].includes(entry.state)) return;
    const reference = baseProfile(entry);
    const key = profileKey(entry);
    if ((reference.guidance && (reference.nutrition || entry.labelNutrition)) ||
      store.hasCache(entry) || active.has(key)) return;
    if (active.size >= 4) {
      if (errors.size >= 100) errors.clear();
      errors.set(key, "Lookup busy. Edit and save this batch to retry.");
      return;
    }

    errors.delete(key);
    const task = Promise.resolve().then(() => providers[provider].lookup(entry))
      .then((match) => store.cache(entry, match))
      .catch(() => {
        if (errors.size >= 100) errors.clear();
        errors.set(key, "AI lookup unavailable. Edit and save this batch to retry.");
      }).finally(() => active.delete(key));
    active.set(key, task);
  }

  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");

    try {
      const url = new URL(request.url, "http://localhost");
      const { pathname } = url;
      const method = request.method;
      if (!pathname.startsWith("/api/")) {
        const asset = assets.get(pathname);
        if (method !== "GET" || !asset) return send(response, 404, { error: "Page not found." });
        const [file, mime] = asset;
        const content = await readFile(new URL(file, import.meta.url));
        response.writeHead(200, { "Content-Type": mime }).end(content);
        return;
      }

      if (method === "GET" && pathname === "/api/local-instance") {
        const nonce = url.searchParams.get("nonce") || "";
        if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress) ||
          !/^[a-f0-9]{32}$/.test(nonce)) return send(response, 404, { error: "Endpoint not found." });
        const address = server.address().address;
        return send(response, 200, { address, proof: instanceProof(store.keys.admin, nonce, address) });
      }

      const token = request.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1] || "";
      const role = store.role(token);
      if (!role) throw new InputError("Open a household link to connect.", 401);
      const today = householdDay(timeZone, now());

      if (method === "GET" && pathname === "/api/session") {
        return send(response, 200, { role });
      }

      if (method === "GET" && pathname === "/api/inventory") {
        const batches = store.inventory().map((batch) => {
          const key = profileKey(batch);
          return { ...batch, lookup: active.has(key) ? "Looking up food information…" : errors.get(key) || "" };
        });
        const adminFields = role === "admin" ? { providers: providerChoices, recents: store.recents() } : {};
        return send(response, 200, { role, today, batches, ...adminFields });
      }

      if (role !== "admin") throw new InputError("This link has display-only access.", 403);
      if (method === "GET" && pathname === "/api/pair") {
        return send(response, 200, { ...store.keys, origins: networkOrigins() });
      }
      if (method === "GET" && pathname === "/api/catalog") {
        return send(response, 200, searchFoods((url.searchParams.get("q") || "").slice(0, 100)));
      }
      if (method === "POST" && pathname === "/api/demo") {
        if (store.inventory().length === 0) store.demo(today);
        return send(response, 200, { ok: true });
      }
      if (method === "POST" && pathname === "/api/import") {
        const input = await body(request);
        if (!Array.isArray(input) || input.length > 500) throw new InputError("Import up to 500 batches at once.");
        const entries = input.map((entry) => {
          if (!idPattern.test(entry?.id || "") && !/^[0-9a-f]{1,8}(?:-[0-9a-f]{1,8}){3}$/i.test(entry?.id || "")) {
            throw new InputError("Invalid legacy batch ID.");
          }
          return { ...validateEntry(entry, today), id: `legacy-${entry.id}`, sample: entry.sample === true, revision: 1 };
        });
        store.import(entries);
        return send(response, 200, { ok: true });
      }
      if (method === "POST" && pathname === "/api/batches") {
        const input = await body(request);
        const entry = validateEntry(input, today);
        if (!idPattern.test(input.id || "")) throw new InputError("Invalid batch ID.");
        if (input.provider && !Object.hasOwn(providers, input.provider)) throw new InputError("Choose a configured provider.");
        const created = store.add(entry, input.id);
        if (created) enrich(entry, input.provider);
        return send(response, created ? 201 : 200, { id: input.id });
      }
      const batchId = pathname.match(/^\/api\/batches\/([a-z0-9-]{1,50})$/i)?.[1];
      if (batchId && method === "PATCH") {
        const input = await body(request);
        const entry = validateEntry(input, today);
        if (input.provider && !Object.hasOwn(providers, input.provider)) throw new InputError("Choose a configured provider.");
        store.edit(batchId, entry, input.revision);
        enrich(entry, input.provider);
        return send(response, 200, { id: batchId });
      }
      if (batchId && method === "DELETE") {
        store.remove(batchId);
        return send(response, 200, { ok: true });
      }
      return send(response, 404, { error: "Endpoint not found." });
    } catch (error) {
      if (error instanceof InputError) return send(response, error.status, { error: error.message });
      console.error("Request failed:", error.name);
      return send(response, 500, { error: "The server could not complete the request." });
    }
  });

  server.once("close", () => Promise.allSettled([...active.values()]).then(() => store.close()));
  return { server, keys: store.keys };
}

async function start() {
  const host = process.argv.includes("--lan") ? "0.0.0.0" : process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 4173);
  const database = resolve(process.env.FRIDGE_DB || "data/fridge.sqlite");
  await mkdir(dirname(database), { recursive: true });
  function networkOrigins(address = host, actualPort = server.address().port) {
    if (["127.0.0.1", "localhost", "::1"].includes(address)) return [];
    const addresses = address === "0.0.0.0" || address === "::"
      ? Object.values(networkInterfaces()).flat().filter((item) => item.family === "IPv4" && !item.internal).map((item) => item.address)
      : [address];
    return [...new Set(addresses)].map((ip) => deviceOrigin(ip, actualPort));
  }
  const { server, keys } = createApp({ database, timeZone: process.env.TIME_ZONE, networkOrigins });

  function showLinks(address, actualPort, existing = false) {
    const browserHost = address === "0.0.0.0" || address === "::" ? "127.0.0.1" : address;
    const origin = deviceOrigin(browserHost, actualPort);
    const manage = `${origin}/#key=${keys.admin}`;
    if (existing) console.log("Fridge Display is already running. Using the existing instance.");
    console.log(`\nFridge Display\n  Manage:  ${manage}\n  Display: ${origin}/?view=display#key=${keys.display}`);
    for (const ip of networkOrigins(address, actualPort)) console.log(`  Wi-Fi:   ${ip}`);
    console.log("  Keep your household links private.\n");
    if (process.platform === "win32" && process.argv.includes("--open")) {
      const browser = spawn("rundll32.exe", ["url.dll,FileProtocolHandler", manage],
        { detached: true, windowsHide: true, stdio: "ignore" });
      browser.on("error", () => console.log("Open the Manage link above in your browser."));
      browser.unref();
    }
  }

  server.once("error", async (error) => {
    server.close();
    if (error.code !== "EADDRINUSE") {
      console.error(`Could not start Fridge Display on ${host}:${port} (${error.code || "listen error"}).`);
      process.exitCode = 1;
      return;
    }
    const address = await recognizeInstance(port, keys.admin);
    if (address && (host !== "0.0.0.0" || address === "0.0.0.0" || address === "::")) {
      showLinks(address, port, true);
      return;
    }
    console.error(address
      ? "Fridge Display is already running in computer-only mode. Stop that session before starting Wi-Fi mode."
      : `Port ${port} is already in use. Close the other session or choose a different PORT in .env.`);
    process.exitCode = 1;
  });

  server.listen(port, host, () => showLinks(host, server.address().port));
}

async function recognizeInstance(port, key) {
  const nonce = randomBytes(16).toString("hex");
  try {
    const reply = await fetch(`http://127.0.0.1:${port}/api/local-instance?nonce=${nonce}`, {
      signal: AbortSignal.timeout(1500), redirect: "error",
    });
    if (!reply.ok) return null;
    const { address, proof } = await reply.json();
    if (!["127.0.0.1", "0.0.0.0", "::1", "::"].includes(address) || !/^[a-f0-9]{64}$/.test(proof)) return null;
    const expected = instanceProof(key, nonce, address);
    return timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(expected, "hex")) ? address : null;
  } catch {
    return null;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await start();
import { spawn } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
