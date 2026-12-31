// Testes da API com banco temporário: node --test
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { createApi } from "../app.mjs";
import { openDatabase } from "../db.mjs";

let server, base, db, dir;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "metas-api-"));
  db = openDatabase(join(dir, "teste.db"));
  server = http.createServer(createApi({ db, secureCookies: true }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Cliente com cookie próprio, como um navegador. */
function client({ ip = "10.0.0.1" } = {}) {
  let cookie = "";
  return async function call(method, path, body, headers = {}) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(method !== "GET" ? { Origin: base } : {}),
        "CF-Connecting-IP": ip,
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) {
      const value = setCookie.split(";")[0];
      cookie = value.endsWith("=") ? "" : value;
    }
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, setCookie, headers: response.headers };
  };
}

const goal = (extra = {}) => ({
  title: "Ler 12 livros", category: "knowledge", type: "count", target: 12, current: 0, unit: "livros", ...extra,
});

describe("cadastro e login", () => {
  test("cria conta com senha protegida e cookie seguro", async () => {
    const ana = client();
    const result = await ana("POST", "/api/register", { username: "Ana", password: "senha-forte-1" });
    assert.equal(result.status, 201);
    assert.equal(result.body.user.username, "Ana");
    assert.deepEqual(result.body.goals, []);
    assert.match(result.setCookie, /HttpOnly/);
    assert.match(result.setCookie, /SameSite=Lax/);
    assert.match(result.setCookie, /Secure/);
    const row = db.prepare("SELECT password_hash FROM users WHERE username_key = 'ana'").get();
    assert.match(row.password_hash, /^scrypt\$32768\$8\$1\$/);
    assert.ok(!row.password_hash.includes("senha-forte-1"));
    const session = db.prepare("SELECT token_hash FROM sessions").all();
    assert.ok(session.every((item) => /^[0-9a-f]{64}$/.test(item.token_hash)), "o banco guarda só o hash do token");
  });

  test("recusa nome repetido (sem diferenciar maiúsculas), senha curta, nome inválido e robôs", async () => {
    const other = client({ ip: "10.0.0.2" });
    assert.equal((await other("POST", "/api/register", { username: "  ANA ", password: "outra-senha-1" })).status, 409);
    assert.equal((await other("POST", "/api/register", { username: "Bruno", password: "curta" })).status, 400);
    assert.equal((await other("POST", "/api/register", { username: "<b>x</b>", password: "senha-forte-1" })).status, 400);
    assert.equal((await other("POST", "/api/register", { username: "B", password: "senha-forte-1" })).status, 400);
    assert.equal((await other("POST", "/api/register", { username: "Robo", password: "senha-forte-1", website: "x" })).status, 400);
  });

  test("login, sessão e logout", async () => {
    const ana = client({ ip: "10.0.0.3" });
    assert.equal((await ana("GET", "/api/me")).body.user, null);
    assert.equal((await ana("POST", "/api/login", { username: "ana", password: "errada-123" })).status, 401);
    assert.equal((await ana("POST", "/api/login", { username: "fantasma", password: "errada-123" })).status, 401);
    const ok = await ana("POST", "/api/login", { username: "ana", password: "senha-forte-1" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.username, "Ana");
    assert.equal((await ana("GET", "/api/me")).status, 200);
    assert.equal((await ana("POST", "/api/logout", {})).status, 204);
    assert.equal((await ana("GET", "/api/me")).body.user, null);
  });

  test("bloqueia excesso de tentativas de senha", async () => {
    const attacker = client({ ip: "10.0.0.4" });
    for (let index = 0; index < 8; index++) {
      assert.equal((await attacker("POST", "/api/login", { username: "Ana", password: `chute-${index}` })).status, 401);
    }
    const blocked = await attacker("POST", "/api/login", { username: "Ana", password: "senha-forte-1" });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get("retry-after")) > 0);
    // Outra rede continua podendo entrar.
    assert.equal((await client({ ip: "10.0.0.5" })("POST", "/api/login", { username: "Ana", password: "senha-forte-1" })).status, 200);
  });

  test("recusa envios de outros sites e sem JSON", async () => {
    const ana = client({ ip: "10.0.0.6" });
    await ana("POST", "/api/login", { username: "Ana", password: "senha-forte-1" });
    const foreign = await ana("POST", "/api/goals", goal(), { Origin: "https://site-malicioso.example" });
    assert.equal(foreign.status, 403);
    const form = await ana("POST", "/api/goals", "title=x", { "Content-Type": "application/x-www-form-urlencoded" });
    assert.equal(form.status, 415);
  });
});

