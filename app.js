// Interface do Master-Prime. Os dados vêm da API (/api); nada de conta fica no navegador.
import { api, ApiError } from "./api-client.mjs";
import {
  CATEGORIES, CHECKBOX_TYPES, GOAL_TYPES, LEVEL_REWARDS, MEDALS, PLANNED_GOALS, SEASON_END,
  averageProgress, calculateGoalProgress as progress, evolutionTitle, progressByCategory, rankClass, rewardLabel,
} from "./app-core.mjs";

const { AvatarRenderer, LPCUniversalRenderer } = window;

const TYPE_HINTS = {
  milestone: "Para entregas e marcos: terminar um curso, projeto, reforma ou certificação.",
  count: "Para metas contáveis: ler 12 livros, estudar 500 páginas, concluir 4 cursos.",
  numeric: "Para medidas que sobem ou descem: perder 10 kg, correr 100 km, reduzir 5 cm.",
  pace: "Para desempenho em que um número menor pode ser melhor: ritmo de corrida, tempo de prova.",
  frequency: "Para ações repetidas: treinar 4 vezes por semana, visitar a família 2 vezes por mês.",
  habit: "Para consistência: meditar diariamente, alongar ou estudar em dias úteis.",
  duration: "Para acumular tempo: estudar 100 horas, praticar 30 dias.",
  money: "Para objetivos financeiros: juntar R$ 5.000, quitar uma dívida, reduzir gastos.",
  binary: "Para uma tarefa única, sem escala numérica.",
};
const MEDAL_ICONS = { Bronze: "🥉", Prata: "🥈", Ouro: "🥇", Diamante: "💎" };
const BODY_TYPES = ["male", "female", "teen", "child", "muscular", "pregnant"];
const DEFAULT_CHARACTER = {
  version: 5,
  presentation: "masculine",
  physique: "average",
  lpcBodyType: "male",
  lpcSelections: LPCUniversalRenderer.defaultSelections("male"),
  lpcBare: false,
  ...AvatarRenderer.defaults,
};
const VIEW_HASH = { home: "inicio", goals: "missoes", ranking: "ranking", profile: "perfil" };
const HASH_VIEW = Object.fromEntries(Object.entries(VIEW_HASH).map(([view, hash]) => [hash, view]));
const LEGACY_KEY = "masterPrime2027_v1";

const state = {
  me: null,
  goals: [],
  progression: { xp: 0, level: 1, completed: 0, total: 0, rewards: [] },
  ranking: null,
  rankingStale: true,
  view: "home",
};

// ---------------------------------------------------------------- utilidades

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value = "") => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const category = (id) => CATEGORIES.find((item) => item.id === id) || CATEGORIES[0];
const goalType = (id) => GOAL_TYPES.find((item) => item.id === id) || GOAL_TYPES[0];
const readForm = (form) => Object.fromEntries(new FormData(form).entries());

const numberFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });
const moneyFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 2 });

function formatValue(value, unit = "") {
  const number = Number(value) || 0;
  if (unit.trim() === "R$") return moneyFormat.format(number);
  return `${numberFormat.format(number)}${unit ? ` ${unit}` : ""}`;
}

/** Aceita "5,6", "5.6", "10.000" e "10.000,50". Vazio vira null; inválido vira NaN. */
function parseNumber(text) {
  const value = String(text ?? "").trim().replace(/\s/g, "");
  if (!value) return null;
  let normalized = value;
  if (value.includes(",")) normalized = value.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(value)) normalized = value.replace(/\./g, "");
  return /^-?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : NaN;
}

const inputNumber = (value) => (value === null || value === undefined || value === "" ? "" : String(value).replace(".", ","));
const formatDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR");

/** Barras de progresso recebem a largura por JavaScript (a CSP não permite style= no HTML). */
function applyBars(root = document) {
  $$("[data-bar]", root).forEach((bar) => {
    bar.style.width = `${Math.max(0, Math.min(100, Number(bar.dataset.bar) || 0))}%`;
  });
}
const bar = (value, extra = "") => `<span class="progress-track ${extra}"><i data-bar="${Number(value) || 0}"></i></span>`;

let toastTimer;
function toast(message) {
  const element = $("dialog[open] .toast") ?? $("#toast");
  clearTimeout(toastTimer);
  $$(".toast.show").forEach((previous) => previous.classList.remove("show"));
  element.textContent = message;
  element.classList.add("show");
  toastTimer = setTimeout(() => element.classList.remove("show"), 3200);
}

/** Executa uma ação da API: trava o botão, mostra erros e trata sessão expirada. */
async function run(button, action) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try {
    return await action();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && state.me) {
      $$("dialog[open]").forEach((dialog) => dialog.close());
      showSignedOut("Sua sessão terminou. Entre de novo.");
    } else {
      toast(error.message || "Algo deu errado. Tente de novo.");
      if (!(error instanceof ApiError)) console.error(error);
    }
  } finally {
    if (button) button.disabled = false;
  }
}

// ---------------------------------------------------------------- personagem

function normalizeCharacter(raw) {
  const character = { ...DEFAULT_CHARACTER, ...(raw && typeof raw === "object" ? raw : {}) };
  const bodyType = BODY_TYPES.includes(character.lpcBodyType)
    ? character.lpcBodyType
    : character.presentation === "feminine" ? "female" : "male";
  const current = character.lpcSelections;
  const onlyBaseParts = current && typeof current === "object" && !Array.isArray(current)
    && Object.keys(current).every((slot) => ["body", "expression", "head"].includes(slot));
  if (!current || (onlyBaseParts && character.lpcBare !== true)) {
    character.lpcBodyType = bodyType;
    character.lpcSelections = LPCUniversalRenderer.defaultSelections(bodyType);
    character.lpcBare = false;
  }
  return AvatarRenderer.normalize(character);
}

