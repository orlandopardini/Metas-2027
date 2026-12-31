// Inicia a API. Configuração por variáveis de ambiente:
//   PORT (3000), DB_PATH (/dados/metas.db), COOKIE_SECURE (true)
import http from "node:http";
import { createApi } from "./app.mjs";
import { openDatabase } from "./db.mjs";

const port = Number(process.env.PORT || 3000);
const dbPath = process.env.DB_PATH || "/dados/metas.db";
const secureCookies = process.env.COOKIE_SECURE !== "false";

const db = openDatabase(dbPath);
const log = (message) => console.log(`${new Date().toISOString()} ${message}`);
const handle = createApi({ db, secureCookies, log });
const server = http.createServer(handle);
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;

server.listen(port, () => log(`API ouvindo na porta ${port} · banco ${dbPath}`));

function shutdown(signal) {
  log(`${signal}: encerrando`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
