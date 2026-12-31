// Banco SQLite do Master-Prime (node:sqlite, sem dependências externas).
import { DatabaseSync } from "node:sqlite";

// Cada migração roda uma vez, em ordem; a versão fica em PRAGMA user_version.
const MIGRATIONS = [
  `
  CREATE TABLE users (
    id              INTEGER PRIMARY KEY,
    username        TEXT NOT NULL,
    username_key    TEXT NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    character_json  TEXT,
    body_json       TEXT,
    rewards_json    TEXT NOT NULL DEFAULT '[]',
    public_areas    TEXT NOT NULL DEFAULT '[]',
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL,
    last_login_at   TEXT
  );

  CREATE TABLE sessions (
    token_hash    TEXT PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at    TEXT NOT NULL,
    expires_at    TEXT NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE goals (
    id            TEXT PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title         TEXT NOT NULL,
    category      TEXT NOT NULL,
    type          TEXT NOT NULL,
    target        REAL NOT NULL DEFAULT 0,
    current       REAL NOT NULL DEFAULT 0,
    start         REAL NOT NULL DEFAULT 0,
    unit          TEXT NOT NULL DEFAULT '',
    direction     TEXT NOT NULL DEFAULT 'higher',
    deadline      TEXT NOT NULL DEFAULT '',
    priority      TEXT NOT NULL DEFAULT 'normal',
    notes         TEXT NOT NULL DEFAULT '',
    milestone     TEXT NOT NULL DEFAULT '',
    period        TEXT NOT NULL DEFAULT '',
    done          INTEGER NOT NULL DEFAULT 0,
    last_comment  TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
  );
  CREATE INDEX goals_user ON goals(user_id);

  CREATE TABLE goal_updates (
    id          INTEGER PRIMARY KEY,
    goal_id     TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    current     REAL,
    done        INTEGER NOT NULL,
    comment     TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL
  );
  CREATE INDEX goal_updates_goal ON goal_updates(goal_id);
  `,
];

export function openDatabase(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
  `);
  migrate(db);
  return db;
}

function migrate(db) {
  const { user_version: version } = db.prepare("PRAGMA user_version").get();
  for (let index = version; index < MIGRATIONS.length; index++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[index]);
      db.exec(`PRAGMA user_version = ${index + 1}`);
    });
  }
}

export function transaction(db, work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export const now = () => new Date().toISOString();

const GOAL_COLUMNS = [
  "title", "category", "type", "target", "current", "start", "unit", "direction",
  "deadline", "priority", "notes", "milestone", "period", "done",
];

export function goalFromRow(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    type: row.type,
    target: row.target,
    current: row.current,
    start: row.start,
    unit: row.unit,
    direction: row.direction,
    deadline: row.deadline,
    priority: row.priority,
    notes: row.notes,
    milestone: row.milestone,
    period: row.period,
    done: Boolean(row.done),
    lastComment: row.last_comment,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Consultas prontas; o resto do código não escreve SQL. */
export function queries(db) {
  const statements = {
    userById: db.prepare("SELECT * FROM users WHERE id = ?"),
    userByKey: db.prepare("SELECT * FROM users WHERE username_key = ?"),
    allUsers: db.prepare("SELECT * FROM users ORDER BY id"),
    insertUser: db.prepare(`
      INSERT INTO users (username, username_key, password_hash, character_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`),
    setLastLogin: db.prepare("UPDATE users SET last_login_at = ? WHERE id = ?"),
    setPassword: db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?"),
    setCharacter: db.prepare("UPDATE users SET character_json = ?, body_json = ?, updated_at = ? WHERE id = ?"),
    setRewards: db.prepare("UPDATE users SET rewards_json = ? WHERE id = ?"),
    setPublicAreas: db.prepare("UPDATE users SET public_areas = ?, updated_at = ? WHERE id = ?"),
    deleteUser: db.prepare("DELETE FROM users WHERE id = ?"),

    insertSession: db.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"),
    sessionByHash: db.prepare("SELECT * FROM sessions WHERE token_hash = ?"),
    extendSession: db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?"),
    deleteSession: db.prepare("DELETE FROM sessions WHERE token_hash = ?"),
    deleteOtherSessions: db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?"),
    deleteExpiredSessions: db.prepare("DELETE FROM sessions WHERE expires_at < ?"),

    goalsByUser: db.prepare("SELECT * FROM goals WHERE user_id = ? ORDER BY done, created_at"),
    allGoals: db.prepare("SELECT * FROM goals ORDER BY created_at"),
    goalById: db.prepare("SELECT * FROM goals WHERE id = ? AND user_id = ?"),
    countGoals: db.prepare("SELECT COUNT(*) AS total FROM goals WHERE user_id = ?"),
    insertGoal: db.prepare(`
      INSERT INTO goals (id, user_id, ${GOAL_COLUMNS.join(", ")}, created_at, updated_at)
      VALUES (?, ?, ${GOAL_COLUMNS.map(() => "?").join(", ")}, ?, ?)`),
    updateGoal: db.prepare(`
      UPDATE goals SET ${GOAL_COLUMNS.map((column) => `${column} = ?`).join(", ")}, updated_at = ?
      WHERE id = ? AND user_id = ?`),
    setGoalProgress: db.prepare(`
      UPDATE goals SET current = ?, done = ?, last_comment = ?, updated_at = ? WHERE id = ? AND user_id = ?`),
    deleteGoal: db.prepare("DELETE FROM goals WHERE id = ? AND user_id = ?"),
    insertGoalUpdate: db.prepare(`
      INSERT INTO goal_updates (goal_id, user_id, current, done, comment, created_at) VALUES (?, ?, ?, ?, ?, ?)`),
  };

  const goalValues = (goal) => GOAL_COLUMNS.map((column) => (column === "done" ? Number(goal.done) : goal[column]));

  return {
    ...statements,
    insertGoalRecord(id, userId, goal, at) {
      statements.insertGoal.run(id, userId, ...goalValues(goal), at, at);
    },
    updateGoalRecord(id, userId, goal, at) {
      return statements.updateGoal.run(...goalValues(goal), at, id, userId);
    },
  };
}