function paintAvatar(container, character, { level = 1, label = "Personagem", compact = false } = {}) {
  if (!container) return;
  // Quadrado com escala inteira (64 px × 4) para o sprite LPC ficar nítido.
  container.innerHTML = `<canvas class="sprite-character ${compact ? "sprite-compact" : "sprite-full"}" width="256" height="256" role="img" aria-label="${esc(label)}"></canvas>`;
  ["starter", "explorer", "veteran", "legendary"].forEach((rank) => container.classList.remove(`avatar-rank-${rank}`));
  container.classList.add(`avatar-rank-${rankClass(level)}`);
  AvatarRenderer.render($("canvas", container), normalizeCharacter(character));
}

function xpWithinLevel(xp) {
  return { within: xp % 100, label: `${xp % 100} / 100 XP para o próximo nível` };
}

function medalIcons(rewards = []) {
  return MEDALS.filter((medal) => rewards.includes(`medal:${medal.name}`))
    .map((medal) => `<span title="Medalha ${medal.name}" aria-label="Medalha ${medal.name}">${MEDAL_ICONS[medal.name]}</span>`)
    .join("");
}

// ---------------------------------------------------------------- sessão e navegação

function applyMe(payload) {
  state.me = payload.user;
  state.goals = payload.goals;
  state.progression = payload.progression;
  announceRewards(payload.newRewards);
}

function applyGoalChange(payload) {
  if (payload.goal) {
    const index = state.goals.findIndex((goal) => goal.id === payload.goal.id);
    if (index >= 0) state.goals[index] = payload.goal;
    else state.goals.push(payload.goal);
  }
  state.progression = payload.progression;
  state.rankingStale = true;
  announceRewards(payload.newRewards);
}

function announceRewards(rewards = []) {
  if (rewards.length) setTimeout(() => toast(`Conquista desbloqueada: ${rewards.map(rewardLabel).join(", ")}!`), 900);
}

function setSignedIn(signedIn) {
  $("#bootStatus").hidden = true;
  $("#authView").hidden = signedIn;
  $("#topStats").hidden = !signedIn;
  $("#mainNav").hidden = !signedIn;
  document.body.classList.toggle("signed-in", signedIn);
}

function showSignedOut(message) {
  state.me = null;
  state.goals = [];
  state.ranking = null;
  state.rankingStale = true;
  setSignedIn(false);
  Object.keys(VIEW_HASH).forEach((view) => { $(`#${view}View`).hidden = true; });
  authMode("login");
  if (message) toast(message);
}