describe("missões, XP e ranking", () => {
  let ana, bia;

  before(async () => {
    ana = client({ ip: "10.0.1.1" });
    bia = client({ ip: "10.0.1.2" });
    await ana("POST", "/api/login", { username: "Ana", password: "senha-forte-1" });
    await bia("POST", "/api/register", { username: "Bia", password: "senha-forte-2" });
  });

  test("cria, atualiza até concluir e ganha recompensas", async () => {
    const created = await ana("POST", "/api/goals", goal({ notes: "um por mês" }));
    assert.equal(created.status, 201);
    const { id } = created.body.goal;
    assert.equal(created.body.goal.done, false);
    assert.equal(created.body.progression.xp, 0);

    const halfway = await ana("POST", `/api/goals/${id}/progress`, { current: "6", comment: "metade" });
    assert.equal(halfway.status, 200);
    assert.equal(halfway.body.progression.xp, 30);
    assert.equal(halfway.body.goal.lastComment, "metade");

    const done = await ana("POST", `/api/goals/${id}/progress`, { current: 12 });
    assert.equal(done.body.goal.done, true);
    assert.equal(done.body.progression.xp, 100);
    assert.equal(done.body.progression.level, 2);
    assert.deepEqual(done.body.newRewards.sort(), ["level:2", "medal:Bronze"]);

    const history = db.prepare("SELECT COUNT(*) AS n FROM goal_updates WHERE goal_id = ?").get(id).n;
    assert.equal(history, 2);
  });

  test("valida os campos da missão", async () => {
    assert.equal((await ana("POST", "/api/goals", goal({ title: "  " }))).status, 400);
    assert.equal((await ana("POST", "/api/goals", goal({ category: "hack" }))).status, 400);
    assert.equal((await ana("POST", "/api/goals", goal({ target: "abc" }))).status, 400);
    assert.equal((await ana("POST", "/api/goals", goal({ deadline: "31/12/2027" }))).status, 400);
    assert.equal((await ana("POST", "/api/goals", goal({ title: "x".repeat(91) }))).status, 400);
  });

  test("marco (sim/não) conclui pelo progresso", async () => {
    const created = await ana("POST", "/api/goals", { title: "Certificação", category: "career", type: "milestone" });
    const id = created.body.goal.id;
    assert.equal((await ana("POST", `/api/goals/${id}/progress`, { current: 5 })).status, 400);
    const done = await ana("POST", `/api/goals/${id}/progress`, { done: true });
    assert.equal(done.body.goal.done, true);
  });

  test("um jogador não mexe nas missões do outro", async () => {
    const [target] = (await ana("GET", "/api/me")).body.goals;
    assert.equal((await bia("PUT", `/api/goals/${target.id}`, goal({ title: "invadido" }))).status, 404);
    assert.equal((await bia("POST", `/api/goals/${target.id}/progress`, { current: 0 })).status, 404);
    assert.equal((await bia("DELETE", `/api/goals/${target.id}`)).status, 404);
  });

  test("ranking mostra o placar de todos, sem dados corporais", async () => {
    await ana("PUT", "/api/me/character", {
      character: { version: 5, lpcBodyType: "female", lpcSelections: { hair: { itemId: "hair_bangs", variant: "", recolors: ["black"] } } },
      bodyMetrics: { weightKg: 61.5, heightCm: 165, ageGroup: "adult" },
    });
    const { status, body } = await bia("GET", "/api/ranking");
    assert.equal(status, 200);
    assert.deepEqual(body.players.map((player) => [player.position, player.username, player.isMe]), [
      [1, "Ana", false],
      [2, "Bia", true],
    ]);
    assert.equal(body.players[0].xp, 200);
    assert.equal(body.players[0].character.lpcBodyType, "female");
    const raw = JSON.stringify(body);
    assert.ok(!raw.includes("61.5") && !raw.includes("weightKg"), "peso não vaza no ranking");
  });

  test("metas só aparecem nas áreas liberadas, sem observações", async () => {
    let view = await bia("GET", "/api/players/ana");
    assert.equal(view.status, 200);
    assert.equal(view.body.player.username, "Ana");
    assert.deepEqual(view.body.goals, []);

    assert.equal((await ana("PUT", "/api/me/areas", { publicAreas: ["knowledge", "nada"] })).status, 400);
    const areas = await ana("PUT", "/api/me/areas", { publicAreas: ["knowledge"] });
    assert.deepEqual(areas.body.user.publicAreas, ["knowledge"]);

    view = await bia("GET", "/api/players/ana");
    assert.deepEqual(view.body.goals.map((item) => [item.title, item.progress, item.done]), [["Ler 12 livros", 100, true]]);
    const raw = JSON.stringify(view.body);
    assert.ok(!raw.includes("um por mês"), "observação pessoal não aparece");
    assert.ok(!raw.includes("Certificação"), "área privada não aparece");
    assert.ok(!raw.includes("weightKg"));
  });

  test("personagem só aceita valores seguros", async () => {
    const bad = await ana("PUT", "/api/me/character", { character: { lpcSelections: { hair: { itemId: "<img src=x onerror=alert(1)>" } } } });
    assert.equal(bad.status, 400);
    const path = await ana("PUT", "/api/me/character", { character: { lpcSelections: { hair: { variant: "../../segredo" } } } });
    assert.equal(path.status, 400);
  });
});

