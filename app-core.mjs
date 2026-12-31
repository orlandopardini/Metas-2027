// Regras do jogo compartilhadas entre o navegador (app.js) e o servidor (api/).
// Tudo aqui é puro: sem DOM, sem banco, sem rede.

export const CATEGORIES = [
  { id: "academic", name: "Acadêmico", icon: "📚" },
  { id: "career", name: "Carreira", icon: "💼" },
  { id: "knowledge", name: "Conhecimento", icon: "🧠" },
  { id: "diet", name: "Dieta", icon: "🥗" },
  { id: "spiritual", name: "Espiritualidade", icon: "🙏" },
  { id: "finance", name: "Financeiro", icon: "💰" },
  { id: "health", name: "Físico e Saúde", icon: "💪" },
  { id: "relationships", name: "Relacionamentos", icon: "❤️" },
  { id: "organization", name: "Organização", icon: "🗂️" },
];
export const CATEGORY_IDS = CATEGORIES.map((category) => category.id);

// Tipos de medição: prazo, quantidade, medida, ritmo, frequência, hábito, tempo, dinheiro e sim/não.
export const GOAL_TYPES = [
  { id: "milestone", label: "Concluir algo até uma data", short: "Marco" },
  { id: "count", label: "Atingir uma quantidade (livros, páginas, cursos...)", short: "Quantidade" },
  { id: "numeric", label: "Atingir uma medida (kg, cm, km, horas...)", short: "Medida" },
  { id: "pace", label: "Atingir um ritmo/tempo (ex.: min/km)", short: "Ritmo" },
  { id: "frequency", label: "Fazer algo X vezes por período", short: "Frequência" },
  { id: "habit", label: "Manter um hábito recorrente", short: "Hábito" },
  { id: "duration", label: "Acumular tempo (horas, dias, minutos)", short: "Tempo" },
  { id: "money", label: "Guardar, ganhar ou reduzir um valor", short: "Dinheiro" },
  { id: "binary", label: "Concluir uma missão (sim/não)", short: "Missão única" },
];
export const GOAL_TYPE_IDS = GOAL_TYPES.map((type) => type.id);
export const CHECKBOX_TYPES = new Set(["binary", "milestone"]);

// Cada classe tem 3 missões no plano do ano: 9 classes × 3 = 27.
export const PLANNED_GOALS = CATEGORIES.length * 3;
export const SEASON_END = "2028-01-01T00:00:00-03:00";

export function calculateGoalProgress(goal) {
  if (goal.done) return 100;
  if (CHECKBOX_TYPES.has(goal.type)) return 0;

  const current = Number(goal.current) || 0;
  const target = Number(goal.target) || 0;
  if (!target) return 0;

  let progress;
  if (goal.direction === "lower") {
    const start = Number(goal.start) || 0;
    progress = start > target ? (start - current) / (start - target) : 0;
  } else {
    progress = current / target;
  }

  return Math.max(0, Math.min(100, Math.round(progress * 100)));
}

/** Uma meta numérica que alcançou o alvo conta como concluída. */
export function reachedTarget(goal) {
  return !CHECKBOX_TYPES.has(goal.type) && calculateGoalProgress({ ...goal, done: false }) >= 100;
}

export function calculateGoalXp(goals) {
  return goals.reduce(
    (total, goal) =>
      total + (goal.done ? 100 : Math.floor(calculateGoalProgress(goal) * 0.6)),
    0,
  );
}

export function calculateLevel(xp) {
  return Math.floor(xp / 100) + 1;
}

export function countCompletedGoals(goals) {
  return goals.filter((goal) => goal.done).length;
}

export function averageProgress(goals) {
  if (!goals.length) return 0;
  return Math.round(goals.reduce((sum, goal) => sum + calculateGoalProgress(goal), 0) / goals.length);
}

export const LEVEL_REWARDS = [2, 3, 4, 5];
export const MEDALS = [
  { name: "Bronze", goals: 1 },
  { name: "Prata", goals: 2 },
  { name: "Ouro", goals: 3 },
  { name: "Diamante", goals: 5 },
];

/**
 * Recompensas são permanentes: uma vez conquistadas, não se perdem
 * mesmo que a meta seja editada depois.
 */
export function calculateProgression(goals, previousRewards = []) {
  const xp = calculateGoalXp(goals);
  const level = calculateLevel(xp);
  const completed = countCompletedGoals(goals);
  const rewards = new Set(previousRewards);
  const newRewards = [];
  const grant = (key) => {
    if (!rewards.has(key)) {
      rewards.add(key);
      newRewards.push(key);
    }
  };
  LEVEL_REWARDS.filter((value) => level >= value).forEach((value) => grant(`level:${value}`));
  MEDALS.filter((medal) => completed >= medal.goals).forEach((medal) => grant(`medal:${medal.name}`));
  return { xp, level, completed, total: goals.length, rewards: [...rewards], newRewards };
}

export function rewardLabel(key) {
  return key.startsWith("level:") ? `Nível ${key.slice(6)}` : `Medalha ${key.slice(6)}`;
}

export function evolutionTitle(level) {
  if (level >= 10) return "Lendário";
  if (level >= 5) return "Veterano";
  if (level >= 3) return "Explorador";
  return "Iniciante";
}

export function rankClass(level) {
  if (level >= 10) return "legendary";
  if (level >= 5) return "veteran";
  if (level >= 3) return "explorer";
  return "starter";
}

/** Progresso por classe, usado no painel e no ranking. */
export function progressByCategory(goals) {
  return CATEGORIES.map((category) => {
    const list = goals.filter((goal) => goal.category === category.id);
    return {
      id: category.id,
      total: list.length,
      completed: countCompletedGoals(list),
      progress: averageProgress(list),
    };
  });
}