function viewFromHash() {
  return HASH_VIEW[location.hash.replace(/^#\/?/, "")] || "home";
}

function showView(view, { focus = false } = {}) {
  if (!state.me) return;
  state.view = view;
  setSignedIn(true);
  Object.keys(VIEW_HASH).forEach((name) => { $(`#${name}View`).hidden = name !== view; });
  $$("#mainNav [data-view]").forEach((link) => {
    if (link.dataset.view === view) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  renderAll();
  if (view === "ranking" || view === "home") loadRanking();
  if (focus) {
    $("#mainContent").focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }
}

function go(view) {
  const hash = `#${VIEW_HASH[view]}`;
  if (location.hash === hash) showView(view, { focus: true });
  else location.hash = hash;
}

function authMode(mode, { focus = false } = {}) {
  $("#loginForm").hidden = mode !== "login";
  $("#registerForm").hidden = mode !== "register";
  $$(".auth-tab").forEach((tab) => tab.setAttribute("aria-selected", String(tab.dataset.auth === mode)));
  if (focus) $(`#${mode}Form input[name=username]`).focus();
}

// ---------------------------------------------------------------- telas

function renderAll() {
  renderTop();
  renderHome();
  renderGoals();
  renderProfile();
  if (state.ranking) renderRanking();
  applyBars();
}

function renderTop() {
  $("#topLevel").textContent = state.progression.level;
  $("#topXp").textContent = numberFormat.format(state.progression.xp);
}

function renderHome() {
  const { me, goals, progression } = state;
  const { within, label } = xpWithinLevel(progression.xp);
  $("#welcomeName").textContent = me.username;
  $("#homeLevel").textContent = `Nível ${progression.level}`;
  $("#homeTitle").textContent = evolutionTitle(progression.level);
  $("#homeXpBar").dataset.bar = within;
  $("#homeXpLabel").textContent = label;
  $("#homeDone").textContent = progression.completed;
  $("#homeTotal").textContent = Math.max(PLANNED_GOALS, goals.length);
  $("#homePercent").textContent = `${averageProgress(goals)}%`;
  $("#daysLeft").textContent = Math.max(0, Math.ceil((new Date(SEASON_END) - new Date()) / 86_400_000));
  paintAvatar($("#homeAvatar"), me.character, { level: progression.level, label: `Seu personagem, nível ${progression.level}` });

  $("#classGrid").innerHTML = progressByCategory(goals).map((item) => {
    const info = category(item.id);
    return `<button class="class-card" type="button" data-category="${item.id}">
      <span class="class-icon" aria-hidden="true">${info.icon}</span>
      <span class="class-name">${esc(info.name)}</span>
      <span class="class-meta">${item.completed}/${item.total || 3} concluídas · <b>${item.progress}%</b></span>
      ${bar(item.progress, "class-bar")}
    </button>`;
  }).join("");
  checkLegacyImport();
}

function goalDetail(goal) {
  if (CHECKBOX_TYPES.has(goal.type)) {
    return goal.done ? "Missão concluída" : goal.milestone ? `Critério: ${esc(goal.milestone)}` : "Aguardando conclusão";
  }
  const current = formatValue(goal.current, goal.unit);
  const target = formatValue(goal.target, goal.unit);
  if (goal.type === "pace") return `Atual: ${esc(current)} · alvo: ${esc(target)}`;
  if (goal.direction === "lower") return `${esc(current)} · alvo: ${esc(target)} (início: ${esc(formatValue(goal.start, goal.unit))})`;
  return `${esc(current)} de ${esc(target)}`;
}

function renderGoals() {
  const { goals, progression } = state;
  $("#goalSummary").innerHTML = [
    [goals.length, "Missões criadas"],
    [progression.completed, "Concluídas"],
    [`${averageProgress(goals)}%`, "Progresso médio"],
  ].map(([value, label]) => `<div class="summary-tile"><b>${value}</b><small>${label}</small></div>`).join("");

  const filter = $("#goalFilter");
  const selected = filter.value || "all";
  filter.innerHTML = `<option value="all">Todas as classes</option>${CATEGORIES.map((item) => `<option value="${item.id}">${item.icon} ${esc(item.name)}</option>`).join("")}`;
  filter.value = selected;

  const status = $("#statusFilter").value;
  const list = goals
    .filter((goal) => (filter.value === "all" || goal.category === filter.value)
      && (status === "all" || (status === "done" ? goal.done : !goal.done)))
    .sort((a, b) => Number(a.done) - Number(b.done) || ({ high: 0, normal: 1, low: 2 }[a.priority] - { high: 0, normal: 1, low: 2 }[b.priority]));

  $("#goalList").innerHTML = list.length ? list.map((goal) => {
    const info = category(goal.category);
    const value = progress(goal);
    return `<article class="goal-card${goal.done ? " is-done" : ""}">
      <div class="goal-head">
        <span class="goal-icon" aria-hidden="true">${info.icon}</span>
        <div>
          <h3>${esc(goal.title)}</h3>
          <p class="goal-meta">
            <span class="chip">${esc(info.name)}</span><span class="chip">${goalType(goal.type).short}</span>
            ${goal.priority === "high" ? '<span class="chip chip-alert">Prioridade alta</span>' : ""}
            ${goal.deadline ? `<span class="goal-deadline">Prazo: ${formatDate(goal.deadline)}</span>` : ""}
          </p>
        </div>
      </div>
      ${goal.notes ? `<p class="goal-notes">${esc(goal.notes)}</p>` : ""}
      <div class="goal-progress"><span>${goalDetail(goal)}</span><b>${value}%</b></div>
      ${bar(value)}
      <div class="goal-actions">
        ${goal.done ? '<span class="status-done">✓ Concluída</span>' : `<button class="button primary small" type="button" data-update="${esc(goal.id)}">Atualizar</button>`}
        <button class="button secondary small" type="button" data-edit="${esc(goal.id)}">Editar</button>
        <button class="button danger small icon-only" type="button" data-delete="${esc(goal.id)}" aria-label="Excluir missão: ${esc(goal.title)}">✕</button>
      </div>
    </article>`;
  }).join("") : `<div class="empty-state">
      <strong>${goals.length ? "Nenhuma missão com esse filtro" : "Nenhuma missão por aqui"}</strong>
      <p>${goals.length ? "Troque a classe ou a situação acima." : "Crie uma meta para começar a preencher seu mapa de evolução."}</p>
      ${goals.length ? "" : '<button class="button primary" type="button" data-action="new-goal">+ Criar primeira missão</button>'}
    </div>`;
}

function renderProfile() {
  const { me, progression } = state;
  const { within, label } = xpWithinLevel(progression.xp);
  $("#profileName").textContent = me.username;
  $("#profileLevel").textContent = `Nível ${progression.level}`;
  $("#profileRankTitle").textContent = evolutionTitle(progression.level);
  $("#profileXpBar").dataset.bar = within;
  $("#profileXpLabel").textContent = label;
  $("#passwordForm").elements.username.value = me.username;
  paintAvatar($("#profileAvatar"), me.character, { level: progression.level, label: "Seu personagem", compact: true });

  const rewards = [
    ...LEVEL_REWARDS.map((level) => ({ key: `level:${level}`, icon: "⭐", how: `Chegue ao nível ${level}` })),
    ...MEDALS.map((medal) => ({ key: `medal:${medal.name}`, icon: MEDAL_ICONS[medal.name], how: `Conclua ${medal.goals} ${medal.goals === 1 ? "missão" : "missões"}` })),
  ];
  $("#rewardList").innerHTML = rewards.map((reward) => {
    const earned = progression.rewards.includes(reward.key);
    return `<li class="${earned ? "earned" : "locked"}"><span aria-hidden="true">${earned ? reward.icon : "🔒"}</span><b>${rewardLabel(reward.key)}</b><small>${earned ? "Conquistada" : reward.how}</small></li>`;
  }).join("");

  $("#areaToggles").innerHTML = `<legend class="visually-hidden">Áreas públicas</legend>${CATEGORIES.map((item) => `
    <label class="switch"><input type="checkbox" value="${item.id}" ${me.publicAreas.includes(item.id) ? "checked" : ""}>
      <span class="switch-ui" aria-hidden="true"></span><span>${item.icon} ${esc(item.name)}</span></label>`).join("")}`;
}

async function loadRanking({ force = false } = {}) {
  if (!state.me || (!force && !state.rankingStale && state.ranking)) return;
  if (!state.ranking) $("#rankingList").innerHTML = '<li class="loading-state">Carregando ranking…</li>';
  try {
    const { players } = await api.get("/api/ranking");
    state.ranking = players;
    state.rankingStale = false;
    renderRanking();
    applyBars();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) showSignedOut("Sua sessão terminou. Entre de novo.");
    else $("#rankingList").innerHTML = `<li class="empty-state">${esc(error.message)}</li>`;
  }
}

function positionLabel(position) {
  return `${position}º`;
}

function renderRanking() {
  const players = state.ranking || [];
  const me = players.find((player) => player.isMe);
  $("#homePosition").textContent = me ? `${positionLabel(me.position)} de ${players.length}` : "–";

  $("#rankingList").innerHTML = players.map((player) => `
    <li><button class="ranking-row${player.isMe ? " is-me" : ""}" type="button" data-player="${esc(player.username)}">
      <span class="rank-position rank-${player.position <= 3 ? player.position : "n"}">${positionLabel(player.position)}</span>
      <span class="avatar-frame rank-avatar" data-avatar-index="${players.indexOf(player)}"></span>
      <span class="rank-name"><b>${esc(player.username)}</b>${player.isMe ? '<span class="me-tag">você</span>' : ""}
        <small>Nível ${player.level} · ${evolutionTitle(player.level)}</small></span>
      <span class="rank-medals">${medalIcons(player.rewards)}</span>
      <span class="rank-score"><b>${numberFormat.format(player.xp)} XP</b><small>${player.completed}/${player.total} missões</small></span>
    </button></li>`).join("") || '<li class="empty-state">Ninguém no ranking ainda.</li>';
  $$("#rankingList [data-avatar-index]").forEach((frame) => {
    const player = players[Number(frame.dataset.avatarIndex)];
    paintAvatar(frame, player.character, { level: player.level, label: `Personagem de ${player.username}`, compact: true });
  });

  const top = players.slice(0, 5);
  $("#miniRanking").innerHTML = top.map((player) => `
    <li class="${player.isMe ? "is-me" : ""}"><span class="rank-position rank-${player.position <= 3 ? player.position : "n"}">${positionLabel(player.position)}</span>
      <button class="link-button" type="button" data-player="${esc(player.username)}">${esc(player.username)}</button>
      <b>${numberFormat.format(player.xp)} XP</b></li>`).join("")
    + (me && !top.includes(me) ? `<li class="is-me"><span class="rank-position rank-n">${positionLabel(me.position)}</span><span>${esc(me.username)}</span><b>${numberFormat.format(me.xp)} XP</b></li>` : "");
}

async function openPlayer(username, button) {
  await run(button, async () => {
    const { player, goals } = await api.get(`/api/players/${encodeURIComponent(username)}`);
    $("#playerEyebrow").textContent = `${positionLabel(player.position)} no ranking`;
    $("#playerTitle").textContent = player.username;
    const byCategory = CATEGORIES.map((item) => ({ ...item, goals: goals.filter((goal) => goal.category === item.id) }))
      .filter((item) => item.goals.length);
    const publicNote = player.publicAreas.length
      ? (byCategory.length ? "" : `<p class="muted">As áreas liberadas ainda não têm missões.</p>`)
      : `<p class="muted">${esc(player.username)} ainda não liberou nenhuma área para mostrar as missões.</p>`;
    $("#playerBody").innerHTML = `
      <div class="player-head">
        <div class="avatar-frame player-avatar" id="playerAvatar"></div>
        <dl class="player-stats">
          <div><dt>Nível</dt><dd>${player.level} · ${evolutionTitle(player.level)}</dd></div>
          <div><dt>XP</dt><dd>${numberFormat.format(player.xp)}</dd></div>
          <div><dt>Missões</dt><dd>${player.completed} de ${player.total} concluídas</dd></div>
          <div><dt>Medalhas</dt><dd class="rank-medals">${medalIcons(player.rewards) || "—"}</dd></div>
        </dl>
      </div>
      <h3>Progresso por classe</h3>
      <ul class="category-bars">${player.categories.map((item) => {
        const info = category(item.id);
        return `<li><span>${info.icon} ${esc(info.name)}</span>${bar(item.progress)}<b>${item.progress}%</b><small>${item.completed}/${item.total}</small></li>`;
      }).join("")}</ul>
      <h3>Missões das áreas liberadas</h3>
      ${publicNote}
      ${byCategory.map((item) => `<section class="public-goals"><h4>${item.icon} ${esc(item.name)}</h4><ul>${item.goals.map((goal) => `
        <li><div class="goal-progress"><span>${esc(goal.title)}${goal.done ? ' <span class="status-done">✓</span>' : ""}</span><b>${goal.progress}%</b></div>
        ${bar(goal.progress)}<small class="muted">${goalDetail(goal)}${goal.deadline ? ` · prazo ${formatDate(goal.deadline)}` : ""}</small></li>`).join("")}</ul></section>`).join("")}`;
    paintAvatar($("#playerAvatar"), player.character, { level: player.level, label: `Personagem de ${player.username}`, compact: true });
    applyBars($("#playerBody"));
    openModal("playerModal");
  });
}

// ---------------------------------------------------------------- modais

function openModal(id) {
  const dialog = document.getElementById(id);
  const notice = $(".toast", dialog);
  if (notice) {
    notice.textContent = "";
    notice.classList.remove("show");
  }
  if (!dialog.open) dialog.showModal();
}
const closeModal = (id) => document.getElementById(id).close();

// ---------------------------------------------------------------- missões

function numberField(name, label, value, placeholder = "") {
  return `<label>${label}<input name="${name}" type="text" inputmode="decimal" autocomplete="off" placeholder="${esc(placeholder)}" value="${esc(inputNumber(value))}"></label>`;
}
function textField(name, label, value, placeholder = "", extra = "") {
  return `<label class="${extra}">${label}<input name="${name}" maxlength="${name === "unit" ? 24 : 140}" placeholder="${esc(placeholder)}" value="${esc(value ?? "")}"></label>`;
}
function selectField(name, label, options, value) {
  return `<label>${label}<select name="${name}">${options.map(([optionValue, text]) => `<option value="${optionValue}"${optionValue === value ? " selected" : ""}>${text}</option>`).join("")}</select></label>`;
}

function renderDynamicFields(existing = {}) {
  const type = $("#goalType").value;
  const unit = existing.unit ?? "";
  const target = existing.target ?? "";
  const current = existing.current ?? "";
  const start = existing.start || "";
  const direction = existing.direction || (type === "pace" ? "lower" : "higher");
  $("#goalTypeHint").textContent = TYPE_HINTS[type];
  let html = "";
  if (type === "milestone") {
    html = textField("milestone", "Etapa ou resultado esperado", existing.milestone, "Ex.: Entregar o projeto finalizado", "wide");
  } else if (type === "binary") {
    html = textField("milestone", "Critério de conclusão", existing.milestone, "O que precisa acontecer para concluir?", "wide");
  } else if (["count", "numeric", "duration", "money"].includes(type)) {
    const defaultUnit = { count: "unidades", duration: "horas", money: "R$", numeric: "" }[type];
    html = numberField("target", "Meta final", target, "Ex.: 12")
      + numberField("current", "Valor atual", current, "Ex.: 0")
      + textField("unit", "Unidade", unit || defaultUnit, defaultUnit || "kg, km, cm…")
      + selectField("direction", "Direção", [["higher", "Aumentar / acumular"], ["lower", "Reduzir até o alvo"]], direction)
      + `<div class="wide" data-show-when-lower${direction === "lower" ? "" : " hidden"}>${numberField("start", "Valor inicial (de onde você parte)", start, "Ex.: 90")}</div>`;
  } else if (type === "pace") {
    html = numberField("target", "Ritmo/tempo alvo", target, "Ex.: 5")
      + numberField("current", "Ritmo atual", current, "Ex.: 6,2")
      + numberField("start", "Ritmo inicial", start, "Ex.: 6,5")
      + textField("unit", "Unidade", unit || "min/km", "min/km")
      + selectField("direction", "O que é melhor?", [["lower", "Menor (ex.: ritmo)"], ["higher", "Maior"]], direction);
  } else if (type === "frequency") {
    html = numberField("target", "Quantidade por período", target, "Ex.: 4")
      + numberField("current", "Quantidade já feita", current, "Ex.: 0")
      + textField("unit", "Unidade", unit || "vezes", "vezes")
      + selectField("period", "Período", [["semana", "Por semana"], ["mês", "Por mês"], ["ano", "Por ano"]], existing.period || "semana");
  } else if (type === "habit") {
    html = numberField("target", "Meta de consistência (dias)", target || 200, "Ex.: 200")
      + numberField("current", "Dias cumpridos", current || 0, "Ex.: 0")
      + selectField("unit", "Frequência", [["dias no ano", "Diariamente"], ["dias por semana", "Semanalmente"], ["dias por mês", "Mensalmente"]], unit || "dias no ano");
  }
  $("#dynamicFields").innerHTML = html;
}

function openGoalModal(id = null) {
  const form = $("#goalForm");
  form.reset();
  $("#goalCategory").innerHTML = CATEGORIES.map((item) => `<option value="${item.id}">${item.icon} ${esc(item.name)}</option>`).join("");
  $("#goalType").innerHTML = GOAL_TYPES.map((item) => `<option value="${item.id}">${esc(item.label)}</option>`).join("");
  form.elements.id.value = "";
  $("#goalModalTitle").textContent = id ? "Editar missão" : "Nova missão";
  const goal = id ? state.goals.find((item) => item.id === id) : null;
  if (id && !goal) return;
  if (goal) {
    ["id", "title", "deadline", "priority", "notes"].forEach((field) => { form.elements[field].value = goal[field] ?? ""; });
    $("#goalCategory").value = goal.category;
    $("#goalType").value = goal.type;
  } else {
    const filtered = $("#goalFilter").value;
    if (filtered && filtered !== "all") $("#goalCategory").value = filtered;
  }
  renderDynamicFields(goal || {});
  openModal("goalModal");
  form.elements.title.focus();
}

function goalFromForm(form) {
  const data = readForm(form);
  const goal = {
    title: data.title.trim(), category: data.category, type: data.type, deadline: data.deadline || "",
    priority: data.priority || "normal", notes: data.notes || "", unit: data.unit || "",
    direction: data.direction || "higher", period: data.period || "", milestone: data.milestone || "",
  };
  if (!goal.title) throw Object.assign(new Error("Dê um nome para a missão."), { field: "title" });
  for (const field of ["target", "current", "start"]) {
    if (!(field in data)) {
      goal[field] = 0;
      continue;
    }
    const value = parseNumber(data[field]);
    if (Number.isNaN(value)) throw Object.assign(new Error("Use apenas números (ex.: 12 ou 5,5)."), { field });
    goal[field] = value ?? 0;
  }
  if (!CHECKBOX_TYPES.has(goal.type) && !goal.target) throw Object.assign(new Error("Informe a meta final."), { field: "target" });
  if (goal.direction === "lower" && goal.type !== "pace" && goal.start <= goal.target) {
    throw Object.assign(new Error("Para reduzir, o valor inicial precisa ser maior que a meta final."), { field: "start" });
  }
  return goal;
}

function openUpdate(id) {
  const goal = state.goals.find((item) => item.id === id);
  if (!goal) return;
  const form = $("#updateForm");
  form.reset();
  form.elements.id.value = id;
  $("#updateTitle").textContent = goal.title;
  $("#updateFields").innerHTML = CHECKBOX_TYPES.has(goal.type)
    ? `<label class="check-row"><input name="markDone" type="checkbox"${goal.done ? " checked" : ""}> Marcar esta missão como concluída</label>`
    : `${numberField("current", `Valor atual${goal.unit ? ` (${esc(goal.unit)})` : ""}`, goal.current, "Informe o progresso")}
       <p class="field-help">Meta: ${esc(formatValue(goal.target, goal.unit))}${goal.direction === "lower" ? " (quanto menor, melhor)" : ""}.</p>`;
  openModal("updateModal");
  $("#updateFields input")?.focus();
}

async function deleteGoal(id, button) {
  const goal = state.goals.find((item) => item.id === id);
  if (!goal || !confirm(`Excluir a missão "${goal.title}"? Isso não pode ser desfeito.`)) return;
  await run(button, async () => {
    const payload = await api.del(`/api/goals/${encodeURIComponent(id)}`);
    state.goals = state.goals.filter((item) => item.id !== id);
    applyGoalChange(payload);
    renderAll();
    toast("Missão removida.");
  });
}

// ---------------------------------------------------------------- estúdio do personagem

let lpcCatalogMount = null;
const editorProgression = () => ({
  level: state.progression.level, completed: state.progression.completed, rewards: state.progression.rewards,
});

async function populateCharacterOptions() {
  const form = $("#characterForm");
  const avatar = normalizeCharacter(state.me.character);
  const bodyType = avatar.lpcBodyType || "male";
  const selections = avatar.lpcSelections || LPCUniversalRenderer.defaultSelections(bodyType);
  form.elements.lpcBodyType.value = bodyType;
  form.elements.lpcSelections.value = JSON.stringify(selections);
  const controls = {
    bodyType: $("#lpcBodyType"),
    search: $("#lpcCatalogSearch"),
    status: $("#lpcCatalogStatus"),
    rewardStatus: $("#lpcUnlockProgress"),
    reset: $("#lpcResetCharacter"),
    previewReset: $("#lpcPreviewCurrentCharacter"),
    categories: $("#lpcCatalogCategories"),
  };
  lpcCatalogMount ??= LPCUniversalRenderer.mount(
    controls, bodyType, selections, editorProgression(),
    ({ bodyType: nextBodyType, selections: nextSelections }) => {
      form.elements.lpcBodyType.value = nextBodyType;
      form.elements.lpcSelections.value = JSON.stringify(nextSelections);
      renderCharacterPreview();
    },
    (preview) => renderCharacterPreview(preview),
  ).catch((error) => {
    lpcCatalogMount = null;
    throw error;
  });
  const editor = await lpcCatalogMount;
  editor.setState(bodyType, selections, editorProgression());
  const metrics = state.me.bodyMetrics || {};
  form.elements.weightKg.value = inputNumber(metrics.weightKg);
  form.elements.heightCm.value = inputNumber(metrics.heightCm);
  form.elements.ageGroup.value = metrics.ageGroup || "private";
  $(".character-health-panel").open = Boolean(state.me.bodyMetrics);
  updateBmiPreview();
}

function characterFormValues() {
  const form = $("#characterForm");
  const bodyType = form.elements.lpcBodyType.value;
  return AvatarRenderer.normalize({
    ...normalizeCharacter(state.me.character),
    presentation: bodyType === "female" ? "feminine" : "masculine",
    lpcBodyType: bodyType,
    lpcSelections: JSON.parse(form.elements.lpcSelections.value || "{}"),
  });
}

function renderCharacterPreview(preview = null) {
  const appearance = characterFormValues();
  if (preview) {
    appearance.lpcBodyType = preview.bodyType;
    appearance.lpcSelections = preview.selections;
  }
  const { level } = state.progression;
  paintAvatar($("#characterPreview"), appearance, { level, label: "Prévia do personagem" });
  $("#characterPreviewEvolution").textContent = `Nível ${level} · ${evolutionTitle(level)}`;
}

function updateBmiPreview() {
  const form = $("#characterForm");
  const output = $("#bmiPreview");
  const ageGroup = form.elements.ageGroup.value;
  if (ageGroup === "under20") return void (output.textContent = "O IMC adulto não vale para menores de 20 anos.");
  if (ageGroup !== "adult") return void (output.textContent = "Escolha “20 anos ou mais” para ver a referência adulta.");
  const weight = parseNumber(form.elements.weightKg.value);
  const height = parseNumber(form.elements.heightCm.value);
  if (weight === null || height === null) return void (output.textContent = "Informe peso e altura para ver o IMC.");
  if (!(weight >= 20 && weight <= 400 && height >= 100 && height <= 250)) {
    return void (output.textContent = "Confira os valores: peso de 20 a 400 kg e altura de 100 a 250 cm.");
  }
  const bmi = weight / (height / 100) ** 2;
  const range = bmi < 18.5 ? "Abaixo da referência adulta" : bmi < 25 ? "Na faixa de referência adulta"
    : bmi < 30 ? "Acima da referência adulta" : "Muito acima da referência adulta";
  output.innerHTML = `<strong>IMC ${numberFormat.format(Number(bmi.toFixed(1)))}</strong> <span>${range}</span><small>Indicador informativo, não é diagnóstico.</small>`;
}

let characterModalOpening = false;
async function openCharacterModal() {
  if (!state.me || characterModalOpening) return;
  characterModalOpening = true;
  try {
    await populateCharacterOptions();
    if (!state.me || $("dialog[open]")) return;
    openModal("characterModal");
    renderCharacterPreview();
  } catch (error) {
    console.error(error);
    $("#lpcCatalogStatus").textContent = `Não foi possível carregar o catálogo de peças: ${error.message}`;
    toast("Não foi possível carregar o catálogo de peças.");
  } finally {
    characterModalOpening = false;
  }
}

// ---------------------------------------------------------------- importação da versão antiga

function legacyCandidate() {
  let data;
  try {
    data = JSON.parse(localStorage.getItem(LEGACY_KEY));
  } catch {
    return null;
  }
  const users = Array.isArray(data?.users) ? data.users.filter((user) => user?.username) : [];
  if (!users.length || !state.me) return null;
  const wanted = state.me.username.toLocaleLowerCase("pt-BR");
  const remembered = (localStorage.getItem("mp_current_user") || "").toLocaleLowerCase("pt-BR");
  const user = users.find((item) => item.username.toLocaleLowerCase("pt-BR") === wanted)
    || users.find((item) => item.username.toLocaleLowerCase("pt-BR") === remembered)
    || (users.length === 1 ? users[0] : null);
  const goals = Array.isArray(user?.goals) ? user.goals : [];
  return user && goals.length ? { data, user, goals } : null;
}

function checkLegacyImport() {
  const candidate = legacyCandidate();
  $("#importBanner").hidden = !candidate;
  if (candidate) {
    $("#importText").textContent = `Este navegador tem ${candidate.goals.length} ${candidate.goals.length === 1 ? "missão" : "missões"} de “${candidate.user.username}” da versão anterior, que guardava tudo só no aparelho.`;
  }
}

function forgetLegacy(candidate) {
  const users = candidate.data.users.filter((user) => user !== candidate.user);
  if (users.length) localStorage.setItem(LEGACY_KEY, JSON.stringify({ ...candidate.data, users }));
  else localStorage.removeItem(LEGACY_KEY);
  localStorage.removeItem("mp_current_user");
}

async function importLegacy(button) {
  const candidate = legacyCandidate();
  if (!candidate) return;
  await run(button, async () => {
    let imported = 0;
    for (const old of candidate.goals) {
      const goal = {
        title: String(old.title || "Missão importada").slice(0, 90), category: old.category, type: old.type,
        target: Number(old.target) || 0, current: Number(old.current) || 0, start: Number(old.start) || 0,
        unit: String(old.unit || "").slice(0, 24), direction: old.direction === "lower" ? "lower" : "higher",
        deadline: /^\d{4}-\d{2}-\d{2}$/.test(old.deadline || "") ? old.deadline : "", priority: old.priority || "normal",
        notes: String(old.notes || "").slice(0, 500), milestone: String(old.milestone || "").slice(0, 140),
        period: ["semana", "mês", "ano"].includes(old.period) ? old.period : "",
      };
      const created = await api.post("/api/goals", goal);
      applyGoalChange(created);
      if (old.done && !created.goal.done) {
        applyGoalChange(await api.post(`/api/goals/${created.goal.id}/progress`, CHECKBOX_TYPES.has(goal.type) ? { done: true } : { current: goal.current }));
      }
      imported++;
    }
    if (candidate.user.character && !state.me.character) {
      try {
        applyMe(await api.put("/api/me/character", { character: normalizeCharacter(candidate.user.character), bodyMetrics: null }));
      } catch {
        // personagem antigo incompatível: segue com o padrão
      }
    }
    forgetLegacy(candidate);
    renderAll();
    toast(`${imported} ${imported === 1 ? "missão importada" : "missões importadas"} para sua conta.`);
  });
}

// ---------------------------------------------------------------- eventos

$$("[data-auth]").forEach((tab) => tab.addEventListener("click", () => authMode(tab.dataset.auth, { focus: true })));

$("#loginForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = readForm(form);
  if (!data.username.trim() || !data.password) return toast("Informe nome de jogador e senha.");
  run(form.querySelector("[type=submit]"), async () => {
    applyMe(await api.post("/api/login", { username: data.username, password: data.password }));
    form.reset();
    showView(viewFromHash(), { focus: true });
  });
});

$("#registerForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = readForm(form);
  if (data.username.trim().length < 2) return toast("O nome de jogador precisa ter pelo menos 2 caracteres.");
  if (data.password.length < 8) return toast("A senha precisa ter pelo menos 8 caracteres.");
  if (data.password !== data.confirm) return toast("As senhas não conferem.");
  run(form.querySelector("[type=submit]"), async () => {
    applyMe(await api.post("/api/register", { username: data.username, password: data.password, website: data.website }));
    form.reset();
    location.hash = "#inicio";
    showView("home", { focus: true });
    toast("Personagem criado. Boa jornada!");
  });
});

window.addEventListener("hashchange", () => showView(viewFromHash(), { focus: true }));

document.addEventListener("click", (event) => {
  const target = event.target.closest("button, a");
  if (!target) return;
  if (target.dataset.action === "new-goal") openGoalModal();
  else if (target.dataset.action === "edit-character") openCharacterModal();
  else if (target.dataset.player) openPlayer(target.dataset.player, target);
  else if (target.dataset.close) closeModal(target.dataset.close);
});

$("#classGrid").addEventListener("click", (event) => {
  const card = event.target.closest("[data-category]");
  if (!card) return;
  $("#goalFilter").value = card.dataset.category;
  go("goals");
});

$("#goalFilter").addEventListener("change", () => { renderGoals(); applyBars(); });
$("#statusFilter").addEventListener("change", () => { renderGoals(); applyBars(); });

$("#goalList").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.update) openUpdate(button.dataset.update);
  else if (button.dataset.edit) openGoalModal(button.dataset.edit);
  else if (button.dataset.delete) deleteGoal(button.dataset.delete, button);
});

