import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DEFAULT_WEEKLY_BUDGET = 1000;

const SEED_USERS = [
  { id: 1, name: 'משתמש א׳' },
  { id: 2, name: 'משתמש ב׳' },
];

const SEED_CATEGORIES = ['מזון וסופר', 'תחבורה ודלק', 'בילויים', 'קניות', 'בריאות', 'אחר'];

export function openDb(path = process.env.DB_PATH || 'data/finance.db') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      weekly_budget REAL NOT NULL DEFAULT ${DEFAULT_WEEKLY_BUDGET}
        CHECK (weekly_budget >= 0)
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      category_id INTEGER NOT NULL REFERENCES categories(id),
      amount REAL NOT NULL CHECK (amount > 0),
      note TEXT NOT NULL DEFAULT '',
      week_start TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_expenses_week ON expenses(week_start);
    CREATE INDEX IF NOT EXISTS idx_expenses_user_week ON expenses(user_id, week_start);
  `);

  const insertUser = db.prepare('INSERT OR IGNORE INTO users (id, name) VALUES (?, ?)');
  for (const u of SEED_USERS) insertUser.run(u.id, u.name);

  const insertCategory = db.prepare('INSERT OR IGNORE INTO categories (name) VALUES (?)');
  for (const c of SEED_CATEGORIES) insertCategory.run(c);

  return db;
}
