// Servidor de desenvolvimento: app + API num só processo, em http://localhost:8080.
// O catálogo LPC (lpc-generator/) não fica no Git; ele é buscado de LPC_REMOTO.
//   npm run dev            (banco em .dev/metas.db)
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import http from "node:http";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createApi } from "./app.mjs";
import { openDatabase } from "./db.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const port = Number(process.env.PORT || 8080);
const remote = (process.env.LPC_REMOTO || "https://metas.orlandotron.com.br").replace(/\/$/, "");
const dbPath = process.env.DB_PATH || join(root, ".dev", "metas.db");
mkdirSync(join(root, ".dev"), { recursive: true });

const types = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".json": "application/json", ".csv": "text/csv; charset=utf-8", ".txt": "text/plain; charset=utf-8",
};
// Em desenvolvimento, muitos cadastros saem do mesmo IP; o limite de produção fica no padrão.
const api = createApi({ db: openDatabase(dbPath), secureCookies: false, log: console.log, registerLimit: 1000 });

http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (path.startsWith("/api/")) return api(req, res);
  if (path.startsWith("/lpc-generator/")) {
    const upstream = await fetch(remote + path);
    res.writeHead(upstream.status, { "Content-Type": upstream.headers.get("content-type") || "application/octet-stream" });
    return res.end(Buffer.from(await upstream.arrayBuffer()));
  }
  const file = normalize(join(root, path === "/" ? "index.html" : path));
  if (!file.startsWith(root) || file.includes(`${sep}.`) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("404");
  }
  res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" });
  createReadStream(file).pipe(res);
}).listen(port, () => console.log(`Master-Prime em http://localhost:${port} (banco ${dbPath})`));
