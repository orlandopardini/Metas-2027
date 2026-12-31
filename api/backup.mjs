// Cópia consistente do banco (API de backup do SQLite), mesmo com a API rodando.
// Guarda uma cópia por dia em BACKUP_DIR e apaga as com mais de KEEP_DAYS dias.
import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, backup } from "node:sqlite";

const dbPath = process.env.DB_PATH || "/dados/metas.db";
const dir = process.env.BACKUP_DIR || "/dados/backups";
const keepDays = Number(process.env.KEEP_DAYS || 14);

mkdirSync(dir, { recursive: true });
const day = new Date().toISOString().slice(0, 10);
const target = join(dir, `metas-${day}.db`);

const db = new DatabaseSync(dbPath, { readOnly: true });
await backup(db, target);
db.close();

// A cópia herda o modo WAL; voltar ao modo padrão deixa o backup num arquivo só, sem -wal/-shm.
const check = new DatabaseSync(target);
check.exec("PRAGMA journal_mode = DELETE");
const { integrity_check: integrity } = check.prepare("PRAGMA integrity_check").get();
const users = check.prepare("SELECT COUNT(*) AS n FROM users").get().n;
const goals = check.prepare("SELECT COUNT(*) AS n FROM goals").get().n;
check.close();
if (integrity !== "ok") {
  console.error(`backup ${target} com problema: ${integrity}`);
  process.exit(1);
}

const limit = Date.now() - keepDays * 86_400_000;
for (const name of readdirSync(dir)) {
  const path = join(dir, name);
  if (/^metas-\d{4}-\d{2}-\d{2}\.db(-wal|-shm)?$/.test(name) && statSync(path).mtimeMs < limit) unlinkSync(path);
}
console.log(`${new Date().toISOString()} backup ok: ${target} (${users} jogadores, ${goals} missões)`);