$("#goalType").addEventListener("change", () => renderDynamicFields());
$("#dynamicFields").addEventListener("change", (event) => {
  if (event.target.name !== "direction") return;
  const startField = $("[data-show-when-lower]");
  if (startField) startField.hidden = event.target.value !== "lower";
});

$("#goalForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  let goal;
  try {
    goal = goalFromForm(form);
  } catch (error) {
    toast(error.message);
    form.elements[error.field]?.focus();
    return;
  }
  const id = form.elements.id.value;
  run(form.querySelector("[type=submit]"), async () => {
    const payload = id
      ? await api.put(`/api/goals/${encodeURIComponent(id)}`, goal)
      : await api.post("/api/goals", goal);
    applyGoalChange(payload);
    closeModal("goalModal");
    renderAll();
    if (!id && state.view === "home") toast("Nova missão adicionada! Veja em Missões.");
    else toast(id ? "Missão atualizada!" : "Nova missão adicionada!");
  });
});

$("#updateForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = readForm(form);
  const goal = state.goals.find((item) => item.id === data.id);
  if (!goal) return;
  let body;
  if (CHECKBOX_TYPES.has(goal.type)) {
    body = { done: $("#updateFields input[name=markDone]").checked, comment: data.comment };
  } else {
    const current = parseNumber(data.current);
    if (current === null || Number.isNaN(current)) return toast("Informe o valor atual com números (ex.: 7 ou 5,5).");
    body = { current, comment: data.comment };
  }
  run(form.querySelector("[type=submit]"), async () => {
    const payload = await api.post(`/api/goals/${encodeURIComponent(goal.id)}/progress`, body);
    applyGoalChange(payload);
    closeModal("updateModal");
    renderAll();
    toast(payload.goal.done && !goal.done ? "Missão concluída! + XP" : "Progresso registrado!");
  });
});

