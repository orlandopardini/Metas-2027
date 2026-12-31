// API HTTP do Master-Prime: rotas /api/*. Arquivos estáticos ficam com o nginx.
import { randomUUID } from "node:crypto";
import {
  CATEGORY_IDS, calculateGoalProgress, calculateProgression, progressByCategory, reachedTarget,
} from "../app-core.mjs";
import {
  RateLimiter, SESSION_COOKIE, SESSION_DAYS, burnPasswordCheck, clearSessionCookie, hashPassword, hashToken,
  newSessionToken, normalizeUsername, passwordProblem, readCookie, sessionCookie, usernameProblem, verifyPassword,
} from "./auth.mjs";
import { goalFromRow, now, queries, transaction } from "./db.mjs";
import {
  HttpError, validateBodyMetrics, validateCharacter, validateGoal, validateProgress, validatePublicAreas,
} from "./validate.mjs";

const BODY_LIMIT = 100 * 1024;
const MAX_GOALS = 200;
const DAY = 86_400_000;

export function createApi({ db, secureCookies = true, log = () => {}, registerLimit = 5 }) {
  const q = queries(db);
  const limits = {
    loginPerIp: new RateLimiter({ limit: 30, windowMs: 15 * 60_000 }),
    loginPerUser: new RateLimiter({ limit: 8, windowMs: 15 * 60_000 }),
    registerPerIp: new RateLimiter({ limit: registerLimit, windowMs: 60 * 60_000 }),
  };

  q.deleteExpiredSessions.run(now());
  setInterval(() => q.deleteExpiredSessions.run(now()), 60 * 60_000).unref();

  // ---------- utilidades de requisição/resposta ----------

  const clientIp = (req) =>
    String(req.headers["cf-connecting-ip"] || req.headers["x-real-ip"] || req.socket.remoteAddress || "?");

  function send(res, status, body, headers = {}) {
    const payload = body === undefined ? "" : JSON.stringify(body);
    res.writeHead(status, {
      "Cache-Control": "no-store",
      ...(payload ? { "Content-Type": "application/json; charset=utf-8" } : {}),
      ...headers,
    });
    res.end(payload);
  }

  async function readJson(req) {
    if (!String(req.headers["content-type"] || "").startsWith("application/json")) {
      throw new HttpError(415, "Envie os dados em JSON.");
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > BODY_LIMIT) throw new HttpError(413, "Dados grandes demais.");
      chunks.push(chunk);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      throw new HttpError(400, "JSON inválido.");
    }
  }

  // Bloqueia envios vindos de outros sites (CSRF): além do cookie SameSite=Lax,
  // a origem declarada pelo navegador tem de ser a do próprio site.
  function checkOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return;
    let host;
    try {
      host = new URL(origin).host;
    } catch {
      host = null;
    }
    if (host !== req.headers.host) throw new HttpError(403, "Origem não permitida.");
  }

  // ---------- sessão ----------

  function startSession(res, userId) {
    const token = newSessionToken();
    const created = new Date();
    q.insertSession.run(hashToken(token), userId, created.toISOString(), new Date(created.getTime() + SESSION_DAYS * DAY).toISOString());
    res.setHeader("Set-Cookie", sessionCookie(token, { secure: secureCookies }));
  }

  function currentSession(req, res) {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (!token) return null;
    const tokenHash = hashToken(token);
    const session = q.sessionByHash.get(tokenHash);
    if (!session || session.expires_at < now()) {
      if (session) q.deleteSession.run(tokenHash);
      res.setHeader("Set-Cookie", clearSessionCookie({ secure: secureCookies }));
      return null;
    }
    const user = q.userById.get(session.user_id);
    if (!user) return null;
    // Renova a sessão quando passou da metade da validade.
    if (Date.parse(session.expires_at) - Date.now() < (SESSION_DAYS / 2) * DAY) {
      q.extendSession.run(new Date(Date.now() + SESSION_DAYS * DAY).toISOString(), tokenHash);
      res.setHeader("Set-Cookie", sessionCookie(token, { secure: secureCookies }));
    }
    return { user, tokenHash };
  }

  function requireUser(req, res) {
    const session = currentSession(req, res);
    if (!session) throw new HttpError(401, "Entre na sua conta para continuar.");
    return session;
  }

  // ---------- montagem das respostas ----------

  const parse = (json, fallback) => {
    try {
      return json ? JSON.parse(json) : fallback;
    } catch {
      return fallback;
    }
  };

  function goalsOf(userId) {
    return q.goalsByUser.all(userId).map(goalFromRow);
  }

  /** Recalcula XP, nível e recompensas; grava recompensas novas. */
  function syncProgression(user, goals = goalsOf(user.id)) {
    const progression = calculateProgression(goals, parse(user.rewards_json, []));
    if (progression.newRewards.length) q.setRewards.run(JSON.stringify(progression.rewards), user.id);
    return progression;
  }

  function mePayload(user) {
    const goals = goalsOf(user.id);
    const { newRewards, ...progression } = syncProgression(user, goals);
    return {
      user: {
        username: user.username,
        character: parse(user.character_json, null),
        bodyMetrics: parse(user.body_json, null),
        publicAreas: parse(user.public_areas, []),
        createdAt: user.created_at,
      },
      goals,
      progression,
      newRewards,
    };
  }

  function afterGoalChange(user, extra = {}) {
    const { newRewards, ...progression } = syncProgression(q.userById.get(user.id));
    return { ...extra, progression, newRewards };
  }

  function publicGoal(goal) {
    return {
      title: goal.title,
      category: goal.category,
      type: goal.type,
      target: goal.target,
      current: goal.current,
      start: goal.start,
      unit: goal.unit,
      direction: goal.direction,
      deadline: goal.deadline,
      done: goal.done,
      progress: calculateGoalProgress(goal),
    };
  }

  function playerSummary(user, goals, viewerId) {
    const progression = calculateProgression(goals, parse(user.rewards_json, []));
    return {
      username: user.username,
      character: parse(user.character_json, null),
      xp: progression.xp,
      level: progression.level,
      completed: progression.completed,
      total: progression.total,
      rewards: progression.rewards,
      categories: progressByCategory(goals),
      publicAreas: parse(user.public_areas, []),
      isMe: user.id === viewerId,
    };
  }

  function ranking(viewerId) {
    const byUser = new Map();
    for (const row of q.allGoals.all()) {
      if (!byUser.has(row.user_id)) byUser.set(row.user_id, []);
      byUser.get(row.user_id).push(goalFromRow(row));
    }
    const players = q.allUsers.all()
      .map((user) => playerSummary(user, byUser.get(user.id) ?? [], viewerId))
      .sort((a, b) => b.xp - a.xp || b.completed - a.completed || a.username.localeCompare(b.username, "pt-BR"));
    // Empate no XP e nas missões concluídas divide a posição (1, 2, 2, 4).
    players.forEach((player, index) => {
      const previous = players[index - 1];
      player.position = previous && previous.xp === player.xp && previous.completed === player.completed
        ? previous.position
        : index + 1;
    });
    return players;
  }

  // ---------- rotas ----------

  const routes = [];
  const route = (method, path, handler) => {
    const names = [];
    const pattern = new RegExp(`^${path.replace(/:(\w+)/g, (_, name) => (names.push(name), "([^/]+)"))}$`);
    routes.push({ method, pattern, names, handler });
  };

  route("GET", "/api/health", () => ({ ok: true }));

  route("POST", "/api/register", async ({ req, res, body }) => {
    const ip = clientIp(req);
    const wait = limits.registerPerIp.blockedFor(ip);
    if (wait) throw new HttpError(429, "Muitas contas criadas a partir desta rede. Tente mais tarde.", { retryAfter: wait });
    // Campo-isca invisível: pessoas não o preenchem, robôs costumam preencher.
    if (body.website) throw new HttpError(400, "Não foi possível criar a conta.");
    const { username, key } = normalizeUsername(body.username);
    const problem = usernameProblem(username) ?? passwordProblem(body.password);
    if (problem) throw new HttpError(400, problem);
    if (q.userByKey.get(key)) throw new HttpError(409, "Esse nome de jogador já existe.");
    const passwordHash = await hashPassword(body.password);
    limits.registerPerIp.hit(ip);
    let userId;
    try {
      const at = now();
      userId = Number(q.insertUser.run(username, key, passwordHash, null, at, at).lastInsertRowid);
    } catch (error) {
      if (String(error.message).includes("UNIQUE")) throw new HttpError(409, "Esse nome de jogador já existe.");
      throw error;
    }
    startSession(res, userId);
    log(`conta criada: ${username}`);
    return [201, mePayload(q.userById.get(userId))];
  });

  route("POST", "/api/login", async ({ req, res, body }) => {
    const ip = clientIp(req);
    const { key } = normalizeUsername(body.username);
    const userKey = `${ip}|${key}`;
    const wait = Math.max(limits.loginPerIp.blockedFor(ip), limits.loginPerUser.blockedFor(userKey));
    if (wait) {
      throw new HttpError(429, `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60)} min.`, { retryAfter: wait });
    }
    const password = typeof body.password === "string" ? body.password : "";
    const user = key ? q.userByKey.get(key) : null;
    const ok = user ? await verifyPassword(password, user.password_hash) : (await burnPasswordCheck(password), false);
    if (!ok) {
      limits.loginPerIp.hit(ip);
      limits.loginPerUser.hit(userKey);
      throw new HttpError(401, "Jogador ou senha incorretos.");
    }
    limits.loginPerUser.reset(userKey);
    q.setLastLogin.run(now(), user.id);
    startSession(res, user.id);
    return mePayload(user);
  });

  route("POST", "/api/logout", ({ req, res }) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (token) q.deleteSession.run(hashToken(token));
    res.setHeader("Set-Cookie", clearSessionCookie({ secure: secureCookies }));
    return [204];
  });

  // Sem sessão responde 200 com user: null (e não 401), para o navegador não registrar erro a cada visita.
  route("GET", "/api/me", ({ req, res }) => {
    const session = currentSession(req, res);
    return session ? mePayload(session.user) : { user: null };
  });

  route("PUT", "/api/me/character", ({ req, res, body }) => {
    const { user } = requireUser(req, res);
    const character = validateCharacter(body.character);
    const bodyMetrics = validateBodyMetrics(body.bodyMetrics);
    q.setCharacter.run(JSON.stringify(character), bodyMetrics ? JSON.stringify(bodyMetrics) : null, now(), user.id);
    return mePayload(q.userById.get(user.id));
  });

  route("PUT", "/api/me/areas", ({ req, res, body }) => {
    const { user } = requireUser(req, res);
    q.setPublicAreas.run(JSON.stringify(validatePublicAreas(body.publicAreas)), now(), user.id);
    return mePayload(q.userById.get(user.id));
  });

  route("PUT", "/api/me/password", async ({ req, res, body }) => {
    const { user, tokenHash } = requireUser(req, res);
    const key = `senha|${user.id}`;
    const wait = limits.loginPerUser.blockedFor(key);
    if (wait) throw new HttpError(429, `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60)} min.`);
    if (!(await verifyPassword(String(body.current ?? ""), user.password_hash))) {
      limits.loginPerUser.hit(key);
      throw new HttpError(403, "A senha atual não confere.");
    }
    const problem = passwordProblem(body.next);
    if (problem) throw new HttpError(400, problem);
    q.setPassword.run(await hashPassword(body.next), now(), user.id);
    q.deleteOtherSessions.run(user.id, tokenHash);
    return [204];
  });

  route("DELETE", "/api/me", async ({ req, res, body }) => {
    const { user } = requireUser(req, res);
    if (!(await verifyPassword(String(body.password ?? ""), user.password_hash))) {
      throw new HttpError(403, "Senha incorreta.");
    }
    q.deleteUser.run(user.id);
    res.setHeader("Set-Cookie", clearSessionCookie({ secure: secureCookies }));
    log(`conta excluída: ${user.username}`);
    return [204];
  });

  route("POST", "/api/goals", ({ req, res, body }) => {
    const { user } = requireUser(req, res);
    if (q.countGoals.get(user.id).total >= MAX_GOALS) throw new HttpError(400, `Limite de ${MAX_GOALS} missões atingido.`);
    const goal = { ...validateGoal(body), done: false };
    goal.done = reachedTarget(goal);
    const id = randomUUID();
    q.insertGoalRecord(id, user.id, goal, now());
    return [201, afterGoalChange(user, { goal: goalFromRow(q.goalById.get(id, user.id)) })];
  });

  route("PUT", "/api/goals/:id", ({ req, res, body, params }) => {
    const { user } = requireUser(req, res);
    const existing = q.goalById.get(params.id, user.id);
    if (!existing) throw new HttpError(404, "Missão não encontrada.");
    const goal = validateGoal(body);
    // Editar não desfaz uma conclusão; uma meta numérica que alcançou o alvo passa a concluída.
    goal.done = Boolean(existing.done) || reachedTarget(goal);
    q.updateGoalRecord(params.id, user.id, goal, now());
    return afterGoalChange(user, { goal: goalFromRow(q.goalById.get(params.id, user.id)) });
  });

  route("DELETE", "/api/goals/:id", ({ req, res, params }) => {
    const { user } = requireUser(req, res);
    if (!q.deleteGoal.run(params.id, user.id).changes) throw new HttpError(404, "Missão não encontrada.");
    return afterGoalChange(user);
  });

  route("POST", "/api/goals/:id/progress", ({ req, res, body, params }) => {
    const { user } = requireUser(req, res);
    const row = q.goalById.get(params.id, user.id);
    if (!row) throw new HttpError(404, "Missão não encontrada.");
    const goal = goalFromRow(row);
    const update = validateProgress(body, goal);
    const next = { ...goal, current: update.current };
    next.done = update.done ?? (goal.done || reachedTarget(next));
    const at = now();
    transaction(db, () => {
      q.setGoalProgress.run(next.current, Number(next.done), update.comment, at, goal.id, user.id);
      q.insertGoalUpdate.run(goal.id, user.id, next.current, Number(next.done), update.comment, at);
    });
    return afterGoalChange(user, { goal: goalFromRow(q.goalById.get(goal.id, user.id)) });
  });

  route("GET", "/api/ranking", ({ req, res }) => {
    const { user } = requireUser(req, res);
    return { players: ranking(user.id) };
  });

  route("GET", "/api/players/:name", ({ req, res, params }) => {
    const { user: viewer } = requireUser(req, res);
    const { key } = normalizeUsername(decodeURIComponent(params.name));
    const user = q.userByKey.get(key);
    if (!user) throw new HttpError(404, "Jogador não encontrado.");
    const goals = goalsOf(user.id);
    const player = ranking(viewer.id).find((item) => item.username === user.username);
    const areas = new Set(parse(user.public_areas, []).filter((area) => CATEGORY_IDS.includes(area)));
    return { player, goals: goals.filter((goal) => areas.has(goal.category)).map(publicGoal) };
  });

  // ---------- despacho ----------

  return async function handle(req, res) {
    const started = Date.now();
    const url = new URL(req.url, "http://localhost");
    let status = 500;
    try {
      const candidates = routes.filter((item) => item.pattern.test(url.pathname));
      if (!candidates.length) throw new HttpError(404, "Rota não encontrada.");
      const found = candidates.find((item) => item.method === req.method);
      if (!found) throw new HttpError(405, "Método não permitido.");
      const match = url.pathname.match(found.pattern);
      const params = Object.fromEntries(found.names.map((name, index) => [name, match[index + 1]]));
      let body = {};
      if (req.method !== "GET") {
        checkOrigin(req);
        if (req.method !== "DELETE" || req.headers["content-type"]) body = await readJson(req);
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Envie um objeto JSON.");
      const result = await found.handler({ req, res, body, params });
      const [code, payload] = Array.isArray(result) ? result : [200, result];
      status = code;
      send(res, code, payload);
    } catch (error) {
      status = error instanceof HttpError ? error.status : 500;
      if (status === 500) log(`erro em ${req.method} ${url.pathname}: ${error.stack || error}`);
      const headers = error.extra?.retryAfter ? { "Retry-After": String(error.extra.retryAfter) } : {};
      send(res, status, { error: status === 500 ? "Erro interno. Tente de novo." : error.message }, headers);
    } finally {
      if (status >= 500 || process.env.LOG_REQUESTS) log(`${req.method} ${url.pathname} ${status} ${Date.now() - started}ms`);
    }
  };
}
