// Senhas, sessões e limite de tentativas.
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);

// scrypt N=2^15, r=8, p=1: ~100 ms por senha. Os parâmetros ficam gravados
// junto do hash, então podem subir no futuro sem invalidar senhas antigas.
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 64 };
const MAXMEM = 64 * 1024 * 1024;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const { N, r, p, keylen } = SCRYPT;
  const key = await scryptAsync(password.normalize("NFKC"), salt, keylen, { N, r, p, maxmem: MAXMEM });
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, key] = String(stored).split("$");
  if (scheme !== "scrypt") return false;
  const expected = Buffer.from(key, "base64");
  const actual = await scryptAsync(password.normalize("NFKC"), Buffer.from(salt, "base64"), expected.length, {
    N: Number(N), r: Number(r), p: Number(p), maxmem: MAXMEM,
  });
  return timingSafeEqual(actual, expected);
}

// Usado quando o usuário não existe, para o login levar o mesmo tempo nos dois casos.
let dummyHash;
export async function burnPasswordCheck(password) {
  dummyHash ??= await hashPassword("senha-inexistente-para-igualar-tempo");
  await verifyPassword(password, dummyHash);
}

export function passwordProblem(password) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) {
    return `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`;
  }
  if (password.length > PASSWORD_MAX) return `A senha pode ter no máximo ${PASSWORD_MAX} caracteres.`;
  return null;
}

// Nome de jogador: 2 a 20 caracteres; letras (com acento), números, espaço, ponto, hífen e sublinhado.
const USERNAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u;

export function normalizeUsername(raw) {
  const username = String(raw ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
  return { username, key: username.normalize("NFKC").toLocaleLowerCase("pt-BR") };
}

export function usernameProblem(username) {
  if (username.length < 2 || username.length > 20) return "O nome de jogador precisa ter de 2 a 20 caracteres.";
  if (!USERNAME_PATTERN.test(username)) {
    return "Use só letras, números, espaço, ponto, hífen ou sublinhado, começando por letra ou número.";
  }
  return null;
}

// Sessões: o navegador guarda um token aleatório; o banco guarda só o SHA-256 dele.
export const SESSION_COOKIE = "mp_sessao";
export const SESSION_DAYS = 30;

export function newSessionToken() {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function sessionCookie(token, { secure }) {
  const parts = [
    `${SESSION_COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${SESSION_DAYS * 86400}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookie({ secure }) {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

export function readCookie(header, name) {
  for (const part of String(header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return null;
}

/** Janela deslizante em memória: suficiente para um único processo. */
export class RateLimiter {
  constructor({ limit, windowMs }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  #recent(key, at) {
    const list = (this.hits.get(key) ?? []).filter((time) => at - time < this.windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  /** Segundos até liberar, ou 0 se ainda pode tentar. */
  blockedFor(key, at = Date.now()) {
    const list = this.#recent(key, at);
    if (list.length < this.limit) return 0;
    return Math.ceil((list[0] + this.windowMs - at) / 1000);
  }

  hit(key, at = Date.now()) {
    const list = this.#recent(key, at);
    list.push(at);
    this.hits.set(key, list);
  }

  reset(key) {
    this.hits.delete(key);
  }
}