$("#characterForm").addEventListener("input", (event) => {
  if (["weightKg", "heightCm", "ageGroup"].includes(event.target.name)) updateBmiPreview();
});
$("#characterForm").addEventListener("change", (event) => {
  if (event.target.name === "lpcBodyType") renderCharacterPreview();
  updateBmiPreview();
});
$("#characterForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = readForm(form);
  let lpcSelections;
  try {
    lpcSelections = LPCUniversalRenderer.validateSelections(
      data.lpcSelections, data.lpcBodyType, editorProgression(), normalizeCharacter(state.me.character).lpcSelections,
    );
  } catch (error) {
    return toast(error.message);
  }
  const character = AvatarRenderer.normalize({
    ...normalizeCharacter(state.me.character),
    version: 5,
    presentation: data.lpcBodyType === "female" ? "feminine" : "masculine",
    physique: "average",
    lpcBodyType: data.lpcBodyType,
    lpcSelections,
    lpcKey: "",
    lpcConfig: "",
  });
  character.lpcBare = Object.keys(lpcSelections).every((slot) => ["body", "head", "expression"].includes(slot));
  const weightKg = parseNumber(data.weightKg);
  const heightCm = parseNumber(data.heightCm);
  if (Number.isNaN(weightKg) || Number.isNaN(heightCm)) return toast("Confira os valores de peso e altura.");
  const bodyMetrics = weightKg === null && heightCm === null && data.ageGroup === "private"
    ? null : { weightKg, heightCm, ageGroup: data.ageGroup };
  run(form.querySelector("[type=submit]"), async () => {
    applyMe(await api.put("/api/me/character", { character, bodyMetrics }));
    state.rankingStale = true;
    closeModal("characterModal");
    renderAll();
    if (state.view === "home" || state.view === "ranking") loadRanking({ force: true });
    toast("Personagem atualizado!");
  });
});

