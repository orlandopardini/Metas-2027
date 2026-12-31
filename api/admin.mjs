// Tarefas de administração, rodadas no servidor:
//   docker compose exec api node api/admin.mjs jogadores
//   docker compose exec api node api/admin.mjs nova-senha "<nome>"
//   docker compose exec api node api/admin.mjs excluir "<nome>"
import { randomBytes } from "node:crypto";
import { calculateProgression } from "../app-core.mjs";
import { hashPassword, normalizeUsername } from "./auth.mjs";
import { goalFromRow, now, openDatabase, queries } from "./db.mjs";

const [command, name] = process.argv.slice(2);
const db = openDatabase(process.env.DB_PATH || "/dados/metas.db");
const q = queries(db);

function findUser() {
  if (!name) throw new Error("Informe o nome do jogador entre aspas.");
  const user = q.userByKey.get(normalizeUsername(name).key);
  if (!user) throw new Error(`Jogador "${name}" não encontrado.`);
  return user;
}

try {
  if (command === "jogadores") {
    for (const user of q.allUsers.all()) {
      const goals = q.goalsByUser.all(user.id).map(goalFromRow);
      const { xp, level } = calculateProgression(goals);
      console.log(`${user.username.padEnd(22)} nível ${String(level).padStart(2)} · ${String(xp).padStart(5)} XP · ${goals.length} missões · criado ${user.created_at.slice(0, 10)} · último login ${user.last_login_at?.slice(0, 10) ?? "-"}`);
    }
  } else if (command === "nova-senha") {
    const user = findUser();
    const password = randomBytes(9).toString("base64url");
    q.setPassword.run(await hashPassword(password), now(), user.id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id);
    console.log(`Senha provisória de ${user.username}: ${password}`);
    console.log("Peça para a pessoa trocar em Perfil → Trocar senha.");
  } else if (command === "excluir") {
    const user = findUser();
    q.deleteUser.run(user.id);
    console.log(`Conta de ${user.username} excluída, com missões e sessões.`);
  } else {
    console.log("Comandos: jogadores | nova-senha \"<nome>\" | excluir \"<nome>\"");
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
