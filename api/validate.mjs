// Validação de tudo que chega do navegador. Erros viram HttpError 400 com mensagem em português.
import { CATEGORY_IDS, CHECKBOX_TYPES, GOAL_TYPE_IDS } from "../app-core.mjs";

export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

const invalid = (message) => new HttpError(400, message);

// Remove caracteres de controle (menos quebra de linha) e espaços nas pontas.
function cleanText(value, { max, field, required = false, multiline = false }) {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw invalid(`O campo "${field}" precisa ser texto.`);
  const pattern = multiline ? /[\u0000-\u0009\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g;
  const text = value.normalize("NFC").replace(pattern, "").trim();
  if (required && !text) throw invalid(`Preencha o campo "${field}".`);
  if (text.length > max) throw invalid(`O campo "${field}" pode ter no máximo ${max} caracteres.`);
  return text;
}

function cleanNumber(value, field) {
  if (value === undefined || value === null || value === "") return 0;
  const number = typeof value === "string" ? Number(value.replace(",", ".")) : value;
  if (typeof number !== "number" || !Number.isFinite(number) || Math.abs(number) > 1e12) {
    throw invalid(`O campo "${field}" precisa ser um número válido.`);
  }
  return number;
}

function oneOf(value, options, field, fallback) {
  if (value === undefined || value === null || value === "") {
    if (fallback !== undefined) return fallback;
    throw invalid(`Escolha uma opção em "${field}".`);
  }
  if (!options.includes(value)) throw invalid(`Opção inválida em "${field}".`);
  return value;
}

function cleanDate(value) {
  if (!value) return "";
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T12:00:00Z`))) {
    throw invalid("Data limite inválida.");
  }
  return value;
}

export function validateGoal(input) {
  if (!input || typeof input !== "object") throw invalid("Envie os dados da missão.");
  const type = oneOf(input.type, GOAL_TYPE_IDS, "Tipo de meta");
  return {
    title: cleanText(input.title, { max: 90, field: "Nome da missão", required: true }),
    category: oneOf(input.category, CATEGORY_IDS, "Classe"),
    type,
    target: CHECKBOX_TYPES.has(type) ? 0 : cleanNumber(input.target, "Meta final"),
    current: CHECKBOX_TYPES.has(type) ? 0 : cleanNumber(input.current, "Valor atual"),
    start: cleanNumber(input.start, "Valor inicial"),
    unit: cleanText(input.unit, { max: 24, field: "Unidade" }),
    direction: oneOf(input.direction, ["higher", "lower"], "Direção", "higher"),
    deadline: cleanDate(input.deadline),
    priority: oneOf(input.priority, ["low", "normal", "high"], "Prioridade", "normal"),
    notes: cleanText(input.notes, { max: 500, field: "Por que essa missão importa?", multiline: true }),
    milestone: cleanText(input.milestone, { max: 140, field: "Critério de conclusão" }),
    period: oneOf(input.period, ["semana", "mês", "ano"], "Período", ""),
  };
}

export function validateProgress(input, goal) {
  if (!input || typeof input !== "object") throw invalid("Envie o progresso.");
  const comment = cleanText(input.comment, { max: 280, field: "Comentário", multiline: true });
  if (CHECKBOX_TYPES.has(goal.type)) {
    if (typeof input.done !== "boolean") throw invalid("Informe se a missão foi concluída.");
    return { current: 0, done: input.done, comment };
  }
  return { current: cleanNumber(input.current, "Novo valor atual"), done: null, comment };
}

// O personagem de cada jogador é desenhado na tela dos outros (ranking), então só
// aceitamos valores simples, com caracteres seguros, numa estrutura pequena.
const SAFE_STRING = /^[\p{L}\p{N} _.:#-]*$/u;

function sanitizeCharacterValue(value, depth) {
  if (depth > 4) throw invalid("Personagem com estrutura inválida.");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw invalid("Personagem com número inválido.");
    return value;
  }
  if (typeof value === "string") {
    if (value.length > 80 || !SAFE_STRING.test(value) || value.includes("..")) {
      throw invalid("Personagem com texto inválido.");
    }
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 16) throw invalid("Personagem com lista grande demais.");
    return value.map((item) => sanitizeCharacterValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length > 48) throw invalid("Personagem com campos demais.");
    return Object.fromEntries(entries.map(([key, item]) => {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(key)) throw invalid("Personagem com campo inválido.");
      return [key, sanitizeCharacterValue(item, depth + 1)];
    }));
  }
  throw invalid("Personagem com valor inválido.");
}

export function validateCharacter(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw invalid("Envie os dados do personagem.");
  const character = sanitizeCharacterValue(input, 0);
  if (JSON.stringify(character).length > 16_000) throw invalid("Personagem grande demais.");
  return character;
}

export function validateBodyMetrics(input) {
  if (input === undefined || input === null) return null;
  if (typeof input !== "object") throw invalid("Dados corporais inválidos.");
  const metric = (value, min, max, field) => {
    if (value === undefined || value === null || value === "") return null;
    const number = cleanNumber(value, field);
    if (number < min || number > max) throw invalid(`Confira o valor de ${field.toLowerCase()} (${min} a ${max}).`);
    return number;
  };
  const body = {
    weightKg: metric(input.weightKg, 20, 400, "Peso"),
    heightCm: metric(input.heightCm, 50, 250, "Altura"),
    ageGroup: oneOf(input.ageGroup, ["adult", "under20", "private"], "Faixa etária", "private"),
  };
  return body.weightKg === null && body.heightCm === null && body.ageGroup === "private" ? null : body;
}

export function validatePublicAreas(input) {
  if (!Array.isArray(input)) throw invalid("Envie a lista de áreas públicas.");
  const areas = [...new Set(input)];
  if (areas.some((area) => !CATEGORY_IDS.includes(area))) throw invalid("Área desconhecida.");
  return CATEGORY_IDS.filter((id) => areas.includes(id));
}
