import { readFile } from "node:fs/promises";
import { createServer } from "node:http";

const assets = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
]);
const port = Number(process.env.PORT || 4173);

const server = createServer(async (request, response) => {
  const asset = assets.get(request.url.split("?")[0]);
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" }).end();
  } else if (!asset) {
    response.writeHead(404).end("Not found");
  } else {
    const [filename, contentType] = asset;
    try {
      const content = await readFile(new URL(filename, import.meta.url));
      response.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-store" }).end(content);
    } catch {
      response.writeHead(500).end("Could not read the requested file");
    }
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Fridge Display is running at http://127.0.0.1:${server.address().port}`);
});
