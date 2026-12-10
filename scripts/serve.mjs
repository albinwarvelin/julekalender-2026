import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = await realpath(resolve(dirname(fileURLToPath(import.meta.url)), "../public"));
const port = Number(process.argv[2] ?? 4173);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Porten må være et heltall fra 1 til 65535.");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm" };
function inside(filename) {
  const path = relative(root, filename);
  return !isAbsolute(path) && path !== ".." && !path.startsWith("..\\") && !path.startsWith("../");
}

const server = createServer(async (request, response) => {
  const reply = (status, text) => {
    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
    response.end(request.method === "HEAD" ? undefined : text);
  };
  if (!["GET", "HEAD"].includes(request.method)) {
    response.setHeader("Allow", "GET, HEAD");
    reply(405, "Metoden er ikke tillatt.");
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
    if (extname(pathname).toLowerCase() === ".php") {
      response.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify({ ok: false, error: "Samarbeid krever PHP. Kjør npm run dev:shared og åpne http://127.0.0.1:4174/editor/." }));
      return;
    }
    if (pathname.includes("\0")) { reply(400, "Ugyldig filsti."); return; }
    let filename = resolve(root, "." + pathname);
    if (!inside(filename)) { reply(403, "Ingen tilgang."); return; }
    if ((await stat(filename)).isDirectory()) filename = join(filename, "index.html");
    filename = await realpath(filename);
    if (!inside(filename)) { reply(403, "Ingen tilgang."); return; }
    const data = await readFile(filename);
    response.writeHead(200, {
      "Content-Type": `${mime[extname(filename)] ?? "application/octet-stream"}${extname(filename) === ".wasm" ? "" : "; charset=utf-8"}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : data);
  } catch (error) {
    reply(error instanceof URIError ? 400 : ["ENOENT", "ENOTDIR"].includes(error.code) ? 404 : 500,
      "Filen kunne ikke lastes.");
  }
});
server.on("error", error => {
  console.error(error.code === "EADDRINUSE" ? `Port ${port} er opptatt. Velg en annen port med npm run dev -- 4174.` : error.message);
  process.exitCode = 1;
});
server.listen(port, "127.0.0.1", () => console.log(`O-Dag Simulator: http://127.0.0.1:${port}/`));