$("#areaToggles").addEventListener("change", () => {
  const publicAreas = $$("#areaToggles input:checked").map((input) => input.value);
  run(null, async () => {
    applyMe(await api.put("/api/me/areas", { publicAreas }));
    toast(publicAreas.length ? `${publicAreas.length} ${publicAreas.length === 1 ? "área visível" : "áreas visíveis"} para os outros jogadores.` : "Suas missões estão privadas.");
  });
});

$("#passwordForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = readForm(form);
  if (data.next.length < 8) return toast("A nova senha precisa ter pelo menos 8 caracteres.");
  if (data.next !== data.confirm) return toast("A confirmação não confere com a nova senha.");
  run(form.querySelector("[type=submit]"), async () => {
    await api.put("/api/me/password", { current: data.current, next: data.next });
    form.reset();
    form.elements.username.value = state.me.username;
    toast("Senha trocada. Outros aparelhos precisarão entrar de novo.");
  });
});

$("#logoutBtn").addEventListener("click", (event) => run(event.currentTarget, async () => {
  await api.post("/api/logout");
  showSignedOut("Até a próxima!");
}));

$("#deleteAccountForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const { password } = readForm(form);
  if (!password) return toast("Confirme com sua senha.");
  if (!confirm("Excluir sua conta, suas missões e seu histórico para sempre?")) return;
  run(form.querySelector("[type=submit]"), async () => {
    await api.del("/api/me", { password });
    form.reset();
    showSignedOut("Conta excluída.");
  });
});

$("#importConfirm").addEventListener("click", (event) => importLegacy(event.currentTarget));
$("#importDiscard").addEventListener("click", () => {
  const candidate = legacyCandidate();
  if (candidate && confirm("Descartar as missões antigas deste navegador? Elas não serão importadas.")) {
    forgetLegacy(candidate);
    checkLegacyImport();
  }
});

$$(".modal-backdrop").forEach((dialog) => {
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => {
    if (document.activeElement === document.body && !$("dialog[open]")) $("#mainContent").focus({ preventScroll: true });
  });
});

// ---------------------------------------------------------------- início

async function boot() {
  try {
    const payload = await api.get("/api/me");
    if (!payload.user) return showSignedOut();
    applyMe(payload);
    showView(viewFromHash());
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) {
      $("#bootStatus").textContent = error.message || "Não foi possível carregar o Master-Prime.";
      return;
    }
    showSignedOut();
  }
}
boot();