describe("conta", () => {
  test("trocar a senha derruba as outras sessões", async () => {
    const phone = client({ ip: "10.0.2.1" });
    const laptop = client({ ip: "10.0.2.2" });
    await phone("POST", "/api/register", { username: "Caio", password: "senha-antiga-1" });
    await laptop("POST", "/api/login", { username: "Caio", password: "senha-antiga-1" });
    assert.equal((await phone("PUT", "/api/me/password", { current: "errada-123", next: "senha-nova-22" })).status, 403);
    assert.equal((await phone("PUT", "/api/me/password", { current: "senha-antiga-1", next: "curta" })).status, 400);
    assert.equal((await phone("PUT", "/api/me/password", { current: "senha-antiga-1", next: "senha-nova-22" })).status, 204);
    assert.equal((await phone("GET", "/api/me")).status, 200, "a sessão atual continua");
    assert.equal((await laptop("GET", "/api/me")).body.user, null, "a outra sessão caiu");
    assert.equal((await laptop("POST", "/api/login", { username: "Caio", password: "senha-nova-22" })).status, 200);
  });

  test("excluir a conta pede a senha e apaga tudo", async () => {
    const caio = client({ ip: "10.0.2.3" });
    await caio("POST", "/api/login", { username: "Caio", password: "senha-nova-22" });
    await caio("POST", "/api/goals", goal());
    assert.equal((await caio("DELETE", "/api/me", { password: "errada-123" })).status, 403);
    assert.equal((await caio("DELETE", "/api/me", { password: "senha-nova-22" })).status, 204);
    assert.equal((await caio("GET", "/api/me")).body.user, null);
    const left = db.prepare("SELECT COUNT(*) AS n FROM users WHERE username_key = 'caio'").get().n;
    assert.equal(left, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM goals g LEFT JOIN users u ON u.id = g.user_id WHERE u.id IS NULL").get().n, 0);
  });
});
